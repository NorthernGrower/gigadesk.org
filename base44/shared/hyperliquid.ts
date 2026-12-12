// Hyperliquid's public read API: no key, no signature and no account — every
// call is a POST with a JSON body, so a 0x address is enough to read an
// account's perp positions. Server-side only: this module must never be
// imported from the frontend (its address would be fine, but its habits are not
// — one shared cache and one request slot per function instance).
//
// Two reads serve everything the desk shows, and both are budgeted because the
// venue limits this app's egress IP to 1200 weight a minute:
//   * metaAndAssetCtxs — every perp in one call, weight 20. It is the only
//     per-coin read: a candle call per coin (weight 20 + 1 per 60 bars) would
//     be 25 weight for one coin's chart, so charts stay on the feed the desk
//     already reads and this supplies the perp's own numbers;
//   * clearinghouseState — one account's margin summary and positions,
//     weight 2, which is cheap enough to read per visit.
import { asArray, cacheGet, cacheSet } from "./market.ts";
import { perpPositions, perpRows } from "./perp.ts";

export const HL_HOST = "https://api.hyperliquid.xyz";
export const HL_TESTNET_HOST = "https://api.hyperliquid-testnet.xyz";

/** Where a perp read goes: the venue's testnet or the live exchange. */
export const hlHost = (testnet) => (testnet ? HL_TESTNET_HOST : HL_HOST);

// Every read this module makes to the venue waits its turn: 300ms apart. A full
// cycle reads the snapshot, one coin's chart and one account, and a burst of
// them during congestion is what earns an address-based slow lane at the venue.
const HL_SPACING_MS = 300;
let hlChain = Promise.resolve();
let hlSentAt = 0;

export async function withHyperliquidSlot(task) {
  const slot = hlChain.then(async () => {
    const gap = hlSentAt + HL_SPACING_MS - Date.now();
    if (gap > 0) await new Promise((r) => setTimeout(r, gap));
    hlSentAt = Date.now();
  });
  hlChain = slot.catch(() => {});
  await slot;
  return task();
}

/** One POST to the venue's info endpoint, bounded and returned, never thrown. */
async function hlPost(body, opts = {}) {
  const url = `${hlHost(opts.testnet)}/info`;
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // the venue refuses its own error body with a 4xx, and that body is the
      // only place its reason is written — so the body is read either way
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(Number(opts.timeout) || 12000),
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // a non-json body is a refusal at the edge, not a market answer
    }
    return { ok: res.ok, status: res.status, data, text: text.slice(0, 200), ms: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      text: (err && err.message) || "network error",
      ms: Date.now() - started,
    };
  }
}

// the raw venue error when a read fails, in the venue's own words
const hlMessage = (res, what) => {
  const data = res && res.data;
  const said =
    (data && (data.error || data.message)) ||
    (typeof data === "string" ? data : "") ||
    (res && res.text) ||
    "";
  return `Hyperliquid ${what} answered ${res && res.status ? res.status : "nothing"}${said ? `: ${String(said).slice(0, 160)}` : ""}`;
};

const MARKETS_KEY = "hl:markets";
const DESK_KEY = "hyperliquid_perp";

async function readFromDb(db) {
  if (!db) return null;
  try {
    const rows = asArray(await db.entities.MarketCache.filter({ key: DESK_KEY }, { limit: 1 }));
    const value = rows[0] && rows[0].value;
    if (!value || !Array.isArray(value.rows) || !value.rows.length) return null;
    const savedAt = Date.parse(value.saved_at || "");
    // perp prices go stale fast, and this snapshot is only a cushion for one
    // refused read — an hour-old mark is not a price anything is sized on
    if (!Number.isFinite(savedAt) || Date.now() - savedAt > 60 * 60 * 1000) return null;
    return value.rows;
  } catch {
    // the desk cache is an optimisation, never a hard dependency
    return null;
  }
}

async function saveToDb(db, rows) {
  if (!db || !rows || !rows.length) return;
  try {
    await db.entities.MarketCache.upsert(
      [{ key: DESK_KEY, value: { rows, saved_at: new Date().toISOString() } }],
      { key: "key" },
    );
  } catch (err) {
    console.log(`hyperliquid desk-cache save failed: ${err && err.message}`);
  }
}

