// The Elliott read is checked against the wave rules, not the shape of the
// swings: wave 3 beyond the start of wave 1, wave 2 never beyond that start,
// wave 4 never beyond the end of wave 1 — mirrored for a down count. A count
// that satisfies them is named by the wave it is in, and a rule-valid wave 5 is
// a setup rather than a chase (the old read scored it -6 as "late").
//   deno run vps/elliott_selftest.ts
import { elliottRead } from "../base44/shared/confluence.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}
const p = (i: number, price: number, kind: "high" | "low") => ({ i, price, kind });

// a textbook up impulse with waves 1-4 done: low, high, higher low, higher
// high, low that holds above the end of wave 1
const up4 = [p(0, 100, "low"), p(1, 130, "high"), p(2, 115, "low"), p(3, 170, "high"), p(4, 150, "low")];
const r4 = elliottRead(up4, 1);
assert(r4.scenario === "impulse" && r4.rules === true, "a rule-valid up count is an impulse");
assert(r4.wave === 5, "with four legs done the next one is wave 5");
assert(elliottRead(up4, -1).scenario !== "impulse", "the same count is not a long setup for the other side");

// the same shape with wave 4 diving under the end of wave 1 breaks rule 9
const overlap = [p(0, 100, "low"), p(1, 130, "high"), p(2, 115, "low"), p(3, 170, "high"), p(4, 120, "low")];
const r9 = elliottRead(overlap, 1);
assert(r9.rules === false, "wave 4 overlapping the end of wave 1 is not a valid count");
assert(r9.rules === false && r9.wave === null, "and it is not named as a wave of a valid count");

// waves 1-2 done: only wave 2's rule can be read, and the next leg is wave 3
const up2 = [p(0, 100, "low"), p(1, 140, "high"), p(2, 120, "low")];
const r2 = elliottRead(up2, 1);
assert(r2.scenario === "impulse" && r2.wave === 3 && r2.rules === true, "waves 1-2 done reads wave 3 next");

// wave 2 under the start of wave 1 breaks rule 7
const broken2 = [p(0, 100, "low"), p(1, 140, "high"), p(2, 95, "low")];
assert(elliottRead(broken2, 1).rules === false, "a wave 2 under the start of wave 1 is not a valid count");

// a down impulse mirrors it, and is a setup for the short side only
const dn4 = [p(0, 200, "high"), p(1, 170, "low"), p(2, 185, "high"), p(3, 130, "low"), p(4, 150, "high")];
const rd = elliottRead(dn4, -1);
assert(rd.scenario === "impulse" && rd.wave === 5 && rd.rules === true, "a rule-valid down count is a short setup at wave 5");
assert(elliottRead(dn4, 1).scenario !== "impulse", "and never a long one");

// too little to read stays unreadable
assert(elliottRead([p(0, 100, "low")], 1).scenario === null, "one swing is no count");
assert(elliottRead([], 1).wave === null, "and no pivots is no wave");

console.log(`\nelliott selftest passed: ${checks} checks`);
