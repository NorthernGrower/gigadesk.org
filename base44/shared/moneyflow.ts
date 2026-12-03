// Money-flow timing, after the published ideas in TradingView's Money Flow
// Slope (ChSlope) script: gap-aware accumulation/distribution, a Chaikin
// oscillator, and the oscillator's own CHANGE — how fast flow is accelerating
// or decelerating — rather than only where it sits. Every read is causal: a
// bar's values come from that bar and the ones before it, so the same module
// serves a live score and the study that measures it.

/** True range, measured from the previous close when there is one. */
function trueRange(bar: any, prevClose: number) {
  return Math.max(
    Number(bar.h) - Number(bar.l),
    Math.abs(Number(bar.h) - prevClose),
    Math.abs(Number(bar.l) - prevClose),
  );
}

/**
 * Accumulation/distribution with the gap counted: the close location is taken
 * inside the TRUE range (previous close included) rather than the bar's own
 * high and low, so a gap down that closes near the bar's high still reads as
 * net distribution. The close location value is bounded at +/-1 — the strongest
 * pressure a bar can express is closing on the extreme of its true range — and
 * a bar with no range or no volume contributes nothing rather than a guess.
 */
export function adlSeries(candles: any[]): number[] {
  if (!Array.isArray(candles) || !candles.length) return [];
  const out: number[] = new Array(candles.length).fill(0);
  let adl = 0;
  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];
    const prevClose = i > 0 ? Number(candles[i - 1].c) : Number(bar.o);
    const tr = trueRange(bar, prevClose);
    const clv = tr > 0 ? (2 * Number(bar.c) - Number(bar.h) - Number(bar.l)) / tr : 0;
    adl += clv * (Number(bar.v) || 0);
    out[i] = adl;
  }
  return out;
}

