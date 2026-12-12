import { base44 } from '@/api/base44Client';

// One reader per list. The app's allowance is 30 entity requests a minute for
// one caller, and the header bell, the desk feed, the watchlist page, the screener
// and every bot tick read the same short lists: a load spent the allowance in one
// burst and the app answered "Rate limit exceeded: entity_scan allows 30 requests
// per 60s". These readers share one request per list — a caller arriving while
// one is in flight waits on it, and a re-read inside the window gets the copy
// already fetched — so the same list costs one request however many panels ask.
// A write marks its list stale, and the next read is the server's own.
const cache = new Map();
const flight = new Map();

export function readOnce(key, ttlMs, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return Promise.resolve(hit.value);
  const pending = flight.get(key);
  if (pending) return pending;
  const run = Promise.resolve()
    .then(load)
    .then((value) => {
      cache.set(key, { at: Date.now(), value });
      return value;
    })
    .catch((err) => {
      // a failed read is never kept: the next caller asks the server again
      cache.delete(key);
      throw err;
    })
    .finally(() => flight.delete(key));
  flight.set(key, run);
  return run;
}

/** Marks one list stale — the whole cache when no key — after a write. */
export function forgetRead(key) {
  if (key) cache.delete(key);
  else cache.clear();
}

const pageItems = (res) => (Array.isArray(res) ? res : (res && res.items) || []);

/** The proposed trades: the Bot page reads them on every tick and on a save. */
export const readProposed = () =>
  readOnce('trades:proposed', 15000, async () =>
    pageItems(
      await base44.entities.Trade.filter(
        { status: 'proposed' },
        { sort: '-created_date', limit: 30 },
      ),
    ),
  );

/** The latest alerts: the header bell and the desk feed share one read. */
export const readAlerts = (limit = 15) =>
  readOnce('alerts:newest', 20000, async () =>
    pageItems(await base44.entities.Alert.filter({}, { sort: '-created_date', limit: 15 })),
  ).then((rows) => rows.slice(0, limit));

/** The watchlist: the watchlist page and the screener share one read. */
export const readWatchlist = () =>
  readOnce('watchlist', 30000, async () =>
    pageItems(
      await base44.entities.Watchlist.filter({}, { sort: 'created_date', limit: 100 }),
    ),
  );

/** The connections an order can go through: the ticket and the rules share it. */
export const readTradableConnections = () =>
  readOnce('connections:tradable', 60000, async () =>
    pageItems(
      await base44.entities.ExchangeConnection.filter(
        { status: 'connected', allow_trading: true },
        { limit: 20, fields: ['id', 'exchange', 'label', 'testnet'] },
      ),
    ),
  );

/**
 * Every spot connection of the owner's, whether its trading switch is on or not:
 * the live rules page lists them all, so a key whose switch is off is still
 * pickable there and the page can say why it cannot trade — listing only the
 * trading ones made the account dropdown empty and the desk look like it had no
 * key at all.
 *
 * A perp connection is never in this list: the live desk's orders are spot orders
 * on a spot venue, and a Hyperliquid row would hand this desk's own balance panels
 * the account's USDC margin — the perp book's money, on a spot desk.
 */
export const readConnections = (fresh = false) => {
  if (fresh) forgetRead('connections:all');
  return readOnce('connections:all', 60000, async () =>
    pageItems(
      await base44.entities.ExchangeConnection.filter(
        {},
        {
          sort: '-created_date',
          limit: 50,
          fields: ['id', 'exchange', 'label', 'testnet', 'allow_trading', 'status'],
        },
      ),
    ).filter((conn) => conn.exchange !== 'hyperliquid'),
  );
};
