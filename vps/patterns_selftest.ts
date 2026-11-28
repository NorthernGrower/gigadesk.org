// Self-test for the chart patterns, following Fidelity's "Identifying Chart
// Patterns" guide: each shape's line, its breakout and its measured move.
//   deno run vps/patterns_selftest.ts
// Pure functions, synthetic pivots and candles, non-zero exit on the first fail.

import { BREAKOUT_FILTER_PCT, chartPattern } from "../base44/shared/patterns.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const p = (i: number, price: number, kind: "high" | "low") => ({ i, price, kind });

// a flat series: no pole, no flag, so the swing detectors get the call
const flat = (n = 40, price = 100) =>
  Array.from({ length: n }, (_, i) => ({ t: i, o: price, h: price * 1.005, l: price * 0.995, c: price, v: 1000 }));

const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

// ---- the guide's breakout filter
assert(BREAKOUT_FILTER_PCT === 1, "a breakout has to clear its line by 1%");

// ---- double bottom: two troughs, the peak between, target projected up
const doubleBottom = [p(0, 104, "high"), p(5, 100, "low"), p(10, 109, "high"), p(15, 100.2, "low")];
const db = chartPattern(doubleBottom, flat(), 111);
assert(db.name === "double bottom", "two matching troughs under a single peak is a double bottom");
assert(db.bias === "bullish" && db.direction === "up", "and it points up");
assert(near(db.breakout, 109, 1e-9), "the line it breaks is the peak between the troughs");
assert(db.confirmed === true, "a price 1.8% above it has broken out");
assert(near(db.target, 118, 1e-9), "the target is the peak-to-trough height added to the breakout");
const dbWait = chartPattern(doubleBottom, flat(), 110.05);
assert(dbWait.confirmed === false, "a price inside the 1% filter has not broken out yet");

// ---- double top: the same shape inverted, which the flat neckline test used
// to refuse in both directions
const doubleTop = [p(0, 100, "low"), p(5, 110, "high"), p(10, 95, "low"), p(15, 109.8, "high")];
const dt = chartPattern(doubleTop, flat(), 93);
assert(dt.name === "double top", "two matching peaks over a single trough is a double top");
assert(dt.bias === "bearish" && dt.direction === "down", "and it points down");
assert(near(dt.breakout, 95, 1e-9), "the line it breaks is the trough between the peaks");
assert(dt.confirmed === true, "a price under it has broken down");
assert(near(dt.target, 80, 1e-9), "the target is the peak-to-trough height subtracted from the breakout");

// ---- head and shoulders: the neckline is the line, the head its height
const hsTop = [
  p(0, 100, "low"),
  p(5, 110, "high"),
  p(10, 102, "low"),
  p(20, 118, "high"),
  p(30, 101, "low"),
  p(40, 110.2, "high"),
];
const hs = chartPattern(hsTop, flat(), 99);
assert(hs.name === "head and shoulders", "three peaks, the middle highest, is a head and shoulders");
assert(near(hs.breakout, 101, 1e-9), "its line is the neckline through the two troughs");
assert(hs.confirmed === true, "a neckline break activates it");
assert(near(hs.target, 84, 1e-9), "the target is the head-to-neckline height projected below the neckline");

// ---- rectangle: a range with two touches on each side
const range = [p(0, 100, "low"), p(5, 110, "high"), p(10, 100.2, "low"), p(15, 110.1, "high")];
const rectWait = chartPattern(range, flat(), 105);
assert(rectWait.name === "rectangle", "a level range with two touches each side is a rectangle");
assert(rectWait.confirmed === false && rectWait.target === null, "an unbroken range has no direction and no target");
assert(rectWait.bias === "neutral", "and it is neutral until an edge gives way");
const rectUp = chartPattern(range, flat(), 112);
assert(rectUp.confirmed === true && rectUp.bias === "bullish", "a break above the range is bullish");
assert(near(rectUp.target, 120.2, 1e-9), "the target is the range height added to the edge broken");

// ---- triangle: the flat side is the line, the pattern height the target
const descending = [
  p(0, 110, "high"),
  p(5, 100, "low"),
  p(10, 108, "high"),
  p(15, 100.2, "low"),
  p(20, 106, "high"),
  p(25, 100.1, "low"),
];
const tri = chartPattern(descending, flat(), 99);
assert(tri.name === "descending triangle", "a flat bottom under a falling top is a descending triangle");
assert(tri.bias === "bearish", "and it points down");
assert(near(tri.breakout, 100, 1e-9), "the line it breaks is the flat support");
assert(near(tri.target, 90, 1e-9), "the target is the pattern's height subtracted from the breakout");

// ---- cup and handle: the rim is the line, the cup depth the target
const cup = [
  p(0, 100, "low"),
  p(5, 95, "high"),
  p(10, 90, "low"),
  p(15, 92, "high"),
  p(20, 88, "low"),
  p(25, 95, "high"),
  p(30, 99.5, "low"),
];
const cupRead = chartPattern(cup, flat(), 102);
assert(cupRead.name === "cup and handle", "a U of lows with matching rims is a cup and handle");
assert(near(cupRead.breakout, 100, 1e-9), "the line it breaks is the rim");
assert(cupRead.confirmed === true, "a price above the rim has broken out");
assert(near(cupRead.target, 111.5, 1e-9), "the target is the cup depth added to the breakout");

// ---- flag: the pole, projected from the far side of the consolidation
let close = 100;
const flag = [];
for (let i = 0; i < 40; i += 1) {
  if (i >= 20) close = Math.min(112, 100 + (i - 19) * 1.4);
  const boxed = i >= 30;
  const spot = boxed ? 112 : close;
  flag.push({
    t: i,
    o: spot,
    h: boxed ? 113 : spot * 1.005,
    l: boxed ? 111 : spot * 0.995,
    c: spot,
    v: 1000,
  });
}
const flagRead = chartPattern([], flag, 115);
assert(flagRead.name === "bull flag", "a sharp pole and a tight box is a bull flag");
assert(near(flagRead.breakout, 113, 1e-9), "the line it breaks is the top of the consolidation");
assert(flagRead.confirmed === true, "a price above the box has broken out");
assert(near(flagRead.target, 124, 1e-9), "the target is the pole projected from the bottom of the box");

// ---- and where nothing is there, nothing is claimed
const none = chartPattern([], flat(), 100);
assert(none.name === "none" && none.target === null && none.confirmed === false, "a flat tape is no pattern");
assert(chartPattern([], [], 100).name === "none", "no candles is no pattern either");

console.log(`\npatterns selftest passed: ${checks} checks`);