export function emaSeries(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export const PROFILES: Record<string, { fast: number; slow: number; smooth: number }> = {
  fast: { fast: 3, slow: 8, smooth: 2 },
  balanced: { fast: 3, slow: 10, smooth: 3 },
  calm: { fast: 5, slow: 20, smooth: 5 },
};

/** The profile a timeframe asks for: calm on 4h and above, fast under 5m. */
export function profileFor(timeframe: string) {
  if (["1m", "3m", "5m"].includes(timeframe)) return PROFILES.fast;
  if (["4h", "12h", "1d", "1w", "1M"].includes(timeframe)) return PROFILES.calm;
  return PROFILES.balanced;
}

/** Chaikin oscillator: the fast EMA of the money line less the slow one. */
export function chaikinSeries(candles: any[], timeframe = "1h"): (number | null)[] {
  const adl = adlSeries(candles);
  const { fast, slow } = profileFor(timeframe);
  const f = emaSeries(adl, fast);
  const s = emaSeries(adl, slow);
  return adl.map((_, i) => (f[i] == null || s[i] == null ? null : (f[i] as number) - (s[i] as number)));
}

/**
 * The oscillator's change over `smooth` bars: the money-flow "speed". A plain
 * bar-to-bar difference is one tick of noise; the script's own profiles use
 * 2-5 bars, and the same number serves here.
 */
export function slopeSeries(chaikin: (number | null)[], smooth = 3): (number | null)[] {
  return chaikin.map((v, i) => {
    const back = i - smooth >= 0 ? chaikin[i - smooth] : null;
    return v == null || back == null ? null : v - back;
  });
}

/**
 * RMS scale in the oscillator's own units: a "deep enough wave" needs a
 * different money-flow amount on every coin and timeframe, so depth is measured
 * against the last `lookback` bars of that coin's own oscillator. One RMS unit
 * is a typical move on that series. Without a full window there is no scale,
 * and the read says so rather than guessing one.
 */
export function rmsScale(chaikin: (number | null)[], i: number, lookback = 100): number | null {
  const start = Math.max(0, i - lookback + 1);
  const vals: number[] = [];
  for (let j = start; j <= i; j++) if (Number.isFinite(chaikin[j] as number)) vals.push(Number(chaikin[j]));
  if (vals.length < lookback) return null;
  const rms = Math.sqrt(vals.reduce((a, b) => a + b * b, 0) / vals.length);
  return rms > 0 ? rms : null;
}

/**
 * The three things the script adds over a plain flow reading:
 *  - the signal is a TROUGH in the oscillator (its change turning up), not a
 *    zero-line cross of the oscillator itself;
 *  - the oscillator must still be on the opposite side of zero, so a small
 *    swing inside an established inflow is not called a turn;
 *  - the wave that trough closes must have travelled at least `minDepth` RMS,
 *    measured on that coin's own flow.
 *
 * The reversal tone is reported separately: flow has turned up while its own
 * change is still negative — the earliest sign money has come back.
 */
/**
 * The per-bar read on precomputed series — what the live reader and the two
 * studies share, so a study can never measure a rule the desk does not run.
 */
export function readAt(
  cho: (number | null)[],
  slope: (number | null)[],
  i: number,
  minDepth = 0.7,
) {
  const empty = {
    signal: "none",
    phase: "unknown",
    reversal: null,
    depth_rms: null,
    chaikin: null,
    slope: null,
    trough: false,
  };
  if (i < 1) return empty;
  const cur = Number(cho[i]);
  const one = Number(cho[i - 1]);
  const s0 = slope[i];
  const s1 = slope[i - 1];
  if (!Number.isFinite(cur) || !Number.isFinite(one) || s0 == null || s1 == null) return empty;

  const scale = rmsScale(cho, i);
  const trough = s1 <= 0 && s0 > 0;
  const peak = s1 >= 0 && s0 < 0;
  // the wave this trough closes is the negative side that came before it
  let depth = 0;
  for (let j = i - 1; j >= 0 && Number.isFinite(cho[j] as number); j--) {
    const v = Number(cho[j]);
    if (v > 0) break;
    depth = Math.max(depth, -v);
  }
  const depthRms = scale ? depth / scale : null;
  const floor = Number(minDepth) || 0;

  const opposed = cur < 0; // money had really left, per the script's filter
  const qualifies = trough && opposed && depthRms != null && depthRms >= floor;

  return {
    signal: qualifies ? "buy" : peak && cur > 0 && depthRms != null && depthRms >= floor ? "sell" : "none",
    phase:
      s0 > 0
        ? cur > 0
          ? "inflow_accelerating"
          : "outflow_decelerating"
        : cur > 0
          ? "inflow_decelerating"
          : "outflow_accelerating",
    // flow turned the way of the trade before its own change did
    reversal: cur > 0 && cur > one && s0 < 0 ? "up" : cur < 0 && cur < one && s0 > 0 ? "down" : null,
    depth_rms: depthRms == null ? null : Math.round(depthRms * 1000) / 1000,
    chaikin: cur,
    slope: s0,
    trough,
  };
}

/**
 * The three things the script adds over a plain flow reading:
 *  - the signal is a TROUGH in the oscillator (its change turning up), not a
 *    zero-line cross of the oscillator itself;
 *  - the oscillator must still be on the opposite side of zero, so a small
 *    swing inside an established inflow is not called a turn;
 *  - the wave that trough closes must have travelled at least `minDepth` RMS,
 *    measured on that coin's own flow.
 *
 * The reversal tone is reported separately: flow has turned up while its own
 * change is still negative — the earliest sign money has come back.
 */
export function moneyFlowRead(
  candles: any[],
  timeframe = "1h",
  opts: { minDepth?: number } = {},
) {
  const cho = chaikinSeries(candles, timeframe);
  const slope = slopeSeries(cho, profileFor(timeframe).smooth);
  const n = Array.isArray(candles) ? candles.length : 0;
  return readAt(cho, slope, n - 1, Number(opts.minDepth ?? 0.7));
}

export type Divergence = { kind: "regular" | "hidden"; side: "bull" | "bear"; bars: number } | null;

/**
 * Divergence read on the flow oscillator's own pivots (a bar higher than the
 * `look` bars either side of it), with the script's two quality rules:
 *
 *  - zero-side: a bullish divergence is searched only from troughs below zero,
 *    which is what removes most of the noise on an oscillator like this;
 *  - line of sight: the oscillator must not cut through the line joining the
 *    two pivots, so a double bottom with a hump between them is not a divergence.
 *
 * Regular = price makes a lower low while flow makes a higher low (reversal).
 * Hidden = price makes a higher low while flow makes a lower low (continuation).
 * Both need `look` bars after the second pivot, so the read is only available
 * `look` bars after the turn — the delay any pivot read has.
 */
export function flowDivergence(
  candles: any[],
  timeframe = "1h",
  opts: { look?: number; maxBars?: number; tolerance?: number } = {},
): Divergence {
  const cho = chaikinSeries(candles, timeframe);
  const look = Math.max(1, Number(opts.look ?? 3));
  const maxBars = Math.max(2, Number(opts.maxBars ?? 60));
  const tol = Number(opts.tolerance ?? 0.1);
  const n = Math.min(Array.isArray(candles) ? candles.length : 0, cho.length);
  const last = n - 1 - look;
  if (last - look < 0) return null;
  const scale = rmsScale(cho, n - 1) || 0;

  // trough pivots (for bullish reads) and peak pivots (for bearish ones)
  const troughs: number[] = [];
  const peaks: number[] = [];
  for (let i = look; i <= last; i++) {
    if (!Number.isFinite(cho[i] as number)) continue;
    let isLow = true;
    let isHigh = true;
    for (let j = i - look; j <= i + look; j++) {
      if (j === i || !Number.isFinite(cho[j] as number)) continue;
      if (Number(cho[j]) < Number(cho[i])) isLow = false;
      if (Number(cho[j]) > Number(cho[i])) isHigh = false;
    }
    if (isLow) troughs.push(i);
    else if (isHigh) peaks.push(i);
  }
  const los = (a: number, b: number) => {
    const va = Number(cho[a]);
    const vb = Number(cho[b]);
    for (let j = a + 1; j < b; j++) {
      const line = va + ((vb - va) * (j - a)) / (b - a);
      if (Number(cho[j]) > line + tol * scale) return false;
    }
    return true;
  };
  const low = (i: number) => Number(candles[i].l);
  const high = (i: number) => Number(candles[i].h);

  for (let k = troughs.length - 1; k >= 1; k--) {
    const b = troughs[k];
    if (b > last) continue;
    for (let m = k - 1; m >= 0; m--) {
      const a = troughs[m];
      if (b - a > maxBars) break;
      if (Number(cho[a]) >= 0 || Number(cho[b]) >= 0) continue; // zero-side filter
      if (!los(a, b)) continue;
      if (low(b) < low(a) && Number(cho[b]) > Number(cho[a])) return { kind: "regular", side: "bull", bars: b - a };
      if (low(b) > low(a) && Number(cho[b]) < Number(cho[a])) return { kind: "hidden", side: "bull", bars: b - a };
    }
  }
  for (let k = peaks.length - 1; k >= 1; k--) {
    const b = peaks[k];
    if (b > last) continue;
    for (let m = k - 1; m >= 0; m--) {
      const a = peaks[m];
      if (b - a > maxBars) break;
      if (Number(cho[a]) <= 0 || Number(cho[b]) <= 0) continue;
      if (!los(a, b)) continue;
      if (high(b) > high(a) && Number(cho[b]) < Number(cho[a])) return { kind: "regular", side: "bear", bars: b - a };
      if (high(b) < high(a) && Number(cho[b]) > Number(cho[a])) return { kind: "hidden", side: "bear", bars: b - a };
    }
  }
  return null;
}
