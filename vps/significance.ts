// vps/significance.ts — the significance core every study here is held to.
//
// Why it exists: every board in this folder ranks 60-odd candidates on one
// 50/25/25 split and keeps whatever is positive on train AND validation. Nothing
// ever asked what a pile of worthless candidates would score under that same rule,
// so "kept" has meant "positive twice", not "unlikely by chance". This module
// supplies the tests that were missing.
//
//   * A block permutation null. The tape is cut into blocks of consecutive bars and
//     the blocks are re-paired: vote block b is scored against outcome block π(b).
//     That keeps each vote's own clustering and the tape's own autocorrelation —
//     which a binomial standard error on the hit rate ignores — and destroys only
//     the alignment between a vote and what came next.
//
//     The re-pairing is why this needs a cross-block table (a Gram matrix of vote
//     block against outcome block) rather than a sum of per-block products: a sum
//     over *all* blocks is the same number whatever the order, so a naive
//     implementation would report p = 1 for everything.
//
//   * A Wilson interval on every hit rate, so 40 signals are not read like 4,000.
//
//   * Benjamini-Hochberg across a whole board, so "kept" becomes "kept after the
//     width of the search has been paid for".
//
// Plus the deflated Sharpe ratio (Bailey & López de Prado 2014) for the question
// the others do not answer: is the best of N candidates better than the best a
// pile of N worthless candidates would throw up?
//
// Pure functions, no network, no files, no keys, and a seeded RNG: the same seed
// gives the same p-value on every run.

/** Deterministic RNG (Mulberry32), uniform on [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A uniformly random permutation of 0..nb-1, written into `into` when it is big
 *  enough so a caller can reuse one row. */
export function blockPermutation(nb: number, rng: () => number, into?: Int32Array): Int32Array {
  const o = into && into.length >= nb ? into : new Int32Array(nb);
  for (let i = 0; i < nb; i++) o[i] = i;
  for (let i = nb - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = o[i];
    o[i] = o[j];
    o[j] = t;
  }
  return o;
}

/** The horizons the pool is judged at, in bars — the same 3/5/10 as the boards. */
export const NULL_HORIZONS = [3, 5, 10] as const;
const MAX_H = NULL_HORIZONS[NULL_HORIZONS.length - 1];

/**
 * One symbol's window over one segment: the outcome each vote is judged against,
 * prepared once and reused by every candidate on that symbol.
 *
 * Every bar in the window has a closed forward print at every horizon, so a
 * permutation cannot move a vote onto a bar with no answer: the signal count and
 * the base rate are both invariant, and only the pairing changes.
 */
export interface Window {
  m: number;
  blockLen: number;
  nb: number;
  /** up[h][j] = 1 when the close NULL_HORIZONS[h] bars after window bar j is up. */
  up: [Uint8Array, Uint8Array, Uint8Array];
  /** Bars that closed up, per horizon — the base rate's numerator. */
  upBars: [number, number, number];
  /** ret[h][j] = the fractional return from bar j to NULL_HORIZONS[h] bars on.
   *  This is what a vote is actually paid, as opposed to whether it was right. */
  ret: [Float64Array, Float64Array, Float64Array];
}

/**
 * Build one window from a symbol's close history.
 *
 * `lo` is inclusive and `hi` exclusive, both absolute bar indices. The window is
 * pulled in by the longest horizon so its last bar still has a closed forward
 * print, floored to a whole number of blocks, and held to `maxBlocks` so the
 * null's cost stays bounded on 1h tape.
 *
 * The block length is a whole number of `stride` bars. That is what lets the return
 * test take a fixed set of bar offsets inside every block — a block permutation
 * maps blocks to blocks, so those offsets are the same before and after, and the
 * non-overlapping sample the return is measured on is the same sample.
 */
