import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { asArray } from '../../shared/market.ts';
import { candleOwner, daysBefore, seedFrom, todayDay } from '../../shared/equityChart.ts';

// Resets ONE desk's equity chart from today. Every candle before today goes and
// today's starts at the figure that desk shows right now, so the bar graph
// begins fresh today instead of being drawn from the old trades. Trades,
// balances, alerts and lessons are never touched: this is a chart reset, not a
// desk reset.
//
// The seed is what keeps the chart honest: with no candle for today the next
// cycle anchors the day at the starting balance, and the chart would jump from
// that figure to today's. Seeded flat at today's own figure it starts there.
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const dryRun = body.dry_run === true;
    // one key per desk and book: the reset clears the chart it was asked for
    // and never the other desk's or the other book's
    const owner = candleOwner(user.id, body.desk, body.book);
    if (!owner) return Response.json({ error: 'A desk and a book are required' }, { status: 400 });

    const day = todayDay();
    const seeded = seedFrom(body.equity, body.book);

    // page through this desk's candles: one per day, so a long-running desk has
    // a long history and a single read would miss the oldest ones
    const candles = [];
    let cursor;
    do {
      const page = await base44.asServiceRole.entities.EquityCandle.filter(
        { owner },
        { sort: '-day', limit: 200, ...(cursor ? { cursor } : {}) },
      );
      for (const c of asArray(page)) candles.push(c);
      cursor = page && page.next_cursor;
    } while (cursor);

    const days = daysBefore(candles, day);

    if (!dryRun) {
      for (const batch of chunk(days, 200)) {
        await base44.asServiceRole.entities.EquityCandle.deleteMany({ owner, day: { $in: batch } });
      }
      if (seeded != null) {
        // flat at the figure the desk shows now, in this book's own money: the
        // next cycle keeps this open, so the chart never jumps to the starting
        // balance. Written as the user, so the panel can read it.
        await base44.entities.EquityCandle.upsert(
          [
            {
              owner,
              day,
              open: seeded,
              high: seeded,
              low: seeded,
              close: seeded,
              realized: 0,
              trades: 0,
            },
          ],
          { key: ['owner', 'day'] },
        );
      }
    }

    return Response.json({
      ok: true,
      dry_run: dryRun,
      owner,
      day,
      deleted: days.length,
      seeded,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}

function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
