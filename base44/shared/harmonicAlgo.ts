// The harmonic pattern tool: a strategy of its own, not a V3 accessory.
//
// The plan follows Suri Duddella's harmonic trading rules (StockCharts
// ChartSchool, "Harmonic Patterns"), which is where the stop and the target
// zones below come from:
//
//   entry       at the pattern's reversal / completion zone (the PCZ), once the
//               last closed bar has turned the pattern's way — the article's
//               "confirmation of reversal price action" before a zone becomes
//               an entry rather than a falling knife
//   stop        just beyond the pattern's action point D — the article places it
//               "below D for the bullish pattern, above D for bearish" — with a
//               small ATR buffer, and never wider than the tool's own ATR stop
//   targets     projected from D with the XA leg: target zone 1 is 62%–79% of
//               XA, zone 2 is 127%–162%. The trade takes the nearest projection
//               that still pays `target_r` for the risk; a pattern whose own
//               zones are too close pays that R instead.
//
// A pattern that completes at the price is an entry in its own right. Once it is
// open the desk's ordinary exits run it: target, break-even, trailing,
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
  // the stop, in ATRs from the entry. D's own invalidation is used when it is
  // nearer; the article's stop sits just beyond D, which on a deep Bat or Crab
  // can be several ATRs away and would size the trade to nothing.
  stop_atr: 1.5,
  // the room left beyond the zone's far edge before the pattern is invalid
  zone_buffer_atr: 0.25,
  // the article's target zones, as percentages of the XA leg measured from D:
  // the first zone is 62–79%, the second 127–162%
  target_ratios: [0.62, 0.786, 1.27, 1.62],
  // the smallest reward a target must pay for the risk it takes, in R, before
  // the pattern's own projection is used — and the R the trade takes when none
  // of them reaches it
  target_r: 2,
  // a pattern is an entry only after the last closed bar turned its way
  require_confirmation: true,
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
  // the article's two target zones, as price ranges projected from D
  target_zone1: [number, number] | null;
  target_zone2: [number, number] | null;
  atr: number;
  reason: string;
};

const num = (value: any, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const r8 = (value: number) => Math.round(value * 1e8) / 1e8;
const r2 = (value: number) => Math.round(value * 100) / 100;
const r1 = (value: number) => Math.round(value * 10) / 10;

/**
 * The entry, stop and target zones a spotted pattern implies, or null when the
 * price is not at the zone, the bar at the zone has not turned yet, or the risk
 * it would carry makes no sense. `hit` is what `detectHarmonic` returned, which
 * carries the daily ATR, the pattern's legs and whether the last bar confirmed.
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
  // the article's confirmation: reach the zone, then wait for the bar to turn
  if (cfg.require_confirmation !== false && hit.confirmed !== true) return null;
  // the price has to be at the zone: inside it, or within the tool's own reach
  const distance = entry < lo ? lo - entry : entry > hi ? entry - hi : 0;
  if (distance > Math.max(0, num(cfg.reach_atr)) * atr) return null;
  // the action point the article trades from, and the stop just beyond it: for
  // a long that is below D (the bottom of the zone), for a short above it. The
  // nearer of that invalidation and the ATR stop is what is risked.
  const d = num(hit.d) || (lo + hi) / 2;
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
  // the pattern's own target zones: the XA leg measured from D, in the trade's
  // direction — 62–79% of XA for the first zone, 127–162% for the second
  const xa = num(hit.xa);
  const projected = (ratio: number) => (long ? d + ratio * xa : d - ratio * xa);
  const zoneOf = (a: number, b: number): [number, number] => {
    const one = projected(a);
    const two = projected(b);
    return [Math.min(one, two), Math.max(one, two)];
  };
  const targetZone1 = xa > 0 ? zoneOf(0.62, 0.786) : null;
  const targetZone2 = xa > 0 ? zoneOf(1.27, 1.62) : null;
  const minR = Math.max(0.5, num(cfg.target_r) || HARMONIC_ALGO.target_r);
  // the nearest of the pattern's own projections that clears the R floor
  let target = 0;
  if (xa > 0) {
    const ratios = Array.isArray(cfg.target_ratios) ? cfg.target_ratios : HARMONIC_ALGO.target_ratios;
    for (const ratio of ratios) {
      const level = projected(num(ratio));
      if (Math.abs(level - entry) / risk >= minR) {
        target = level;
        break;
      }
    }
  }
  // a pattern whose own zones sit too close pays the tool's R instead
  if (!(target > 0) || (long ? !(target > entry) : !(target < entry)))
    target = long ? entry + minR * risk : entry - minR * risk;
  const reward = Math.abs(target - entry) / risk;
  // the pattern's symmetry, which the article says is what its risk/reward
  // rests on: a CD leg that matches AB is the "AB=CD" confluence, and one that
  // does not is a weaker shape worth reading on the closed trade
  const ab = num(hit.ab);
  const cd = num(hit.cd);
  const symmetry = ab > 0 && cd > 0 ? ` · CD is ${r2(cd / ab)}× AB` : "";
  return {
    side: long ? "long" : "short",
    entry: r8(entry),
    stop: r8(stop),
    target: r8(target),
    risk_pct: r2(riskPct),
    risk_reward: r1(reward),
    required_move_pct: r2((Math.abs(target - entry) / entry) * 100),
    pattern: hit.name,
    prz: [r8(lo), r8(hi)],
    target_zone1: targetZone1 ? [r8(targetZone1[0]), r8(targetZone1[1])] : null,
    target_zone2: targetZone2 ? [r8(targetZone2[0]), r8(targetZone2[1])] : null,
    atr: r8(atr),
    reason: `${hit.name} ${hit.direction} completed at its reversal zone (${r8(lo)}–${r8(hi)}): entry ${r8(entry)}, stop ${r8(stop)} just beyond D (${r2(riskPct)}% risk), target ${r8(target)} at ${r1(reward)}R${
      targetZone1 ? ` — target zone 1 ${r8(targetZone1[0])}–${r8(targetZone1[1])}` : ""
    }${targetZone2 ? `, zone 2 ${r8(targetZone2[0])}–${r8(targetZone2[1])}` : ""}${symmetry}`,
  };
}