export function makeWindow(closes: number[], lo: number, hi: number, maxBlocks = 150, stride = MAX_H): Window {
  const n = closes.length;
  const end = Math.min(hi, n - MAX_H);
  const span = Math.max(0, end - lo);
  const len = Math.max(stride, Math.ceil(span / maxBlocks / stride) * stride);
  const nb = Math.floor(span / len);
  const m = nb * len;
  const up: Window["up"] = [new Uint8Array(m), new Uint8Array(m), new Uint8Array(m)];
  const upBars: Window["upBars"] = [0, 0, 0];
  const ret: Window["ret"] = [new Float64Array(m), new Float64Array(m), new Float64Array(m)];
  for (let h = 0; h < NULL_HORIZONS.length; h++) {
    const step = NULL_HORIZONS[h];
    for (let j = 0; j < m; j++) {
      const a = closes[lo + j], b = closes[lo + j + step];
      if (b > a) { up[h][j] = 1; upBars[h]++; }
      ret[h][j] = a > 0 ? b / a - 1 : 0;
    }
  }
  return { m, blockLen: len, nb, up, upBars, ret };
}

/**
 * The same permutations for every candidate on a window, so no indicator gets a
 * lucky shuffle of its own: the null is a property of the tape, not the tool.
 */
export function makePermTable(nb: number, count: number, seed: number): Int32Array {
  const rng = mulberry32(seed);
  const table = new Int32Array(count * nb);
  const row = new Int32Array(nb);
  for (let p = 0; p < count; p++) {
    blockPermutation(nb, rng, row);
    table.set(row, p * nb);
  }
  return table;
}

/**
 * One candidate's material on one window.
 *
 * A +1 vote hits when its bar closed up and a -1 vote hits when it closed down, so
 * pooled hits are `down + Σ(vote × up)`: the -1 votes' count is a constant no
 * re-pairing can move, and only the cross terms need shuffling. `gram[h][b][c]` is
 * `Σ_j vote(block b, j) × up(horizon h, block c, j)`, so re-pairing vote block b
 * with outcome block π(b) costs one lookup per block instead of a pass over its bars.
 */
export interface Prepared {
  win: Window;
  /** gram[h*nb*nb + b*nb + c] */
  gram: Float64Array;
  /** Fired -1 votes: a hit by construction, per horizon. */
  down: [number, number, number];
  /** Fired +1 votes, per horizon. */
  up: [number, number, number];
  /** Fired votes, per horizon (invariant under re-pairing). */
  signals: [number, number, number];
}

/** Build the cross-block table for one candidate on one window in a single pass
 *  over its fired bars. `lo` is the window's first absolute bar index. */
export function prepare(win: Window, votes: Int8Array, lo: number): Prepared {
  const nb = win.nb, bl = win.blockLen;
  const gram = new Float64Array(3 * nb * nb);
  const down: Prepared["down"] = [0, 0, 0];
  const up: Prepared["up"] = [0, 0, 0];
  const signals: Prepared["signals"] = [0, 0, 0];
  for (let j = 0; j < win.m; j++) {
    const v = votes[lo + j];
    if (v === 0) continue;
    const b = (j / bl) | 0;
    const o = j - b * bl;
    for (let h = 0; h < NULL_HORIZONS.length; h++) {
      signals[h]++;
      if (v < 0) down[h]++; else up[h]++;
      const u = win.up[h];
      // this vote's block against every outcome block at the same offset
      const rowBase = h * nb * nb + b * nb;
      for (let c = 0; c < nb; c++) gram[rowBase + c] += v * u[c * bl + o];
    }
  }
  return { win, gram, down, up, signals };
}

/** The real read's hit count, per horizon. */
export function observedHits(p: Prepared): [number, number, number] {
  const nb = p.win.nb;
  const out: [number, number, number] = [0, 0, 0];
  for (let h = 0; h < NULL_HORIZONS.length; h++) {
    let s = 0;
    for (let b = 0; b < nb; b++) s += p.gram[h * nb * nb + b * nb + b];
    out[h] = p.down[h] + s;
  }
  return out;
}

/** Pooled counts across symbols — how the boards pool a candidate's edge. */
export interface Pooled {
  hits: [number, number, number];
  signals: [number, number, number];
  up: [number, number, number];
  down: [number, number, number];
  bars: [number, number, number];
  upBars: [number, number, number];
}

