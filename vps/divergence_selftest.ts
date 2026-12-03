// Self-test for the scored RSI divergence. Run with
//   deno run --allow-read vps/divergence_selftest.ts
// Pure functions and synthetic bars, non-zero exit on the first failed assertion.

import { SCORED_DIVERGENCE, divergenceRaw, percentileOf, scoredDivergences } from "../base44/shared/divergence.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// ---- the magnitude, with the script's own worked example: price 1.5 ATR above
// the previous high while RSI fell 8 points is 12
assert(divergenceRaw({ priceDiffAtr: 1.5, rsiDiff: 8 }) === 12, "1.5 ATR times 8 RSI points is 12");
assert(divergenceRaw({ priceDiffAtr: -1.5, rsiDiff: 8 }) === null, "a pair that did not diverge has no magnitude");
assert(divergenceRaw({ priceDiffAtr: 0.1, rsiDiff: 1 }) === 0.1, "either side tiny keeps it small");

// ---- the percentile, with the same example: 17 of the 20 earlier bearish
// divergences below 12 scores 85
const history = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
assert(Math.abs((percentileOf(history, 12) as number) - 55) < 1e-9, "eleven of twenty weaker is 55");
const seventeen = [...Array.from({ length: 17 }, (_, i) => i + 1), 100, 200, 300];
assert(Math.abs((percentileOf(seventeen, 30) as number) - 85) < 1e-9, "seventeen of twenty is a score of 85");
assert(percentileOf([], 5) === null, "nothing to rank against is no score");

// ---- the second divergence on a chart, and the confirmation lag
const bars: any[] = [];
const at = (i: number, c: number) => bars.push({ t: i * 86400000, o: c, h: c * 1.002, l: c * 0.998, c, v: 1000 });
let i = 0;
// a long rise: the RSI saturates
for (let k = 0; k < 30; k += 1) at(i++, 100 + k);
// the first reaction
for (let k = 0; k < 15; k += 1) at(i++, 129 - k);
// a second rise to a higher price over fewer bars: price higher, RSI lower
for (let k = 0; k < 10; k += 1) at(i++, 114 + 3 * k);
// the second reaction
for (let k = 0; k < 20; k += 1) at(i++, 144 - 2 * k);

const found = scoredDivergences(bars);
const bears = found.filter((d) => d.kind === "regular_bear");
assert(bears.length >= 1, "a higher high with a lower RSI is a regular bearish divergence");
const firstBear = bears[0];
assert(firstBear.idx === firstBear.pivot + SCORED_DIVERGENCE.look, "a pivot is confirmed only after the right lookback");
assert(firstBear.score === SCORED_DIVERGENCE.neutral && firstBear.thin, "the first one has nothing to rank against and reads neutral");
assert(!firstBear.strong, "and a neutral score is not strong");
assert(firstBear.priceDiffAtr > 0 && firstBear.rsiDiff > 0, "the price pushed higher while the RSI fell, both measured as sizes");
// the first of every kind is thin: the flag is what the desk shows as unreliable
assert(found.filter((d) => d.thin).length >= 1, "a thin score is marked, not hidden");

// ---- the live read: nothing imports it, so it is a study and not an entry
const base44 = Deno.readDirSync(new URL("../base44/functions/", import.meta.url)).filter((e) => e.isDirectory);
void base44;
const imports = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(!/divergence\.ts/.test(imports), "the cycle still reads no scored divergence");
assert(SCORED_DIVERGENCE.strong === 80, "the strong line ships at 80, as the script's default");

console.log(`\ndivergence selftest passed: ${checks} checks`);
