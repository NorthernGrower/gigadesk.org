// Self-test for the harmonic pattern tool: its own entries, its own stop, its
// own target zones — and V3 untouched beside it. The stop and the target zones
// follow Suri Duddella's rules (StockCharts ChartSchool, "Harmonic Patterns").
//   deno run vps/harmonic_selftest.ts
// Pure functions, synthetic inputs, non-zero exit on the first failed assertion.

import { HARMONIC_ALGO, harmonicPlan } from "../base44/shared/harmonicAlgo.ts";
import { v3Plan, V3 } from "../base44/shared/v3algo.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// a pattern's hit, as the detector hands it over
const hit = (direction: string, prz: [number, number], atr = 1, extra = {}) => ({
  name: "Gartley",
  direction,
  d: (prz[0] + prz[1]) / 2,
  prz,
  atr_distance: 0,
  bar_time: 0,
  atr,
  xa: 0,
  ab: 0,
  cd: 0,
  confirmed: true,
  ...extra,
});

// ---- a bullish pattern at its zone is a long, with the article's stop
const long = harmonicPlan({ hit: hit("bullish", [98, 99]), price: 98.5 })!;
assert(long != null && long.side === "long", "a bullish pattern at its reversal zone is a long");
assert(long.entry === 98.5, "the entry is the price it was spotted at");
assert(long.stop < long.entry, "the stop sits below a long's entry");
assert(Math.abs(long.stop - 97.75) < 1e-9, "the stop sits just beyond D, at the zone's far edge");
assert(Math.abs(long.target - (long.entry + 2 * (long.entry - long.stop))) < 1e-6, "a pattern with no XA leg measured pays the R floor");
assert(long.risk_reward === 2 && long.pattern === "Gartley", "the plan names its R and its pattern");
assert(long.required_move_pct === 1.52, "the move it needs to the target is carried with it");

// ---- a target zone projected from D with the XA leg (62–79%, then 127–162%)
const xa = harmonicPlan({ hit: hit("bullish", [98, 99], 1, { xa: 8 }), price: 98.5 })!;
assert(Math.abs(xa.target - (98.5 + 0.62 * 8)) < 1e-6, "the first target zone is 62% of XA above D");
assert(xa.target_zone1 != null && xa.target_zone2 != null, "both target zones are reported");
assert(Math.abs(xa.target_zone1[1] - (98.5 + 0.786 * 8)) < 1e-6, "target zone 1 reaches 78.6% of XA");
assert(Math.abs(xa.target_zone2[0] - (98.5 + 1.27 * 8)) < 1e-6, "target zone 2 starts at 127% of XA");
assert(xa.risk_reward > 2, "the pattern's own projection pays more than the R floor here");

// ---- a pattern whose own zones are too close pays the R floor instead
const tiny = harmonicPlan({ hit: hit("bullish", [98, 99], 1, { xa: 0.5 }), price: 98.5 })!;
assert(Math.abs(tiny.target - (tiny.entry + 2 * (tiny.entry - tiny.stop))) < 1e-6, "zones under the R floor fall back to it");
assert(tiny.risk_reward === 2, "and the trade carries the floor's R");

// ---- the article's confirmation: the bar at the zone has to turn first
assert(harmonicPlan({ hit: hit("bullish", [98, 99], 1, { confirmed: false }), price: 98.5 }) === null, "an unconfirmed pattern is not bought");
assert(
  harmonicPlan({ hit: hit("bullish", [98, 99], 1, { confirmed: false }), price: 98.5, settings: { require_confirmation: false } }) != null,
  "with confirmation switched off the zone alone is enough",
);

// ---- the price has to be at the zone: inside it, or within the tool's reach
assert(harmonicPlan({ hit: hit("bullish", [98, 99]), price: 99.4 }) != null, "a price just above the zone is still an entry");
assert(harmonicPlan({ hit: hit("bullish", [98, 99]), price: 99.6 }) === null, "a price beyond the reach is no entry");

// ---- the ATR stop wins when D's own invalidation is far away
const wide = harmonicPlan({ hit: hit("bullish", [90, 99]), price: 98.5 })!;
assert(Math.abs(wide.stop - 97) < 1e-9, "a deep zone risks the ATR stop, not its own far edge");
assert(Math.abs(wide.risk_pct - 1.52) < 0.01, "and the risk it carries follows that stop");

// ---- a bearish pattern is a short, mirrored
const short = harmonicPlan({ hit: hit("bearish", [101, 102]), price: 101.5 })!;
assert(short.side === "short", "a bearish pattern at its zone is a short");
assert(short.stop > short.entry, "the stop sits above a short's entry");
assert(Math.abs(short.stop - 102.25) < 1e-9, "the stop sits just beyond D, at the zone's far edge");
assert(short.target < short.entry, "the target sits below a short's entry");
const shortXa = harmonicPlan({ hit: hit("bearish", [101, 102], 1, { xa: 8 }), price: 101.5 })!;
assert(Math.abs(shortXa.target - (101.5 - 0.62 * 8)) < 1e-6, "a short's first target zone is 62% of XA below D");

// ---- its own settings decide the plan, not V3's
const three = harmonicPlan({ hit: hit("bullish", [98, 99]), price: 98.5, settings: { target_r: 3 } })!;
assert(Math.abs(three.target - (three.entry + 3 * (three.entry - three.stop))) < 1e-6, "harmonic_target_r sets the R floor");
const twoAtr = harmonicPlan({ hit: hit("bullish", [90, 99]), price: 98.5, settings: { stop_atr: 2 } })!;
assert(Math.abs(twoAtr.risk_pct - 2.03) < 0.01, "harmonic_stop_atr sets the risk it takes");

// ---- plans that make no sense are refused
assert(harmonicPlan({ hit: null, price: 100 }) === null, "no pattern is no trade");
assert(harmonicPlan({ hit: hit("bullish", [98, 99], 0), price: 98.5 }) === null, "a pattern with no ATR is no trade");
assert(harmonicPlan({ hit: hit("bullish", [98, 99]), price: 0 }) === null, "a price of zero is no trade");
assert(harmonicPlan({ hit: hit("bullish", [98, 99]), price: 98.5, settings: { stop_atr: 0.1 } }) === null, "a stop too tight to be a trade is refused");

// ---- and V3 is untouched: its own stop, its own horizon, its own gate
assert(V3.stop_atr === 2 && V3.horizon_bars === 30, "V3 keeps its 2xATR stop and 30-bar horizon");
const v3 = v3Plan({ entryPx: 100, atr: 1 })!;
assert(Math.abs(v3.stop - 98) < 1e-9 && v3.horizon_bars === V3.horizon_bars, "V3's plan is exactly what it was");
assert(Math.abs(long.stop - 97.75) < 1e-9 && long.stop !== v3.stop, "the two tools plan the same pattern differently");
assert(HARMONIC_ALGO.target_r === 2 && HARMONIC_ALGO.stop_atr === 1.5, "the tool's defaults are its own");

console.log(`\nharmonic selftest passed: ${checks} checks`);