export function emptyPooled(): Pooled {
  const z = (): [number, number, number] => [0, 0, 0];
  return { hits: z(), signals: z(), up: z(), down: z(), bars: z(), upBars: z() };
}

export function addToPooled(p: Pooled, prep: Prepared): void {
  const hits = observedHits(prep);
  for (let h = 0; h < NULL_HORIZONS.length; h++) {
    p.hits[h] += hits[h];
    p.signals[h] += prep.signals[h];
    p.up[h] += prep.up[h];
    p.down[h] += prep.down[h];
    p.bars[h] += prep.win.m;
    p.upBars[h] += prep.win.upBars[h];
  }
}

export function mergePooled(a: Pooled, b: Pooled): Pooled {
  const out = emptyPooled();
  for (let h = 0; h < NULL_HORIZONS.length; h++) {
    out.hits[h] = a.hits[h] + b.hits[h];
    out.signals[h] = a.signals[h] + b.signals[h];
    out.up[h] = a.up[h] + b.up[h];
    out.down[h] = a.down[h] + b.down[h];
    out.bars[h] = a.bars[h] + b.bars[h];
    out.upBars[h] = a.upBars[h] + b.upBars[h];
  }
  return out;
}

/** What a vote's up/down mix would score by chance at each horizon: the tape's up
 *  fraction applied to the +1 signals and its complement to the -1 signals. */
export function baseRates(p: Pooled): [number, number, number] {
  const out: [number, number, number] = [0.5, 0.5, 0.5];
  for (let h = 0; h < NULL_HORIZONS.length; h++) {
    if (!p.signals[h]) continue;
    const upFrac = p.bars[h] ? p.upBars[h] / p.bars[h] : 0.5;
    out[h] = (upFrac * p.up[h] + (1 - upFrac) * p.down[h]) / p.signals[h];
  }
  return out;
}

/** Hit-rate edge over the base rate, in percentage points, per horizon. */
export function edges(p: Pooled): [number, number, number] {
  const b = baseRates(p);
  const out: [number, number, number] = [0, 0, 0];
  for (let h = 0; h < NULL_HORIZONS.length; h++) {
    out[h] = p.signals[h] ? (p.hits[h] / p.signals[h] - b[h]) * 100 : 0;
  }
  return out;
}

/** The boards' statistic: the mean edge across the horizons that fired. */
export function meanEdge(p: Pooled): number {
  const e = edges(p);
  let s = 0, n = 0;
  for (let h = 0; h < NULL_HORIZONS.length; h++) {
    if (!p.signals[h]) continue;
    s += e[h];
    n++;
  }
  return n ? s / n : 0;
}

/**
 * Pooled hit counts under the null: every window re-paired by its own fixed
 * permutations, summed across windows exactly as the observed edge is pooled across
 * symbols. Returns hits laid out as `[perm*3 + horizon]`.
 */
export function nullHits(prepared: Prepared[], tables: Int32Array[], count: number): Float64Array {
  const out = new Float64Array(count * 3);
  const nbMax = prepared.reduce((a, p) => Math.max(a, p.win.nb), 0);
  if (!nbMax) return out;
  for (let p = 0; p < count; p++) {
    let t0 = 0, t1 = 0, t2 = 0;
    for (let s = 0; s < prepared.length; s++) {
      const pr = prepared[s];
      const nb = pr.win.nb;
      const base = p * nb;
      const g = pr.gram;
      let a0 = 0, a1 = 0, a2 = 0;
      for (let b = 0; b < nb; b++) {
        const c = tables[s][base + b];
        a0 += g[b * nb + c];
        a1 += g[nb * nb + b * nb + c];
        a2 += g[2 * nb * nb + b * nb + c];
      }
      t0 += pr.down[0] + a0;
      t1 += pr.down[1] + a1;
      t2 += pr.down[2] + a2;
    }
    out[p * 3] = t0;
    out[p * 3 + 1] = t1;
    out[p * 3 + 2] = t2;
  }
  return out;
}

