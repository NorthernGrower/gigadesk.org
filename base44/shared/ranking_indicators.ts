// base44/shared/ranking_indicators.ts — the wide-pool indicator vote library.
//
// Lives in shared/ so the direction engine and the VPS replay harness rank and
// compose from ONE source of truth.
//
// Every indicator reduces a candle series to a per-bar signed vote in {-1, 0, +1},
// computed CAUSALLY: votes[i] may only read candles[0..i]. A vote of 0 means the
// indicator makes no directional claim at that bar, and the replay excludes it from
// that indicator's hit-rate. Event-style tools (candlestick patterns, crosses) vote
// only on the bar the event completes; state-style tools vote on every warm bar.
// Pure functions: no network, no storage, no keys.
//
// The `chassis:*` family are causal replicas of the six direction.ts votes, so the
// engine's own components are ranked by the same ruler as every newcomer.

export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number; }
export interface Indicator { name: string; family: string; votes: (candles: Candle[]) => Int8Array; }

const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---- shared series helpers (all causal) --------------------------------------

function smaSeries(vals: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(vals.length).fill(null);
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= p) sum -= vals[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

function emaSeries(vals: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(vals.length).fill(null);
  const k = 2 / (p + 1);
  let prev: number | null = null;
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    if (prev == null) {
      sum += vals[i];
      if (i >= p - 1) { prev = sum / p; out[i] = prev; }
      continue;
    }
    prev = vals[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function emaOfSparse(vals: (number | null)[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(vals.length).fill(null);
  const k = 2 / (p + 1);
  let prev: number | null = null;
  let count = 0;
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v == null) continue;
    if (prev == null) {
      sum += v; count++;
      if (count === p) { prev = sum / p; out[i] = prev; }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsiSeries(closes: number[], p = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const gain = Math.max(ch, 0), loss = Math.max(-ch, 0);
    if (i <= p) {
      avgGain += gain; avgLoss += loss;
      if (i === p) {
        avgGain /= p; avgLoss /= p;
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
      }
      continue;
    }
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function trAt(candles: Candle[], i: number): number {
  if (i === 0) return candles[0].h - candles[0].l;
  const pc = candles[i - 1].c;
  return Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - pc), Math.abs(candles[i].l - pc));
}

function atrWilder(candles: Candle[], p = 14): number[] {
  const out = new Array(candles.length).fill(NaN);
  let atr = 0;
  for (let i = 1; i < candles.length; i++) {
    if (i <= p) {
      atr += trAt(candles, i);
      if (i === p) { atr /= p; out[i] = atr; }
      continue;
    }
    atr = (atr * (p - 1) + trAt(candles, i)) / p;
    out[i] = atr;
  }
  return out;
}

function macdSeries(closes: number[]) {
  const e12 = emaSeries(closes, 12), e26 = emaSeries(closes, 26);
  const line: (number | null)[] = closes.map((_, i) =>
    e12[i] != null && e26[i] != null ? e12[i]! - e26[i]! : null);
  const signal = emaOfSparse(line, 9);
  const hist: (number | null)[] = line.map((v, i) =>
    v != null && signal[i] != null ? v - signal[i]! : null);
  return { line, signal, hist };
}

function adxSeries(candles: Candle[], p = 14) {
  const n = candles.length;
  const plusDi = new Array(n).fill(NaN), minusDi = new Array(n).fill(NaN), adx = new Array(n).fill(NaN);
  let trS = 0, pS = 0, mS = 0, dxS = 0, dxCount = 0;
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const dn = candles[i - 1].l - candles[i].l;
    const pDM = up > dn && up > 0 ? up : 0;
    const mDM = dn > up && dn > 0 ? dn : 0;
    const tr = trAt(candles, i);
    if (i <= p) { trS += tr; pS += pDM; mS += mDM; if (i < p) continue; }
    else { trS = trS - trS / p + tr; pS = pS - pS / p + pDM; mS = mS - mS / p + mDM; }
    if (trS <= 0) continue;
    const pdi = 100 * pS / trS, mdi = 100 * mS / trS;
    plusDi[i] = pdi; minusDi[i] = mdi;
    const dx = pdi + mdi > 0 ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0;
    if (i < 2 * p) { dxS += dx; dxCount++; if (i === 2 * p - 1) adx[i] = dxS / dxCount; continue; }
    adx[i] = (adx[i - 1] * (p - 1) + dx) / p;
  }
  return { plusDi, minusDi, adx };
}

function stochSeries(candles: Candle[], kP = 14, dP = 3) {
  const n = candles.length;
  const k = new Array(n).fill(NaN), d = new Array(n).fill(NaN);
  for (let i = kP - 1; i < n; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let w = i - kP + 1; w <= i; w++) { hi = Math.max(hi, candles[w].h); lo = Math.min(lo, candles[w].l); }
    k[i] = hi > lo ? 100 * (candles[i].c - lo) / (hi - lo) : 50;
  }
  for (let i = kP + dP - 2; i < n; i++) {
    let s = 0;
    for (let w = i - dP + 1; w <= i; w++) s += k[w];
    d[i] = s / dP;
  }
  return { k, d };
}

function obvSeries(candles: Candle[]): number[] {
  const out = new Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    out[i] = out[i - 1] + (candles[i].c > candles[i - 1].c ? candles[i].v : candles[i].c < candles[i - 1].c ? -candles[i].v : 0);
  }
  return out;
}

function mfiSeries(candles: Candle[], p = 14): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  let pos = 0, neg = 0;
  const tp = candles.map((c) => (c.h + c.l + c.c) / 3);
  const flows: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const mf = tp[i] * candles[i].v;
    const flow = tp[i] > tp[i - 1] ? { pos: mf, neg: 0 } : { pos: 0, neg: mf };
    flows.push(flow);
    pos += flow.pos; neg += flow.neg;
    if (flows.length > p) { const old = flows.shift()!; pos -= old.pos; neg -= old.neg; }
    if (flows.length === p) out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return out;
}

function bollingerSeries(closes: number[], p = 20, mult = 2) {
  const n = closes.length;
  const mid = new Array(n).fill(NaN), upper = new Array(n).fill(NaN), lower = new Array(n).fill(NaN);
  for (let i = p - 1; i < n; i++) {
    let s = 0;
    for (let w = i - p + 1; w <= i; w++) s += closes[w];
    const m = s / p;
    let v = 0;
    for (let w = i - p + 1; w <= i; w++) v += (closes[w] - m) ** 2;
    const sd = Math.sqrt(v / p);
    mid[i] = m; upper[i] = m + mult * sd; lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

// ---- stochRSI: RSI normalised to its own recent range -------------------------
// The scanner's stoch vote stochastics PRICE, which goes silent on a coin that
// grinds in a narrow band. This stochastics the RSI, so it still reads the turns
// of a quiet coin's momentum. %K smoothed 3, the classic reading.
function stochRsiSeries(candles: Candle[], rsiP = 14, stochP = 14, smooth = 3): (number | null)[] {
  const n = candles.length;
  const r = rsiSeries(candles.map((c) => c.c), rsiP);
  const raw: (number | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (r[i] == null) continue;
    let lo = Infinity, hi = -Infinity, seen = 0;
    for (let w = Math.max(0, i - stochP + 1); w <= i; w++) {
      const v = r[w];
      if (v == null) continue;
      seen++;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (seen < stochP) continue;
    raw[i] = hi > lo ? ((r[i]! - lo) / (hi - lo)) * 100 : 50;
  }
  const out: (number | null)[] = new Array(n).fill(null);
  for (let i = smooth - 1; i < n; i++) {
    let s = 0, c = 0;
    for (let w = i - smooth + 1; w <= i; w++) { if (raw[w] != null) { s += raw[w]!; c++; } }
    if (c === smooth) out[i] = s / smooth;
  }
  return out;
}

// ---- rolling VWAP on the typical price (h+l+c)/3 ------------------------------
// The desk's score already nudges on this by hand, but it was never a pool vote,
// so the replay has never measured whether it predicts anything.
function vwapSeries(candles: Candle[], period = 20): number[] {
  const n = candles.length;
  const out = new Array(n).fill(NaN);
  for (let i = period - 1; i < n; i++) {
    let pv = 0, vv = 0;
    for (let w = i - period + 1; w <= i; w++) {
      const tp = (candles[w].h + candles[w].l + candles[w].c) / 3;
      const v = candles[w].v || 0;
      pv += tp * v;
      vv += v;
    }
    out[i] = vv > 0 ? pv / vv : NaN;
  }
  return out;
}

// ---- Ichimoku spans, displaced the 26 bars the cloud is drawn ahead -----------
// The cloud that acts on bar i was computed from bars up to i-26, so it is a
// pre-committed level rather than a line chasing price. Causal by construction.
function ichimokuAt(candles: Candle[], i: number) {
  const shift = 26, spanBPeriod = 52;
  if (i < shift + spanBPeriod) return null;
  const at = i - shift;
  const tenkan = (highestHigh(candles, at, 9) + lowestLow(candles, at, 9)) / 2;
  const kijun = (highestHigh(candles, at, 26) + lowestLow(candles, at, 26)) / 2;
  return {
    spanA: (tenkan + kijun) / 2,
    spanB: (highestHigh(candles, at, spanBPeriod) + lowestLow(candles, at, spanBPeriod)) / 2,
  };
}

// ---- talipp review: helpers for the six indicators our pool lacked --------------
// Choppiness: sum of single-bar true range over the period divided by the period's
// high-low span, on a log scale. 100 is pure chop, 0 is a straight line.
function chopSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const out = new Array(n).fill(NaN);
  for (let i = period - 1; i < n; i++) {
    let trs = 0, hi = -Infinity, lo = Infinity;
    for (let w = i - period + 1; w <= i; w++) {
      trs += trAt(candles, w);
      if (candles[w].h > hi) hi = candles[w].h;
      if (candles[w].l < lo) lo = candles[w].l;
    }
    const span = hi - lo;
    out[i] = span > 0 && trs > 0 ? (100 * Math.log10(trs / span)) / Math.log10(period) : NaN;
  }
  return out;
}

// Awesome Oscillator: SMA(5) of the median price minus SMA(34), both on (h+l)/2.
function aoSeries(candles: Candle[], fast = 5, slow = 34): (number | null)[] {
  const med = candles.map((c) => (c.h + c.l) / 2);
  const f = smaSeries(med, fast), sl = smaSeries(med, slow);
  return med.map((_, i) => (f[i] != null && sl[i] != null ? f[i]! - sl[i]! : null));
}

// True Strength Index: double-smoothed momentum, normalised by its own absolute.
function tsiSeries(candles: Candle[], slow = 25, fast = 13): (number | null)[] {
  const closes = candles.map((c) => c.c);
  const delta: (number | null)[] = closes.map((c, i) => (i === 0 ? null : c - closes[i - 1]));
  const absDelta: (number | null)[] = delta.map((d) => (d == null ? null : Math.abs(d)));
  const slowS = emaOfSparse(delta, slow), fastS = emaOfSparse(slowS, fast);
  const slowA = emaOfSparse(absDelta, slow), fastA = emaOfSparse(slowA, fast);
  return closes.map((_, i) =>
    fastS[i] != null && fastA[i] != null && fastA[i] !== 0 ? (100 * fastS[i]!) / fastA[i]! : null,
  );
}

// Vortex: directional movement out of a range, both legs over the same true range.
function vortexSeries(candles: Candle[], period = 14) {
  const n = candles.length;
  const plus = new Array(n).fill(NaN), minus = new Array(n).fill(NaN);
  for (let i = period; i < n; i++) {
    let pv = 0, mv = 0, trs = 0;
    for (let w = i - period + 1; w <= i; w++) {
      pv += Math.abs(candles[w].h - candles[w - 1].l);
      mv += Math.abs(candles[w].l - candles[w - 1].h);
      trs += trAt(candles, w);
    }
    if (trs > 0) { plus[i] = pv / trs; minus[i] = mv / trs; }
  }
  return { plus, minus };
}

// Know Sure Thing: four smoothed rates of change, weighted by their own length.
function kstSeries(candles: Candle[], periods = [10, 15, 20, 30], smaPeriods = [10, 10, 10, 15]): (number | null)[] {
  const closes = candles.map((c) => c.c);
  const smoothed = periods.map((p, k) => {
    const roc: (number | null)[] = closes.map((c, i) => (i >= p && closes[i - p] !== 0 ? c / closes[i - p] - 1 : null));
    return smaSeries(roc.map((v) => v ?? 0), smaPeriods[k]).map((v, i) => (roc[i] == null ? null : v));
  });
  return closes.map((_, i) => {
    let total = 0;
    for (let k = 0; k < smoothed.length; k++) {
      const v = smoothed[k][i];
      if (v == null) return null;
      total += (k + 1) * v;
    }
    return total * 100;
  });
}

// Force Index: price change weighted by the volume that produced it, smoothed.
function forceIndexSeries(candles: Candle[], period = 13): (number | null)[] {
  const raw = candles.map((c, i) =>
    i === 0 ? null : (c.c - candles[i - 1].c) * (c.v || 0),
  );
  return emaOfSparse(raw, period);
}

// ---- review batch: helpers for the eight borrowed indicators ----------------
// Fisher Transform: Ehlers' IIR of a range-normalised median price, seeded at
// zero, defined once the period-bar window fills.
function fisherSeries(candles: Candle[], period = 9): number[] {
  const n = candles.length;
  const price = candles.map((c) => (c.h + c.l) / 2);
  const out: number[] = new Array(n).fill(NaN);
  let value = 0, fisher = 0;
  for (let i = period - 1; i < n; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let w = i - period + 1; w <= i; w++) {
      if (price[w] > hi) hi = price[w];
      if (price[w] < lo) lo = price[w];
    }
    const rng = hi - lo;
    const ratio = rng <= 0 ? 0.5 : (price[i] - lo) / rng;
    value = 0.33 * (2 * (ratio - 0.5)) + 0.67 * value;
    if (value > 0.999) value = 0.999;
    else if (value < -0.999) value = -0.999;
    fisher = 0.5 * Math.log((1 + value) / (1 - value)) + 0.5 * fisher;
    out[i] = fisher;
  }
  return out;
}

// Chande Momentum Oscillator: 100 * (sum up - sum down) / (sum up + sum down).
function cmoSeries(closes: number[], p = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = p; i < closes.length; i++) {
    let up = 0, dn = 0;
    for (let w = i - p + 1; w <= i; w++) {
      const d = closes[w] - closes[w - 1];
      if (d > 0) up += d;
      else dn -= d;
    }
    if (up + dn > 0) out[i] = (100 * (up - dn)) / (up + dn);
  }
  return out;
}

// Chaikin Money Flow: money-flow volume over the period, divided by its volume.
function cmfSeries(candles: Candle[], p = 20): number[] {
  const out: number[] = new Array(candles.length).fill(NaN);
  for (let i = p - 1; i < candles.length; i++) {
    let mfv = 0, vol = 0;
    for (let w = i - p + 1; w <= i; w++) {
      const c = candles[w];
      const rng = c.h - c.l;
      const mult = rng > 0 ? ((c.c - c.l) - (c.h - c.c)) / rng : 0;
      mfv += mult * (c.v || 0);
      vol += c.v || 0;
    }
    if (vol > 0) out[i] = mfv / vol;
  }
  return out;
}

/** Linearly weighted moving average over a sparse series (weights 1..p, newest heaviest). */
function wmaOfSparse(vals: (number | null)[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(vals.length).fill(null);
  for (let i = p - 1; i < vals.length; i++) {
    let s = 0, ws = 0, ok = true;
    for (let k = 0; k < p; k++) {
      const v = vals[i - p + 1 + k];
      if (v == null || !Number.isFinite(v)) { ok = false; break; }
      s += v * (k + 1);
      ws += k + 1;
    }
    if (ok) out[i] = s / ws;
  }
  return out;
}

/** Simple moving average over a sparse series; null until p valid values land in the window. */
function smaOfSparse(vals: (number | null)[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(vals.length).fill(null);
  for (let i = p - 1; i < vals.length; i++) {
    let s = 0, c = 0;
    for (let k = 0; k < p; k++) {
      const v = vals[i - p + 1 + k];
      if (v == null) continue;
      s += v;
      c++;
    }
    if (c === p) out[i] = s / p;
  }
  return out;
}

// Coppock Curve: WMA(10) of ROC(14) + ROC(11), both in percent.
function coppockSeries(closes: number[], longP = 14, shortP = 11, wmaP = 10): (number | null)[] {
  const sum: (number | null)[] = closes.map((c, i) =>
    i >= longP && closes[i - longP] !== 0 && i >= shortP && closes[i - shortP] !== 0
      ? 100 * (c / closes[i - longP] - 1) + 100 * (c / closes[i - shortP] - 1)
      : null);
  return wmaOfSparse(sum, wmaP);
}

/** Simple rolling-mean RSI (Connors' convention: flat window 50, no loss 100). */
function rsiSimpleSeries(values: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  for (let i = p; i < values.length; i++) {
    let g = 0, l = 0;
    let ok = true;
    for (let w = i - p + 1; w <= i; w++) {
      const d = values[w] - values[w - 1];
      if (!Number.isFinite(d)) { ok = false; break; }
      if (d > 0) g += d;
      else l -= d;
    }
    if (!ok) continue;
    g /= p;
    l /= p;
    out[i] = g === 0 && l === 0 ? 50 : l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

// Connors RSI: RSI(3) of price, RSI(2) of the signed close streak, and the
// percent rank of the 1-bar return among the prior 100, averaged.
function connorsRsiSeries(closes: number[], rsiP = 3, streakP = 2, rankP = 100, minRank = 20): (number | null)[] {
  const n = closes.length;
  const rsiPrice = rsiSimpleSeries(closes, rsiP);
  const streak: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) streak[i] = streak[i - 1] > 0 ? streak[i - 1] + 1 : 1;
    else if (d < 0) streak[i] = streak[i - 1] < 0 ? streak[i - 1] - 1 : -1;
    else streak[i] = 0;
  }
  const rsiStreak = rsiSimpleSeries(streak, streakP);
  const rets: number[] = closes.map((c, i) => (i === 0 ? NaN : c / closes[i - 1] - 1));
  const out: (number | null)[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    if (rsiPrice[i] == null || rsiStreak[i] == null) continue;
    const avail = i - 1;
    if (avail < minRank) continue;
    const eff = Math.min(rankP, avail);
    let less = 0;
    for (let w = i - eff; w < i; w++) if (rets[w] < rets[i]) less++;
    const pr = (100 * less) / eff;
    out[i] = (rsiPrice[i]! + rsiStreak[i]! + pr) / 3;
  }
  return out;
}

/** One stochastic pass of a series over `cycle` bars, then recursive smoothing. */
function stochSmoothSparse(src: (number | null)[], cycle: number, smooth: number): (number | null)[] {
  const n = src.length;
  const out: (number | null)[] = new Array(n).fill(null);
  let prevFrac: number | null = null;
  let prevOut: number | null = null;
  for (let i = cycle - 1; i < n; i++) {
    let hi = -Infinity, lo = Infinity, ok = true;
    for (let w = i - cycle + 1; w <= i; w++) {
      const v = src[w];
      if (v == null || !Number.isFinite(v)) { ok = false; break; }
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }
    if (!ok) continue;
    const rng = hi - lo;
    const frac = rng > 0 ? ((src[i]! - lo) / rng) * 100 : prevFrac != null ? prevFrac : 50;
    prevFrac = frac;
    const cur = prevOut == null ? frac : prevOut + smooth * (frac - prevOut);
    out[i] = cur;
    prevOut = cur;
  }
  return out;
}

// Schaff Trend Cycle: MACD(23, 50) run through two smoothed stochastics of 10.
function stcSeries(closes: number[], fast = 23, slow = 50, cycle = 10, smooth = 0.5): (number | null)[] {
  const ef = emaSeries(closes, fast);
  const es = emaSeries(closes, slow);
  const macd: (number | null)[] = closes.map((_, i) =>
    ef[i] != null && es[i] != null ? ef[i]! - es[i]! : null);
  return stochSmoothSparse(stochSmoothSparse(macd, cycle, smooth), cycle, smooth);
}

// WaveTrend (LazyBear): WT1 is an EMA of the EMA-standardised hlc3 stretch,
// WT2 its 4-bar average.
function waveTrendSeries(candles: Candle[], n1 = 10, n2 = 21, sig = 4) {
  const ap = candles.map((c) => (c.h + c.l + c.c) / 3);
  const esa = emaSeries(ap, n1);
  const dev: (number | null)[] = ap.map((v, i) => (esa[i] != null ? Math.abs(v - esa[i]!) : null));
  const d = emaOfSparse(dev, n1);
  const ci: (number | null)[] = ap.map((v, i) =>
    esa[i] == null || d[i] == null ? null : d[i]! === 0 ? 0 : (v - esa[i]!) / (0.015 * d[i]!));
  const wt1 = emaOfSparse(ci, n2);
  const wt2 = smaOfSparse(wt1, sig);
  return { wt1, wt2 };
}

function highestHigh(candles: Candle[], i: number, p: number) {
  let hi = -Infinity;
  for (let w = Math.max(0, i - p + 1); w <= i; w++) hi = Math.max(hi, candles[w].h);
  return hi;
}
function lowestLow(candles: Candle[], i: number, p: number) {
  let lo = Infinity;
  for (let w = Math.max(0, i - p + 1); w <= i; w++) lo = Math.min(lo, candles[w].l);
  return lo;
}

/** Swing pivots confirmed k bars later: at bar i only pivots with p <= i-k are known. */
function pivotState(candles: Candle[], k = 2) {
  const n = candles.length;
  const ph1 = new Float64Array(n).fill(NaN), ph2 = new Float64Array(n).fill(NaN);
  const pl1 = new Float64Array(n).fill(NaN), pl2 = new Float64Array(n).fill(NaN);
  const highs: number[] = [], lows: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = i - k;
    if (p >= k) {
      let isHigh = true, isLow = true;
      for (let w = p - k; w <= p + k; w++) {
        if (w === p) continue;
        if (candles[w].h > candles[p].h) isHigh = false;
        if (candles[w].l < candles[p].l) isLow = false;
      }
      if (isHigh) highs.push(candles[p].h);
      if (isLow) lows.push(candles[p].l);
    }
    if (i >= k) {
      ph1[i] = highs.length ? highs[highs.length - 1] : NaN;
      ph2[i] = highs.length > 1 ? highs[highs.length - 2] : NaN;
      pl1[i] = lows.length ? lows[lows.length - 1] : NaN;
      pl2[i] = lows.length > 1 ? lows[lows.length - 2] : NaN;
    }
  }
  return { ph1, ph2, pl1, pl2 };
}

// ---- TradingView batch: helpers for the eight votes borrowed off the scripts ----
// Read from tradingview.com/scripts/technicalanalysis (2026-12-19): SMI Sniper
// Pro, Price Acceptance vs Rejection / Dynamic Profile Key Levels, EQH/EQL
// Liquidity Zones, QRB, Session Breakout Context, Edo Chart Patterns, Trend
// Continuations and the Smart Money fair-value gap. Computed causally from the
// same OHLCV tape; none is wired into the desk.

// SMI (Stochastic Momentum Index): the smoothed distance of the close from the
// range's midpoint over half the smoothed range — the stochastic with a memory,
// so a quiet coin's turn still registers where %K goes silent.
function smiSeries(candles: Candle[], p = 14, smooth = 3): (number | null)[] {
  const n = candles.length;
  const d: (number | null)[] = new Array(n).fill(null);
  const r: (number | null)[] = new Array(n).fill(null);
  for (let i = p - 1; i < n; i++) {
    const hi = highestHigh(candles, i, p), lo = lowestLow(candles, i, p);
    d[i] = candles[i].c - (hi + lo) / 2;
    r[i] = hi - lo;
  }
  const ed = emaOfSparse(d, smooth), er = emaOfSparse(r, smooth);
  return d.map((_, i) =>
    ed[i] != null && er[i] != null && er[i]! > 0 ? (100 * ed[i]!) / (0.5 * er[i]!) : null
  );
}

// Rolling volume profile: the point of control and the 70% value area of the
// last `window` bars, each bar's volume placed at its typical price.
function valueAreaAt(candles: Candle[], i: number, window = 100, buckets = 24) {
  if (i < window - 1) return null;
  const lo = lowestLow(candles, i, window), hi = highestHigh(candles, i, window);
  if (!(hi > lo)) return null;
  const vol = new Float64Array(buckets);
  let total = 0;
  for (let w = i - window + 1; w <= i; w++) {
    const tp = (candles[w].h + candles[w].l + candles[w].c) / 3;
    const b = Math.min(buckets - 1, Math.max(0, Math.floor(((tp - lo) / (hi - lo)) * buckets)));
    vol[b] += candles[w].v || 0;
    total += candles[w].v || 0;
  }
  if (!(total > 0)) return null;
  let poc = 0;
  for (let b = 1; b < buckets; b++) if (vol[b] > vol[poc]) poc = b;
  // the value area grows from the point of control, taking the heavier
  // neighbouring bucket first, until it covers 70% of the window's volume
  let acc = vol[poc], top = poc, bot = poc;
  while (acc < 0.7 * total && (top < buckets - 1 || bot > 0)) {
    const up = top < buckets - 1 ? vol[top + 1] : -1;
    const dn = bot > 0 ? vol[bot - 1] : -1;
    if (up >= 0 && up >= dn) { top++; acc += up; }
    else if (dn >= 0) { bot--; acc += dn; }
    else break;
  }
  const step = (hi - lo) / buckets;
  return { vah: lo + (top + 1) * step, val: lo + bot * step, poc: lo + (poc + 0.5) * step };
}

/** Whether bare p is a swing high or low, a fractal confirmed k bars later. */
function pivotAt(candles: Candle[], p: number, k = 2) {
  if (p < k || p + k >= candles.length) return { high: false, low: false };
  let high = true, low = true;
  for (let w = p - k; w <= p + k; w++) {
    if (w === p) continue;
    if (candles[w].h > candles[p].h) high = false;
    if (candles[w].l < candles[p].l) low = false;
  }
  return { high, low };
}

/** The calendar quarter of a timestamp, one integer per quarter (UTC). */
function quarterOf(t: number) {
  const d = new Date(t);
  return d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3);
}

