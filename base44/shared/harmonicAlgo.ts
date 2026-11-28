// The harmonic pattern tool: a strategy of its own, not a V3 accessory.
//
// A pattern that completes at the price is an entry in its own right. This
// module builds that entry from the pattern's own geometry — the reversal zone
// it completed in, the invalidation beyond the zone, and a target measured in R
// from that risk — and hands the trade to the desk like any other setup. Once it
// is open the desk's ordinary exits run it: target, break-even, trailing,
// scale-out, the profit lock and the per-trade loss cap all apply, and nothing
// about it is V3 — no 2xATR V3 stop, no 30-bar horizon.
//
// It reads the same daily bars and the same detector V3 reads, because the
// pattern is the same shape either way; what it does with the shape is its own.
// Neither tool gates the other: V3 runs with this off, this runs with V3 off.
import type { HarmonicHit } from "./harmonics.ts";

export const HARMONIC_ALGO = {
  // how far past the reversal zone the price may sit and still be an entry, in
  // ATRs. The detector already allows 2 ATR (V3's stop distance); the tool is
  // stricter, because it is entering on the zone rather than scoring a setup
  reach_atr: 0.5,
  // the stop, in ATRs from the entry. The pattern's true invalidation is its X
  // point, which can be many ATRs away on a deep Bat or Crab — risking that
  // would size the trade to nothing — so the nearer of the two is risked.
  stop_atr: 1.5,
  // the room left beyond the zone's far edge before the pattern is invalid
  zone_buffer_atr: 0.25,
  // the target, in R from the entry: the desk's own exits take over on open
  target_r: 2,
  // a risk under this share of the entry is not a trade worth placing
  min_risk_pct: 0.4,
  // the same, at the top: a stop wider than this many ATRs is a mispriced plan
  max_risk_atr: 3,
};

export type HarmonicPlan = {
  side: "long" | "short";
  entry: number;
  stop: number;
  target: number;
  risk_pct: number;
  risk_reward: number;
  required_move_pct: number;
  pattern: string;
  prz: [number, number];
  atr: number;
  reason: string;
};

const num = (value: any, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const r8 = (value: number) => Math.round(value * 1e8) / 1e8;

/**
 * The entry, stop and target a spotted pattern implies, or null when the price
 * is not at the zone or the risk it would carry makes no sense. `hit` is what
 * `detectHarmonic` returned, which carries the daily ATR it was read with.
 */
export function harmonicPlan({
  hit,
  price,
  settings = null,
}: {
  hit: HarmonicHit | null;
  price: number;
  settings?: any;
}): HarmonicPlan | null {
  if (!hit) return null;
  const cfg = { ...HARMONIC_ALGO, ...(settings || {}) };
  const long = hit.direction === "bullish";
  const entry = num(price);
  const atr = num(hit.atr);
  const prz = Array.isArray(hit.prz) ? hit.prz : null;
  if (!(entry > 0) || !(atr > 0) || !prz || prz.length !== 2) return null;
  const [lo, hi] = [num(prz[0]), num(prz[1])];
  if (!(lo > 0) || !(hi > 0) || lo > hi) return null;
  // the price has to be at the zone: inside it, or within the tool's own reach
  const distance = entry < lo ? lo - entry : entry > hi ? entry - hi : 0;
  if (distance > Math.max(0, num(cfg.reach_atr)) * atr) return null;
  // the invalidation sits just beyond the zone's far edge — for a long that is
  // the bottom of the zone, for a short the top — and the ATR stop sits the
  // tool's own distance away: the nearer of the two is what is risked
  const buffer = num(cfg.zone_buffer_atr) * atr;
  const invalidation = long ? lo - buffer : hi + buffer;
  const atrStop = long ? entry - num(cfg.stop_atr) * atr : entry + num(cfg.stop_atr) * atr;
  const stop = long ? Math.max(invalidation, atrStop) : Math.min(invalidation, atrStop);
  // a stop on the wrong side of the entry is no plan at all
  if (long ? !(stop < entry) : !(stop > entry)) return null;
  const risk = Math.abs(entry - stop);
  const riskPct = (risk / entry) * 100;
  if (!(risk > 0) || riskPct < num(cfg.min_risk_pct)) return null;
  if (risk > num(cfg.max_risk_atr) * atr) return null;
  const targetR = Math.max(0.5, num(cfg.target_r) || HARMONIC_ALGO.target_r);
  const target = long ? entry + targetR * risk : entry - targetR * risk;
  const movePct = (targetR * risk / entry) * 100;
  return {
    side: long ? "long" : "short",
    entry: r8(entry),
    stop: r8(stop),
    target: r8(target),
    risk_pct: Math.round(riskPct * 100) / 100,
    risk_reward: Math.round(targetR * 10) / 10,
    required_move_pct: Math.round(movePct * 100) / 100,
    pattern: hit.name,
    prz: [r8(lo), r8(hi)],
    atr: r8(atr),
    reason: `${hit.name} ${hit.direction} at its reversal zone (${r8(lo)}–${r8(hi)}): entry ${r8(entry)}, stop ${r8(stop)} (${Math.round(riskPct * 100) / 100}% risk), target ${r8(target)} at ${Math.round(targetR * 10) / 10}R`,
  };
}