/** The mean-edge statistic for every shuffle, from the null's hit counts and the
 *  observed signal counts and base rates (both invariant under re-pairing). */
export function nullStats(dist: Float64Array, pooled: Pooled, count: number): Float64Array {
  const out = new Float64Array(count);
  const base = baseRates(pooled);
  for (let p = 0; p < count; p++) {
    let s = 0, n = 0;
    for (let h = 0; h < NULL_HORIZONS.length; h++) {
      if (!pooled.signals[h]) continue;
      s += (dist[p * 3 + h] / pooled.signals[h] - base[h]) * 100;
      n++;
    }
    out[p] = n ? s / n : 0;
  }
  return out;
}

/** One-sided p: the share of shuffles that matched or beat the real read. The +1
 *  keeps it from ever reading zero on a finite number of shuffles. */
export function permutationP(observed: number, nullStat: Float64Array): number {
  let atLeast = 0;
  for (let p = 0; p < nullStat.length; p++) if (nullStat[p] >= observed - 1e-12) atLeast++;
  return (1 + atLeast) / (1 + nullStat.length);
}

export function mean(xs: number[] | Float64Array): number {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i];
  return xs.length ? s / xs.length : 0;
}

export function stdev(xs: number[] | Float64Array): number {
  const n = xs.length;
  if (n < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (let i = 0; i < n; i++) s += (xs[i] - m) ** 2;
  return Math.sqrt(s / (n - 1));
}

export function skewness(xs: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  const m = mean(xs), sd = stdev(xs);
  if (!(sd > 0)) return 0;
  let s = 0;
  for (const x of xs) s += ((x - m) / sd) ** 3;
  return (s * n) / ((n - 1) * (n - 2));
}

/** Non-excess kurtosis: 3 for a normal sample. */
export function kurtosis(xs: number[]): number {
  const n = xs.length;
  if (n < 4) return 3;
  const m = mean(xs), sd = stdev(xs);
  if (!(sd > 0)) return 3;
  let s = 0;
  for (const x of xs) s += ((x - m) / sd) ** 4;
  const a = (n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3));
  const b = (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
  return a * s - b;
}

/** Complementary error function, fractional error under 1.2e-7 (Numerical Recipes
 *  6.2.2 — ample for a p quoted to four decimals). */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + z / 2);
  const r = t * Math.exp(
    -z * z - 1.26551223 +
      t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
        t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 +
          t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
  );
  return x >= 0 ? r : 2 - r;
}

export function normalCdf(x: number): number {
  return 0.5 * erfc(-x / Math.SQRT2);
}

/** Inverse standard normal (Acklam), relative error about 1e-9. */
export function normalQuantile(p: number): number {
  if (!(p > 0) || !(p < 1)) return p <= 0 ? -Infinity : Infinity;
  const a0 = -3.969683028665376e1, a1 = 2.209460984245205e2, a2 = -2.759285104469687e2;
  const a3 = 1.383577518672690e2, a4 = -3.066479806614716e1, a5 = 2.506628277459239;
  const b0 = -5.447609879822406e1, b1 = 1.615858368580409e2, b2 = -1.556989798598866e2;
  const b3 = 6.680131188771972e1, b4 = -1.328068155288572e1;
  const c0 = -7.784894002430293e-3, c1 = -3.223964580411365e-1, c2 = -2.400758277161838;
  const c3 = -2.549732539343734, c4 = 4.374664141464968, c5 = 2.938163982698783;
  const d0 = 7.784695709041462e-3, d1 = 3.224671290700398e-1;
  const d2 = 2.445134137142996, d3 = 3.754408661907416;
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) /
      ((((d0 * q + d1) * q + d2) * q + d3) * q + 1);
  }
  if (p > 1 - pl) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) /
      ((((d0 * q + d1) * q + d2) * q + d3) * q + 1);
  }
  const q = p - 0.5, r = q * q;
  return (((((a0 * r + a1) * r + a2) * r + a3) * r + a4) * r + a5) * q /
    (((((b0 * r + b1) * r + b2) * r + b3) * r + b4) * r + 1);
}