// ---- TradingView batch 3: helpers for the four votes off page 3 ----
// Nadaraya-Watson: a Gaussian-kernel weighted mean of the closes over `look`
// bars with bandwidth `h` — a smoother that follows the tape's own density
// rather than a fixed exponential memory.
function nwSeries(closes: number[], look = 50, h = 25): (number | null)[] {
  const n = closes.length;
  const out: (number | null)[] = new Array(n).fill(null);
  const w: number[] = [];
  for (let k = 0; k < look; k++) w.push(Math.exp(-0.5 * (k / h) * (k / h)));
  for (let i = look - 1; i < n; i++) {
    let num = 0, den = 0;
    for (let k = 0; k < look; k++) { num += w[k] * closes[i - k]; den += w[k]; }
    if (den > 0) out[i] = num / den;
  }
  return out;
}

// The volume-weighted median of the typical price over `window` bars: walk the
// bars sorted by price, volume accumulating, to the bar that crosses half the
// window's volume — the level where most of the trading actually happened.
function vwMedianAt(candles: Candle[], i: number, window = 50): number | null {
  if (i < window - 1) return null;
  const pts: { p: number; v: number }[] = [];
  let total = 0;
  for (let w = i - window + 1; w <= i; w++) {
    const v = Number(candles[w].v) || 0;
    if (!(v > 0)) continue;
    pts.push({ p: (candles[w].h + candles[w].l + candles[w].c) / 3, v });
    total += v;
  }
  if (!(total > 0)) return null;
  pts.sort((a, b) => a.p - b.p);
  let acc = 0;
  for (const x of pts) {
    acc += x.v;
    if (acc >= total * 0.5) return x.p;
  }
  return pts[pts.length - 1].p;
}

// ---- TradingView batch 4: one helper for the four votes off page 4 ----

// Shannon entropy of the last `window` bars' return signs, as a share of the
// maximum: 0 when every bar went one way, 1 on an even mix — a structured tape
// against a chaotic one.
function signEntropyAt(candles: Candle[], i: number, window = 50): number | null {
  if (i < window) return null;
  let up = 0;
  for (let w = i - window + 1; w <= i; w++) if (candles[w].c > candles[w - 1].c) up++;
  const p = up / window;
  if (p <= 0 || p >= 1) return 0;
  return -(p * Math.log(p) + (1 - p) * Math.log(1 - p)) / Math.LN2;
}

// ---- candlestick shapes -------------------------------------------------------

interface Shape { range: number; body: number; bodyFrac: number; upperFrac: number; lowerFrac: number; bullish: boolean; }
function shape(c: Candle): Shape | null {
  const range = c.h - c.l;
  if (range <= 0) return null;
  const body = Math.abs(c.c - c.o);
  return {
    range, body, bodyFrac: body / range,
    upperFrac: (c.h - Math.max(c.o, c.c)) / range,
    lowerFrac: (Math.min(c.o, c.c) - c.l) / range,
    bullish: c.c > c.o,
  };
}

/**
 * Whether `b`'s real body covers `a`'s — the engulfing test, read from the
 * candles themselves because `shape()` carries no open or close. Comparing
 * shape fields for the prices silently compared `undefined` and made every
 * engulfing vote fire zero times.
 */
function bodyEngulfs(a: Candle, b: Candle): boolean {
  return Math.min(b.o, b.c) <= Math.min(a.o, a.c) && Math.max(b.o, b.c) >= Math.max(a.o, a.c);
}

// ---- the library --------------------------------------------------------------

