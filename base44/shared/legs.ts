// Where the move in progress sits in a coin's own leg distribution.
//
// The measured use (vps/LEG_RESULTS.md): V3 buys breakouts, and when more setups
// fire than a book has slots, the one whose leg has travelled least did better
// on 13 years of Kraken daily bars — hist $58,868 against $46,340 on the same 269
// trades, better in train, validation and out of sample. This is the read that
// orders that queue; it opens nothing, sizes nothing and changes no stop.
//
// Zigzag: a reversal is confirmed once price retraces 4 ATR from the leg's
// extreme, on closed bars. The leg in progress is ranked against completed legs
// of the same direction (up legs, because V3 is long), all of them confirmed
// before the last closed bar, so nothing looks ahead.
import { atrSeries, closedBars } from "./v3algo.ts";

export const LEG = {
  atr_mult: 4,
  min_legs: 20,
};

export type LegPosition = {
  /** percentile of the current up leg against completed up legs; null if thin */
  pct: number | null;
  /** how far the leg in progress has travelled, in ATR at its pivot */
  sizeAtr: number;
  /** bars since the pivot */
  bars: number;
  /** how many completed up legs the percentile was read from */
  legs: number;
};

export function legPosition(candles: any[], opts: { atr_mult?: number; min_legs?: number } = {}): LegPosition {
  const empty: LegPosition = { pct: null, sizeAtr: 0, bars: 0, legs: 0 };
  const bars = closedBars(candles);
  if (!Array.isArray(bars) || bars.length < 30) return empty;
  const atr = atrSeries(bars, 14) as number[];
  const mult = Math.max(1, Number(opts.atr_mult) || LEG.atr_mult);
  const minLegs = Math.max(1, Number(opts.min_legs) || LEG.min_legs);

  let dir: 0 | 1 | -1 = 0;
  let hi = Number(bars[0].h);
  let lo = Number(bars[0].l);
  let hiIdx = 0;
  let loIdx = 0;
  const ups: number[] = [];
  let cur = { dir: 1 as 1 | -1, fromIdx: 0, from: lo };

  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const a = Number(atr[i]) || 0;
    const thr = Math.max(mult * a, 1e-12);
    if (dir >= 0 && Number(b.h) > hi) {
      hi = Number(b.h);
      hiIdx = i;
    }
    if (dir <= 0 && Number(b.l) < lo) {
      lo = Number(b.l);
      loIdx = i;
    }
    if (dir >= 0 && hi - Number(b.l) >= thr) {
      if (hi > lo && hiIdx > loIdx) ups.push((hi - lo) / Math.max(1e-12, Number(atr[loIdx]) || 0));
      dir = -1;
      lo = Number(b.l);
      loIdx = i;
      cur = { dir: -1, fromIdx: hiIdx, from: hi };
      continue;
    }
    if (dir <= 0 && Number(b.h) - lo >= thr) {
      dir = 1;
      hi = Number(b.h);
      hiIdx = i;
      cur = { dir: 1, fromIdx: loIdx, from: lo };
      continue;
    }
    cur = dir === -1 ? { dir: -1, fromIdx: hiIdx, from: hi } : { dir: 1, fromIdx: loIdx, from: lo };
  }

  const last = bars.length - 1;
  const pivotAtr = Math.max(1e-12, Number(atr[cur.fromIdx]) || 0);
  const sizeAtr = cur.dir === 1
    ? (Number(bars[last].h) - cur.from) / pivotAtr
    : (cur.from - Number(bars[last].l)) / pivotAtr;
  const elapsed = last - cur.fromIdx;
  if (ups.length < minLegs) return { pct: null, sizeAtr, bars: elapsed, legs: ups.length };

  let below = 0;
  for (const size of ups) if (size <= sizeAtr) below += 1;
  return { pct: below / ups.length, sizeAtr, bars: elapsed, legs: ups.length };
}