/** Wilson score interval for a proportion: the honest range around a hit rate
 *  when the count behind it is small. */
export function wilson(hits: number, n: number, z = 1.96): { rate: number; lo: number; hi: number } {
  if (!n) return { rate: 0, lo: 0, hi: 1 };
  const p = hits / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return { rate: p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

// ---- the return ruler ---------------------------------------------------------
//
// A hit-rate edge answers "was the vote right more often than chance". It cannot
// answer "did the vote pay", and the two are not the same: a mean-reversion read is
// right small and wrong big, so it can hold a solid hit-rate edge and lose money on
// every clean measurement. This second ruler prices the same votes by what a trader
// would actually collect, and puts the same block-permutation null behind it.
//
// The sample is deliberately tradable rather than statistically maximal: one
// position at a time (a `stride` of at least the horizon, so the returns never
// overlap into a single move counted many times), entered on the vote's own bar,
// held for the horizon, paying 68 bps a round trip.

/** One candidate's material for the return test on one window. */
export interface ReturnPrep {
  win: Window;
  /** gram[h*nb*nb + b*nb + c] = Σ over the sampled, fired bars of block b of
   *  (vote × the return of block c at the same offset). A vote's own bar pays it
   *  `vote × ret`, so the identity permutation reproduces the real P&L exactly and
   *  nothing needs adding back after a shuffle. */
  gram: Float64Array;
  /** Sampled trades, per horizon: positions taken. */
  trades: [number, number, number];
  /** gross (before cost) summed return of the real read, per horizon. */
  gross: [number, number, number];
}

/**
 * Build the return material for one candidate on one window.
 *
 * Position taking mirrors a desk: walk the window, skip any bar inside an open
 * position, and take the vote's direction on the first bar that is free. A later
 * vote while a position is open is ignored, which is what makes the sample
 * non-overlapping and the number comparable to a P&L.
 *
 * A block permutation moves blocks, so a bar's own offset inside its block decides
 * which block's outcome it meets. A trade whose span crosses a block boundary would
 * not survive that move, so only trades wholly inside one block are used. That is a
 * real limit and it is reported: the sample is smaller than the full replay's, which
 * is the price of a null that can actually be shuffled.
 */
export function prepareReturns(win: Window, votes: Int8Array, lo: number, cost = 0.0068): ReturnPrep {
  const nb = win.nb, bl = win.blockLen;
  const gram = new Float64Array(3 * nb * nb);
  const trades: ReturnPrep["trades"] = [0, 0, 0];
  const gross: ReturnPrep["gross"] = [0, 0, 0];
  // the shortest horizon, so more trades fit wholly inside a block
  const H = 0;
  const step = NULL_HORIZONS[H];
  let next = 0;
  for (let j = 0; j < win.m; j++) {
    if (j < next) continue;
    const v = votes[lo + j];
    if (v === 0) continue;
    const b = (j / bl) | 0;
    const o = j - b * bl;
    if (o + step >= bl) continue; // the trade would cross a block boundary
    next = j + step;
    const r = win.ret[H][j];
    trades[H]++;
    gross[H] += v * r; // a long collects +ret, a short −ret
    for (let c = 0; c < nb; c++) gram[b * nb + c] += v * win.ret[H][c * bl + o];
  }
  return { win, gram, trades, gross };
}

/** The null's net mean return per trade, for every permutation. */
export function returnNull(prep: ReturnPrep[], tables: Int32Array[], count: number, cost = 0.0068): Float64Array {
  const H = 0;
  const out = new Float64Array(count);
  let tradeCount = 0;
  for (const p of prep) tradeCount += p.trades[H];
  if (!tradeCount) return out;
  const inv = 1 / tradeCount;
  for (let q = 0; q < count; q++) {
    let total = 0;
    for (let s = 0; s < prep.length; s++) {
      const pr = prep[s];
      const nb = pr.win.nb;
      const base = q * nb;
      const g = pr.gram;
      for (let b = 0; b < nb; b++) total += g[b * nb + tables[s][base + b]];
    }
    out[q] = total * inv - cost;
  }
  return out;
}

/** The real read's return over the same sample the null uses, per trade. */
export function observedReturn(prep: ReturnPrep[], cost = 0.0068): { gross: number; net: number; trades: number } {
  const H = 0;
  let g = 0, n = 0;
  for (const p of prep) { g += p.gross[H]; n += p.trades[H]; }
  if (!n) return { gross: 0, net: 0, trades: 0 };
  return { gross: g / n, net: g / n - cost, trades: n };
}

/** Net P&L in percent of stake summed over the sample: the figure a trader reads. */
export function returnPct(prep: ReturnPrep[], cost = 0.0068): number {
  const H = 0;
  let g = 0;
  for (const p of prep) g += p.gross[H] - cost * p.trades[H];
  return g * 100;
}

/**
 * Benjamini-Hochberg. `qvalue[i]` is the smallest false-discovery rate at which
 * candidate i is called significant, so a reader gets one number per row instead
 * of a bare pass/fail.
 */
export function benjaminiHochberg(pvals: number[], q = 0.1): {
  qvalue: number[];
  rejected: boolean[];
  k: number;
  m: number;
} {
  const m = pvals.length;
  const order = pvals.map((p, i) => [p, i] as [number, number]).sort((x, y) => x[0] - y[0]);
  const qvalue = new Array(m).fill(1);
  let run = 1;
  for (let i = m - 1; i >= 0; i--) {
    const p = order[i][0];
    run = Math.min(run, (p * m) / (i + 1));
    qvalue[order[i][1]] = Math.min(1, run);
  }
  const rejected = qvalue.map((v) => v <= q);
  return { qvalue, rejected, k: rejected.filter(Boolean).length, m };
}

/** The Sharpe a pile of `trials` worthless candidates is expected to hand you by
 *  luck: E[max SR] under the null, from the trials' own Sharpe variance. */
export function expectedMaxSharpe(trials: number, varSharpe: number): number {
  if (trials < 2 || !(varSharpe > 0)) return 0;
  const g = 0.5772156649015329; // Euler-Mascheroni
  return Math.sqrt(varSharpe) *
    ((1 - g) * normalQuantile(1 - 1 / trials) + g * normalQuantile(1 - 1 / (trials * Math.E)));
}

/**
 * The deflated Sharpe ratio: the chance the best of `trials` candidates is real,
 * once the number of trials and the returns' own skew and fat tails are paid for.
 * `varSharpe` is the variance of the Sharpe ratio across all the trials.
 *
 * The formula assumes independent returns. Overlapping signal bars are not, so a
 * caller should hand it non-overlapping samples and read it as an upper bound on
 * significance, never as a licence.
 */
export function deflatedSharpe(returns: number[], trials: number, varSharpe: number): {
  n: number; sharpe: number; sr0: number; psr: number; dsr: number; skew: number; kurt: number;
} {
  const n = returns.length;
  const flat = { n, sharpe: 0, sr0: 0, psr: 0.5, dsr: 0.5, skew: 0, kurt: 3 };
  if (n < 8) return flat;
  const m = mean(returns), sd = stdev(returns);
  // a series with no spread has no Sharpe: seed sums leave rounding dust of about
  // 1e-19, which a bare `> 0` would divide by and call infinitely significant
  if (!(sd > 1e-12)) return flat;
  const sr = m / sd;
  const skew = skewness(returns), kurt = kurtosis(returns);
  const denom = Math.sqrt(Math.max(1e-12, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  const root = Math.sqrt(n - 1);
  const sr0 = expectedMaxSharpe(trials, varSharpe);
  return {
    n,
    sharpe: sr,
    sr0,
    psr: normalCdf((sr * root) / denom),
    dsr: normalCdf(((sr - sr0) * root) / denom),
    skew,
    kurt,
  };
}