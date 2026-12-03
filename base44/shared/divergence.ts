// Scored RSI divergence, from the published "Scored RSI Divergence" indicator
// (hasanaksoy199264, TradingView). The one thing it adds to a plain divergence
// read is the score, and the score is why it is worth reading: price distance
// divided by ATR, times the RSI points given up, then ranked as a percentile
// against every earlier divergence of the same type on the same chart. No fixed
// thresholds — a score of 85 means stronger than 85% of the ones before it.
//
// This is a STUDY, not an entry: the divergence that already reaches the
// structure engine stays a boolean there. What is measured here is whether the
// score tells a useful divergence from a useless one on our tape.

import { rsi, atr } from "./indicators.ts";

export const SCORED_DIVERGENCE = {
  rsi_period: 14,
  /** Pivot lookback each side: a pivot is confirmed once this many bars pass. */
  look: 5,
  /** A pair of pivots closer than this, or further than that, is no divergence. */
  min_range: 5,
  max_range: 60,
  atr_period: 14,
  /** Below this many earlier divergences the score is marked unreliable. */
  min_past: 10,
  /** A score at or over this is drawn as strong. */
  strong: 80,
  /** Nothing to rank against reads neutral. */
  neutral: 50,
};

export type ScoredKind = "regular_bull" | "regular_bear" | "hidden_bull" | "hidden_bear";

export type ScoredDivergence = {
  /** the pivot bar, and the bar it is confirmed on (pivot + look) */
  pivot: number;
  idx: number;
  kind: ScoredKind;
  priceDiffAtr: number;
  rsiDiff: number;
  raw: number;
  /** the percentile rank against earlier ones of the same kind, or null */
  score: number | null;
  /** fewer earlier ones than the reliable minimum */
  thin: boolean;
  strong: boolean;
};

/**
 * The raw magnitude of one divergence: the price distance in ATR (so it is
 * comparable across symbols and timeframes) times the RSI points given up. Either
 * side tiny keeps it small, and a pair that never actually diverged gives null.
 */
export function divergenceRaw({ priceDiffAtr, rsiDiff }: { priceDiffAtr: number; rsiDiff: number }): number | null {
  const a = Number(priceDiffAtr) || 0;
  const b = Number(rsiDiff) || 0;
  const raw = a * b;
  return raw > 0 && Number.isFinite(raw) ? raw : null;
}

/** A value's percentile rank among the history: the share of it that is weaker. */
export function percentileOf(history: number[], value: number): number | null {
  if (!history.length) return null;
  if (!Number.isFinite(value)) return null;
  return (history.filter((x) => x < value).length / history.length) * 100;
}

/**
 * Every divergence on a closed-bar series, scored against the ones before it.
 * Pivots are read on the RSI and compared with price at the same bars:
 *   regular bull   price lower low,     RSI higher low
 *   regular bear   price higher high,   RSI lower high
 *   hidden bull    price higher low,    RSI lower low
 *   hidden bear    price lower high,    RSI higher high
 */
export function scoredDivergences(bars: any[], opts: Partial<typeof SCORED_DIVERGENCE> = {}): ScoredDivergence[] {
  const cfg = { ...SCORED_DIVERGENCE, ...opts };
  const n = bars.length;
  const closes = bars.map((b) => b.c);
  const rsiSeries = rsi(closes, cfg.rsi_period) as (number | null)[];
  const atrSeries = atr(bars, cfg.atr_period) as (number | null)[];
  const look = Math.max(1, Math.floor(cfg.look));

  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = look; i < n - look; i += 1) {
    const v = rsiSeries[i];
    if (v == null) continue;
    let isHigh = true;
    let isLow = true;
    for (let j = i - look; j <= i + look; j += 1) {
      if (j === i) continue;
      const other = rsiSeries[j];
      if (other == null) continue;
      if (other > v) isHigh = false;
      if (other < v) isLow = false;
    }
    if (isHigh) highs.push(i);
    if (isLow) lows.push(i);
  }

  const out: ScoredDivergence[] = [];
  const history: Record<ScoredKind, number[]> = {
    regular_bull: [],
    regular_bear: [],
    hidden_bull: [],
    hidden_bear: [],
  };

  const pair = (a: number, b: number, kind: ScoredKind, priceA: number, priceB: number) => {
    const rsiA = Number(rsiSeries[a]);
    const rsiB = Number(rsiSeries[b]);
    const aAtr = Number(atrSeries[b]);
    if (!(aAtr > 0)) return;
    const gap = b - a;
    if (gap < cfg.min_range || gap > cfg.max_range) return;
    // the price distance is divided by ATR so it is comparable across symbols
    // and timeframes, then multiplied by the RSI points. Both are taken as sizes:
    // the pair's type already says which way each one moved — a regular bearish
    // pair is price higher and RSI lower, so a signed distance would multiply
    // two opposite signs and lose every bearish divergence.
    const priceDiffAtr = Math.abs(priceB - priceA) / aAtr;
    const rsiDiff = Math.abs(rsiB - rsiA);
    const raw = divergenceRaw({ priceDiffAtr, rsiDiff });
    if (raw == null) return;
    // a pivot is confirmed only once the right lookback has passed
    const idx = b + look;
    if (idx >= n) return;
    const prior = history[kind];
    const score = percentileOf(prior, raw);
    const thin = prior.length < cfg.min_past;
    out.push({
      pivot: b,
      idx,
      kind,
      priceDiffAtr,
      rsiDiff,
      raw,
      score: score == null ? cfg.neutral : score,
      thin: thin || score == null,
      strong: score != null && score >= cfg.strong,
    });
    prior.push(raw);
  };

  for (let k = 1; k < highs.length; k += 1) {
    const a = highs[k - 1];
    const b = highs[k];
    const priceA = bars[a].h;
    const priceB = bars[b].h;
    if (priceB > priceA && Number(rsiSeries[b]) < Number(rsiSeries[a])) pair(a, b, "regular_bear", priceA, priceB);
    else if (priceB < priceA && Number(rsiSeries[b]) > Number(rsiSeries[a])) pair(a, b, "hidden_bear", priceA, priceB);
  }
  for (let k = 1; k < lows.length; k += 1) {
    const a = lows[k - 1];
    const b = lows[k];
    const priceA = bars[a].l;
    const priceB = bars[b].l;
    if (priceB < priceA && Number(rsiSeries[b]) > Number(rsiSeries[a])) pair(a, b, "regular_bull", priceA, priceB);
    else if (priceB > priceA && Number(rsiSeries[b]) < Number(rsiSeries[a])) pair(a, b, "hidden_bull", priceA, priceB);
  }

  return out.sort((a, b) => a.idx - b.idx);
}