export const INDICATORS: Indicator[] = [
  // ---- trend (state votes) ----
  { name: "ema_stack_9_21_50", family: "trend", votes: (cs) => {
    const closes = cs.map((c) => c.c);
    const e9 = emaSeries(closes, 9), e21 = emaSeries(closes, 21), e50 = emaSeries(closes, 50);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (e9[i] == null || e21[i] == null || e50[i] == null) continue;
      out[i] = sgn(sgn(e9[i]! - e21[i]!) + sgn(e21[i]! - e50[i]!));
    }
    return out;
  }},
  { name: "ema50_above_200", family: "trend", votes: (cs) => {
    const e50 = emaSeries(cs.map((c) => c.c), 50), e200 = emaSeries(cs.map((c) => c.c), 200);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (e50[i] == null || e200[i] == null) continue;
      out[i] = sgn(e50[i]! - e200[i]!);
    }
    return out;
  }},
  { name: "price_vs_sma200", family: "trend", votes: (cs) => {
    const s = smaSeries(cs.map((c) => c.c), 200);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) { if (s[i] == null) continue; out[i] = sgn(cs[i].c - s[i]!); }
    return out;
  }},
  { name: "sma50_slope_3", family: "trend", votes: (cs) => {
    const s = smaSeries(cs.map((c) => c.c), 50);
    const out = new Int8Array(cs.length);
    for (let i = 3; i < cs.length; i++) { if (s[i] == null || s[i - 3] == null) continue; out[i] = sgn(s[i]! - s[i - 3]!); }
    return out;
  }},
  { name: "macd_line_vs_signal", family: "trend", votes: (cs) => {
    const { line, signal } = macdSeries(cs.map((c) => c.c));
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (line[i] == null || signal[i] == null) continue;
      out[i] = sgn(line[i]! - signal[i]!);
    }
    return out;
  }},
  { name: "macd_hist_sign", family: "trend", votes: (cs) => {
    const { hist } = macdSeries(cs.map((c) => c.c));
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) { if (hist[i] == null) continue; out[i] = sgn(hist[i]!); }
    return out;
  }},
  { name: "macd_cross_event", family: "trend", votes: (cs) => {
    const { hist } = macdSeries(cs.map((c) => c.c));
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      if (hist[i] == null || hist[i - 1] == null) continue;
      if (hist[i - 1]! <= 0 && hist[i]! > 0) out[i] = 1;
      else if (hist[i - 1]! >= 0 && hist[i]! < 0) out[i] = -1;
    }
    return out;
  }},
  { name: "dpo_20", family: "trend", votes: (cs) => {
    const s = smaSeries(cs.map((c) => c.c), 20);
    const out = new Int8Array(cs.length);
    for (let i = 11; i < cs.length; i++) { if (s[i - 11] == null) continue; out[i] = sgn(cs[i].c - s[i - 11]!); }
    return out;
  }},
  { name: "supertrend_10_3", family: "trend", votes: (cs) => {
    const atr = atrWilder(cs, 10);
    const out = new Int8Array(cs.length);
    let dir = 0, finalUpper = NaN, finalLower = NaN;
    for (let i = 0; i < cs.length; i++) {
      if (Number.isNaN(atr[i])) continue;
      const hl2 = (cs[i].h + cs[i].l) / 2;
      let bu = hl2 + 3 * atr[i], bl = hl2 - 3 * atr[i];
      if (!Number.isNaN(finalUpper)) {
        bu = cs[i - 1].c > finalUpper ? bu : Math.min(bu, finalUpper);
        bl = cs[i - 1].c < finalLower ? bl : Math.max(bl, finalLower);
      }
      if (dir === 0) { dir = cs[i].c > hl2 ? 1 : -1; }
      else if (dir === 1 && cs[i].c < finalLower) dir = -1;
      else if (dir === -1 && cs[i].c > finalUpper) dir = 1;
      finalUpper = bu; finalLower = bl;
      if (i >= 10) out[i] = dir as 1 | -1;
    }
    return out;
  }},
  { name: "adx_di_14", family: "trend", votes: (cs) => {
    const { adx, plusDi, minusDi } = adxSeries(cs, 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(adx[i]) || adx[i] < 20) continue;
      out[i] = sgn(plusDi[i] - minusDi[i]);
    }
    return out;
  }},
  { name: "aroon_25", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const p = 25;
    for (let i = p; i < cs.length; i++) {
      let hiIdx = i, loIdx = i;
      for (let w = i - p; w <= i; w++) {
        if (cs[w].h >= cs[hiIdx].h) hiIdx = w;
        if (cs[w].l <= cs[loIdx].l) loIdx = w;
      }
      const sinceHi = i - hiIdx, sinceLo = i - loIdx;
      out[i] = sinceHi === sinceLo ? 0 : sinceHi < sinceLo ? 1 : -1;
    }
    return out;
  }},
  { name: "trix_15", family: "trend", votes: (cs) => {
    const closes = cs.map((c) => c.c);
    const e1 = emaSeries(closes, 15), e2 = emaOfSparse(e1, 15), e3 = emaOfSparse(e2, 15);
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      if (e3[i] == null || e3[i - 1] == null) continue;
      out[i] = sgn(e3[i]! - e3[i - 1]!);
    }
    return out;
  }},
  { name: "ichimoku_tenkan_kijun", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 26; i < cs.length; i++) {
      const tenkan = (highestHigh(cs, i, 9) + lowestLow(cs, i, 9)) / 2;
      const kijun = (highestHigh(cs, i, 26) + lowestLow(cs, i, 26)) / 2;
      out[i] = tenkan > kijun && cs[i].c > kijun ? 1 : tenkan < kijun && cs[i].c < kijun ? -1 : 0;
    }
    return out;
  }},
  { name: "keltner_break_20_2atr", family: "trend", votes: (cs) => {
    const e = emaSeries(cs.map((c) => c.c), 20), atr = atrWilder(cs, 10);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (e[i] == null || Number.isNaN(atr[i])) continue;
      if (cs[i].c > e[i]! + 2 * atr[i]) out[i] = 1;
      else if (cs[i].c < e[i]! - 2 * atr[i]) out[i] = -1;
    }
    return out;
  }},
  { name: "donchian_break_20", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 20; i < cs.length; i++) {
      const hi = highestHigh(cs, i - 1, 20), lo = lowestLow(cs, i - 1, 20);
      if (cs[i].c > hi) out[i] = 1;
      else if (cs[i].c < lo) out[i] = -1;
    }
    return out;
  }},
  // ---- momentum ----
  { name: "rsi_level_14", family: "momentum", votes: (cs) => {
    const r = rsiSeries(cs.map((c) => c.c), 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (r[i] == null) continue;
      out[i] = r[i]! > 55 ? 1 : r[i]! < 45 ? -1 : 0;
    }
    return out;
  }},
  { name: "rsi_cross_50_event", family: "momentum", votes: (cs) => {
    const r = rsiSeries(cs.map((c) => c.c), 14);
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      if (r[i] == null || r[i - 1] == null) continue;
      if (r[i - 1]! <= 50 && r[i]! > 50) out[i] = 1;
      else if (r[i - 1]! >= 50 && r[i]! < 50) out[i] = -1;
    }
    return out;
  }},
  { name: "rsi_divergence", family: "momentum", votes: (cs) => {
    const closes = cs.map((c) => c.c), r = rsiSeries(closes, 14);
    const out = new Int8Array(cs.length);
    for (let i = 20; i < cs.length; i++) {
      if (r[i] == null) continue;
      let minIdx = i, maxIdx = i;
      for (let w = i - 19; w <= i; w++) {
        if (closes[w] < closes[minIdx]) minIdx = w;
        if (closes[w] > closes[maxIdx]) maxIdx = w;
      }
      if (minIdx <= i - 3 && r[i] != null && r[minIdx] != null && r[i]! > r[minIdx]! + 2) out[i] = 1;
      else if (maxIdx <= i - 3 && r[i] != null && r[maxIdx] != null && r[i]! < r[maxIdx]! - 2) out[i] = -1;
    }
    return out;
  }},
  { name: "stoch_kd_14_3", family: "momentum", votes: (cs) => {
    const { k, d } = stochSeries(cs, 14, 3);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(k[i]) || !Number.isFinite(d[i])) continue;
      out[i] = k[i] > d[i] && k[i] < 80 ? 1 : k[i] < d[i] && k[i] > 20 ? -1 : 0;
    }
    return out;
  }},
  { name: "stoch_overbought_meanrev", family: "momentum", votes: (cs) => {
    const { k } = stochSeries(cs, 14, 3);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(k[i])) continue;
      out[i] = k[i] > 80 ? -1 : k[i] < 20 ? 1 : 0;
    }
    return out;
  }},
  { name: "cci_20", family: "momentum", votes: (cs) => {
    const tp = cs.map((c) => (c.h + c.l + c.c) / 3);
    const s = smaSeries(tp, 20);
    const out = new Int8Array(cs.length);
    for (let i = 19; i < cs.length; i++) {
      if (s[i] == null) continue;
      let md = 0;
      for (let w = i - 19; w <= i; w++) md += Math.abs(tp[w] - s[i]!);
      md /= 20;
      const cci = md > 0 ? (tp[i] - s[i]!) / (0.015 * md) : 0;
      out[i] = sgn(cci);
    }
    return out;
  }},
  { name: "williams_r_14", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 13; i < cs.length; i++) {
      const hi = highestHigh(cs, i, 14), lo = lowestLow(cs, i, 14);
      if (hi <= lo) continue;
      const wr = -100 * (hi - cs[i].c) / (hi - lo);
      out[i] = wr > -50 ? 1 : -1;
    }
    return out;
  }},
  { name: "roc_10", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 10; i < cs.length; i++) out[i] = sgn(cs[i].c / cs[i - 10] - 1);
    return out;
  }},
  { name: "ultimate_osc_7_14_28", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const bp: number[] = [], tr: number[] = [];
    for (let i = 0; i < cs.length; i++) {
      const pc = i > 0 ? cs[i - 1].c : cs[i].c;
      bp.push(cs[i].c - Math.min(cs[i].l, pc));
      tr.push(Math.max(cs[i].h, pc) - Math.min(cs[i].l, pc));
    }
    const sumOver = (arr: number[], i: number, p: number) => {
      let s = 0;
      for (let w = i - p + 1; w <= i; w++) s += arr[w];
      return s;
    };
    for (let i = 28; i < cs.length; i++) {
      const a7 = sumOver(bp, i, 7) / sumOver(tr, i, 7);
      const a14 = sumOver(bp, i, 14) / sumOver(tr, i, 14);
      const a28 = sumOver(bp, i, 28) / sumOver(tr, i, 28);
      const uo = 100 * (4 * a7 + 2 * a14 + a28) / 7;
      out[i] = sgn(uo - 50);
    }
    return out;
  }},
  // ---- volume ----
  { name: "obv_slope_10", family: "volume", votes: (cs) => {
    const o = obvSeries(cs);
    const out = new Int8Array(cs.length);
    for (let i = 10; i < cs.length; i++) out[i] = sgn(o[i] - o[i - 10]);
    return out;
  }},
  { name: "obv_price_divergence", family: "volume", votes: (cs) => {
    const o = obvSeries(cs);
    const out = new Int8Array(cs.length);
    for (let i = 10; i < cs.length; i++) {
      const obvUp = o[i] > o[i - 10], pxUp = cs[i].c > cs[i - 10].c;
      if (obvUp && !pxUp) out[i] = 1;
      else if (!obvUp && pxUp) out[i] = -1;
    }
    return out;
  }},
  { name: "mfi_14_extreme", family: "volume", votes: (cs) => {
    const m = mfiSeries(cs, 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (m[i] == null) continue;
      out[i] = m[i]! < 20 ? 1 : m[i]! > 80 ? -1 : 0;
    }
    return out;
  }},
  { name: "volume_surge_dir", family: "volume", votes: (cs) => {
    const vols = cs.map((c) => c.v);
    const s = smaSeries(vols, 20);
    const out = new Int8Array(cs.length);
    for (let i = 19; i < cs.length; i++) {
      if (s[i] == null || s[i]! <= 0) continue;
      if (cs[i].v > 2 * s[i]!) out[i] = sgn(cs[i].c - cs[i].o);
    }
    return out;
  }},
  { name: "cvd_slope_10", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const delta = cs.map((c) => c.v * sgn(c.c - c.o));
    for (let i = 10; i < cs.length; i++) {
      let s = 0;
      for (let w = i - 9; w <= i; w++) s += delta[w];
      out[i] = sgn(s);
    }
    return out;
  }},
  // ---- volatility ----
  { name: "bb_breakout_20_2", family: "volatility", votes: (cs) => {
    const { upper, lower } = bollingerSeries(cs.map((c) => c.c), 20, 2);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(upper[i])) continue;
      if (cs[i].c > upper[i]) out[i] = 1;
      else if (cs[i].c < lower[i]) out[i] = -1;
    }
    return out;
  }},
  { name: "bb_squeeze_break", family: "volatility", votes: (cs) => {
    const closes = cs.map((c) => c.c);
    const { upper, lower, mid } = bollingerSeries(closes, 20, 2);
    const out = new Int8Array(cs.length);
    const widths: number[] = [];
    for (let i = 0; i < cs.length; i++) {
      if (Number.isFinite(upper[i]) && mid[i] > 0) widths.push((upper[i] - lower[i]) / mid[i]);
      if (i < 100 || widths.length < 100) continue;
      const last100 = widths.slice(-100);
      const rank = last100.filter((w) => w < widths[widths.length - 1]).length / 100;
      if (rank < 0.25) {
        if (cs[i].c > upper[i - 1]) out[i] = 1;
        else if (cs[i].c < lower[i - 1]) out[i] = -1;
      }
    }
    return out;
  }},
  // ---- structure ----
  { name: "swing_structure", family: "structure", votes: (cs) => {
    const { ph1, ph2, pl1, pl2 } = pivotState(cs, 2);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (Number.isNaN(ph2[i]) || Number.isNaN(pl2[i])) continue;
      if (ph1[i] > ph2[i] && pl1[i] > pl2[i]) out[i] = 1;
      else if (ph1[i] < ph2[i] && pl1[i] < pl2[i]) out[i] = -1;
    }
    return out;
  }},
  { name: "sr_pressure_2atr", family: "structure", votes: (cs) => {
    const { ph1, pl1 } = pivotState(cs, 2);
    const atr = atrWilder(cs, 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (Number.isNaN(atr[i])) continue;
      const nearSup = !Number.isNaN(pl1[i]) && cs[i].c - pl1[i] < 2 * atr[i];
      const nearRes = !Number.isNaN(ph1[i]) && ph1[i] - cs[i].c < 2 * atr[i];
      out[i] = nearSup && nearRes ? 0 : nearSup ? 1 : nearRes ? -1 : 0;
    }
    return out;
  }},
  // ---- candlestick patterns (event votes) ----
  { name: "bullish_engulfing", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b) continue;
      if (!a.bullish && b.bullish && bodyEngulfs(cs[i - 1], cs[i])) out[i] = 1;
    }
    return out;
  }},
  { name: "bearish_engulfing", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b) continue;
      if (a.bullish && !b.bullish && bodyEngulfs(cs[i - 1], cs[i])) out[i] = -1;
    }
    return out;
  }},
  { name: "hammer", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (s && s.lowerFrac >= 0.5 && s.bodyFrac <= 0.3 && s.upperFrac <= 0.15) out[i] = 1;
    }
    return out;
  }},
  { name: "shooting_star", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (s && s.upperFrac >= 0.5 && s.bodyFrac <= 0.3 && s.lowerFrac <= 0.15) out[i] = -1;
    }
    return out;
  }},
  { name: "morning_star", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const a = shape(cs[i - 2]), b = shape(cs[i - 1]), c = shape(cs[i]);
      if (!a || !b || !c) continue;
      if (!a.bullish && a.bodyFrac >= 0.5 && b.bodyFrac <= 0.3 && c.bullish && cs[i].c > (cs[i - 2].o + cs[i - 2].c) / 2) out[i] = 1;
    }
    return out;
  }},
  { name: "evening_star", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const a = shape(cs[i - 2]), b = shape(cs[i - 1]), c = shape(cs[i]);
      if (!a || !b || !c) continue;
      if (a.bullish && a.bodyFrac >= 0.5 && b.bodyFrac <= 0.3 && !c.bullish && cs[i].c < (cs[i - 2].o + cs[i - 2].c) / 2) out[i] = -1;
    }
    return out;
  }},
  { name: "piercing_line", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b) continue;
      if (!a.bullish && a.bodyFrac >= 0.4 && b.bullish && cs[i].o < cs[i - 1].c && cs[i].c > (cs[i - 1].o + cs[i - 1].c) / 2 && cs[i].c < cs[i - 1].o) out[i] = 1;
    }
    return out;
  }},
  { name: "dark_cloud_cover", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b) continue;
      if (a.bullish && a.bodyFrac >= 0.4 && !b.bullish && cs[i].o > cs[i - 1].c && cs[i].c < (cs[i - 1].o + cs[i - 1].c) / 2 && cs[i].c > cs[i - 1].o) out[i] = -1;
    }
    return out;
  }},
  { name: "three_white_soldiers", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const s = [shape(cs[i - 2]), shape(cs[i - 1]), shape(cs[i])];
      if (s.some((x) => x == null)) continue;
      if (s.every((x) => x!.bullish && x!.bodyFrac >= 0.5) && cs[i].c > cs[i - 1].c && cs[i - 1].c > cs[i - 2].c) out[i] = 1;
    }
    return out;
  }},
  { name: "three_black_crows", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const s = [shape(cs[i - 2]), shape(cs[i - 1]), shape(cs[i])];
      if (s.some((x) => x == null)) continue;
      if (s.every((x) => !x!.bullish && x!.bodyFrac >= 0.5) && cs[i].c < cs[i - 1].c && cs[i - 1].c < cs[i - 2].c) out[i] = -1;
    }
    return out;
  }},
  { name: "marubozu_dir", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (s && s.bodyFrac >= 0.85) out[i] = sgn(cs[i].c - cs[i].o) as 1 | -1;
    }
    return out;
  }},
  { name: "harami_reversal", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b) continue;
      const inside = Math.max(cs[i].o, cs[i].c) <= Math.max(cs[i - 1].o, cs[i - 1].c)
        && Math.min(cs[i].o, cs[i].c) >= Math.min(cs[i - 1].o, cs[i - 1].c);
      if (!inside || a.bodyFrac < 0.5 || b.bodyFrac >= a.bodyFrac) continue;
      if (!a.bullish && b.bullish) out[i] = 1;
      else if (a.bullish && !b.bullish) out[i] = -1;
    }
    return out;
  }},
  { name: "three_outside_up", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const first = shape(cs[i - 2]), second = shape(cs[i - 1]), third = shape(cs[i]);
      if (!first || !second || !third) continue;
      if (first.bullish || !second.bullish || !third.bullish) continue;
      if (second.o <= first.c && second.c >= first.o && second.body >= 1.3 * first.body && cs[i].c > cs[i - 1].c) out[i] = 1;
    }
    return out;
  }},
  { name: "gravestone_doji", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (s && s.bodyFrac <= 0.1 && s.upperFrac >= 0.6 && s.lowerFrac <= 0.1) out[i] = -1;
    }
    return out;
  }},
  { name: "hanging_man", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const e50 = emaSeries(cs.map((c) => c.c), 50);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (s && e50[i] != null && s.bodyFrac <= 0.25 && s.lowerFrac >= 0.5 && s.upperFrac <= 0.1 && cs[i].c > e50[i]!) out[i] = -1;
    }
    return out;
  }},
  { name: "matching_high", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      if (Math.abs(cs[i].c - cs[i - 1].c) <= 0.001 * cs[i - 1].c && cs[i].c >= cs[i - 1].c) out[i] = -1;
    }
    return out;
  }},
  // ---- newcomers from the CryptoSignal review: each must earn its seat here ----
  // Measured on 8 years of Binance daily, 4h and 1h bars: stochRSI kept on 4h and
  // 1h (w 12.5 / 6.5, uniform across symbols) yet adds nothing to the composed
  // engine; VWAP and the cloud were rejected on every board. Kept in the pool so
  // the next pass re-reads them rather than re-arguing them — see
  // vps/CRYPTOSIGNAL_RESULTS.md and the ledger.
  { name: "stoch_rsi_14_extreme", family: "momentum", votes: (cs) => {
    const k = stochRsiSeries(cs, 14, 14, 3);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (k[i] == null) continue;
      out[i] = k[i]! < 20 ? 1 : k[i]! > 80 ? -1 : 0;
    }
    return out;
  }},
  { name: "vwap_dist_20", family: "volume", votes: (cs) => {
    const vwap = vwapSeries(cs, 20);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(vwap[i])) continue;
      const dist = cs[i].c / vwap[i] - 1;
      // a dead band, so price sitting on the average is not a claim either way
      out[i] = dist > 0.0025 ? 1 : dist < -0.0025 ? -1 : 0;
    }
    return out;
  }},
  { name: "ichimoku_cloud", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const spans = ichimokuAt(cs, i);
      if (!spans) continue;
      const top = Math.max(spans.spanA, spans.spanB);
      const bottom = Math.min(spans.spanA, spans.spanB);
      // inside the cloud is chop: no claim either way
      if (cs[i].c > top && spans.spanA > spans.spanB) out[i] = 1;
      else if (cs[i].c < bottom && spans.spanA < spans.spanB) out[i] = -1;
    }
    return out;
  }},
  // ---- talipp review: the six the pool was missing, each measured before it is kept --
  // Measured on 8 years of Binance daily, 4h and 1h bars: choppiness was kept on
  // daily (w 8.7, rank 4 of 67) yet makes the composed daily engine worse in both
  // segments; the other five fail on every board. Kept in the pool so the next
  // pass re-reads them rather than re-arguing them — see vps/TALIPP_RESULTS.md.
  { name: "chop_14_trend", family: "volatility", votes: (cs) => {
    // Choppiness has no direction of its own: it says whether a trend exists. Below
    // 38.2 the tape is trending, so the vote follows the 14-bar move; above it the
    // index is saying range and the vote says nothing.
    const chop = chopSeries(cs, 14);
    const out = new Int8Array(cs.length);
    for (let i = 14; i < cs.length; i++) {
      if (!Number.isFinite(chop[i]) || chop[i] >= 38.2) continue;
      out[i] = sgn(cs[i].c - cs[i - 14].c) as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "ao_5_34", family: "momentum", votes: (cs) => {
    const ao = aoSeries(cs, 5, 34);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) { if (ao[i] != null) out[i] = sgn(ao[i]!) as 1 | -1 | 0; }
    return out;
  }},
  { name: "tsi_25_13", family: "momentum", votes: (cs) => {
    const t = tsiSeries(cs, 25, 13);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) { if (t[i] != null) out[i] = sgn(t[i]!) as 1 | -1 | 0; }
    return out;
  }},
  { name: "vortex_14", family: "trend", votes: (cs) => {
    const { plus, minus } = vortexSeries(cs, 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(plus[i]) || !Number.isFinite(minus[i])) continue;
      out[i] = sgn(plus[i] - minus[i]) as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "kst_confirm", family: "momentum", votes: (cs) => {
    const k = kstSeries(cs);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) { if (k[i] != null) out[i] = sgn(k[i]!) as 1 | -1 | 0; }
    return out;
  }},
  { name: "force_index_13", family: "volume", votes: (cs) => {
    const f = forceIndexSeries(cs, 13);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) { if (f[i] != null) out[i] = sgn(f[i]!) as 1 | -1 | 0; }
    return out;
  }},
  // ---- review batch: eight borrowed indicators, each priced before it is kept --
  // Sources: Dive-into-Crypto (indicators/fisher_transform.py, cmo.py, cmf.py,
  // coppock_curve.py, connors_rsi.py, schaff_trend_cycle.py, wavetrend.py),
  // ta.js (oscillators/fisher.js, oscillators/mom-osc.js) and the Sunflow taker
  // buy ratio gate. The vote is the source's BUY/SELL reading, NEUTRAL = 0.
  // Measured in vps/REVIEW_RESULTS.md.
  { name: "fisher_9", family: "momentum", votes: (cs) => {
    const f = fisherSeries(cs, 9);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(f[i])) continue;
      const prev = i > 0 && Number.isFinite(f[i - 1]) ? f[i - 1] : f[i];
      let v = 0;
      if (f[i] <= -2.5) v = 1;
      else if (f[i] <= -1.5) v = f[i] > prev ? 1 : 0;
      else if (f[i] >= 2.5) v = -1;
      else if (f[i] >= 1.5) v = f[i] < prev ? -1 : 0;
      else if (prev <= 0 && f[i] > 0) v = 1;
      else if (prev >= 0 && f[i] < 0) v = -1;
      out[i] = v as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "cmo_14", family: "momentum", votes: (cs) => {
    const c = cmoSeries(cs.map((b) => b.c), 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (c[i] == null) continue;
      out[i] = c[i]! >= 15 ? 1 : c[i]! <= -15 ? -1 : 0;
    }
    return out;
  }},
  { name: "cmf_20", family: "volume", votes: (cs) => {
    const c = cmfSeries(cs, 20);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(c[i])) continue;
      out[i] = c[i] >= 0.05 ? 1 : c[i] <= -0.05 ? -1 : 0;
    }
    return out;
  }},
  { name: "coppock_curve", family: "momentum", votes: (cs) => {
    const cp = coppockSeries(cs.map((b) => b.c));
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const cur = cp[i], prev = cp[i - 1], prev2 = cp[i - 2];
      if (cur == null || prev == null || prev2 == null) continue;
      const rising = cur > prev, falling = cur < prev;
      const turnUp = rising && prev <= prev2;
      const turnDown = falling && prev >= prev2;
      let v = 0;
      if (turnUp || (cur > 0 && rising)) v = 1;
      else if (turnDown || (cur < 0 && falling)) v = -1;
      out[i] = v as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "connors_rsi", family: "momentum", votes: (cs) => {
    const c = connorsRsiSeries(cs.map((b) => b.c));
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (c[i] == null) continue;
      out[i] = c[i]! <= 20 ? 1 : c[i]! >= 80 ? -1 : 0;
    }
    return out;
  }},
  { name: "schaff_trend_cycle", family: "trend", votes: (cs) => {
    const s = stcSeries(cs.map((b) => b.c));
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      if (s[i] == null || s[i - 1] == null) continue;
      out[i] = s[i]! > s[i - 1]! ? 1 : s[i]! < s[i - 1]! ? -1 : 0;
    }
    return out;
  }},
  { name: "wavetrend_10_21", family: "momentum", votes: (cs) => {
    const { wt1, wt2 } = waveTrendSeries(cs, 10, 21, 4);
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = wt1[i], b = wt2[i], ap = wt1[i - 1], bp = wt2[i - 1];
      if (a == null || b == null || ap == null || bp == null) continue;
      const bull = ap <= bp && a > b;
      const bear = ap >= bp && a < b;
      let v = 0;
      if (bull) v = a < 53 ? 1 : 0;
      else if (bear) v = a > -53 ? -1 : 0;
      else if (a <= -60 && a > ap) v = 1;
      else if (a >= 60 && a < ap) v = -1;
      out[i] = v as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "taker_buy_share_10", family: "volume", votes: (cs) => {
    // Binance klines carry taker-buy base volume in `tb`. Candles from a venue
    // that does not report it leave the vote silent.
    const out = new Int8Array(cs.length);
    for (let i = 9; i < cs.length; i++) {
      let t = 0, v = 0, ok = true;
      for (let w = i - 9; w <= i; w++) {
        const c = cs[w];
        if (c.tb == null || !Number.isFinite(c.tb)) { ok = false; break; }
        t += c.tb;
        v += c.v || 0;
      }
      if (!ok || v <= 0) continue;
      const share = t / v;
      out[i] = share >= 0.55 ? 1 : share <= 0.45 ? -1 : 0;
    }
    return out;
  }},
  // ---- chassis replicas (direction.ts's six votes, ranked like everyone else) ----
  { name: "chassis_trend", family: "chassis", votes: (cs) => {
    const closes = cs.map((c) => c.c);
    const e9 = emaSeries(closes, 9), e21 = emaSeries(closes, 21), e50 = emaSeries(closes, 50);
    const atr = atrWilder(cs, 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (e9[i] == null || e21[i] == null || e50[i] == null || Number.isNaN(atr[i])) continue;
      let vote = sgn(e9[i]! - e21[i]!) * 0.5 + sgn(e21[i]! - e50[i]!) * 0.5;
      if (i >= 3 && e21[i - 3] != null) vote += clamp((e21[i]! - e21[i - 3]!) / (3 * atr[i]), -1, 1) * 0.5;
      out[i] = sgn(clamp(vote / 1.5, -1, 1)) as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "chassis_momentum", family: "chassis", votes: (cs) => {
    const closes = cs.map((c) => c.c);
    const r = rsiSeries(closes, 14);
    const { hist } = macdSeries(closes);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const votes: number[] = [];
      if (r[i] != null) votes.push(clamp((r[i]! - 50) / 30, -1, 1));
      if (hist[i] != null) votes.push(clamp(hist[i]! / (closes[i] * 0.002 || 1), -1, 1));
      if (!votes.length) continue;
      out[i] = sgn(votes.reduce((a, b) => a + b, 0) / votes.length) as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "chassis_flow", family: "chassis", votes: (cs) => {
    const o = obvSeries(cs);
    const out = new Int8Array(cs.length);
    for (let i = 10; i < cs.length; i++) {
      const avgVolume = cs.slice(i - 9, i + 1).reduce((a, c) => a + c.v, 0) / 10;
      if (!avgVolume) continue;
      out[i] = sgn(clamp((o[i] - o[i - 10]) / (avgVolume * 10), -1, 1)) as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "chassis_location", family: "chassis", votes: (cs) => {
    const { ph1, pl1 } = pivotState(cs, 2);
    const atr = atrWilder(cs, 14);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (Number.isNaN(atr[i])) continue;
      const nearSup = !Number.isNaN(pl1[i]) && cs[i].c - pl1[i] < 2 * atr[i];
      const nearRes = !Number.isNaN(ph1[i]) && ph1[i] - cs[i].c < 2 * atr[i];
      out[i] = nearSup && nearRes ? 0 : nearSup ? 1 : nearRes ? -1 : 0;
    }
    return out;
  }},
  { name: "chassis_pattern5", family: "chassis", votes: (cs) => {
    const soldiers = INDICATORS.find((i) => i.name === "three_white_soldiers")!.votes(cs);
    const outside = INDICATORS.find((i) => i.name === "three_outside_up")!.votes(cs);
    const gravestone = INDICATORS.find((i) => i.name === "gravestone_doji")!.votes(cs);
    const hanging = INDICATORS.find((i) => i.name === "hanging_man")!.votes(cs);
    const matching = INDICATORS.find((i) => i.name === "matching_high")!.votes(cs);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const vote = soldiers[i] + outside[i] - gravestone[i] - hanging[i] - matching[i];
      out[i] = sgn(clamp(vote, -1, 1)) as 1 | -1 | 0;
    }
    return out;
  }},
  { name: "chassis_structure", family: "chassis", votes: (cs) => {
    const { ph1, ph2, pl1, pl2 } = pivotState(cs, 2);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (Number.isNaN(ph2[i]) || Number.isNaN(pl2[i])) continue;
      const upImpulse = ph1[i] > ph2[i] && pl1[i] > pl2[i];
      const dnImpulse = ph1[i] < ph2[i] && pl1[i] < pl2[i];
      if (upImpulse) out[i] = 1;
      else if (dnImpulse) out[i] = -1;
      else {
        const drift = sgn((ph1[i] - ph2[i]) + (pl1[i] - pl2[i]));
        out[i] = drift !== 0 ? (drift * -1 as 1 | -1) : 0; // corrective: against the shallow drift
      }
    }
    return out;
  }},
  // ---- TradingView batch (2026-12-19): eight votes from the scripts board ----
  { name: "smi_14_3_3", family: "momentum", votes: (cs) => {
    const smi = smiSeries(cs, 14, 3);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (smi[i] == null) continue;
      out[i] = smi[i]! > 40 ? -1 : smi[i]! < -40 ? 1 : 0;
    }
    return out;
  }},
  { name: "vp_value_accept_100", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 99; i < cs.length; i++) {
      const va = valueAreaAt(cs, i, 100);
      if (!va) continue;
      // a close above the value area is acceptance higher, below it lower
      if (cs[i].c > va.vah) out[i] = 1;
      else if (cs[i].c < va.val) out[i] = -1;
    }
    return out;
  }},
  { name: "eqh_eql_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    const highs: number[] = [], lows: number[] = [];
    let eqh = NaN, eql = NaN;
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2 && !Number.isNaN(atr[i])) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) {
          const last = highs.length ? highs[highs.length - 1] : NaN;
          if (Number.isNaN(eqh) && !Number.isNaN(last) && Math.abs(cs[p].h - last) <= 0.5 * atr[i]) {
            eqh = Math.max(last, cs[p].h);
          }
          highs.push(cs[p].h);
          if (highs.length > 2) highs.shift();
        }
        if (piv.low) {
          const last = lows.length ? lows[lows.length - 1] : NaN;
          if (Number.isNaN(eql) && !Number.isNaN(last) && Math.abs(cs[p].l - last) <= 0.5 * atr[i]) {
            eql = Math.min(last, cs[p].l);
          }
          lows.push(cs[p].l);
          if (lows.length > 2) lows.shift();
        }
      }
      // a break of the equal-highs level is the liquidity taken: the vote goes
      // with the break, and the level is spent once it has been traded through
      if (!Number.isNaN(eqh) && cs[i].c > eqh) { out[i] = 1; eqh = NaN; }
      else if (!Number.isNaN(eql) && cs[i].c < eql) { out[i] = -1; eql = NaN; }
    }
    return out;
  }},
  { name: "double_top_bottom", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    const highs: { p: number; v: number }[] = [], lows: { p: number; v: number }[] = [];
    let topNeck = NaN, botNeck = NaN;
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2 && !Number.isNaN(atr[i])) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) {
          const last = highs.length ? highs[highs.length - 1] : null;
          if (last && Math.abs(cs[p].h - last.v) <= 0.5 * atr[i]) {
            let neck = Infinity;
            for (let w = last.p; w <= p; w++) neck = Math.min(neck, cs[w].l);
            topNeck = neck;
          } else topNeck = NaN;
          highs.push({ p, v: cs[p].h });
          if (highs.length > 2) highs.shift();
        }
        if (piv.low) {
          const last = lows.length ? lows[lows.length - 1] : null;
          if (last && Math.abs(cs[p].l - last.v) <= 0.5 * atr[i]) {
            let neck = -Infinity;
            for (let w = last.p; w <= p; w++) neck = Math.max(neck, cs[w].h);
            botNeck = neck;
          } else botNeck = NaN;
          lows.push({ p, v: cs[p].l });
          if (lows.length > 2) lows.shift();
        }
      }
      // the neckline broken is the pattern complete — the vote goes with the
      // break and the setup is spent
      if (!Number.isNaN(topNeck) && cs[i].c < topNeck) { out[i] = -1; topNeck = NaN; }
      else if (!Number.isNaN(botNeck) && cs[i].c > botNeck) { out[i] = 1; botNeck = NaN; }
    }
    return out;
  }},
  { name: "qrb_quarter", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const hi = new Map<number, number>(), lo = new Map<number, number>();
    for (let i = 0; i < cs.length; i++) {
      const q = quarterOf(cs[i].t);
      hi.set(q, Math.max(hi.get(q) ?? -Infinity, cs[i].h));
      lo.set(q, Math.min(lo.get(q) ?? Infinity, cs[i].l));
      const ph = hi.get(q - 1), pl = lo.get(q - 1);
      if (ph == null || pl == null) continue;
      // the previous quarter's range projected over the new one: a close
      // outside it has broken the quarter's range, and the vote goes with it
      if (cs[i].c > ph) out[i] = 1;
      else if (cs[i].c < pl) out[i] = -1;
    }
    return out;
  }},
  { name: "session_asia_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const hi = new Map<number, number>(), lo = new Map<number, number>();
    for (let i = 0; i < cs.length; i++) {
      const d = Math.floor(cs[i].t / 86400000), h = new Date(cs[i].t).getUTCHours();
      if (h < 8) {
        hi.set(d, Math.max(hi.get(d) ?? -Infinity, cs[i].h));
        lo.set(d, Math.min(lo.get(d) ?? Infinity, cs[i].l));
        continue;
      }
      const ah = hi.get(d), al = lo.get(d);
      if (ah == null || al == null) continue;
      // the Asia session's range broken in the hours after it: the vote goes
      // with the break. A daily bar never sits after its own session.
      if (cs[i].c > ah) out[i] = 1;
      else if (cs[i].c < al) out[i] = -1;
    }
    return out;
  }},
  { name: "fvg_3bar", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      // a three-bar fair-value gap: an unfilled range between bar i-2's high
      // and bar i's low (or the mirror). The vote goes with the gap.
      if (cs[i].l > cs[i - 2].h) out[i] = 1;
      else if (cs[i].h < cs[i - 2].l) out[i] = -1;
    }
    return out;
  }},
  { name: "linreg_midline_50", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const closes = cs.map((c) => c.c);
    const P = 50;
    for (let i = P - 1; i < closes.length; i++) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let k = 0; k < P; k++) {
        const y = closes[i - P + 1 + k];
        sx += k; sy += y; sxx += k * k; sxy += k * y;
      }
      const b = (P * sxy - sx * sy) / (P * sxx - sx * sx);
      const mid = (sy - b * sx) / P + b * (P - 1);
      // price with the regression's own slope: a continuation vote
      if (closes[i] > mid && b > 0) out[i] = 1;
      else if (closes[i] < mid && b < 0) out[i] = -1;
    }
    return out;
  }},
  // ---- TradingView batch 2 (2026-12-19, page 2 of the scripts board) ----
  { name: "liq_sweep_reject", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    let hiLevel = NaN, loLevel = NaN;
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) hiLevel = cs[p].h;
        if (piv.low) loLevel = cs[p].l;
      }
      // a wick beyond a confirmed swing with the close back inside it: the
      // level was swept and rejected, and the vote goes against the sweep
      if (!Number.isNaN(hiLevel) && cs[i].h > hiLevel && cs[i].c < hiLevel) {
        out[i] = -1;
        hiLevel = NaN;
      } else if (!Number.isNaN(loLevel) && cs[i].l < loLevel && cs[i].c > loLevel) {
        out[i] = 1;
        loLevel = NaN;
      }
    }
    return out;
  }},
  { name: "vwap_band_revert_20", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const vw = vwapSeries(cs, 20);
    for (let i = 19; i < cs.length; i++) {
      if (!(vw[i] > 0)) continue;
      let vv = 0, varr = 0;
      for (let w = i - 19; w <= i; w++) {
        const tp = (cs[w].h + cs[w].l + cs[w].c) / 3;
        const v = cs[w].v || 0;
        vv += v;
        varr += v * (tp - vw[i]) * (tp - vw[i]);
      }
      if (!(vv > 0) || !(varr > 0)) continue;
      const sd = Math.sqrt(varr / vv);
      // a close outside two volume-weighted deviations of the VWAP is stretched
      // away from the average buyer: the vote fades it back to the VWAP
      if (cs[i].c > vw[i] + 2 * sd) out[i] = -1;
      else if (cs[i].c < vw[i] - 2 * sd) out[i] = 1;
    }
    return out;
  }},
  { name: "sa_supertrend_10", family: "trend", votes: (cs) => {
    // the SuperTrend with its multiplier learned from the room the market has
    // actually needed: the mean excursion off the 20-EMA, in ATR units, over the
    // last 50 bars — instead of a fixed 3
    const atr = atrWilder(cs, 10);
    const e20 = emaSeries(cs.map((c) => c.c), 20);
    const out = new Int8Array(cs.length);
    let dir = 0, finalUpper = NaN, finalLower = NaN;
    for (let i = 0; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0) || e20[i] == null) continue;
      let sum = 0, count = 0;
      for (let w = Math.max(0, i - 49); w <= i; w++) {
        if (e20[w] == null || Number.isNaN(atr[w]) || !(atr[w] > 0)) continue;
        sum += Math.abs(cs[w].c - e20[w]!) / atr[w];
        count++;
      }
      if (count < 20) continue;
      const mult = clamp(1 + sum / count, 1, 6);
      const hl2 = (cs[i].h + cs[i].l) / 2;
      let bu = hl2 + mult * atr[i], bl = hl2 - mult * atr[i];
      if (!Number.isNaN(finalUpper)) {
        bu = cs[i - 1].c > finalUpper ? bu : Math.min(bu, finalUpper);
        bl = cs[i - 1].c < finalLower ? bl : Math.max(bl, finalLower);
      }
      if (dir === 0) { dir = cs[i].c > hl2 ? 1 : -1; }
      else if (dir === 1 && cs[i].c < finalLower) dir = -1;
      else if (dir === -1 && cs[i].c > finalUpper) dir = 1;
      finalUpper = bu; finalLower = bl;
      if (i >= 20) out[i] = dir as 1 | -1;
    }
    return out;
  }},
  // ---- TradingView batch 3 (2026-12-19, page 3 of the scripts board) ----
  { name: "nw_regression_slope_50", family: "trend", votes: (cs) => {
    const nw = nwSeries(cs.map((c) => c.c), 50, 25);
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      if (nw[i] == null || nw[i - 1] == null) continue;
      // the slope of the Nadaraya-Watson regression: the vote follows it
      out[i] = sgn(nw[i]! - nw[i - 1]!);
    }
    return out;
  }},
  { name: "vw_median_osc_50", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 49; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const med = vwMedianAt(cs, i, 50);
      if (med == null) continue;
      // the distance from the level where most of the trading happened, in ATR
      // units: stretched away from it is faded back
      const d = (cs[i].c - med) / atr[i];
      if (d > 1) out[i] = -1;
      else if (d < -1) out[i] = 1;
    }
    return out;
  }},
  { name: "hma_trend_50", family: "trend", votes: (cs) => {
    const closes = cs.map((c) => c.c);
    const half = wmaOfSparse(closes, 25), full = wmaOfSparse(closes, 50);
    const raw: (number | null)[] = closes.map((_, i) =>
      half[i] != null && full[i] != null ? 2 * half[i]! - full[i]! : null
    );
    // the Hull average: the 50-bar WMA, its 25-bar half twice over, smoothed
    // by the square root of the window (7)
    const hma = wmaOfSparse(raw, 7);
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (hma[i] == null) continue;
      out[i] = sgn(closes[i] - hma[i]!);
    }
    return out;
  }},
  { name: "wedge_break", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const hi: number[] = [], lo: number[] = [];
    let upBreak = NaN, dnBreak = NaN;
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) { hi.push(cs[p].h); if (hi.length > 3) hi.shift(); }
        if (piv.low) { lo.push(cs[p].l); if (lo.length > 3) lo.shift(); }
        if (hi.length === 3 && lo.length === 3) {
          const narrowed = (hi[2] - lo[2]) < (hi[0] - lo[0]);
          const up = hi[0] < hi[1] && hi[1] < hi[2] && lo[0] < lo[1] && lo[1] < lo[2];
          const dn = hi[0] > hi[1] && hi[1] > hi[2] && lo[0] > lo[1] && lo[1] > lo[2];
          // a rising wedge breaks down through its floor; a falling one breaks
          // up through its ceiling
          if (narrowed && up) upBreak = lo[2];
          else if (narrowed && dn) dnBreak = hi[2];
        }
      }
      if (!Number.isNaN(upBreak) && cs[i].c < upBreak) { out[i] = -1; upBreak = NaN; }
      else if (!Number.isNaN(dnBreak) && cs[i].c > dnBreak) { out[i] = 1; dnBreak = NaN; }
    }
    return out;
  }},
  // ---- TradingView batch 4 (2026-12-19, page 4 of the scripts board) ----
  { name: "vsa_climax", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const vs = smaSeries(cs.map((c) => c.v || 0), 20);
    const atr = atrWilder(cs, 14);
    for (let i = 20; i < cs.length; i++) {
      if (vs[i] == null || Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const wide = cs[i].h - cs[i].l >= 1.5 * atr[i];
      const highVol = (cs[i].v || 0) >= 2 * vs[i]!;
      const run = (cs[i].c - cs[i - 20].c) / atr[i];
      // a wide, heavy bar at the end of a stretched run is a volume climax:
      // the move is spent, so the vote goes against the bar's close
      if (Math.abs(run) >= 3 && wide && highVol) out[i] = cs[i].c > cs[i].o ? -1 : 1;
    }
    return out;
  }},
  { name: "smvi_20", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 21; i < cs.length; i++) {
      let upSum = 0, upAbs = 0, dnSum = 0, dnAbs = 0;
      for (let w = i - 19; w <= i; w++) {
        const r = cs[w].c / cs[w - 1].c - 1;
        if (cs[w].v > cs[w - 1].v) { upSum += r; upAbs += Math.abs(r); }
        else { dnSum += r; dnAbs += Math.abs(r); }
      }
      const total = upAbs + dnAbs;
      if (!(total > 0)) continue;
      // money flow: the returns on rising volume against the returns on falling
      // volume — the vote goes with whichever side carries the money
      const idx = (upSum - dnSum) / total;
      if (idx > 0.2) out[i] = 1;
      else if (idx < -0.2) out[i] = -1;
    }
    return out;
  }},
  { name: "inside_bar_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    let inHi = NaN, inLo = NaN, age = 0;
    for (let i = 1; i < cs.length; i++) {
      if (cs[i].h <= cs[i - 1].h && cs[i].l >= cs[i - 1].l) {
        inHi = cs[i].h; inLo = cs[i].l; age = 0;
        continue;
      }
      age++;
      if (age > 10) { inHi = NaN; inLo = NaN; }
      if (Number.isNaN(inHi)) continue;
      // the first close outside the inside bar's range breaks the compression:
      // the vote goes with the break, and the level is spent
      if (cs[i].c > inHi) { out[i] = 1; inHi = NaN; inLo = NaN; }
      else if (cs[i].c < inLo) { out[i] = -1; inHi = NaN; inLo = NaN; }
    }
    return out;
  }},
  { name: "entropy_trend_50", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const closes = cs.map((c) => c.c);
    const s20 = smaSeries(closes, 20);
    for (let i = 50; i < cs.length; i++) {
      const h = signEntropyAt(cs, i, 50);
      if (h == null || h > 0.9 || s20[i] == null) continue;
      // a one-sided, orderly tape: the vote follows the 20-bar average
      out[i] = sgn(closes[i] - s20[i]!);
    }
    return out;
  }},
  // ---- TradingView batch 5 (2026-12-20, page 5 of the scripts board) ----
  { name: "ifvg_flip", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    const zones: { top: number; bot: number; dir: number; inv: boolean; age: number }[] = [];
    for (let i = 2; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      // 1. existing gaps: mitigation flips the zone's polarity, and the first
      // close out of an inverted zone votes with the side it broke toward
      for (let z = zones.length - 1; z >= 0; z--) {
        const zn = zones[z];
        zn.age++;
        if (zn.age > 100) { zones.splice(z, 1); continue; }
        if (!zn.inv) {
          if (zn.dir === 1) {
            if (cs[i].c < zn.bot) { zones.splice(z, 1); continue; }
            if (cs[i].c < zn.top) { zn.inv = true; continue; }
          } else {
            if (cs[i].c > zn.top) { zones.splice(z, 1); continue; }
            if (cs[i].c > zn.bot) { zn.inv = true; continue; }
          }
        } else {
          if (cs[i].c > zn.top) { if (!out[i]) out[i] = 1; zones.splice(z, 1); }
          else if (cs[i].c < zn.bot) { if (!out[i]) out[i] = -1; zones.splice(z, 1); }
        }
      }
      // 2. a three-bar fair-value gap of at least half an ATR opens a zone
      if (cs[i].l > cs[i - 2].h && cs[i].l - cs[i - 2].h >= 0.5 * atr[i]) {
        zones.push({ top: cs[i].l, bot: cs[i - 2].h, dir: 1, inv: false, age: 0 });
      } else if (cs[i].h < cs[i - 2].l && cs[i - 2].l - cs[i].h >= 0.5 * atr[i]) {
        zones.push({ top: cs[i - 2].l, bot: cs[i].h, dir: -1, inv: false, age: 0 });
      }
      if (zones.length > 8) zones.shift();
    }
    return out;
  }},
  { name: "liq_z_reversal", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 10);
    const upVol = cs.map((c) => (c.c > c.o ? c.v || 0 : 0));
    const dnVol = cs.map((c) => (c.c < c.o ? c.v || 0 : 0));
    // a directional-volume bar that is a 3σ outlier against the prior 50 bars
    // is a forced-liquidation print
    const upSpike = new Int8Array(cs.length), dnSpike = new Int8Array(cs.length);
    for (let i = 51; i < cs.length; i++) {
      let mu = 0, md = 0;
      for (let w = i - 50; w < i; w++) { mu += upVol[w]; md += dnVol[w]; }
      mu /= 50; md /= 50;
      let vu = 0, vd = 0;
      for (let w = i - 50; w < i; w++) { vu += (upVol[w] - mu) ** 2; vd += (dnVol[w] - md) ** 2; }
      const su = Math.sqrt(vu / 50), sd = Math.sqrt(vd / 50);
      if (su > 0 && (upVol[i] - mu) / su >= 3) upSpike[i] = 1;
      if (sd > 0 && (dnVol[i] - md) / sd >= 3) dnSpike[i] = 1;
    }
    let dir = 0, finalUpper = NaN, finalLower = NaN;
    let lastUp = -1e9, lastDn = -1e9;
    const TIMEOUT = 20;
    for (let i = 0; i < cs.length; i++) {
      if (upSpike[i]) lastUp = i;
      if (dnSpike[i]) lastDn = i;
      if (Number.isNaN(atr[i])) continue;
      const hl2 = (cs[i].h + cs[i].l) / 2;
      let bu = hl2 + 3 * atr[i], bl = hl2 - 3 * atr[i];
      if (!Number.isNaN(finalUpper)) {
        bu = cs[i - 1].c > finalUpper ? bu : Math.min(bu, finalUpper);
        bl = cs[i - 1].c < finalLower ? bl : Math.max(bl, finalLower);
      }
      const prev = dir;
      if (dir === 0) { dir = cs[i].c > hl2 ? 1 : -1; }
      else if (dir === 1 && cs[i].c < finalLower) dir = -1;
      else if (dir === -1 && cs[i].c > finalUpper) dir = 1;
      finalUpper = bu; finalLower = bl;
      // a SuperTrend flip within the timeout of a liquidation print confirms
      // the forced move is over: the vote goes with the flip
      if (prev !== 0 && dir !== prev) {
        if (dir === 1 && i - lastUp <= TIMEOUT) out[i] = 1;
        else if (dir === -1 && i - lastDn <= TIMEOUT) out[i] = -1;
      }
    }
    return out;
  }},
  { name: "simple_line_flip", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    let dir = 0, peak = NaN, trough = NaN;
    for (let i = 1; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const f = 2 * atr[i];
      if (dir === 0) {
        dir = cs[i].c >= cs[i - 1].c ? 1 : -1;
        peak = Math.max(cs[i].h, cs[i - 1].h);
        trough = Math.min(cs[i].l, cs[i - 1].l);
      } else if (dir === 1) {
        peak = Math.max(peak, cs[i].h);
        if (cs[i].c < peak - f) { dir = -1; trough = cs[i].l; }
      } else {
        trough = Math.min(trough, cs[i].l);
        if (cs[i].c > trough + f) { dir = 1; peak = cs[i].h; }
      }
      out[i] = dir;
    }
    return out;
  }},
  { name: "ob_zscore_retest", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const bodies = cs.map((c) => c.c - c.o);
    const abs = bodies.map(Math.abs);
    const zones: { top: number; bot: number; dir: number }[] = [];
    for (let i = 52; i < cs.length; i++) {
      // 1. a return into an order block that closes back out of it is a rejection
      for (let z = zones.length - 1; z >= 0; z--) {
        const zn = zones[z];
        if (zn.dir === 1) {
          if (cs[i].c < zn.bot) { zones.splice(z, 1); continue; }
          if (cs[i].l <= zn.top && cs[i].c > zn.top) { if (!out[i]) out[i] = 1; zones.splice(z, 1); }
        } else {
          if (cs[i].c > zn.top) { zones.splice(z, 1); continue; }
          if (cs[i].h >= zn.bot && cs[i].c < zn.bot) { if (!out[i]) out[i] = -1; zones.splice(z, 1); }
        }
      }
      // 2. an abnormal directional impulse: two same-side bodies whose sum is a
      // z-score outlier against the prior 50 bars' |body|
      let mean = 0;
      for (let w = i - 51; w <= i - 2; w++) mean += abs[w];
      mean /= 50;
      let va = 0;
      for (let w = i - 51; w <= i - 2; w++) va += (abs[w] - mean) ** 2;
      const sd = Math.sqrt(va / 50);
      if (!(sd > 0)) continue;
      const b1 = bodies[i - 1], b2 = bodies[i];
      if (!((b1 > 0 && b2 > 0) || (b1 < 0 && b2 < 0))) continue;
      const z = (b1 + b2) / (sd * Math.SQRT2);
      if (Math.abs(z) < 2.5) continue;
      // the block is the last opposite candle before the impulse (up to 3 back)
      for (let k = 2; k <= 4; k++) {
        const j = i - k;
        if (j < 0) break;
        if (b2 > 0 && bodies[j] < 0) { zones.push({ top: cs[j].h, bot: cs[j].l, dir: 1 }); break; }
        if (b2 < 0 && bodies[j] > 0) { zones.push({ top: cs[j].h, bot: cs[j].l, dir: -1 }); break; }
      }
      if (zones.length > 8) zones.shift();
    }
    return out;
  }},
  // ---- TradingView batch 6 (2026-12-20, page 6 of the scripts board) ----
  { name: "stoch_zscore_50", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const closes = cs.map((c) => c.c);
    // the z-score of price against its own 50-bar mean and deviation, then
    // stochastically normalised over its own recent range — an oscillator that
    // reads turns the same way on a quiet coin and a violent one
    const { mid, upper } = bollingerSeries(closes, 50, 1);
    const z: (number | null)[] = closes.map((_, i) =>
      i >= 49 && Number.isFinite(upper[i]) && upper[i] > mid[i]
        ? (closes[i] - mid[i]) / (upper[i] - mid[i])
        : null
    );
    for (let i = 99; i < cs.length; i++) {
      let lo = Infinity, hi = -Infinity, ok = true;
      for (let w = i - 49; w <= i; w++) {
        const v = z[w];
        if (v == null) { ok = false; break; }
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!ok || !(hi > lo)) continue;
      const k = (z[i]! - lo) / (hi - lo);
      // an extreme of the oscillator is faded back
      if (k > 0.8) out[i] = -1;
      else if (k < 0.2) out[i] = 1;
    }
    return out;
  }},
  { name: "key_level_cluster", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    const highs: number[] = [], lows: number[] = [];
    let resLevel = NaN, supLevel = NaN, sinceLevel = 0;
    // the price where the most confirmed swings agree, within one ATR: a level
    // several pivots share is the one the tape has actually reacted at
    const densest = (vals: number[], tol: number) => {
      let best = NaN, bestN = 0;
      for (const center of vals) {
        let n = 0;
        for (const v of vals) if (Math.abs(v - center) <= tol) n++;
        if (n > bestN) { bestN = n; best = center; }
      }
      return bestN >= 3 ? best : NaN;
    };
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) { highs.push(cs[p].h); if (highs.length > 8) highs.shift(); }
        if (piv.low) { lows.push(cs[p].l); if (lows.length > 8) lows.shift(); }
      }
      sinceLevel++;
      if (sinceLevel >= 10 && Number.isFinite(atr[i]) && atr[i] > 0 &&
        highs.length >= 3 && lows.length >= 3) {
        resLevel = densest(highs, atr[i]);
        supLevel = densest(lows, atr[i]);
        sinceLevel = 0;
      }
      // a close through a level several swings agree on breaks real supply or
      // demand, and the vote goes with the break
      if (i > 0 && Number.isFinite(resLevel) && cs[i - 1].c <= resLevel && cs[i].c > resLevel) out[i] = 1;
      else if (i > 0 && Number.isFinite(supLevel) && cs[i - 1].c >= supLevel && cs[i].c < supLevel) out[i] = -1;
    }
    return out;
  }},
  { name: "prev_day_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const hi = new Map<number, number>(), lo = new Map<number, number>();
    for (let i = 0; i < cs.length; i++) {
      const d = Math.floor(cs[i].t / 86400000);
      const ph = hi.get(d - 1), pl = lo.get(d - 1);
      // yesterday's range, projected over today: a close outside it has taken
      // the level the whole market watched, and the vote goes with the break
      if (ph != null && pl != null) {
        if (cs[i].c > ph) out[i] = 1;
        else if (cs[i].c < pl) out[i] = -1;
      }
      hi.set(d, Math.max(hi.get(d) ?? -Infinity, cs[i].h));
      lo.set(d, Math.min(lo.get(d) ?? Infinity, cs[i].l));
    }
    return out;
  }},
  { name: "avq_quality_band_20", family: "volatility", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const closes = cs.map((c) => c.c);
    // the share of each bar's range the body fills: a close on a full-bodied bar
    // is conviction, a close on a wick-heavy one is not
    const quality = cs.map((c) => {
      const range = c.h - c.l;
      return range > 0 ? Math.abs(c.c - c.o) / range : 0;
    });
    const q = smaSeries(quality, 14);
    const { mid, upper } = bollingerSeries(closes, 20, 1);
    for (let i = 20; i < cs.length; i++) {
      if (!Number.isFinite(upper[i]) || q[i] == null) continue;
      const sd = upper[i] - mid[i];
      if (!(sd > 0)) continue;
      // the bands widen with the tape's own bar quality: a breakout on wick-heavy
      // bars has to travel further before it counts
      const mult = 1 + 2 * q[i]!;
      if (cs[i].c > mid[i] + mult * sd) out[i] = 1;
      else if (cs[i].c < mid[i] - mult * sd) out[i] = -1;
    }
    return out;
  }},
  // ---- TradingView batch 7 (2026-12-20, page 7 of the scripts board) ----
  { name: "rmi_14_4", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const MOM = 4, LEN = 14;
    // the RMI runs the RSI over MOMENTUM instead of price: the change over 4
    // bars, then the up/down share of how that change itself moves over 14. It
    // reads acceleration where the RSI reads level, so it turns earlier on a
    // quiet coin and stays honest on a violent one.
    const mom: number[] = cs.map((c, i) => (i >= MOM ? c.c - cs[i - MOM].c : NaN));
    const up: number[] = [], dn: number[] = [];
    for (let i = 0; i < cs.length; i++) {
      if (i < MOM + 1 || Number.isNaN(mom[i]) || Number.isNaN(mom[i - 1])) { up.push(NaN); dn.push(NaN); continue; }
      const d = mom[i] - mom[i - 1];
      up.push(d > 0 ? d : 0);
      dn.push(d < 0 ? -d : 0);
    }
    let au = 0, ad = 0, count = 0;
    for (let i = MOM + 1; i < cs.length; i++) {
      if (Number.isNaN(up[i])) continue;
      if (count < LEN) { au += up[i]; ad += dn[i]; count++; if (count < LEN) continue; }
      else { au = au - au / LEN + up[i]; ad = ad - ad / LEN + dn[i]; }
      const total = au + ad;
      if (!(total > 0)) continue;
      const rmi = 100 * au / total;
      // the script's own reading: an extreme of the momentum index is faded
      if (rmi < 30) out[i] = 1;
      else if (rmi > 70) out[i] = -1;
    }
    return out;
  }},
  { name: "kalman_trend", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 10);
    // a one-dimensional Kalman filter: a random-walk state tracked against the
    // close, so each bar's estimate is the last one corrected by a share of the
    // surprise. The share (the gain) is the filter's own read of how much of a
    // move is signal: it opens up in a clean move and closes on noise.
    const Q = 0.01, R = 0.5;
    let est = cs[0].c, err = 1;
    const k: number[] = new Array(cs.length).fill(NaN);
    for (let i = 0; i < cs.length; i++) {
      err += Q;
      const gain = err / (err + R);
      est += gain * (cs[i].c - est);
      err *= 1 - gain;
      k[i] = est;
    }
    // the SuperTrend, run on the filtered price rather than the raw one: the
    // band is drawn around the estimate, so a wick that never moves the filter
    // cannot flip the trend
    let dir = 0, finalUpper = NaN, finalLower = NaN;
    for (let i = 0; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0) || Number.isNaN(k[i])) continue;
      let bu = k[i] + 3 * atr[i], bl = k[i] - 3 * atr[i];
      if (!Number.isNaN(finalUpper)) {
        bu = k[i - 1] > finalUpper ? bu : Math.min(bu, finalUpper);
        bl = k[i - 1] < finalLower ? bl : Math.max(bl, finalLower);
      }
      if (dir === 0) { dir = k[i] > k[i - 1] ? 1 : -1; }
      else if (dir === 1 && k[i] < finalLower) dir = -1;
      else if (dir === -1 && k[i] > finalUpper) dir = 1;
      finalUpper = bu; finalLower = bl;
      if (i >= 10) out[i] = dir as 1 | -1;
    }
    return out;
  }},
  { name: "hilbert_resonance", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const MIN_P = 6, MAX_P = 32, WIN = 48;
    const NP = MAX_P - MIN_P + 1;
    // the dominant cycle, the way Ehlers reads it: sweep candidate periods and
    // keep the one whose sine and cosine projections of the window carry the
    // most power. That period is the tape's own beat, not a fixed 14.
    //
    // The projection is a sliding sum, so it is rolled forward instead of
    // recomputed: R(i) = x[i] + e^-iw R(i-1) - x[i-WIN] e^-iwWIN, the standard
    // sliding transform. The same sum, one complex step a bar rather than 48 —
    // this row is read on every scan, where the naive sweep cost 5.6 seconds.
    const cr = new Float64Array(NP), ci = new Float64Array(NP);
    const pr = new Float64Array(NP), pi = new Float64Array(NP);
    const dcRe = new Float64Array(NP), dcIm = new Float64Array(NP);
    for (let q = 0; q < NP; q++) {
      const th = (2 * Math.PI) / (MIN_P + q);
      cr[q] = Math.cos(th); ci[q] = -Math.sin(th);        // e^-iθ
      pr[q] = Math.cos(th * WIN); pi[q] = -Math.sin(th * WIN); // e^-iθWIN
      // the projection of a constant over the window, so a demeaned window is a
      // subtraction rather than a recomputation
      let dr = 0, di = 0;
      for (let k = 0; k < WIN; k++) { dr += Math.cos(th * k); di -= Math.sin(th * k); }
      dcRe[q] = dr; dcIm[q] = di;
    }
    const re = new Float64Array(NP), im = new Float64Array(NP);
    for (let i = 0; i < cs.length; i++) {
      const x = cs[i].c;
      const gone = i - WIN >= 0 ? cs[i - WIN].c : 0;
      for (let q = 0; q < NP; q++) {
        const r0 = re[q], i0 = im[q];
        re[q] = x + (r0 * cr[q] - i0 * ci[q]) - gone * pr[q];
        im[q] = (r0 * ci[q] + i0 * cr[q]) - gone * pi[q];
      }
      if (i < WIN - 1) continue;
      // the window is demeaned first, or the price level itself (the DC term)
      // leaks into the low periods and the sweep picks a level, not a cycle
      let mean = 0;
      for (let w = 0; w < WIN; w++) mean += cs[i - w].c;
      mean /= WIN;
      let bestP = 0, bestPow = 0;
      for (let q = 0; q < NP; q++) {
        const rr = re[q] - mean * dcRe[q], ii = im[q] - mean * dcIm[q];
        const pow = rr * rr + ii * ii;
        if (pow > bestPow) { bestPow = pow; bestP = MIN_P + q; }
      }
      if (!bestP) continue;
      // the stochastic of price over that period: an extreme of the tape's own
      // cycle is faded back
      const hi = highestHigh(cs, i, bestP), lo = lowestLow(cs, i, bestP);
      if (!(hi > lo)) continue;
      const k = (cs[i].c - lo) / (hi - lo);
      if (k > 0.8) out[i] = -1;
      else if (k < 0.2) out[i] = 1;
    }
    return out;
  }},
  { name: "diamond_pattern", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const hi: number[] = [], lo: number[] = [];
    let upBreak = NaN, dnBreak = NaN;
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) { hi.push(cs[p].h); if (hi.length > 3) hi.shift(); }
        if (piv.low) { lo.push(cs[p].l); if (lo.length > 3) lo.shift(); }
        if (hi.length === 3 && lo.length === 3) {
          const r1 = hi[0] - lo[0], r2 = hi[1] - lo[1], r3 = hi[2] - lo[2];
          // a diamond: the range opens out to a widest point and then closes in
          // again, the highs and lows both spreading and then contracting
          const widest = r2 > r1 && r2 > r3;
          const spread = hi[1] > hi[0] && hi[1] > hi[2] && lo[1] < lo[0] && lo[1] < lo[2];
          const closing = hi[2] < hi[1] && lo[2] > lo[1];
          // the formation resolves with a close through the contracting edge
          if (widest && spread && closing) { upBreak = hi[2]; dnBreak = lo[2]; }
        }
      }
      if (!Number.isNaN(upBreak) && cs[i].c > upBreak) { out[i] = 1; upBreak = NaN; dnBreak = NaN; }
      else if (!Number.isNaN(dnBreak) && cs[i].c < dnBreak) { out[i] = -1; upBreak = NaN; dnBreak = NaN; }
    }
    return out;
  }},
  // ---- TradingView batch 8 (2026-12-20, pages 8-13 of the scripts board) ----
  { name: "emv_14", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    // Ease of Movement: how far the midpoint travelled per unit of volume, in
    // range units. Positive means the tape moves on little volume — the same
    // distance for less effort — which is what a trend looks like from the
    // volume side.
    const emv: number[] = cs.map((c, i) => {
      if (i === 0) return 0;
      const mid = (c.h + c.l) / 2, prevMid = (cs[i - 1].h + cs[i - 1].l) / 2;
      const range = c.h - c.l, v = c.v || 0;
      if (!(range > 0) || !(v > 0)) return 0;
      return ((mid - prevMid) * range) / v;
    });
    const avg = smaSeries(emv, 14);
    for (let i = 14; i < cs.length; i++) {
      if (avg[i] == null) continue;
      out[i] = sgn(avg[i]!);
    }
    return out;
  }},
  { name: "variance_ratio_20", family: "volatility", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const K = 5, W = 100;
    const variance = (xs: number[]) => {
      if (xs.length < 2) return NaN;
      let m = 0;
      for (const x of xs) m += x;
      m /= xs.length;
      let s = 0;
      for (const x of xs) s += (x - m) * (x - m);
      return s / (xs.length - 1);
    };
    for (let i = W + K; i < cs.length; i++) {
      const r1: number[] = [], rk: number[] = [];
      for (let w = i - W + 1; w <= i; w++) {
        r1.push(Math.log(cs[w].c / cs[w - 1].c));
        rk.push(Math.log(cs[w].c / cs[w - K].c));
      }
      const v1 = variance(r1), vk = variance(rk);
      if (!(v1 > 0) || !Number.isFinite(vk)) continue;
      // Lo-MacKinlay: a five-bar move that varies more than five one-bar moves
      // would is a tape that carries its own direction; less, and it gives back
      const vr = vk / (K * v1);
      const move = cs[i].c - cs[i - K].c;
      if (!move) continue;
      if (vr > 1.2) out[i] = sgn(move);
      else if (vr < 0.8) out[i] = -sgn(move);
    }
    return out;
  }},
  { name: "vw_rsi_14", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const P = 14;
    let au = 0, ad = 0, count = 0;
    for (let i = 1; i < cs.length; i++) {
      const dc = cs[i].c - cs[i - 1].c;
      const v = cs[i].v || 0;
      const u = dc > 0 ? dc * v : 0;
      const d = dc < 0 ? -dc * v : 0;
      if (count < P) { au += u; ad += d; count++; if (count < P) continue; }
      else { au = au - au / P + u; ad = ad - ad / P + d; }
      const tot = au + ad;
      if (!(tot > 0)) continue;
      // the RSI with each bar's move weighted by the volume behind it: a fall
      // the crowd traded reads more oversold than a drift on no volume
      const r = (100 * au) / tot;
      if (r < 30) out[i] = 1;
      else if (r > 70) out[i] = -1;
    }
    return out;
  }},
  { name: "fisher_rsi_14", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const rsi = rsiSeries(cs.map((c) => c.c), 14);
    const P = 14;
    let val = 0, fish = 0;
    for (let i = 0; i < cs.length; i++) {
      if (rsi[i] == null) continue;
      let lo = Infinity, hi = -Infinity, ok = true;
      for (let w = i - P + 1; w <= i; w++) {
        const v = rsi[w];
        if (v == null) { ok = false; break; }
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!ok || !(hi > lo)) continue;
      // the Fisher transform Ehlers applies to price, applied to the RSI: the
      // index's own position in its recent range, sharpened at the tails so the
      // turns stand out of the middle
      val = clamp(0.66 * ((rsi[i]! - lo) / (hi - lo) - 0.5) + 0.67 * val, -0.99, 0.99);
      fish = 0.5 * Math.log((1 + val) / (1 - val)) + 0.5 * fish;
      if (fish > 1.5) out[i] = -1;
      else if (fish < -1.5) out[i] = 1;
    }
    return out;
  }},
  { name: "spectral_entropy_64", family: "volatility", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const W = 64, NF = 16;
    const s20 = smaSeries(cs.map((c) => c.c), 20);
    const x = new Float64Array(W);
    const pow = new Float64Array(NF);
    for (let i = W; i < cs.length; i++) {
      // spectral entropy of the last 64 one-bar returns: how many frequencies
      // the tape spends its variance on, as a share of the maximum
      let mean = 0;
      for (let k = 0; k < W; k++) { x[k] = Math.log(cs[i - k].c / cs[i - k - 1].c); mean += x[k]; }
      mean /= W;
      let tot = 0;
      for (let f = 0; f < NF; f++) {
        const th = (2 * Math.PI * (f + 1)) / W;
        let re = 0, im = 0;
        for (let k = 0; k < W; k++) {
          const v = x[k] - mean, a = th * k;
          re += v * Math.cos(a);
          im += v * Math.sin(a);
        }
        pow[f] = re * re + im * im;
        tot += pow[f];
      }
      if (!(tot > 0)) continue;
      let h = 0;
      for (let f = 0; f < NF; f++) {
        const p = pow[f] / tot;
        if (p > 0) h -= p * Math.log(p);
      }
      // a concentrated spectrum is a tape with a beat; a flat one is noise, and
      // noise has no direction to follow
      if (h / Math.log(NF) < 0.75 && s20[i] != null) out[i] = sgn(cs[i].c - s20[i]!);
    }
    return out;
  }},
  { name: "zlema_trend_50", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const P = 50, lag = Math.floor((P - 1) / 2);
    // the zero-lag EMA removes the average's own lag first: each close is
    // pushed by how far it has already travelled over `lag` bars, and only then
    // smoothed
    const src: number[] = cs.map((c, i) => (i >= lag ? c.c + (c.c - cs[i - lag].c) : c.c));
    const z = emaSeries(src, P);
    for (let i = 1; i < cs.length; i++) {
      if (z[i] == null || z[i - 1] == null) continue;
      out[i] = sgn(z[i]! - z[i - 1]!);
    }
    return out;
  }},
  { name: "ha_roc_percentile", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    // Heikin-Ashi closes: each bar's own average blended with the last, so a
    // single spike cannot set the read
    const ha = new Float64Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const hc = (cs[i].o + cs[i].h + cs[i].l + cs[i].c) / 4;
      ha[i] = i === 0 ? hc : (ha[i - 1] + hc) / 2;
    }
    const ROC = 10, LOOK = 100;
    const roc = (w: number) => ha[w] / ha[w - ROC] - 1;
    for (let i = ROC + LOOK; i < cs.length; i++) {
      const r = roc(i);
      let below = 0;
      for (let w = i - LOOK + 1; w <= i; w++) if (roc(w) < r) below++;
      // where this bar's smoothed rate of change sits among its own last 100:
      // the top decile is a tape moving faster than it usually manages
      const pct = below / LOOK;
      if (pct > 0.9) out[i] = 1;
      else if (pct < 0.1) out[i] = -1;
    }
    return out;
  }},
  { name: "vpsa_absorption", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const av = smaSeries(cs.map((c) => c.v || 0), 20);
    const atr = atrWilder(cs, 14);
    for (let i = 25; i < cs.length; i++) {
      if (av[i] == null || !(av[i]! > 0) || Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      // effort without result: heavy volume, next to no range. Someone is
      // taking the other side of the move that got here.
      const heavy = (cs[i].v || 0) >= 1.5 * av[i]!;
      const narrow = cs[i].h - cs[i].l <= 0.6 * atr[i];
      if (!heavy || !narrow) continue;
      const prior = cs[i].c - cs[i - 5].c;
      if (!prior) continue;
      out[i] = prior > 0 ? -1 : 1;
    }
    return out;
  }},
  // ---- TradingView batch 9 (2026-12-20, the sibling categories of the board) ----
  // The technical-analysis board ends at page 13, so this batch reads the
  // categories beside it: mean reversion, trend analysis, support/resistance,
  // oscillators and moving averages.
  { name: "half_life_bands", family: "volatility", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const HALF = 20;
    const alpha = 1 - Math.pow(0.5, 1 / HALF);
    // bands whose mean and deviation both forget at a half-life instead of
    // dropping the 21st bar whole: the tape's own pace sets the memory
    let mean = cs[0].c, varr = 0;
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i].c;
      mean = alpha * p + (1 - alpha) * mean;
      const d = p - mean;
      varr = alpha * d * d + (1 - alpha) * varr;
      if (i < 3 * HALF) continue;
      const sd = Math.sqrt(varr);
      if (!(sd > 0)) continue;
      if (p > mean + 2 * sd) out[i] = -1;
      else if (p < mean - 2 * sd) out[i] = 1;
    }
    return out;
  }},
  { name: "mad_bands_20", family: "volatility", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const P = 20;
    const win: number[] = [];
    const dev: number[] = [];
    for (let i = 0; i < cs.length; i++) {
      win.push(cs[i].c);
      if (win.length > P) win.shift();
      if (i < P) continue;
      const sorted = [...win].sort((a, b) => a - b);
      const median = sorted[P >> 1];
      dev.length = 0;
      for (const v of sorted) dev.push(Math.abs(v - median));
      dev.sort((a, b) => a - b);
      // the median absolute deviation: a spread that one wild bar cannot inflate,
      // scaled by 1.4826 to read like a standard deviation on a normal tape
      const mad = 1.4826 * dev[P >> 1];
      if (!(mad > 0)) continue;
      if (cs[i].c > median + 2.5 * mad) out[i] = -1;
      else if (cs[i].c < median - 2.5 * mad) out[i] = 1;
    }
    return out;
  }},
  { name: "ma_gap_mix", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const closes = cs.map((c) => c.c);
    const pairs: [number, number][] = [[9, 21], [21, 50], [50, 100], [100, 200]];
    const series = pairs.map(([f, s]) => [emaSeries(closes, f), emaSeries(closes, s)] as const);
    for (let i = 0; i < cs.length; i++) {
      // the four classic crosses as one number: the average percent gap between
      // each fast average and its slow partner, so a stack reads as one voice
      let sum = 0, n = 0;
      for (const [f, s] of series) {
        const a = f[i], b = s[i];
        if (a == null || b == null || !(b > 0)) continue;
        sum += (a / b - 1) * 100;
        n++;
      }
      if (n < 4) continue;
      out[i] = sgn(sum / n);
    }
    return out;
  }},
  { name: "whipsaw_regime", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const s50 = smaSeries(cs.map((c) => c.c), 50);
    const P = 20;
    const side = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) if (s50[i] != null) side[i] = sgn(cs[i].c - s50[i]!);
    let crossings = 0;
    for (let i = 1; i < cs.length; i++) {
      if (i > P && side[i - P] !== 0 && side[i - P - 1] !== 0 && side[i - P] !== side[i - P - 1]) crossings--;
      if (side[i] !== 0 && side[i - 1] !== 0 && side[i] !== side[i - 1]) crossings++;
      if (i < P + 1 || s50[i] == null) continue;
      // a tape that keeps crossing its own average has no side to take; only a
      // clean one is followed
      if (crossings <= 4) out[i] = side[i];
    }
    return out;
  }},
  { name: "cup_handle", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    const highs: { p: number; h: number }[] = [], lows: { p: number; l: number }[] = [];
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) { highs.push({ p, h: cs[p].h }); if (highs.length > 6) highs.shift(); }
        if (piv.low) { lows.push({ p, l: cs[p].l }); if (lows.length > 6) lows.shift(); }
      }
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      // a cup: two rims at about the same height with a rounded dip between them
      // at least two ATR deep, and the handle — the low since the right rim —
      // holding above the middle of the cup. Every pair of recent rims is tried,
      // not just the last two: a later pivot of its own must not blind the read.
      //
      // The cup is re-read on every bar rather than armed once: a handle that
      // gives the middle back after the rims were set voids the pattern, and a
      // latched level would keep voting on a cup that no longer exists.
      let upBreak = NaN, dnBreak = NaN;
      for (let q = highs.length - 1; q > 0; q--) {
        const b = highs[q];
        if (b.p >= i) continue;
        for (let r = q - 1; r >= 0; r--) {
          const a = highs[r];
          if (Math.abs(a.h - b.h) > atr[i]) continue;
          let dip = Infinity, dipAt = -1;
          for (let w = a.p; w <= b.p; w++) if (cs[w].l < dip) { dip = cs[w].l; dipAt = w; }
          const depth = Math.min(a.h, b.h) - dip;
          if (!(depth >= 2 * atr[i]) || dipAt <= a.p) continue;
          let handle = Infinity;
          for (let w = b.p; w <= i; w++) if (cs[w].l < handle) handle = cs[w].l;
          const mid = dip + depth / 2;
          if (handle > mid) { upBreak = Math.max(a.h, b.h); break; }
        }
        if (!Number.isNaN(upBreak)) break;
      }
      for (let q = lows.length - 1; q > 0; q--) {
        const b = lows[q];
        if (b.p >= i) continue;
        for (let r = q - 1; r >= 0; r--) {
          const a = lows[r];
          if (Math.abs(a.l - b.l) > atr[i]) continue;
          let peak = -Infinity, peakAt = -1;
          for (let w = a.p; w <= b.p; w++) if (cs[w].h > peak) { peak = cs[w].h; peakAt = w; }
          const depth = peak - Math.max(a.l, b.l);
          if (!(depth >= 2 * atr[i]) || peakAt <= a.p) continue;
          let handle = -Infinity;
          for (let w = b.p; w <= i; w++) if (cs[w].h > handle) handle = cs[w].h;
          const mid = peak - depth / 2;
          if (handle < mid) { dnBreak = Math.min(a.l, b.l); break; }
        }
        if (!Number.isNaN(dnBreak)) break;
      }
      if (!Number.isNaN(upBreak) && cs[i].c > upBreak) out[i] = 1;
      else if (!Number.isNaN(dnBreak) && cs[i].c < dnBreak) out[i] = -1;
    }
    return out;
  }},
  { name: "auto_trendline_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const highs: { p: number; h: number }[] = [], lows: { p: number; l: number }[] = [];
    let upLine = NaN, dnLine = NaN, upAge = 0, dnAge = 0;
    for (let i = 0; i < cs.length; i++) {
      const p = i - 2;
      if (p >= 2) {
        const piv = pivotAt(cs, p, 2);
        if (piv.high) { highs.push({ p, h: cs[p].h }); if (highs.length > 4) highs.shift(); }
        if (piv.low) { lows.push({ p, l: cs[p].l }); if (lows.length > 4) lows.shift(); }
      }
      // the line through the last two swing lows, projected forward: a close
      // under it has broken the trend the tape was drawing
      if (lows.length >= 2) {
        const [a, b] = lows.slice(-2);
        if (b.p > a.p && b.l > a.l) {
          const slope = (b.l - a.l) / (b.p - a.p);
          upLine = a.l + slope * (i - a.p);
          upAge = 0;
        }
      }
      if (highs.length >= 2) {
        const [a, b] = highs.slice(-2);
        if (b.p > a.p && b.h < a.h) {
          const slope = (b.h - a.h) / (b.p - a.p);
          dnLine = a.h + slope * (i - a.p);
          dnAge = 0;
        }
      }
      upAge++; dnAge++;
      if (upAge > 60) upLine = NaN;
      if (dnAge > 60) dnLine = NaN;
      if (!Number.isNaN(upLine) && cs[i].c < upLine) { out[i] = -1; upLine = NaN; }
      else if (!Number.isNaN(dnLine) && cs[i].c > dnLine) { out[i] = 1; dnLine = NaN; }
    }
    return out;
  }},
  { name: "seven_bar_low", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const s50 = smaSeries(cs.map((c) => c.c), 50);
    for (let i = 50; i < cs.length; i++) {
      if (s50[i] == null) continue;
      const above = cs[i].c > s50[i]!;
      // a fresh seven-bar extreme inside the prevailing trend: the dip the
      // pullback buyer waits for, or the rally the seller fades
      if (cs[i].l <= lowestLow(cs, i, 7) && above) out[i] = 1;
      else if (cs[i].h >= highestHigh(cs, i, 7) && !above) out[i] = -1;
    }
    return out;
  }},
  { name: "conditional_persistence_200", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const LOOK = 200, H = 5;
    for (let i = LOOK + H; i < cs.length; i++) {
      // how often a move this size has continued, on this coin's own tape: the
      // conditional distribution, not a fixed rule
      const now = cs[i].c / cs[i - H].c - 1;
      if (!now) continue;
      const target = Math.abs(now);
      let same = 0, total = 0;
      for (let w = i - LOOK; w + H <= i; w++) {
        const back = cs[w].c / cs[w - H].c - 1;
        if (Math.sign(back) !== Math.sign(now)) continue;
        if (Math.abs(back) < 0.7 * target || Math.abs(back) > 1.3 * target) continue;
        const fwd = cs[w + H].c / cs[w].c - 1;
        total++;
        if (Math.sign(fwd) === Math.sign(now)) same++;
      }
      if (total < 20) continue;
      const rate = same / total;
      if (rate > 0.58) out[i] = sgn(now);
      else if (rate < 0.42) out[i] = -sgn(now);
    }
    return out;
  }},
  // ---- TradingView batch 10 (2026-12-20, mean reversion page 2 of the scripts board) ----
  { name: "turtle_soup_20", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 20; i < cs.length; i++) {
      const hh = highestHigh(cs, i - 1, 20), ll = lowestLow(cs, i - 1, 20);
      // a push through a 20-bar extreme that closes back inside the range: the
      // breakout failed, and the vote goes against the attempt
      if (cs[i].h > hh && cs[i].c < hh) out[i] = -1;
      else if (cs[i].l < ll && cs[i].c > ll) out[i] = 1;
    }
    return out;
  }},
  { name: "kaufman_er_20", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 20; i < cs.length; i++) {
      let path = 0;
      for (let w = i - 19; w <= i; w++) path += Math.abs(cs[w].c - cs[w - 1].c);
      const move = cs[i].c - cs[i - 20].c;
      // Kaufman's efficiency ratio: how much of the path the move took. Only a
      // straight path is followed; a noisy one is left alone.
      if (path > 0 && Math.abs(move) / path >= 0.3) out[i] = sgn(move);
    }
    return out;
  }},
  { name: "rsi_hook_14", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const r = rsiSeries(cs.map((c) => c.c), 14);
    for (let i = 2; i < cs.length; i++) {
      const a = r[i - 2], b = r[i - 1], c = r[i];
      if (a == null || b == null || c == null) continue;
      // the RSI turns back up out of the lower band, or down out of the upper:
      // the extreme is letting go, and the vote goes with the turn
      if (b < a && c > b && b < 30) out[i] = 1;
      else if (b > a && c < b && b > 70) out[i] = -1;
    }
    return out;
  }},
  // ---- TradingView batch 11 (2026-12-20, mean reversion page 3 of the scripts board) ----
  { name: "ha_deviation", family: "volatility", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    let haOpen = (cs[0].o + cs[0].c) / 2;
    for (let i = 0; i < cs.length; i++) {
      const haClose = (cs[i].o + cs[i].h + cs[i].l + cs[i].c) / 4;
      haOpen = i === 0 ? haOpen : (haOpen + haClose) / 2;
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      // the distance the real close has travelled from its Heikin-Ashi
      // smoothed path, in ATR units: a stretched print (top 1% of bars) is faded
      const dev = (cs[i].c - haClose) / atr[i];
      if (dev >= 1.0) out[i] = -1;
      else if (dev <= -1.0) out[i] = 1;
    }
    return out;
  }},
  { name: "stopping_volume_retrace", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const e20 = emaSeries(cs.map((c) => c.c), 20);
    const atr = atrWilder(cs, 14);
    const vs = smaSeries(cs.map((c) => c.v || 0), 20);
    for (let i = 20; i < cs.length; i++) {
      if (e20[i] == null || vs[i] == null || Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const range = cs[i].h - cs[i].l;
      if (!(range > 0)) continue;
      const ext = (cs[i].c - e20[i]!) / atr[i];
      const highVol = (cs[i].v || 0) >= 1.5 * vs[i]!;
      const upperWick = (cs[i].h - Math.max(cs[i].o, cs[i].c)) / range;
      const lowerWick = (Math.min(cs[i].o, cs[i].c) - cs[i].l) / range;
      // stretched far from the 20 average on heavy volume, with a rejection
      // wick at the extreme: the move met supply and is expected to retrace
      if (ext >= 2 && highVol && upperWick >= 0.4) out[i] = -1;
      else if (ext <= -2 && highVol && lowerWick >= 0.4) out[i] = 1;
    }
    return out;
  }},
  { name: "streak_extension", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const run = new Int16Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const d = sgn(cs[i].c - cs[i - 1].c);
      if (d === 0) continue;
      run[i] = d > 0 ? (run[i - 1] > 0 ? run[i - 1] + 1 : 1) : (run[i - 1] < 0 ? run[i - 1] - 1 : -1);
    }
    const LOOK = 250;
    for (let i = LOOK; i < cs.length; i++) {
      const k = run[i];
      if (Math.abs(k) < 3) continue;
      const d = sgn(k);
      let hits = 0, total = 0, same = 0, bars = 0;
      for (let w = i - LOOK; w < i - 1; w++) {
        const step = sgn(cs[w + 1].c - cs[w].c);
        if (step === d) same++;
        bars++;
        if (run[w] !== k) continue;
        total++;
        if (step === d) hits++;
      }
      if (total < 15 || bars === 0) continue;
      const base = same / bars;
      const rate = hits / total;
      // this coin's own tape: whether a run of this exact length continues
      if (rate >= base + 0.05) out[i] = d;
      else if (rate <= base - 0.05) out[i] = -d;
    }
    return out;
  }},
  // ---- TradingView batch 12 (2026-12-20, mean reversion page 4 of the scripts board) ----
  { name: "reversal_band_reject", family: "volatility", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const basis = emaSeries(cs.map((c) => c.c), 20);
    for (let i = 21; i < cs.length; i++) {
      if (basis[i] == null) continue;
      // the band is the size of the moves the tape has actually been making:
      // two average close-to-close moves around the 20 average
      let move = 0;
      for (let w = i - 19; w <= i; w++) move += Math.abs(cs[w].c - cs[w - 1].c);
      const band = (move / 20) * 2;
      if (!(band > 0)) continue;
      // a wick through the band that closes back inside: the stretch was
      // rejected, and the vote goes back toward the basis
      if (cs[i].h > basis[i]! + band && cs[i].c < basis[i]! + band) out[i] = -1;
      else if (cs[i].l < basis[i]! - band && cs[i].c > basis[i]! - band) out[i] = 1;
    }
    return out;
  }},
  { name: "rsi_bb_revert", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const closes = cs.map((c) => c.c);
    const r = rsiSeries(closes, 14);
    const bb = bollingerSeries(closes, 20, 2);
    for (let i = 21; i < cs.length; i++) {
      if (r[i] == null || r[i - 1] == null) continue;
      if (!Number.isFinite(bb.lower[i]) || !Number.isFinite(bb.upper[i])) continue;
      const taggedLow = cs[i].l <= bb.lower[i] || cs[i - 1].l <= bb.lower[i - 1];
      const taggedHigh = cs[i].h >= bb.upper[i] || cs[i - 1].h >= bb.upper[i - 1];
      // a tag of the band with the RSI turning back out of its extreme
      if (taggedLow && r[i]! > r[i - 1]! && r[i - 1]! < 30) out[i] = 1;
      else if (taggedHigh && r[i]! < r[i - 1]! && r[i - 1]! > 70) out[i] = -1;
    }
    return out;
  }},
  { name: "p_reversion", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const e20 = emaSeries(cs.map((c) => c.c), 20);
    const atr = atrWilder(cs, 14);
    let prevExt = NaN;
    for (let i = 1; i < cs.length; i++) {
      if (e20[i] == null || Number.isNaN(atr[i]) || !(atr[i] > 0)) { prevExt = NaN; continue; }
      const ext = (cs[i].c - e20[i]!) / atr[i];
      if (Number.isFinite(prevExt)) {
        // stretched away from the average and now beginning to unwind: the
        // extension has stopped growing and the vote goes back to the mean
        if (ext >= 1.5 && ext < prevExt) out[i] = -1;
        else if (ext <= -1.5 && ext > prevExt) out[i] = 1;
      }
      prevExt = ext;
    }
    return out;
  }},
  // ---- batch 13 (2026-12-21): Nison's candlestick patterns the pool lacked ----
  // three_white_soldiers was the best find of the script batches, so the whole
  // classical vocabulary is being priced. These are the shapes that were not
  // already here; each is an event vote on the bar the pattern completes.
  { name: "inverted_hammer", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const e50 = emaSeries(cs.map((c) => c.c), 50);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      // same silhouette as the hanging man but at the foot of a decline: a long
      // upper shadow and a small body near the low, with price under its own
      // 50-bar average
      if (s && e50[i] != null && s.bodyFrac <= 0.3 && s.upperFrac >= 0.55 && s.lowerFrac <= 0.12 && cs[i].c < e50[i]!) out[i] = 1;
    }
    return out;
  }},
  { name: "dragonfly_doji", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      // open, high and close all but equal, with a long tail beneath: the sellers
      // took it down and could not hold it
      if (s && s.bodyFrac <= 0.1 && s.upperFrac <= 0.1 && s.lowerFrac >= 0.6) out[i] = 1;
    }
    return out;
  }},
  { name: "long_legged_doji", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const e50 = emaSeries(cs.map((c) => c.c), 50);
    for (let i = 0; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (!s || e50[i] == null) continue;
      // a doji with tails both ways: neither side won, so the move into it is
      // the one that is exhausted
      if (s.bodyFrac <= 0.1 && s.upperFrac >= 0.35 && s.lowerFrac >= 0.35) {
        out[i] = cs[i].c < e50[i]! ? 1 : -1;
      }
    }
    return out;
  }},
  { name: "spinning_top", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 3; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (!s) continue;
      // a small body between two real shadows after a decisive run: the drive has
      // stopped, and the vote goes back against it
      const prior = cs[i - 1].c - cs[i - 3].c;
      if (!prior) continue;
      if (s.bodyFrac <= 0.3 && s.upperFrac >= 0.25 && s.lowerFrac >= 0.25) out[i] = prior > 0 ? -1 : 1;
    }
    return out;
  }},
  { name: "belt_hold_bullish", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (!s || !s.bullish) continue;
      // a full-bodied bar that opens on its own low and never looks back
      if (s.bodyFrac >= 0.8 && (Math.min(cs[i].o, cs[i].c) - cs[i].l) / s.range <= 0.1) out[i] = 1;
    }
    return out;
  }},
  { name: "belt_hold_bearish", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (!s || s.bullish) continue;
      if (s.bodyFrac >= 0.8 && (cs[i].h - Math.max(cs[i].o, cs[i].c)) / s.range <= 0.1) out[i] = -1;
    }
    return out;
  }},
  { name: "kicking_bullish", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b) continue;
      // two marubozu of opposite colour with a gap between them: the strongest
      // single reversal in the vocabulary
      if (!a.bullish && b.bullish && a.bodyFrac >= 0.8 && b.bodyFrac >= 0.8 && cs[i].l > cs[i - 1].h) out[i] = 1;
    }
    return out;
  }},
  { name: "kicking_bearish", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 1; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b) continue;
      if (a.bullish && !b.bullish && a.bodyFrac >= 0.8 && b.bodyFrac >= 0.8 && cs[i].h < cs[i - 1].l) out[i] = -1;
    }
    return out;
  }},
  { name: "rising_three_methods", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 4; i < cs.length; i++) {
      const first = shape(cs[i - 4]), last = shape(cs[i]);
      if (!first || !last || !first.bullish || !last.body) continue;
      // a long white bar, three small bars held inside its range, then a second
      // long white bar: the pause in a trend, resolved the same way
      let inside = true;
      for (let k = i - 3; k <= i - 1; k++) {
        if (cs[k].h > cs[i - 4].h || cs[k].l < cs[i - 4].l) { inside = false; break; }
      }
      if (inside && first.bodyFrac >= 0.5 && last.bullish && cs[i].c > cs[i - 4].c) out[i] = 1;
    }
    return out;
  }},
  { name: "falling_three_methods", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 4; i < cs.length; i++) {
      const first = shape(cs[i - 4]), last = shape(cs[i]);
      if (!first || !last || first.bullish || !last.body) continue;
      let inside = true;
      for (let k = i - 3; k <= i - 1; k++) {
        if (cs[k].h > cs[i - 4].h || cs[k].l < cs[i - 4].l) { inside = false; break; }
      }
      if (inside && first.bodyFrac >= 0.5 && !last.bullish && cs[i].c < cs[i - 4].c) out[i] = -1;
    }
    return out;
  }},
  { name: "three_inside_up", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const a = shape(cs[i - 2]), b = shape(cs[i - 1]);
      if (!a || !b || a.bullish) continue;
      // a harami (the small bar inside the big down bar) confirmed by a close
      // above the big bar's open: the reversal is no longer just indecision
      const inside = cs[i - 1].h <= cs[i - 2].h && cs[i - 1].l >= cs[i - 2].l;
      if (inside && cs[i].c > cs[i - 2].o) out[i] = 1;
    }
    return out;
  }},
  { name: "three_inside_down", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const a = shape(cs[i - 2]);
      if (!a || !a.bullish) continue;
      const inside = cs[i - 1].h <= cs[i - 2].h && cs[i - 1].l >= cs[i - 2].l;
      if (inside && cs[i].c < cs[i - 2].o) out[i] = -1;
    }
    return out;
  }},
  { name: "two_crows", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const hi = shape(cs[i - 2]), a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!hi || !a || !b || !hi.bullish || a.bullish || b.bullish) continue;
      // two black bars after a high, the first gapping up and closing lower than
      // the bar before it, the second opening higher still and closing lower
      if (cs[i - 1].o > cs[i - 2].c && cs[i].o > cs[i - 1].o && cs[i].c < cs[i - 1].c) out[i] = -1;
    }
    return out;
  }},
  { name: "advance_block", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 2; i < cs.length; i++) {
      const a = shape(cs[i - 2]), b = shape(cs[i - 1]), c = shape(cs[i]);
      if (!a || !b || !c || !a.bullish || !b.bullish || !c.bullish) continue;
      // three rising white bars whose bodies keep shrinking: the rally is running
      // out of participants, so the vote fades it
      if (b.body < a.body && c.body < b.body && cs[i].c > cs[i - 1].c && cs[i - 1].c > cs[i - 2].c) out[i] = -1;
    }
    return out;
  }},
  { name: "tweezer_bottom", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 1; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const a = shape(cs[i - 1]);
      // two bars sharing a low within a tenth of an ATR: the level was tested
      // twice and held, so the vote goes long
      if (a && Math.abs(cs[i].l - cs[i - 1].l) <= 0.1 * atr[i]) out[i] = 1;
    }
    return out;
  }},
  { name: "tweezer_top", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 1; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      if (Math.abs(cs[i].h - cs[i - 1].h) <= 0.1 * atr[i]) out[i] = -1;
    }
    return out;
  }},
  { name: "hikkake", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 4; i < cs.length; i++) {
      // a false break: an inside bar, then a bar breaking one side of it, then a
      // close back through the other side within three bars — the break trapped
      // its traders and the vote follows the reversal
      const inside = cs[i - 3].h <= cs[i - 4].h && cs[i - 3].l >= cs[i - 4].l;
      if (!inside) continue;
      const brokeUp = cs[i - 2].h > cs[i - 3].h;
      if (brokeUp && cs[i].c < cs[i - 3].l) out[i] = -1;
      else if (!brokeUp && cs[i].c > cs[i - 3].h) out[i] = 1;
    }
    return out;
  }},
  // ---- batch 14 (2026-12-21): the patterns the way the book says to trade them ----
  // The Candlestick Trading Bible's whole argument is that a candle is not a signal
  // on its own: the engulfing, the pin bar and the inside bar only pay at a level,
  // with the trend, or with volume behind them. Batch 13 measured the bare shapes
  // and found most of them worthless, which is the same claim from the other side.
  // These are the same few shapes with the confluence attached, plus the one setup
  // the book teaches that the pool lacked entirely: the inside bar's FALSE break.
  { name: "inside_bar_false_break", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 3; i < cs.length; i++) {
      // the bar before last is an inside bar; today breaks one side of it and
      // closes back through the other — the break was bait
      const inside = cs[i - 2].h <= cs[i - 3].h && cs[i - 2].l >= cs[i - 3].l;
      if (!inside) continue;
      if (cs[i].h > cs[i - 2].h && cs[i].c < cs[i - 2].l) out[i] = -1;
      else if (cs[i].l < cs[i - 2].l && cs[i].c > cs[i - 2].h) out[i] = 1;
    }
    return out;
  }},
  { name: "pin_bar_at_support", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 20; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (!s || Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const nearSupport = cs[i].l - lowestLow(cs, i, 20) <= 0.5 * atr[i];
      // the pin bar of the book: a long tail taken out of a level and bought back,
      // with the close back up in the body's top third
      if (nearSupport && s.lowerFrac >= 0.55 && s.bodyFrac <= 0.35 && s.upperFrac <= 0.2) out[i] = 1;
    }
    return out;
  }},
  { name: "pin_bar_at_resistance", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 20; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (!s || Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const nearResistance = highestHigh(cs, i, 20) - cs[i].h <= 0.5 * atr[i];
      if (nearResistance && s.upperFrac >= 0.55 && s.bodyFrac <= 0.35 && s.lowerFrac <= 0.2) out[i] = -1;
    }
    return out;
  }},
  { name: "engulfing_at_support", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 21; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b || Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const engulf = !a.bullish && b.bullish && bodyEngulfs(cs[i - 1], cs[i]);
      const nearSupport = cs[i].l - lowestLow(cs, i, 20) <= 0.6 * atr[i];
      if (engulf && nearSupport) out[i] = 1;
    }
    return out;
  }},
  { name: "engulfing_at_resistance", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 21; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b || Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const engulf = a.bullish && !b.bullish && bodyEngulfs(cs[i - 1], cs[i]);
      const nearResistance = highestHigh(cs, i, 20) - cs[i].h <= 0.6 * atr[i];
      if (engulf && nearResistance) out[i] = -1;
    }
    return out;
  }},
  { name: "inside_bar_with_trend", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const e50 = emaSeries(cs.map((c) => c.c), 50);
    for (let i = 1; i < cs.length; i++) {
      if (e50[i] == null) continue;
      const inside = cs[i].h <= cs[i - 1].h && cs[i].l >= cs[i - 1].l;
      // the book's inside bar read: a pause inside a trend is a continuation, so
      // the vote goes with the side the 50-EMA is on
      if (inside) out[i] = cs[i].c > e50[i]! ? 1 : -1;
    }
    return out;
  }},
  { name: "pin_bar_with_volume", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const av = smaSeries(cs.map((c) => c.v || 0), 20);
    for (let i = 20; i < cs.length; i++) {
      const s = shape(cs[i]);
      if (!s || av[i] == null || !(av[i]! > 0)) continue;
      const heavy = (cs[i].v || 0) >= 1.5 * av[i]!;
      if (!heavy) continue;
      if (s.lowerFrac >= 0.55 && s.bodyFrac <= 0.35) out[i] = 1;
      else if (s.upperFrac >= 0.55 && s.bodyFrac <= 0.35) out[i] = -1;
    }
    return out;
  }},
  { name: "engulfing_with_volume", family: "pattern", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const av = smaSeries(cs.map((c) => c.v || 0), 20);
    for (let i = 21; i < cs.length; i++) {
      const a = shape(cs[i - 1]), b = shape(cs[i]);
      if (!a || !b || av[i] == null || !(av[i]! > 0)) continue;
      if ((cs[i].v || 0) < 1.5 * av[i]!) continue;
      if (!a.bullish && b.bullish && bodyEngulfs(cs[i - 1], cs[i])) out[i] = 1;
      else if (a.bullish && !b.bullish && bodyEngulfs(cs[i - 1], cs[i])) out[i] = -1;
    }
    return out;
  }},
  // ---- batch 15 (2026-12-22): taker flow, the input every cache has held unused ----
  // Every vote above reads price and TOTAL volume, which says how much traded but
  // not who was taking. Binance klines carry the base volume the taker BOUGHT
  // (column 9, stored as `tb` since the first pull), so 2·tb − v is the signed net
  // taker flow of the bar and (2·tb − v)/v its imbalance. That is the "volume
  // inflow" a discretionary trader is reading, and it is the one genuinely new
  // input available without a new data source.
  //
  // Coins with no taker column fall back to zero flow, which makes every vote here
  // silent rather than wrong.
  { name: "taker_delta_slope_20", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    // net taker flow per bar: buys taken minus sells taken
    const delta = cs.map((c) => (c.tb == null ? 0 : 2 * c.tb - (c.v || 0)));
    let prev = NaN;
    for (let i = 20; i < cs.length; i++) {
      let s = 0;
      for (let w = i - 19; w <= i; w++) s += delta[w];
      if (Number.isFinite(prev)) out[i] = sgn(s - prev);
      prev = s;
    }
    return out;
  }},
  { name: "taker_imbalance_14", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 14; i < cs.length; i++) {
      let buy = 0, sell = 0;
      for (let w = i - 13; w <= i; w++) {
        const v = cs[w].v || 0;
        const tb = cs[w].tb;
        if (tb == null) continue;
        buy += tb;
        sell += v - tb;
      }
      const tot = buy + sell;
      if (!(tot > 0)) continue;
      // who was taking over the last fourteen bars: an extreme of the imbalance
      // is faded, the crowd that chased it is the wrong side
      const ratio = (buy - sell) / tot;
      if (ratio > 0.2) out[i] = -1;
      else if (ratio < -0.2) out[i] = 1;
    }
    return out;
  }},
  { name: "taker_absorption", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const av = smaSeries(cs.map((c) => c.v || 0), 20);
    for (let i = 20; i < cs.length; i++) {
      const c = cs[i];
      if (av[i] == null || !(av[i]! > 0) || c.tb == null) continue;
      const v = c.v || 0;
      if (!(v > 0) || v < 1.5 * av[i]!) continue;
      const net = (2 * c.tb - v) / v;
      // heavy flow one way and the close the other: someone took the other side of
      // everything and won, so the vote goes with the close
      if (net <= -0.25 && c.c > c.o) out[i] = 1;
      else if (net >= 0.25 && c.c < c.o) out[i] = -1;
    }
    return out;
  }},
  { name: "taker_divergence", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const delta = cs.map((c) => (c.tb == null ? 0 : 2 * c.tb - (c.v || 0)));
    const P = 20;
    for (let i = P; i < cs.length; i++) {
      let flow = 0;
      for (let w = i - P + 1; w <= i; w++) flow += delta[w];
      const px = cs[i].c - cs[i - P].c;
      // price and the flow that paid for it disagree: the move is not backed
      if (px > 0 && flow < 0) out[i] = -1;
      else if (px < 0 && flow > 0) out[i] = 1;
    }
    return out;
  }},
  { name: "taker_flow_zscore", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const delta = cs.map((c) => (c.tb == null ? 0 : 2 * c.tb - (c.v || 0)));
    for (let i = 51; i < cs.length; i++) {
      let m = 0;
      for (let w = i - 50; w < i; w++) m += delta[w];
      m /= 50;
      let v = 0;
      for (let w = i - 50; w < i; w++) v += (delta[w] - m) ** 2;
      const sd = Math.sqrt(v / 50);
      if (!(sd > 0)) continue;
      const z = (delta[i] - m) / sd;
      // a flow print three deviations out is a forced participant; follow it
      if (z >= 3) out[i] = 1;
      else if (z <= -3) out[i] = -1;
    }
    return out;
  }},
  { name: "rvol_breakout", family: "volume", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const av = smaSeries(cs.map((c) => c.v || 0), 20);
    for (let i = 20; i < cs.length; i++) {
      if (av[i] == null || !(av[i]! > 0)) continue;
      if ((cs[i].v || 0) < 2 * av[i]!) continue;
      const hi = highestHigh(cs, i - 1, 20), lo = lowestLow(cs, i - 1, 20);
      // a range break on twice its usual volume: participation confirms it
      if (cs[i].c > hi) out[i] = 1;
      else if (cs[i].c < lo) out[i] = -1;
    }
    return out;
  }},
  { name: "trend_persistence_20", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    for (let i = 20; i < cs.length; i++) {
      const move = cs[i].c - cs[i - 20].c;
      if (!move) continue;
      const dir = sgn(move);
      let same = 0;
      for (let w = i - 19; w <= i; w++) if (sgn(cs[w].c - cs[w - 1].c) === dir) same++;
      // a move that nearly every bar contributed to is a trend; one that got there
      // in a handful of jumps is not
      if (same >= 13) out[i] = dir;
    }
    return out;
  }},
  // ---- batch 16 (2026-12-22): the ICT sequence, and the level it says matters ----
  // AlgoStorm's criticism (vps/ICT_CRITIQUE_NOTES.md) makes two testable points.
  // First, that ICT's models are SEQUENCES (level, failed break, displacement,
  // retrace) and our pool has only ever priced the pieces separately. Second, that
  // the level itself may add nothing — that sweeps happen as often anywhere.
  { name: "ict_sequence", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const closes = cs.map((c) => c.c);
    // displacement, as the article defines it: a bar at least twice the average
    // range of the twenty before it, closing in its outer quarter
    const dispUp = new Int8Array(cs.length), dispDn = new Int8Array(cs.length);
    for (let i = 20; i < cs.length; i++) {
      let avg = 0;
      for (let w = i - 20; w < i; w++) avg += cs[w].h - cs[w].l;
      avg /= 20;
      if (!(avg > 0)) continue;
      const r = cs[i].h - cs[i].l;
      if (r < 2 * avg) continue;
      if (cs[i].c - cs[i].l >= 0.75 * r) dispUp[i] = 1;
      else if (cs[i].h - cs[i].c >= 0.75 * r) dispDn[i] = 1;
    }
    for (let i = 30; i < cs.length; i++) {
      // 1. a failed break: a wick through a recent extreme that closes back inside
      let sweptHigh = false, sweptLow = false;
      for (let k = 1; k <= 3; k++) {
        const j = i - k;
        if (j < 10) break;
        const hi = highestHigh(cs, j - 1, 20), lo = lowestLow(cs, j - 1, 20);
        if (cs[j].h > hi && cs[j].c < hi) sweptHigh = true;
        if (cs[j].l < lo && cs[j].c > lo) sweptLow = true;
      }
      // 2. a displacement bar since the sweep, in the opposite direction
      let dispSinceUp = false, dispSinceDn = false;
      for (let k = 1; k <= 3; k++) {
        if (i - k < 0) break;
        if (dispUp[i - k]) dispSinceUp = true;
        if (dispDn[i - k]) dispSinceDn = true;
      }
      // 3. the vote: a swept low, then displacement up, then price holding above it
      if (sweptLow && dispSinceUp && closes[i] > closes[i - 3]) out[i] = 1;
      else if (sweptHigh && dispSinceDn && closes[i] < closes[i - 3]) out[i] = -1;
    }
    return out;
  }},
  { name: "round_number_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    for (let i = 20; i < cs.length; i++) {
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      // the grid scales with the price: tenths under $10, ones under $100, tens
      // under $1000 — the rungs a chart actually has
      const p = cs[i].c;
      const step = p >= 10000 ? 1000 : p >= 1000 ? 100 : p >= 100 ? 10 : p >= 10 ? 1 : 0.1;
      const prev = Math.floor(cs[i - 1].c / step) * step;
      const now = Math.floor(p / step) * step;
      if (now === prev) continue;
      // a close through a whole-number rung, near enough that it has just cleared
      // it: natural limit orders cluster there, so the break is a level change
      if (Math.abs(p - now) < 0.25 * atr[i]) out[i] = now > prev ? 1 : -1;
    }
    return out;
  }},
  { name: "sweep_level_quality", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const atr = atrWilder(cs, 14);
    // The article's sharpest claim: a sweep at the prior day's extreme is not
    // special. This vote fires ONLY when the sweep happened well away from that
    // extreme, so a positive edge here would mean the level genuinely adds nothing
    // and a negative one would mean it does.
    const dayHi = new Map<number, number>(), dayLo = new Map<number, number>();
    for (let i = 0; i < cs.length; i++) {
      const d = Math.floor(cs[i].t / 86400000);
      dayHi.set(d, Math.max(dayHi.get(d) ?? -Infinity, cs[i].h));
      dayLo.set(d, Math.min(dayLo.get(d) ?? Infinity, cs[i].l));
      if (Number.isNaN(atr[i]) || !(atr[i] > 0)) continue;
      const pd = d - 1;
      const ph = dayHi.get(pd), pl = dayLo.get(pd);
      if (ph == null || pl == null) continue;
      const sweptHigh = cs[i].h > ph && cs[i].c < ph;
      const sweptLow = cs[i].l < pl && cs[i].c > pl;
      if (sweptHigh && Math.abs(cs[i].h - ph) > 0.5 * atr[i]) out[i] = -1;
      else if (sweptLow && Math.abs(pl - cs[i].l) > 0.5 * atr[i]) out[i] = 1;
    }
    return out;
  }},
  // editors' picks batch 17 (2026-12-22): Trend Target Ribbon [BOSWaves] — the
  // ALMA slope, normalised by ATR, must point the way and the close must be
  // outside the deviation band around the baseline at the same bar; the flip is
  // a state, kept until the opposite flip, as the script's trend state is.
  { name: "alma_ribbon_flip", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const LEN = 34, OFFSET = 0.85, SIGMA = 6;
    const SLOPE_LB = 5, DEV_LEN = 20, CONF = 0.65, MIN_SLOPE = 0.08;
    const closes = cs.map((c) => c.c);
    const m = Math.floor(OFFSET * (LEN - 1));
    const s = LEN / SIGMA;
    const wts = new Array<number>(LEN);
    let wsum = 0;
    for (let k = 0; k < LEN; k++) {
      wts[k] = Math.exp(-((k - m) ** 2) / (2 * s * s));
      wsum += wts[k];
    }
    for (let k = 0; k < LEN; k++) wts[k] /= wsum;
    const alma = new Array<number>(cs.length).fill(NaN);
    for (let i = LEN - 1; i < cs.length; i++) {
      let v = 0;
      for (let k = 0; k < LEN; k++) v += wts[k] * closes[i - LEN + 1 + k];
      alma[i] = v;
    }
    const atr = atrWilder(cs, 14);
    let state = 0;
    for (let i = LEN + SLOPE_LB; i < cs.length; i++) {
      if (!(atr[i] > 0)) continue;
      let mean = 0;
      for (let w = i - DEV_LEN + 1; w <= i; w++) mean += closes[w];
      mean /= DEV_LEN;
      let varr = 0;
      for (let w = i - DEV_LEN + 1; w <= i; w++) varr += (closes[w] - mean) ** 2;
      const band = CONF * Math.sqrt(varr / DEV_LEN);
      const slope = (alma[i] - alma[i - SLOPE_LB]) / atr[i];
      if (slope > MIN_SLOPE && closes[i] > alma[i] + band) state = 1;
      else if (slope < -MIN_SLOPE && closes[i] < alma[i] - band) state = -1;
      out[i] = state;
    }
    return out;
  }},
  // RedK DualTF Volume-Accelerated CCI — the CCI channel with each bar's
  // typical price weighted by its volume, in the average and in the mean
  // deviation around it (price-only where a bar has no volume); the vote is
  // the side of zero the volume-weighted CCI is on, as the script colours its
  // main plot.
  { name: "vacci_20", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const P = 20;
    const tp = cs.map((c) => (c.h + c.l + c.c) / 3);
    const wt = cs.map((c) => (c.v > 0 ? c.v : 1));
    for (let i = P - 1; i < cs.length; i++) {
      let wsum = 0, tsum = 0;
      for (let k = i - P + 1; k <= i; k++) { wsum += wt[k]; tsum += wt[k] * tp[k]; }
      if (!(wsum > 0)) continue;
      const mean = tsum / wsum;
      let md = 0;
      for (let k = i - P + 1; k <= i; k++) md += wt[k] * Math.abs(tp[k] - mean);
      md /= wsum;
      if (!(md > 0)) continue;
      const cci = (tp[i] - mean) / (0.015 * md);
      out[i] = cci > 0 ? 1 : cci < 0 ? -1 : 0;
    }
    return out;
  }},
  // Innovation Adaptive Kalman Filter (jdehorty) — a Kalman filter whose
  // measurement noise grows with its own unexpected errors: a prediction error
  // past 2.05× the usual size (measured after taking out the trend's average
  // error) adds 0.05× its square to the noise, so the filter holds back on an
  // outlier instead of following it. The vote is the side the filtered line is
  // on, with a 0.25 ATR pullback needed before the colour turns.
  { name: "iakf_trend", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const NOISE_LB = 50, THRESH = 2.05, DAMP = 0.05, HOLD = 0.25;
    const atr = atrWilder(cs, 14);
    // the random-walk Kalman filter the pool's kalman_trend uses (Q 0.01, R 0.5
    // is a gain like a 14-bar EMA); here R is raised by the outlier gate
    const Q = 0.01, R0 = 0.5;
    let est = cs[0].c, err = 1;
    const ests = new Array<number>(cs.length);
    const innovation: number[] = [];
    for (let i = 0; i < cs.length; i++) {
      err += Q;
      const innovationNow = cs[i].c - est;
      const lb = innovation.slice(-NOISE_LB);
      let avgErr = 0, sq = 0;
      for (const e of lb) { avgErr += e; sq += e * e; }
      avgErr /= (lb.length || 1);
      sq /= (lb.length || 1);
      // trend centering: the average error is the lag's lean, taken out before
      // the error is judged unusual
      const cen = innovationNow - avgErr;
      const R = R0 + (sq > 0 && Math.abs(cen) > THRESH * Math.sqrt(sq) ? DAMP * cen * cen : 0);
      const gain = err / (err + R);
      est += gain * innovationNow;
      err *= 1 - gain;
      ests[i] = est;
      innovation.push(innovationNow);
    }
    let state = 0, hi = NaN, lo = NaN;
    for (let i = 1; i < cs.length; i++) {
      if (!(atr[i] > 0)) continue;
      const e = ests[i];
      if (state >= 0) hi = Number.isNaN(hi) ? e : Math.max(hi, e);
      if (state <= 0) lo = Number.isNaN(lo) ? e : Math.min(lo, e);
      if (state >= 0 && e < hi - HOLD * atr[i]) { state = -1; hi = e; lo = e; }
      else if (state <= 0 && e > lo + HOLD * atr[i]) { state = 1; hi = e; lo = e; }
      out[i] = state;
    }
    return out;
  }},
  // editors' picks mean-reversion page 5 (2026-12-22): Fractional-Diff
  // Momentum Oscillator — log price differenced by the fixed-width
  // fractional weights w(k) = -w(k-1)(d-k+1)/k of López de Prado (d 0.4,
  // truncated under 1e-4), z-scored over 200 bars; above zero is net
  // up-momentum, so the vote is the side of zero.
  { name: "fracdiff_momentum", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const D = 0.4, TOL = 1e-4, MAXW = 100, WIN = 200;
    const wts = [1];
    for (let k = 1; k <= MAXW; k++) {
      const w = -wts[k - 1] * (D - k + 1) / k;
      if (Math.abs(w) < TOL) break;
      wts.push(w);
    }
    const logp = cs.map((c) => Math.log(c.c));
    const fd = new Array<number>(cs.length).fill(NaN);
    for (let i = wts.length - 1; i < cs.length; i++) {
      let v = 0;
      for (let k = 0; k < wts.length; k++) v += wts[k] * logp[i - k];
      fd[i] = v;
    }
    const from = WIN - 1 + wts.length - 1;
    for (let i = from; i < cs.length; i++) {
      let m = 0;
      for (let w = i - WIN + 1; w <= i; w++) m += fd[w];
      m /= WIN;
      let v = 0;
      for (let w = i - WIN + 1; w <= i; w++) v += (fd[w] - m) ** 2;
      const sd = Math.sqrt(v / WIN);
      if (!(sd > 0)) continue;
      out[i] = sgn((fd[i] - m) / sd);
    }
    return out;
  }},
  // Adaptive Equilibrium Deviation Oscillator (Market_Logic_India) — price's
  // distance from its EMA(50) equilibrium in units of its own deviation; the
  // reversion is the oscillator turning back inside a band that scales with
  // ATR against its average, taken only when ADX says the market is ranging.
  { name: "aedo_revert", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const EQ = 50, WIN = 200, K = 2, ADX_MAX = 25;
    const closes = cs.map((c) => c.c);
    const eq = emaSeries(closes, EQ);
    const atr = atrWilder(cs, 14);
    const { adx } = adxSeries(cs, 14);
    const dev = closes.map((c, i) => (eq[i] == null ? NaN : c - eq[i]!));
    const osc = new Array<number>(cs.length).fill(NaN);
    const band = new Array<number>(cs.length).fill(NaN);
    for (let i = WIN - 1; i < cs.length; i++) {
      let m = 0;
      for (let w = i - WIN + 1; w <= i; w++) m += dev[w];
      m /= WIN;
      let v = 0;
      for (let w = i - WIN + 1; w <= i; w++) v += (dev[w] - m) ** 2;
      const sd = Math.sqrt(v / WIN);
      let am = 0;
      for (let w = i - WIN + 1; w <= i; w++) am += atr[w];
      am /= WIN;
      if (!(sd > 0) || !(am > 0) || !(atr[i] > 0)) continue;
      osc[i] = dev[i] / sd;
      band[i] = K * (atr[i] / am);
    }
    for (let i = WIN; i < cs.length; i++) {
      if (!Number.isFinite(osc[i]) || !Number.isFinite(osc[i - 1])) continue;
      if (!(adx[i] < ADX_MAX)) continue;
      if (osc[i - 1] > band[i - 1] && osc[i] <= band[i]) out[i] = -1;
      else if (osc[i - 1] < -band[i - 1] && osc[i] >= -band[i]) out[i] = 1;
    }
    return out;
  }},
  // Support and Resistance Retest Breakout Signals [AlgoAlpha] — two swing
  // highs (lows) inside a volatility tolerance (one standard deviation of the
  // close over 50 bars) make a resistance (support) zone; a close beyond the
  // zone, then a return that touches it, then a close back beyond it is the
  // retest signal, in the direction of the break.
  { name: "sr_retest_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const K = 2, LOOK = 50, TOL = 1.0;
    const closes = cs.map((c) => c.c);
    const sd = new Array<number>(cs.length).fill(NaN);
    for (let i = LOOK - 1; i < cs.length; i++) {
      let m = 0;
      for (let w = i - LOOK + 1; w <= i; w++) m += closes[w];
      m /= LOOK;
      let v = 0;
      for (let w = i - LOOK + 1; w <= i; w++) v += (closes[w] - m) ** 2;
      sd[i] = Math.sqrt(v / LOOK);
    }
    interface Zone { top: number; bot: number; state: number; }
    const highs: number[] = [], lows: number[] = [];
    const res: Zone[] = [], sup: Zone[] = [];
    for (let i = 0; i < cs.length; i++) {
      const p = i - K;
      if (p >= K && sd[i] > 0) {
        const pv = pivotAt(cs, p, K);
        const tol = TOL * sd[i];
        if (pv.high) {
          let hit = false;
          for (let z = highs.length - 1; z >= 0; z--) {
            if (Math.abs(cs[p].h - highs[z]) <= tol) {
              res.push({ top: Math.max(cs[p].h, highs[z]), bot: Math.min(cs[p].h, highs[z]), state: 0 });
              highs.splice(z, 1);
              hit = true;
              break;
            }
          }
          if (!hit) highs.push(cs[p].h);
        }
        if (pv.low) {
          let hit = false;
          for (let z = lows.length - 1; z >= 0; z--) {
            if (Math.abs(cs[p].l - lows[z]) <= tol) {
              sup.push({ top: Math.max(cs[p].l, lows[z]), bot: Math.min(cs[p].l, lows[z]), state: 0 });
              lows.splice(z, 1);
              hit = true;
              break;
            }
          }
          if (!hit) lows.push(cs[p].l);
        }
        if (highs.length > 20) highs.shift();
        if (lows.length > 20) lows.shift();
      }
      let sig = 0;
      for (const z of res) {
        if (z.state === 0) {
          if (cs[i].c > z.top) z.state = 1;
        } else if (z.state === 1) {
          if (cs[i].l <= z.top) z.state = 2;
        } else if (cs[i].c > z.top) {
          sig += 1;
          z.state = 1;
        } else if (cs[i].c < z.bot) z.state = 0;
      }
      for (const z of sup) {
        if (z.state === 0) {
          if (cs[i].c < z.bot) z.state = 1;
        } else if (z.state === 1) {
          if (cs[i].h >= z.bot) z.state = 2;
        } else if (cs[i].c < z.bot) {
          sig -= 1;
          z.state = 1;
        } else if (cs[i].c > z.top) z.state = 0;
      }
      out[i] = sgn(sig);
    }
    return out;
  }},
  // mean reversion page 6 (2026-12-22): Adaptive Fourier Transform CCI
  // [QuantAlgo] — the close is high-passed (48) and SuperSmoothed (10); a DFT
  // over candidate periods 10..40 (32 samples) picks the dominant cycle, an
  // EMA smooths it (0.2), and the CCI is measured over that adaptive length
  // (5..100, length multiplier 1.0); the vote is the side of zero.
  { name: "aft_cci", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const HP = 48, SS = 10, MIN_P = 10, MAX_P = 40, SAMPLE = 32;
    const MULT = 1.0, MIN_LEN = 5, MAX_LEN = 100;
    const closes = cs.map((c) => c.c);
    const tp = cs.map((c) => (c.h + c.l + c.c) / 3);
    const a1 = (Math.cos(2 * Math.PI / HP) + Math.sin(2 * Math.PI / HP) - 1) / Math.cos(2 * Math.PI / HP);
    const hpC0 = (1 - a1 / 2) ** 2;
    const hp = new Array<number>(cs.length).fill(0);
    for (let i = 2; i < cs.length; i++) {
      hp[i] = hpC0 * (closes[i] - 2 * closes[i - 1] + closes[i - 2]) +
        2 * (1 - a1) * hp[i - 1] - (1 - a1) ** 2 * hp[i - 2];
    }
    const sa = Math.exp(-Math.SQRT2 * Math.PI / SS);
    const sb = 2 * sa * Math.cos(Math.SQRT2 * Math.PI / SS);
    const c2 = sb, c3 = -sa * sa, c1 = 1 - c2 - c3;
    const ss = new Array<number>(cs.length).fill(0);
    for (let i = 2; i < cs.length; i++) {
      ss[i] = c1 * (hp[i] + hp[i - 1]) / 2 + c2 * ss[i - 1] + c3 * ss[i - 2];
    }
    const cosT = new Float64Array(MAX_P + 1), sinT = new Float64Array(MAX_P + 1);
    for (let p = MIN_P; p <= MAX_P; p++) {
      cosT[p] = Math.cos(2 * Math.PI / p);
      sinT[p] = Math.sin(2 * Math.PI / p);
    }
    let per = 20;
    const lenAt = new Array<number>(cs.length).fill(NaN);
    for (let i = SAMPLE; i < cs.length; i++) {
      let bestP = MIN_P, bestE = -1;
      for (let p = MIN_P; p <= MAX_P; p++) {
        // single-frequency DFT power over the last SAMPLE values
        let re = 0, im = 0, ck = 1, sk = 0;
        for (let k = 0; k < SAMPLE; k++) {
          const x = ss[i - k];
          re += x * ck;
          im += x * sk;
          const nc = ck * cosT[p] - sk * sinT[p];
          sk = sk * cosT[p] + ck * sinT[p];
          ck = nc;
        }
        const e = re * re + im * im;
        if (e > bestE) { bestE = e; bestP = p; }
      }
      per = per * 0.8 + bestP * 0.2;
      lenAt[i] = clamp(Math.round(per * MULT), MIN_LEN, MAX_LEN);
    }
    for (let i = 0; i < cs.length; i++) {
      const L = lenAt[i];
      if (!Number.isFinite(L) || i < L) continue;
      let m = 0;
      for (let w = i - L + 1; w <= i; w++) m += tp[w];
      m /= L;
      let md = 0;
      for (let w = i - L + 1; w <= i; w++) md += Math.abs(tp[w] - m);
      md /= L;
      if (!(md > 0)) continue;
      out[i] = sgn((tp[i] - m) / (0.015 * md));
    }
    return out;
  }},
  // KNN Machine Learning Mean Reversion Probability [Dots3Red] — a KNN (K 10,
  // lookback 300, Euclidean) over five z-scored features (MA distance, BB
  // position, RSI deviation, body compression, volume fade) predicts whether
  // price extended past 1.5 ATR from the EMA(20) touches the basis within 10
  // bars; past analogs are same-side labels only. The vote is the side of the
  // reversion when the probability is at or above 0.65.
  { name: "knn_reversion", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const N = 200, K = 10, LOOKBACK = 300, RW = 10, GATE = 1.5, THRESH = 0.65, BW = 1.0;
    const n = cs.length;
    const closes = cs.map((c) => c.c);
    const basis = emaSeries(closes, 20);
    const rsi = rsiSeries(closes, 14);
    const atr = atrWilder(cs, 14);
    const sd20 = new Array<number>(n).fill(NaN);
    for (let i = 19; i < n; i++) {
      let m = 0;
      for (let w = i - 19; w <= i; w++) m += closes[w];
      m /= 20;
      let v = 0;
      for (let w = i - 19; w <= i; w++) v += (closes[w] - m) ** 2;
      sd20[i] = Math.sqrt(v / 20);
    }
    const vs = smaSeries(cs.map((c) => c.v || 0), 20);
    const f: number[][] = [];
    for (let k = 0; k < 5; k++) f.push(new Array<number>(n).fill(NaN));
    for (let i = 20; i < n; i++) {
      if (basis[i] == null || rsi[i] == null || !(sd20[i] > 0) || vs[i] == null || !(vs[i]! > 0)) continue;
      const range = cs[i].h - cs[i].l;
      f[0][i] = (closes[i] / basis[i]! - 1) * 100;
      f[1][i] = (closes[i] - basis[i]!) / (4 * sd20[i]);
      f[2][i] = rsi[i]! - 50;
      f[3][i] = range > 0 ? Math.abs(cs[i].c - cs[i].o) / range : 0;
      f[4][i] = (cs[i].v || 0) / vs[i]! - 1;
    }
    let start = -1;
    for (let i = 0; i < n; i++) {
      if (f.every((x) => Number.isFinite(x[i]))) { start = i; break; }
    }
    if (start < 0) return out;
    const P = f.map((x) => {
      const p = new Array<number>(n + 1).fill(0);
      for (let i = 0; i < n; i++) p[i + 1] = p[i] + (Number.isFinite(x[i]) ? x[i] : 0);
      return p;
    });
    const Q = f.map((x) => {
      const q = new Array<number>(n + 1).fill(0);
      for (let i = 0; i < n; i++) q[i + 1] = q[i] + (Number.isFinite(x[i]) ? x[i] * x[i] : 0);
      return q;
    });
    const z = [0, 1, 2, 3, 4].map(() => new Array<number>(n).fill(NaN));
    for (let i = start + N; i < n; i++) {
      for (let k = 0; k < 5; k++) {
        const m = (P[k][i] - P[k][i - N]) / N;
        const v = Math.max(0, (Q[k][i] - Q[k][i - N]) / N - m * m);
        z[k][i] = v > 0 ? (f[k][i] - m) / Math.sqrt(v) : 0;
      }
    }
    // the reversion label for every bar, read from the next RW bars only
    const side = new Int8Array(n);
    const label = new Int8Array(n);
    for (let j = 0; j < n; j++) {
      if (basis[j] == null) continue;
      if (closes[j] > basis[j]!) side[j] = 1;
      else if (closes[j] < basis[j]!) side[j] = -1;
      if (side[j] === 0) continue;
      for (let k = j + 1; k <= Math.min(n - 1, j + RW); k++) {
        if (basis[k] == null) continue;
        if (side[j] === 1 ? cs[k].l <= basis[k]! : cs[k].h >= basis[k]!) { label[j] = 1; break; }
      }
    }
    const zNow = new Array<number>(5);
    for (let i = start + N; i < n; i++) {
      if (basis[i] == null || !(atr[i] > 0)) continue;
      if (!z.every((x) => Number.isFinite(x[i]))) continue;
      const s = closes[i] > basis[i]! ? 1 : closes[i] < basis[i]! ? -1 : 0;
      if (s === 0) continue;
      if (Math.abs(closes[i] - basis[i]!) < GATE * atr[i]) continue;
      for (let k = 0; k < 5; k++) zNow[k] = z[k][i];
      const hiIdx = i - RW - 1, loIdx = Math.max(start + N, i - RW - 1 - LOOKBACK);
      if (hiIdx < loIdx) continue;
      // K nearest by Euclidean distance, weighted by a Gaussian kernel
      const kd: number[] = [], kl: number[] = [];
      for (let j = loIdx; j <= hiIdx; j++) {
        if (side[j] !== s) continue;
        let d2 = 0;
        for (let k = 0; k < 5; k++) { const dz = zNow[k] - z[k][j]; d2 += dz * dz; }
        if (kd.length >= K && d2 >= kd[kd.length - 1]) continue;
        let pos: number;
        if (kd.length < K) { kd.push(d2); kl.push(label[j]); pos = kd.length - 1; }
        else { kd[kd.length - 1] = d2; kl[kd.length - 1] = label[j]; pos = kd.length - 1; }
        while (pos > 0 && kd[pos] < kd[pos - 1]) {
          const td = kd[pos]; kd[pos] = kd[pos - 1]; kd[pos - 1] = td;
          const tl = kl[pos]; kl[pos] = kl[pos - 1]; kl[pos - 1] = tl;
          pos--;
        }
      }
      if (!kd.length) continue;
      let wsum = 0, psum = 0;
      for (let k = 0; k < kd.length; k++) {
        const w = Math.exp(-kd[k] / (2 * BW * BW));
        wsum += w;
        psum += w * kl[k];
      }
      if (!(wsum > 0)) continue;
      if (psum / wsum >= THRESH) out[i] = s === 1 ? -1 : 1;
    }
    return out;
  }},
  // KAS VWAP Engine v4.2 — an auto-anchored VWAP (hlc3 × volume) that resets
  // when a bar makes a new high or low over the prior 50 bars; inner and outer
  // bands are ATR(14) against its 100-bar average; an outer-band touch arms
  // the reversion and a close back inside the inner band fires it, with a
  // 5-bar cooldown and the ATR z-score gate blocking under -1. The vote is
  // the side of the reversion.
  { name: "kas_vwap_revert", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const SWING = 50, INNER = 1.0, OUTER = 2.0, COOLDOWN = 5, ATR_LEN = 14, ATR_MA = 100;
    const atr = atrWilder(cs, ATR_LEN);
    const atrAvg = new Array<number>(cs.length).fill(NaN);
    const atrSd = new Array<number>(cs.length).fill(NaN);
    for (let i = ATR_MA - 1; i < cs.length; i++) {
      // the average and the standard deviation of the ATR-14 baseline over the
      // last 100 bars; the warm-up bars have no ATR yet and are left out
      let m = 0, cnt = 0;
      for (let w = i - ATR_MA + 1; w <= i; w++) {
        if (Number.isFinite(atr[w])) { m += atr[w]; cnt++; }
      }
      if (!cnt) continue;
      m /= cnt;
      let v = 0;
      for (let w = i - ATR_MA + 1; w <= i; w++) {
        if (Number.isFinite(atr[w])) v += (atr[w] - m) ** 2;
      }
      atrAvg[i] = m;
      atrSd[i] = Math.sqrt(v / cnt);
    }
    let anchor = -1, sumPV = 0, sumV = 0, armed = 0, cooldown = 0;
    for (let i = 0; i < cs.length; i++) {
      if (i >= SWING) {
        let hi = -Infinity, lo = Infinity;
        for (let w = i - SWING; w < i; w++) {
          hi = Math.max(hi, cs[w].h);
          lo = Math.min(lo, cs[w].l);
        }
        if (cs[i].h > hi || cs[i].l < lo) { anchor = i; sumPV = 0; sumV = 0; armed = 0; }
      }
      if (anchor >= 0) {
        const pv = (cs[i].h + cs[i].l + cs[i].c) / 3;
        sumPV += pv * (cs[i].v || 0);
        sumV += cs[i].v || 0;
      }
      if (cooldown > 0) cooldown--;
      if (anchor < 0 || !(sumV > 0) || !(atrAvg[i] > 0) || !(atrSd[i] > 0)) continue;
      const vw = sumPV / sumV;
      if (armed === 0) {
        // a touch of an outer band arms the reversion; a wide bar that
        // touches both arms the side its close ended on
        const hitLo = cs[i].l <= vw - OUTER * atrAvg[i];
        const hitHi = cs[i].h >= vw + OUTER * atrAvg[i];
        if (hitLo && hitHi) armed = cs[i].c < vw ? 1 : -1;
        else if (hitLo) armed = 1;
        else if (hitHi) armed = -1;
      }
      const z = (atr[i] - atrAvg[i]) / atrSd[i];
      const volOk = !(z < -1);
      if (cooldown === 0 && volOk) {
        if (armed === 1 && cs[i].c >= vw - INNER * atrAvg[i]) {
          out[i] = 1; armed = 0; cooldown = COOLDOWN;
        } else if (armed === -1 && cs[i].c <= vw + INNER * atrAvg[i]) {
          out[i] = -1; armed = 0; cooldown = COOLDOWN;
        }
      }
      // a close through the VWAP clears the armed state
      if (armed === 1 && cs[i].c > vw) armed = 0;
      else if (armed === -1 && cs[i].c < vw) armed = 0;
    }
    return out;
  }},
  // trend analysis page 2 (2026-12-22): Directional Activity Occupancy Map
  // [Pineify] — each bar's step is counted (occupancy: up bars minus down
  // bars over the active bars) and weighted (contribution: up distance minus
  // down distance over the path) in one 20-bar window, with a dead zone of
  // 0.25 of the prior ATR; the vote is the side when both agree past 0.3,
  // held until either falls under 0.15.
  { name: "dir_occupancy", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const W = 20, ATR_LEN = 14, DZ = 0.25, ENTER = 0.3, EXIT = 0.15;
    const atr = atrWilder(cs, ATR_LEN);
    const dir = new Int8Array(cs.length);
    const dist = new Array<number>(cs.length).fill(0);
    for (let i = 1; i < cs.length; i++) {
      const a = atr[i - 1];
      if (!(a > 0) || !(cs[i].c > 0) || !(cs[i - 1].c > 0)) continue;
      const th = DZ * a;
      const ch = cs[i].c - cs[i - 1].c;
      dir[i] = ch > th ? 1 : ch < -th ? -1 : 0;
      dist[i] = Math.abs(ch);
    }
    let state = 0;
    for (let i = W; i < cs.length; i++) {
      let up = 0, dn = 0, upD = 0, dnD = 0, act = 0;
      let ok = true;
      for (let w = i - W + 1; w <= i; w++) {
        if (!(atr[w - 1] > 0)) { ok = false; break; }
        if (dir[w] === 1) { up++; upD += dist[w]; act++; }
        else if (dir[w] === -1) { dn++; dnD += dist[w]; act++; }
      }
      if (!ok || act === 0) { state = 0; continue; }
      const occ = (up - dn) / act;
      const path = upD + dnD;
      const con = path > 0 ? (upD - dnD) / path : 0;
      const agree = occ > 0 && con > 0 ? 1 : occ < 0 && con < 0 ? -1 : 0;
      const broad = agree !== 0 && Math.abs(occ) >= ENTER && Math.abs(con) >= ENTER;
      if (state === 0) state = broad ? agree : 0;
      else if (agree !== state) state = broad ? agree : 0;
      else if (Math.abs(occ) < EXIT || Math.abs(con) < EXIT) state = 0;
      out[i] = state;
    }
    return out;
  }},
  // Cold Ribbon Auto (thelimabeanman), its default Structure mode — the two
  // edges are EMA 12 and 25 and the swing is a three-ATR closing trail; the
  // band switches when the swing agrees with price and both EMAs lined up, a
  // close at least one ATR beyond the slow EMA, or a close-to-close move of
  // three ATR. It holds through a pullback until the trail is broken.
  { name: "cold_ribbon_structure", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const FAST = 12, SLOW = 25, ATR_LEN = 14, TRAIL = 3;
    const closes = cs.map((c) => c.c);
    const ef = emaSeries(closes, FAST);
    const es = emaSeries(closes, SLOW);
    const atr = atrWilder(cs, ATR_LEN);
    let state = 0;
    let swing = 0;
    let hi = NaN, lo = NaN;
    for (let i = 1; i < cs.length; i++) {
      const a = atr[i - 1];
      if (!(a > 0)) continue;
      const c = closes[i];
      if (swing === 1) {
        hi = Math.max(hi, c);
        if (c < hi - TRAIL * a) { swing = -1; lo = c; hi = NaN; }
      } else if (swing === -1) {
        lo = Math.min(lo, c);
        if (c > lo + TRAIL * a) { swing = 1; hi = c; lo = NaN; }
      }
      let up = false, dn = false;
      if (ef[i] != null && es[i] != null) {
        up = c > ef[i]! && ef[i]! > es[i]!;
        dn = c < ef[i]! && ef[i]! < es[i]!;
        if (c > es[i]! + a) up = true;
        if (c < es[i]! - a) dn = true;
      }
      if (c - closes[i - 1] >= TRAIL * a) up = true;
      if (closes[i - 1] - c >= TRAIL * a) dn = true;
      if (swing === 0) {
        if (up && !dn) { swing = 1; hi = c; }
        else if (dn && !up) { swing = -1; lo = c; }
      }
      if (swing === 1 && up && state !== 1) state = 1;
      else if (swing === -1 && dn && state !== -1) state = -1;
      if (state === 1 && swing === -1) state = -1;
      else if (state === -1 && swing === 1) state = 1;
      out[i] = state;
    }
    return out;
  }},
  // Trend Volume Profile & Reversal Signals [AlgoAlpha] — a rolling VWAP
  // (20 bars) above an EMA(9) of itself is a bullish trend, below a bearish
  // one; the trend is a state kept until the VWAP crosses its signal line.
  { name: "tvp_trend", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const VW = 20, SIG = 9;
    const vw = vwapSeries(cs, VW);
    const sig = emaOfSparse(vw.map((x) => (Number.isFinite(x) ? x : null)), SIG);
    let state = 0;
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(vw[i]) || sig[i] == null) continue;
      if (vw[i] > sig[i]!) state = 1;
      else if (vw[i] < sig[i]!) state = -1;
      out[i] = state;
    }
    return out;
  }},
  // mean reversion page 7 (2026-12-22): IBS Internal Bar Strength [imhurtin]
  // — IBS = (close − low) / (high − low); the bounce is the cross back above
  // 0.3, the fade the cross back below 0.7.
  { name: "ibs_revert", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const OS = 0.3, OB = 0.7;
    const ibs = new Array<number>(cs.length).fill(NaN);
    for (let i = 0; i < cs.length; i++) {
      const r = cs[i].h - cs[i].l;
      if (r > 0) ibs[i] = (cs[i].c - cs[i].l) / r;
    }
    for (let i = 1; i < cs.length; i++) {
      const a = ibs[i - 1], b = ibs[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (a < OS && b >= OS) out[i] = 1;
      else if (a > OB && b <= OB) out[i] = -1;
    }
    return out;
  }},
  // Dynamic Median Momentum Oscillator [AlgoAlpha] — price's distance from
  // the rolling median of HLC3 (20 bars), in units of the EMA(14) of the
  // bar range and scaled to 100; the reversion marker is the oscillator
  // coming back inside ±300.
  { name: "dmmo_fade", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const BASIS = 20, RANGE = 14, UP = 300, DN = -300;
    const hlc3 = cs.map((c) => (c.h + c.l + c.c) / 3);
    const rangeEma = emaSeries(cs.map((c) => c.h - c.l), RANGE);
    const med = new Array<number>(cs.length).fill(NaN);
    for (let i = BASIS - 1; i < cs.length; i++) {
      const w: number[] = [];
      for (let k = i - BASIS + 1; k <= i; k++) w.push(hlc3[k]);
      w.sort((a, b) => a - b);
      med[i] = BASIS % 2 ? w[(BASIS - 1) / 2] : (w[BASIS / 2 - 1] + w[BASIS / 2]) / 2;
    }
    const osc = new Array<number>(cs.length).fill(NaN);
    for (let i = 0; i < cs.length; i++) {
      if (!Number.isFinite(med[i]) || rangeEma[i] == null || !(rangeEma[i]! > 0)) continue;
      osc[i] = ((cs[i].c - med[i]) / rangeEma[i]!) * 100;
    }
    for (let i = 1; i < cs.length; i++) {
      const a = osc[i - 1], b = osc[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (a > UP && b <= UP) out[i] = -1;
      else if (a < DN && b >= DN) out[i] = 1;
    }
    return out;
  }},
  // VWAP Z-Score & Exhaustion Matrix [AlgoPoint] — the close's z-score
  // against the rolling VWAP (20 bars) using the volume-weighted standard
  // deviation; a fade short is z above 2.5 with the bar's volume under its
  // 20-bar average and the bar's delta proxy negative (close in the lower
  // part of the range); a fade long is the mirror.
  { name: "vwapz_fade", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const VW = 20, VOL_MA = 20, TH = 2.5;
    const vwap = vwapSeries(cs, VW);
    const volMa = smaSeries(cs.map((c) => c.v || 0), VOL_MA);
    for (let i = VW - 1; i < cs.length; i++) {
      const vw = vwap[i];
      if (!Number.isFinite(vw)) continue;
      let num = 0, den = 0;
      for (let w = i - VW + 1; w <= i; w++) {
        const v = cs[w].v || 0;
        const tp = (cs[w].h + cs[w].l + cs[w].c) / 3;
        num += v * (tp - vw) ** 2;
        den += v;
      }
      if (!(den > 0)) continue;
      const sd = Math.sqrt(num / den);
      if (!(sd > 0)) continue;
      const z = (cs[i].c - vw) / sd;
      const exhausted = volMa[i] != null && (cs[i].v || 0) < volMa[i]!;
      const range = cs[i].h - cs[i].l;
      if (!(range > 0) || !exhausted) continue;
      const upVol = (cs[i].v || 0) * (cs[i].c - cs[i].l) / range;
      const dnVol = (cs[i].v || 0) * (cs[i].h - cs[i].c) / range;
      const delta = upVol - dnVol;
      if (z > TH && delta < 0) out[i] = -1;
      else if (z < -TH && delta > 0) out[i] = 1;
    }
    return out;
  }},
  // trend-analysis page 3 (2026-12-22): Theil-Sen Line Filter [BackQuant] —
  // the baseline advances by the MEDIAN of the last 20 one-bar-per-bar slopes,
  // which shrugs off a single spike where a least-squares fit leans on it. The
  // side is the sign of that median slope once it clears a dead band of 0.05
  // ATR a bar.
  { name: "theil_sen_slope", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const N = 20, DEAD = 0.05;
    const atr = atrWilder(cs, 14);
    const slopes = new Array<number>(N);
    let state = 0;
    for (let i = N; i < cs.length; i++) {
      const a = atr[i];
      if (!(a > 0)) continue;
      for (let k = 1; k <= N; k++) slopes[k - 1] = (cs[i].c - cs[i - k].c) / k;
      slopes.sort((x, y) => x - y);
      const med = (slopes[N / 2 - 1] + slopes[N / 2]) / 2;
      if (med > DEAD * a) state = 1;
      else if (med < -DEAD * a) state = -1;
      out[i] = state;
    }
    return out;
  }},
  // AG Pro Moving Average Ribbon Stress Meter [AGProLabs] — a six-line EMA
  // ribbon (8/13/21/34/55/89) read by its internal order rather than by price:
  // the side is taken only when all five neighbouring pairs are stacked one way
  // and the ribbon is not stretched (the 8-89 gap inside six ATR), and it is
  // given up when fewer than four of the five still agree.
  { name: "ribbon_stress", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const PERIODS = [8, 13, 21, 34, 55, 89], MAX_STRETCH = 6, HOLD = 4;
    const closes = cs.map((c) => c.c);
    const emas = PERIODS.map((p) => emaSeries(closes, p));
    const atr = atrWilder(cs, 14);
    let state = 0;
    for (let i = 0; i < cs.length; i++) {
      if (emas.some((e) => e[i] == null)) continue;
      const v = emas.map((e) => e[i]!);
      const a = atr[i];
      if (!(a > 0)) continue;
      const stretch = Math.abs(v[0] - v[5]) / a;
      let up = 0, dn = 0;
      for (let k = 0; k < v.length - 1; k++) {
        if (v[k] > v[k + 1]) up++;
        else if (v[k] < v[k + 1]) dn++;
      }
      if (up === 5 && stretch <= MAX_STRETCH) state = 1;
      else if (dn === 5 && stretch <= MAX_STRETCH) state = -1;
      else if (up < HOLD && dn < HOLD) state = 0;
      out[i] = state;
    }
    return out;
  }},
  // Momentum Lifecycle Detector [BullByte] — the DI spread (DI+ minus DI-)
  // and whether it is still opening: a positive spread that widened over five
  // bars is an early long, a negative spread that widened the mirror, and a
  // spread closing on its side is where the move ages out.
  { name: "di_spread_accel", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const LOOK = 5;
    const { plusDi, minusDi } = adxSeries(cs, 14);
    for (let i = LOOK; i < cs.length; i++) {
      const s = plusDi[i] - minusDi[i], p = plusDi[i - LOOK] - minusDi[i - LOOK];
      if (!Number.isFinite(s) || !Number.isFinite(p)) continue;
      const accel = s - p;
      if (s > 0 && accel > 0) out[i] = 1;
      else if (s < 0 && accel < 0) out[i] = -1;
    }
    return out;
  }},
  // Quant Labs Edge Filter [CustomQuantLabs] — the contrarian read, stated as
  // its author states it: near the top of the 20-bar range the edge is short,
  // near the bottom it is long, and anywhere in between there is no edge and
  // nothing is voted.
  { name: "edge_fade_rank", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const P = 20, HI = 0.9, LO = 0.1;
    for (let i = P - 1; i < cs.length; i++) {
      const hh = highestHigh(cs, i, P), ll = lowestLow(cs, i, P);
      if (!(hh > ll)) continue;
      const pos = (cs[i].c - ll) / (hh - ll);
      if (pos >= HI) out[i] = -1;
      else if (pos <= LO) out[i] = 1;
    }
    return out;
  }},
  // Extended Recursive Bands [alexgrover, via Adulari's strategy] — the bands
  // are recursive rather than volatility scaled: the upper line sits where the
  // tape last made a high and DECAYS by one increment a bar (increment =
  // (highest − lowest) / length) until the next high resets it, the lower line
  // mirrored. The side is which extreme last reset its band: a high is the long
  // regime, a low the short one, and it holds while neither is taken.
  { name: "recursive_bands", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const L = 20;
    let upper = NaN, lower = NaN, state = 0;
    for (let i = L - 1; i < cs.length; i++) {
      const inc = (highestHigh(cs, i, L) - lowestLow(cs, i, L)) / L;
      if (!(inc > 0)) continue;
      if (!Number.isFinite(upper) || !Number.isFinite(lower)) {
        upper = cs[i].h;
        lower = cs[i].l;
        continue;
      }
      if (cs[i].h > upper) { upper = cs[i].h; state = 1; } else upper -= inc;
      if (cs[i].l < lower) { lower = cs[i].l; state = -1; } else lower += inc;
      out[i] = state;
    }
    return out;
  }},
  // Trend Identifier [spacekadet17] — the four-stage cycle read off the first
  // and second derivative of a regression baseline: rising and accelerating is
  // the bull leg (long), falling and accelerating the bear leg (short), and the
  // two turning stages — distribution and accumulation — vote nothing.
  { name: "trend_phase_curve", family: "trend", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const P = 20;
    const closes = cs.map((c) => c.c);
    const base = new Array<number>(cs.length).fill(NaN);
    for (let i = P - 1; i < cs.length; i++) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let k = 0; k < P; k++) {
        const y = closes[i - P + 1 + k];
        sx += k; sy += y; sxx += k * k; sxy += k * y;
      }
      const b = (P * sxy - sx * sy) / (P * sxx - sx * sx);
      base[i] = (sy - b * sx) / P + b * (P - 1);
    }
    for (let i = P + 1; i < cs.length; i++) {
      const d1 = base[i] - base[i - 1];
      const prev1 = base[i - 1] - base[i - 2];
      if (!Number.isFinite(d1) || !Number.isFinite(prev1)) continue;
      const d2 = d1 - prev1;
      if (d1 > 0 && d2 > 0) out[i] = 1;
      else if (d1 < 0 && d2 < 0) out[i] = -1;
    }
    return out;
  }},
  // Crab Harmonic Pattern [TradingFinder] — the five-point XA-BC-D structure
  // with the book's ratios: B retraces 0.382–0.618 of XA, C extends 0.382–0.886
  // of AB, and D overshoots X to 1.618–3.618 of XA, which is what makes the Crab
  // the deep-reversal pattern rather than a plain Gartley. Confirmed three bars
  // after D, so it is causal.
  { name: "crab_harmonic", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const K = 3;
    const piv: { i: number; p: number; high: boolean }[] = [];
    for (let i = 0; i < cs.length; i++) {
      const p = i - K;
      if (p < K) continue;
      const pv = pivotAt(cs, p, K);
      if (pv.high) piv.push({ i: p, p: cs[p].h, high: true });
      else if (pv.low) piv.push({ i: p, p: cs[p].l, high: false });
      if (piv.length > 6) piv.shift();
      if (piv.length < 5) continue;
      const [X, A, B, C, D] = piv.slice(-5);
      if (X.high === A.high || A.high === B.high || B.high === C.high || C.high === D.high) continue;
      if (D.i !== p) continue;
      const dir = D.high ? -1 : 1;
      const xa = dir * (A.p - X.p);
      if (!(xa > 0)) continue;
      const rAB = (dir * (A.p - B.p)) / xa;
      const rBC = (dir * (C.p - B.p)) / (dir * (A.p - B.p));
      const rXD = (dir * (A.p - D.p)) / xa;
      if (rAB >= 0.382 && rAB <= 0.618 && rBC >= 0.382 && rBC <= 0.886 && rXD >= 1.618 && rXD <= 3.618) {
        out[i] = dir;
      }
    }
    return out;
  }},
  // support-and-resistance page 2 (2026-12-23): Adaptive Structure S&R
  // [william_wq] — the polarity rule. Pivots are merged into zones within half
  // an ATR, and only a zone the tape has touched three times counts. When the
  // close breaks such a resistance the level becomes support and the state goes
  // long; it flips when the close gives the level back by half an ATR. The
  // mirrored case is a broken support acting as resistance.
  { name: "polarity_hold", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const K = 2, TOL = 0.5, MIN_TOUCH = 3, FAIL = 0.5;
    const atr = atrWilder(cs, 14);
    const zones: { p: number; n: number; hi: boolean }[] = [];
    let level = NaN, dir = 0, state = 0;
    for (let i = 1; i < cs.length; i++) {
      const a = atr[i];
      if (!(a > 0)) continue;
      const p = i - K;
      if (p >= K) {
        const pv = pivotAt(cs, p, K);
        if (pv.high || pv.low) {
          const price = pv.high ? cs[p].h : cs[p].l;
          let merged = false;
          for (const z of zones) {
            if (z.hi === pv.high && Math.abs(z.p - price) <= TOL * a) {
              z.n++;
              z.p = pv.high ? Math.max(z.p, price) : Math.min(z.p, price);
              merged = true;
              break;
            }
          }
          if (!merged) zones.push({ p: price, n: 1, hi: pv.high });
          if (zones.length > 16) zones.shift();
        }
      }
      // a close through a strong zone turns it into the opposite role
      for (const z of zones) {
        if (z.n < MIN_TOUCH) continue;
        if (z.hi && cs[i - 1].c <= z.p && cs[i].c > z.p) { level = z.p; dir = 1; }
        else if (!z.hi && cs[i - 1].c >= z.p && cs[i].c < z.p) { level = z.p; dir = -1; }
      }
      if (Number.isFinite(level)) {
        if (dir === 1) state = cs[i].c >= level - FAIL * a ? 1 : -1;
        else state = cs[i].c <= level + FAIL * a ? -1 : 1;
      }
      out[i] = state;
    }
    return out;
  }},
  // RSI Levels & Regime Map [Market_Logic_India] — Wilder's averages solved
  // BACKWARDS for price: the exact next-bar close that would print RSI 70 (and
  // 30) is a price level, so the read is a price band rather than an oscillator
  // value. Above yesterday's 70-line the tape is overbought (short side), below
  // the 30-line oversold (long side), and between them nothing is voted.
  { name: "rsi_price_level", family: "momentum", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const P = 14, HI = 70, LO = 30;
    const up = new Array<number>(cs.length).fill(0);
    const dn = new Array<number>(cs.length).fill(0);
    for (let i = 1; i < cs.length; i++) {
      const ch = cs[i].c - cs[i - 1].c;
      up[i] = ch > 0 ? ch : 0;
      dn[i] = ch < 0 ? -ch : 0;
    }
    const ags = new Array<number>(cs.length).fill(NaN);
    const als = new Array<number>(cs.length).fill(NaN);
    let sg = 0, sl = 0;
    for (let i = 1; i <= P && i < cs.length; i++) { sg += up[i]; sl += dn[i]; }
    if (cs.length > P + 1) { ags[P] = sg / P; als[P] = sl / P; }
    for (let i = P + 1; i < cs.length; i++) {
      ags[i] = (ags[i - 1] * (P - 1) + up[i]) / P;
      als[i] = (als[i - 1] * (P - 1) + dn[i]) / P;
    }
    const kHi = HI / (100 - HI), kLo = LO / (100 - LO);
    for (let i = P + 2; i < cs.length; i++) {
      const ag = ags[i - 1], al = als[i - 1], c = cs[i - 1].c;
      if (!Number.isFinite(ag) || !Number.isFinite(al)) continue;
      // price above the close that would need a gain: (P-1)ag + (p - c) over (P-1)al
      const pHi = c + kHi * (P - 1) * al - (P - 1) * ag;
      // price below the close that would need a loss: (P-1)ag over (P-1)al + (c - p)
      const pLo = c - ((P - 1) * ag) / kLo + (P - 1) * al;
      if (cs[i].c > pHi) out[i] = -1;
      else if (cs[i].c < pLo) out[i] = 1;
    }
    return out;
  }},
  // Pattern Atlas : Geometric [AxeAlgo] — the contracting structure: two
  // descending pivot highs and two ascending pivot lows at once, which is a
  // triangle by definition. The side is taken by the close that resolves it,
  // out of the last high or the last low.
  { name: "triangle_break", family: "structure", votes: (cs) => {
    const out = new Int8Array(cs.length);
    const K = 3;
    const highs: number[] = [], lows: number[] = [];
    for (let i = 0; i < cs.length; i++) {
      const p = i - K;
      if (p < K) continue;
      const pv = pivotAt(cs, p, K);
      if (pv.high) { highs.push(cs[p].h); if (highs.length > 3) highs.shift(); }
      if (pv.low) { lows.push(cs[p].l); if (lows.length > 3) lows.shift(); }
      if (highs.length < 2 || lows.length < 2) continue;
      const nh = highs[highs.length - 1], ph = highs[highs.length - 2];
      const nl = lows[lows.length - 1], pl = lows[lows.length - 2];
      if (!(nh < ph && nl > pl && nh > nl)) continue;
      if (cs[i].c > nh) out[i] = 1;
      else if (cs[i].c < nl) out[i] = -1;
    }
    return out;
  }},
];