/**
 * Every perp the venue lists, as the desk's own rows: symbol, mark, oracle,
 * funding (hourly and annualised), open interest in coins and dollars, the day's
 * notional volume, the 24h move and the coin's own leverage ceiling.
 *
 * One call covers the whole universe (weight 20), cached for a minute, so a scan,
 * a coin page and the board all share it. When the venue refuses, the last good
 * snapshot is served — a stale mark beside its age is better than a blank board —
 * and a read that never succeeded returns no rows and its reason.
 */
export async function hlMarkets(opts = {}) {
  const testnet = opts.testnet === true;
  const key = `${MARKETS_KEY}:${testnet ? "testnet" : "live"}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const res = await withHyperliquidSlot(() =>
    // a caller on a page's own path passes a short timeout: this venue is an
    // addition to a spot scan, so a scan never waits long for it
    hlPost({ type: "metaAndAssetCtxs" }, { testnet, timeout: Number(opts.timeout) || 15000 }),
  );
  const meta = Array.isArray(res.data) ? res.data[0] : null;
  const ctxs = Array.isArray(res.data) ? res.data[1] : null;
  const rows = res.ok && meta && Array.isArray(ctxs) ? perpRows(meta, ctxs) : [];
  if (!rows.length) {
    console.log(hlMessage(res, "perps"));
    // the venue published nothing: the desk's own last snapshot is the one
    // figure it may show, and only when the read failed rather than answered
    // with an empty universe
    const stored = res.ok ? null : await readFromDb(opts.db);
    if (stored) {
      const stale = { ok: false, rows: stored, message: hlMessage(res, "perps"), stale: true };
      return cacheSet(key, stale, 60 * 1000);
    }
    return { ok: false, rows: [], message: hlMessage(res, "perps"), stale: false };
  }
  if (!testnet) saveToDb(opts.db, rows);
  return cacheSet(key, { ok: true, rows, message: null, stale: false }, 60 * 1000);
}

/** The same rows keyed by coin, so a scan row or a coin page finds its own. */
export async function hlMarketMap(opts = {}) {
  const { rows } = await hlMarkets(opts);
  const map = new Map();
  for (const row of rows || []) map.set(row.symbol, row);
  return map;
}

/** One coin's perp row, or null when the venue does not list it. */
export async function hlMarketFor(symbol, opts = {}) {
  const name = String(symbol || "").toUpperCase();
  if (!name) return null;
  const map = await hlMarketMap(opts);
  return map.get(name) || null;
}

// bar length in milliseconds, for turning a bar count into a time window
const HL_BAR_MS = {
  "1m": 60000,
  "3m": 180000,
  "5m": 300000,
  "15m": 900000,
  "30m": 1800000,
  "1h": 3600000,
  "2h": 7200000,
  "4h": 14400000,
  "8h": 28800000,
  "12h": 43200000,
  "1d": 86400000,
  "3d": 259200000,
  "1w": 604800000,
  "1M": 2592000000,
};

/**
 * One perp's candles, oldest bar first, in the desk's own shape. The venue
 * wants a time window rather than a count, and answers with rows of strings.
 *
 * This is the study's and the perp book's chart reader, and it is deliberately
 * not the desk's chart feed: at 25 weight per 300-bar call, one call per scanned
 * coin would spend a minute's whole budget in twenty coins. A caller that needs
 * charts for a board keeps to the feed the desk already reads and takes the
 * perp's funding and open interest from the snapshot above.
 */
export async function hlCandles(coin, interval = "1h", limit = 300, opts = {}) {
  const name = String(coin || "").toUpperCase();
  const bar = HL_BAR_MS[interval] ? interval : "1h";
  const bars = Math.max(1, Math.min(5000, Number(limit) || 300));
  if (!name) return null;
  const key = `hl:candles:${opts.testnet ? "testnet" : "live"}:${name}:${bar}:${bars}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const endTime = Date.now();
  const startTime = endTime - bars * HL_BAR_MS[bar] * 2;
  const res = await withHyperliquidSlot(() =>
    hlPost(
      { type: "candleSnapshot", req: { coin: name, interval: bar, startTime, endTime } },
      { testnet: opts.testnet === true, timeout: 15000 },
    ),
  );
  if (!Array.isArray(res.data) || !res.data.length) {
    if (!res.ok) console.log(hlMessage(res, `candles for ${name}`));
    return null;
  }
  const candles = res.data
    .map((r) => ({
      t: Number(r.t),
      o: Number(r.o),
      h: Number(r.h),
      l: Number(r.l),
      c: Number(r.c),
      v: Number(r.v),
    }))
    .filter((c) => Number.isFinite(c.t) && c.c > 0)
    .sort((a, b) => a.t - b.t)
    .slice(-bars);
  if (!candles.length) return null;
  // closed bars never change, and the open one is replaced on the next read
  return cacheSet(key, candles, 45 * 1000);
}

