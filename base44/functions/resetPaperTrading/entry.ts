import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { asArray, fetchLivePrices } from '../../shared/market.ts';
import { quoteOf } from '../../shared/quotes.ts';
import { candleOwner } from '../../shared/equityChart.ts';

// Full paper-desk reset for ONE book: wipes that paper book's trades, its
// equity history, its lessons and the alerts those trades raised, then sets its
// balance back to the starting amount. The other book and every live (real)
// trade are never touched: the dollar book and the Bitcoin book are two markets
// on two bankrolls, so resetting one must never empty the other.
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const dryRun = body.dry_run === true;
    // the book this reset owns: the dollar book unless the page asks for BTC
    const book = String(body.book || '').toUpperCase() === 'BTC' ? 'BTC' : 'USD';

    const configs = asArray(
      await base44.asServiceRole.entities.BotConfig.filter(
        { created_by_id: user.id },
        { sort: '-updated_date', limit: 5 },
      ),
    );
    const config = configs[0];
    if (!config) return Response.json({ error: 'No bot rules found' }, { status: 404 });

    // page through the paper trades and keep this book's: the alert cleanup
    // needs their ids, and a deletion by id can never reach the other book
    const tradeIds = [];
    let cursor;
    do {
      const page = await base44.asServiceRole.entities.Trade.filter(
        { created_by_id: user.id, mode: 'paper' },
        { sort: '-created_date', limit: 200, ...(cursor ? { cursor } : {}) },
      );
      for (const t of asArray(page)) {
        if (quoteOf(t && t.quote_asset) === book) tradeIds.push(t.id);
      }
      cursor = page && page.next_cursor;
    } while (cursor);

    const starting = Number(config.starting_balance) || 10000;
    const counts = { paper_trades: 0, alerts: 0, equity_candles: 0, lessons: 0 };
    const btcStartingBtc = Number(config.btc_starting_btc) || 0;
    let btcStartingUsd = Number(config.btc_starting_balance) || 10000;
    if (btcStartingBtc > 0) {
      // the BTC bankroll is the rule: price it at the live rate once here, so
      // the reset cash agrees with the next cycle's translated bankroll
      const prices = await fetchLivePrices(["BTC"]).catch(() => new Map());
      const rate = Number(prices.get("BTC")) || 0;
      if (rate > 0) btcStartingUsd = btcStartingBtc * rate;
    }

    if (!dryRun) {
      for (const batch of chunkIds(tradeIds)) {
        const res = await base44.asServiceRole.entities.Alert.deleteMany({ trade_id: { $in: batch } });
        counts.alerts += countOf(res);
      }
      // the day-goal alert belongs to the book it was raised for
      const goals = asArray(
        await base44.asServiceRole.entities.Alert.filter(
          { created_by_id: user.id, kind: 'daily_goal' },
          { limit: 50 },
        ),
      ).filter((a) => quoteOf(a && a.quote_asset) === book);
      if (goals.length) {
        const res = await base44.asServiceRole.entities.Alert.deleteMany({
          id: { $in: goals.map((a) => a.id) },
        });
        counts.alerts += countOf(res);
      }
      for (const batch of chunkIds(tradeIds)) {
        const res = await base44.asServiceRole.entities.Trade.deleteMany({ id: { $in: batch } });
        counts.paper_trades += countOf(res);
      }
      // the book's own equity candle: the owner carries the book (u1, u1|btc)
      const candles = await base44.asServiceRole.entities.EquityCandle.deleteMany({
        owner: candleOwner(user.id, 'paper', book),
      });
      counts.equity_candles = countOf(candles);
      // the lessons filed under this book's key: a BTC-book result is stored as
      // `side/tier/BTC`, so a dollar reset never teaches the Bitcoin book
      const lessonIds = [];
      let lessonCursor;
      do {
        const page = await base44.asServiceRole.entities.Lesson.filter(
          { created_by_id: user.id },
          { sort: '-created_date', limit: 200, ...(lessonCursor ? { cursor: lessonCursor } : {}) },
        );
        for (const l of asArray(page)) {
          const key = String((l && l.pattern) || "");
          if (key.endsWith("/BTC") === (book === "BTC")) lessonIds.push(l.id);
        }
        lessonCursor = page && page.next_cursor;
      } while (lessonCursor);
      for (const batch of chunkIds(lessonIds)) {
        const res = await base44.asServiceRole.entities.Lesson.deleteMany({ id: { $in: batch } });
        counts.lessons += countOf(res);
      }
      // balance back to the starting amount, this book's own only; the next
      // cycle re-anchors it from the (now empty) trades, so the two agree
      await base44.asServiceRole.entities.BotConfig.update(config.id, book === 'BTC'
        ? { btc_cash_balance: btcStartingUsd }
        : { cash_balance: starting });
    }

    return Response.json({
      ok: true,
      dry_run: dryRun,
      book,
      counts,
      starting_balance: book === 'BTC' ? btcStartingUsd : starting,
      starting_btc: book === 'BTC' ? (btcStartingBtc > 0 ? btcStartingBtc : null) : null,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

function countOf(res) {
  if (res == null) return 0;
  if (typeof res === 'number') return res;
  if (typeof res === 'object') {
    for (const key of ['deleted', 'deleted_count', 'count', 'removed', 'n']) {
      const n = Number(res[key]);
      if (Number.isFinite(n)) return n;
    }
    if (Array.isArray(res.records)) return res.records.length;
  }
  return 0;
}

function chunkIds(ids, size = 200) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}