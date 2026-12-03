// Wyckoff events and the null baseline, from the published M-Alpha-Wyckoff
// Check indicator (MAlphaCore, TradingView). The author's own finding is the
// reason this exists as a STUDY: on 19 coins and about 14 months of data the
// events did not reach their targets more often than the distances alone suggest
// (1h springs, newer data: 19.8% against 18.2%). So nothing here opens a
// trade — a Wyckoff event is a candidate structure label for the desk, priced
// against what chance alone gives it.
//
// The rules, exactly as published:
//   climax     a closed bar makes a new 50-bar low (selling climax, SC) or high
//              (buying climax, BC), its range is at least 1.8 ATR(14) and its
//              volume at least twice the 20-bar average
//   AR         the highest high after an SC (or lowest low after a BC) within
//              the next 20 bars; climax and AR are the two edges of the range
//   range      counts only if at least 2 ATR high; ends with a breakout or
//              after 300 bars
//   spring     a bar trades below the range and closes back inside (accumulation)
//   upthrust   a bar trades above the range and closes back inside (distribution)
//   SOS / SOW   a close above (below) the range by at least 0.25 ATR
//
// What counts as reached, per event: spring -> the range top before a new low
// under the spring; upthrust -> the range bottom before a new high over the
// upthrust; SOS -> one range height higher before the middle of the range; SOW
// -> one range height lower before the middle.

export const WYCKOFF = {
  climax_bars: 50,
  climax_range_atr: 1.8,
  climax_volume: 2,
  ar_bars: 20,
  range_min_atr: 2,
  range_max_bars: 300,
  break_atr: 0.25,
  /** A case is decided within this many bars of the event. */
  decide_bars: 200,
  /** Below this many cases a share says nothing. */
  min_cases: 20,
};

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type WyckoffKind = "spring" | "upthrust" | "sos" | "sow";

export type WyckoffRange = {
  kind: "accumulation" | "distribution";
  /** the climax bar and the automatic rally/reaction bar */
  climaxIdx: number;
  arIdx: number;
  low: number;
  high: number;
  height: number;
};

export type WyckoffEvent = {
  idx: number;
  kind: WyckoffKind;
  range: WyckoffRange;
};

/** Wilder ATR over the bars given, one value per bar (0 until the period). */
export function atrSeries(bars: Bar[], period = 14): number[] {
  const out: number[] = new Array(bars.length).fill(0);
  let sum = 0;
  for (let i = 1; i < bars.length; i += 1) {
    const prev = bars[i - 1].c;
    const tr = Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - prev), Math.abs(bars[i].l - prev));
    if (i <= period) {
      sum += tr;
      if (i === period) out[i] = sum / period;
      continue;
    }
    out[i] = (out[i - 1] * (period - 1) + tr) / period;
  }
  return out;
}

const avgVolume = (bars: Bar[], end: number, count: number) => {
  let sum = 0;
  let n = 0;
  for (let i = Math.max(0, end - count); i < end; i += 1) {
    sum += bars[i].v || 0;
    n += 1;
  }
  return n ? sum / n : 0;
};

/**
 * Every Wyckoff event on a closed-bar series, and the range each belongs to.
 * Only closed bars are read (the caller passes closed bars), so nothing here
 * repaints.
 */
