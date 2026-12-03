// The bench: what survived from the scripts reviewed, in one place, wired into
// nothing. vps/UPGRADE_LEDGER.md says what each entry decided and where the
// evidence is; this file is only the code they left behind.
//
// Three of the borrowed ideas failed as triggers and each failed the same way: its
// distance was a fixed percent of price. So the primitives below are the
// measurements that make an idea comparable at all — a distance in ATR, a binary
// event's chance share from its own two distances, a rank against the coin's own
// history — and the structure levels a stop needs. None of them opens a trade, and
// no desk reads this file.

export { percentileOf } from "./divergence.ts";
export { rmsScale } from "./moneyflow.ts";
export { reachedShare, wyckoffEvents, resolveWyckoffCase, WYCKOFF } from "./wyckoff.ts";

/** The switch the owner asked for: off by default, one code path per book. */
export const UPGRADE = {
  switch: "structure_engine",
  default_on: false,
  /** A read is only trusted from this many cases; below it, too few. */
  min_cases: 20,
  /** train, validation, out of sample — never a second read of the last. */
  split: [0.5, 0.25, 0.75],
};

/** How far a price moved, in ATR: comparable across coins and timeframes. */
export function atrDistance(priceA: number, priceB: number, atr: number): number {
  const a = Number(priceA) || 0;
  const b = Number(priceB) || 0;
  const unit = Number(atr) || 0;
  if (!(a > 0) || !(b > 0) || !(unit > 0)) return 0;
  return Math.abs(b - a) / unit;
}

/**
 * The share a target wins by chance alone: its distance divided by both. This is
 * the baseline every binary read is printed beside, so a hit rate of 31% against
 * 24% is a loss the desk has already seen.
 */
export function byDistanceShare(stopDist: number, targetDist: number): number {
  const s = Math.max(0, Number(stopDist) || 0);
  const t = Math.max(0, Number(targetDist) || 0);
  const total = s + t;
  return total > 0 ? s / total : 0;
}

/**
 * The level a Wyckoff event is protected at, and the one thing the vocabulary is
 * good for: a spring stops under its own low, an upthrust over its own high, and
 * a sign of strength or weakness stops at the range's middle. The events are not
 * entries on our tape (see the ledger), so only their levels are taken.
 */
export function structureStop(
  event: { kind: string; idx: number; range?: { low: number; high: number } },
  bars: any[],
): number | null {
  if (!event) return null;
  const bar = (bars || [])[event.idx];
  if (!bar) return null;
  if (event.kind === "spring") return Number(bar.l) > 0 ? Number(bar.l) : null;
  if (event.kind === "upthrust") return Number(bar.h) > 0 ? Number(bar.h) : null;
  const range = event.range;
  if (!range || !(Number(range.low) > 0) || !(Number(range.high) > 0)) return null;
  return (Number(range.low) + Number(range.high)) / 2;
}
