// Self-test for the swing-based range reader the structure study is built on.
//   deno run --allow-read vps/structure_selftest.ts
//
// The point of these checks is the difference from shared/wyckoff.ts: this
// reader must build a real range (an automatic reaction found over a window of
// bars, not the bar after the climax), count the tests inside it, and end when
// the range resolves. Pure functions, synthetic bars, non-zero exit on failure.
import { structure, confirmedSwings, STRUCT } from "./structure_core.ts";
import { atrSeries } from "../base44/shared/v3algo.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
const bar = (i: number, h: number, l: number, c: number, v = 100): Bar => ({
  t: i * 86400000,
  o: (h + l) / 2,
  h,
  l,
  c,
  v,
});

// ---- the swing map: confirmed k bars each side, and never two of a kind
const zig: Bar[] = [
  bar(0, 10, 9, 9.5), bar(1, 11, 10, 10.5), bar(2, 13, 11, 12.5), bar(3, 11, 10, 10.5),
  bar(4, 10, 9, 9.5), bar(5, 10.5, 7, 8), bar(6, 9, 8, 8.5), bar(7, 10, 9, 9.5), bar(8, 11, 10, 10.5),
];
const sw = confirmedSwings(zig, 2);
assert(sw.length >= 2, "a zigzag gives a swing map");
assert(sw[0].confirm === sw[0].idx + 2, "a swing is only known two bars after it forms");
assert(sw.every((s, i) => i === 0 || s.kind !== sw[i - 1].kind), "highs and lows alternate");

// ---- the range: a climax, a real automatic reaction, and a range that lives
const bars: Bar[] = [];
for (let i = 0; i < 30; i += 1) bars.push(bar(i, 100.6, 99.4, 100));
bars.push(bar(30, 110, 103, 105, 400)); // buying climax: new high, wide, heavy
bars.push(bar(31, 106, 101, 102));
bars.push(bar(32, 103, 97, 98));
bars.push(bar(33, 99, 88, 90, 200)); // the reaction low the range is built on
bars.push(bar(34, 93, 89, 92));
bars.push(bar(35, 95, 91, 94));
bars.push(bar(36, 103, 95, 100));
bars.push(bar(37, 106, 99, 104)); // inside test 1
bars.push(bar(38, 105, 96, 97));
bars.push(bar(39, 100, 94, 95));
bars.push(bar(40, 96, 92, 93)); // inside test 2
bars.push(bar(41, 100, 95, 99));
bars.push(bar(42, 104, 98, 103));
bars.push(bar(43, 107, 100, 105)); // inside test 3
bars.push(bar(44, 104, 97, 99));
bars.push(bar(45, 100, 93, 95));
bars.push(bar(46, 98, 91, 94)); // inside test 4
bars.push(bar(47, 100, 95, 99));
bars.push(bar(48, 105, 98, 104));
bars.push(bar(49, 109, 103, 107)); // inside test 5
bars.push(bar(50, 106, 99, 101));
bars.push(bar(51, 104, 97, 100));
bars.push(bar(52, 112, 100, 106, 80)); // the upthrust: above 110, closes back under
bars.push(bar(53, 105, 98, 100));
bars.push(bar(54, 102, 96, 98));
bars.push(bar(55, 120, 106, 118)); // a close clear above the top: the range fails
bars.push(bar(56, 122, 117, 120));

const atr = atrSeries(bars, 14) as number[];
const cfg = { ...STRUCT, scale: 2 };
const { snaps, ranges } = structure(bars, atr, cfg);

assert(ranges.length === 1, "one schematic at a time: exactly one range in this series");
const r = ranges[0];
assert(r.kind === "distribution", "a buying climax builds a distribution range");
assert(r.confirmIdx > r.climaxIdx + cfg.scale, "the range needs a confirmed reaction, not the next bar");
assert(r.top === 110 && r.floor === 88, `the climax high and the reaction low are the two edges (got ${r.top} / ${r.floor}, climax ${r.climaxIdx}, confirmed ${r.confirmIdx})`);
assert(r.tests >= 5, "the swings inside the range are counted as tests");
assert(snaps[36] != null, "a reader sees the range from the bar it is confirmed");
assert(snaps[29] == null, "and sees nothing before it exists");
assert(snaps[36]!.mature === false, "a young range is not mature");
assert(snaps[51] != null && snaps[51]!.mature === true, "five tests in, the range is mature");
assert(snaps[52] != null, "the upthrust bar is still inside the range");
assert(snaps[52]!.event != null && snaps[52]!.event!.kind === "upthrust", "a poke above the top that closes under it is an upthrust");
assert(snaps[52]!.event!.mature === true, "and it counts as a mature one");
assert(r.resolution === "up" && r.endIdx === 55, "a close clear above the top resolves the range upward");
assert(snaps[55] == null, "and the failed range is no longer active");
assert(snaps[56]!.sinceUpResolve === 1, "the failure is still visible as a recent resolution");

console.log(`\nstructure selftest passed: ${checks} checks`);