export function wyckoffEvents(bars: Bar[], atr: number[]): WyckoffEvent[] {
  const out: WyckoffEvent[] = [];
  const n = bars.length;
  let open: WyckoffRange | null = null;
  let candidate: { idx: number; kind: "accumulation" | "distribution" } | null = null;

  const rangeAt = (r: WyckoffRange) => r;
  for (let i = WYCKOFF.climax_bars; i < n; i += 1) {
    const bar = bars[i];
    const a = Number(atr[i]) || 0;
    if (!(a > 0)) continue;

    // an open range ends on a breakout or after its maximum life
    if (open) {
      if (i - open.climaxIdx > WYCKOFF.range_max_bars) {
        open = null;
      } else if (bar.c > open.high) {
        // a close above the range is a sign of strength when it clears by the
        // measured margin, and a plain breakout otherwise
        if (bar.c >= open.high + WYCKOFF.break_atr * a) out.push({ idx: i, kind: "sos", range: rangeAt(open) });
        open = null;
        continue;
      } else if (bar.c < open.low) {
        if (bar.c <= open.low - WYCKOFF.break_atr * a) out.push({ idx: i, kind: "sow", range: rangeAt(open) });
        open = null;
        continue;
      }
      // inside the range: a spring or an upthrust that closes back inside
      if (bar.l < open.low && bar.c > open.low) out.push({ idx: i, kind: "spring", range: rangeAt(open) });
      else if (bar.h > open.high && bar.c < open.high) out.push({ idx: i, kind: "upthrust", range: rangeAt(open) });
    }

    // an AR completes an open climax candidate, or the candidate is dropped
    if (candidate) {
      const age = i - candidate.idx;
      if (age > WYCKOFF.ar_bars) candidate = null;
      else if (age >= 1) {
        let low = Number.POSITIVE_INFINITY;
        let high = Number.NEGATIVE_INFINITY;
        for (let j = candidate.idx; j <= i; j += 1) {
          low = Math.min(low, bars[j].l);
          high = Math.max(high, bars[j].h);
        }
        const climaxBar = bars[candidate.idx];
        // the two edges: the climax's extreme and the automatic rally/reaction
        const arIdx = candidate.kind === "accumulation" ? i : i;
        const rangeLow = candidate.kind === "accumulation" ? Math.min(climaxBar.l, bars[arIdx].l) : low;
        const rangeHigh = candidate.kind === "accumulation" ? high : Math.max(climaxBar.h, bars[arIdx].h);
        const height = rangeHigh - rangeLow;
        // a range narrower than the measured floor is no range at all
        if (height >= WYCKOFF.range_min_atr * a) {
          open = { kind: candidate.kind, climaxIdx: candidate.idx, arIdx, low: rangeLow, high: rangeHigh, height };
        }
        candidate = null;
      }
    }

    // a new climax candidate: a new 50-bar low (SC) or high (BC), the measured
    // range and volume behind it
    if (!candidate) {
      const from = Math.max(0, i - WYCKOFF.climax_bars + 1);
      let low = Number.POSITIVE_INFINITY;
      let high = Number.NEGATIVE_INFINITY;
      for (let j = from; j <= i; j += 1) {
        low = Math.min(low, bars[j].l);
        high = Math.max(high, bars[j].h);
      }
      const vol = Number(bar.v) || 0;
      const volAvg = avgVolume(bars, i, 20);
      const heavy = volAvg > 0 && vol >= WYCKOFF.climax_volume * volAvg;
      const wide = bar.h - bar.l >= WYCKOFF.climax_range_atr * a;
      if (heavy && wide) {
        if (bar.l <= low) candidate = { idx: i, kind: "accumulation" };
        else if (bar.h >= high) candidate = { idx: i, kind: "distribution" };
      }
    }
  }
  return out;
}

export type WyckoffCase = {
  kind: WyckoffKind;
  /** the bar the event was read on, and the case's barriers in price */
  idx: number;
  entry: number;
  stop: number;
  target: number;
  decided: boolean;
  /** null when both barriers were touched on the same bar */
  targetFirst: boolean | null;
  bars: number;
  /** the share chance alone gives the target, from the two distances */
  expected: number;
  stopDist: number;
  targetDist: number;
};

/**
 * How an event's case resolved: whichever barrier the tape reached first, within
 * the decision window. A case where both were touched in the same bar is left
 * out, exactly as the script does.
 */
export function resolveWyckoffCase(bars: Bar[], event: WyckoffEvent): WyckoffCase {
  const r = event.range;
  const bar = bars[event.idx];
  const entry = bar.c;
  let stop = 0;
  let target = 0;
  let stopHit = (_b: Bar) => false;
  let targetHit = (_b: Bar) => false;
  if (event.kind === "spring") {
    stop = bar.l;
    target = r.high;
    stopHit = (b) => b.l < stop;
    targetHit = (b) => b.h >= target;
  } else if (event.kind === "upthrust") {
    stop = bar.h;
    target = r.low;
    stopHit = (b) => b.h > stop;
    targetHit = (b) => b.l <= target;
  } else if (event.kind === "sos") {
    stop = (r.low + r.high) / 2;
    target = r.high + r.height;
    stopHit = (b) => b.l <= stop;
    targetHit = (b) => b.h >= target;
  } else {
    stop = (r.low + r.high) / 2;
    target = r.low - r.height;
    stopHit = (b) => b.h >= stop;
    targetHit = (b) => b.l <= target;
  }
  const stopDist = Math.abs(entry - stop);
  const targetDist = Math.abs(target - entry);
  const total = stopDist + targetDist;
  const expected = total > 0 ? stopDist / total : 0;
  const base = { kind: event.kind, idx: event.idx, entry, stop, target, expected, stopDist, targetDist };
  for (let j = event.idx + 1; j < Math.min(bars.length, event.idx + 1 + WYCKOFF.decide_bars); j += 1) {
    const s = stopHit(bars[j]);
    const t = targetHit(bars[j]);
    if (s && t) return { ...base, decided: false, targetFirst: null, bars: j - event.idx };
    if (t) return { ...base, decided: true, targetFirst: true, bars: j - event.idx };
    if (s) return { ...base, decided: true, targetFirst: false, bars: j - event.idx };
  }
  return { ...base, decided: false, targetFirst: null, bars: WYCKOFF.decide_bars };
}

/** The share of decided cases that reached the target first, or null below 20. */
export function reachedShare(cases: WyckoffCase[]): { n: number; share: number; expected: number } | null {
  const decided = cases.filter((c) => c.decided && c.targetFirst != null);
  if (decided.length < WYCKOFF.min_cases) return null;
  const first = decided.filter((c) => c.targetFirst === true).length;
  return {
    n: decided.length,
    share: first / decided.length,
    expected: decided.reduce((a, c) => a + c.expected, 0) / decided.length,
  };
}