/** A 0x address, lowercased: the venue parses a mixed-case address as bytes. */
export function hlAddress(value) {
  const text = String(value || "").trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(text) ? text : "";
}

/**
 * One account's perp state: the margin summary, the withdrawable USDC and every
 * open position, as the desk's own rows. Read only — no key is involved, so a
 * wallet address is all it takes, and the venue's own summary is the figure the
 * desk shows rather than a sum of ours.
 *
 * The address is the master or sub-account's own: an agent (API) wallet's address
 * answers with nothing, which is the venue's commonest confusion and reads here
 * as an empty account, so the caller stores the wallet address, never the agent's.
 */
export async function hlAccount(address, opts = {}) {
  const user = hlAddress(address);
  if (!user) return { ok: false, balances: [], positions: [], message: "That is not a wallet address" };
  const key = `hl:account:${opts.testnet ? "testnet" : "live"}:${user}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const res = await withHyperliquidSlot(() =>
    hlPost({ type: "clearinghouseState", user }, { testnet: opts.testnet === true, timeout: 12000 }),
  );
  const data = res.data || {};
  const summary = data.marginSummary || {};
  const accountValue = Number(summary.accountValue) || 0;
  const withdrawable = Number(summary.withdrawable) || 0;
  if (!res.ok || (!data.marginSummary && !Array.isArray(data.assetPositions))) {
    return { ok: false, balances: [], positions: [], message: hlMessage(res, "the account") };
  }
  const positions = perpPositions(data);
  const value = {
    ok: true,
    address: user,
    // the venue's own equity: collateral plus unrealized P&L, which is what the
    // perp book sizes from
    account_value: Math.round(accountValue * 100) / 100,
    // what can leave the account: the part not already committed as margin
    withdrawable: Math.round(withdrawable * 100) / 100,
    margin_used: Math.round((Number(summary.totalMarginUsed) || 0) * 100) / 100,
    // the account's money is USDC in the perp wallet, never a spot holding —
    // `total` is the account value and `spot` what an order could spend, the
    // same shape the other venues' balances take here
    balances: accountValue > 0
      ? [{ asset: "USDC", total: Math.round(accountValue * 100) / 100, spot: Math.round(withdrawable * 100) / 100 }]
      : [],
    positions,
    message: `${positions.length} perp position${positions.length === 1 ? "" : "s"} read`,
  };
  return cacheSet(key, value, 20 * 1000);
}

/** One account's recent fills, for the journal and for reconciling a close. */
export async function hlFills(address, startTime = 0, opts = {}) {
  const user = hlAddress(address);
  if (!user) return { ok: false, fills: [], message: "That is not a wallet address" };
  // the venue's own schema takes the window as required, not optional: a fill
  // read without it is refused as a body that does not deserialize (422), so
  // every read names a start, and 0 is the venue's own "from the beginning"
  const body = {
    type: "userFillsByTime",
    user,
    startTime: Math.max(0, Math.floor(Number(startTime) || 0)),
  };
  const res = await withHyperliquidSlot(() => hlPost(body, { testnet: opts.testnet === true }));
  if (!Array.isArray(res.data)) {
    return { ok: false, fills: [], message: hlMessage(res, "fills") };
  }
  return { ok: true, fills: res.data, message: null };
}
