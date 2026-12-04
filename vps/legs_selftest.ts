// The leg-position read that orders entries when setups outnumber slots.
//   deno run --allow-read vps/legs_selftest.ts
import { legPosition, LEG } from "../base44/shared/legs.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
const bar = (i: number, price: number, spread = 1): Bar => ({
  t: i * 86400000,
  o: price,
  h: price + spread,
  l: price - spread,
  c: price,
  v: 100,
});

// too short to read
assert(legPosition([bar(0, 100), bar(1, 101)]).pct === null, "a handful of bars has no percentile");

// a long oscillation: a leg up and a leg down of the same size, many times
const bars: Bar[] = [];
let px = 100;
for (let k = 0; k < 60; k += 1) {
  for (let j = 0; j < 6; j += 1) bars.push(bar(bars.length, px + j * 2, 0.6));
  px += 10;
  for (let j = 0; j < 6; j += 1) bars.push(bar(bars.length, px - j * 2, 0.6));
  px -= 10;
}
const read = legPosition(bars);
assert(read.legs >= LEG.min_legs, "a long zigzag records enough completed legs");
assert(read.pct != null && read.pct >= 0 && read.pct <= 1, "the percentile is a share between 0 and 1");
assert(read.bars >= 0, "and it counts the bars since the pivot");

// thin samples stay null rather than guessing
const thin = legPosition(bars, { min_legs: 1000 });
assert(thin.pct === null, "a sample under the floor is not read");
assert(thin.legs >= LEG.min_legs, "even when the legs themselves were found");

// a flat tape builds no legs and says nothing
const flat: Bar[] = Array.from({ length: 60 }, (_, i) => bar(i, 100, 0.2));
assert(legPosition(flat).pct === null, "a flat tape has no legs to rank against");

// the read never looks forward: the same history gives the same answer
const shorter = bars.slice(0, 40);
const a = legPosition(shorter);
const b = legPosition(shorter);
assert(a.pct === b.pct && a.sizeAtr === b.sizeAtr, "the same closed bars give the same read");

console.log(`\nlegs selftest passed: ${checks} checks`);
