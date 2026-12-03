// Self-test for the Wyckoff event reader and its null baseline. Run with
//   deno run --allow-read vps/wyckoff_selftest.ts
// Pure functions, synthetic bars, non-zero exit on the first failed assertion.

import { WYCKOFF, atrSeries, wyckoffEvents, resolveWyckoffCase, reachedShare } from "../base44/shared/wyckoff.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

// ---- ATR: a perfectly flat bar has a true range of its own height, so the
// series is that height once the period is filled
const flatBars: Bar[] = Array.from({ length: 30 }, (_, i) => ({ t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 100 }));
const atr = atrSeries(flatBars, 14);
// the first value needs a full period of true ranges: bars 1 through 14
assert(atr[13] === 0, "the ATR needs a full period before it reads");
assert(Math.abs(atr[14] - 1) < 0.001, "a flat bar's ATR is its own range");
assert(atr[29] === atr[14], "and it holds after the period");

// ---- the null baseline: with no edge the target wins in stop / (stop + target)
// of cases, which is the column the script compares against
const oneCase = (stopDist: number, targetDist: number) => ({
  kind: "spring" as const,
  idx: 0,
  entry: 100,
  stop: 100 - stopDist,
  target: 100 + targetDist,
  decided: true,
  targetFirst: true,
  bars: 1,
  expected: stopDist / (stopDist + targetDist),
  stopDist,
  targetDist,
});
const nullTable = [
  oneCase(2, 6),
  oneCase(5, 10),
  oneCase(1, 1),
  oneCase(9, 1),
];
const nullRead = reachedShare(nullTable);
assert(nullRead === null, "four cases are not enough to say a share");
// ten of twenty reached the target, and on a 2 against 8 case chance alone
// gives it one in five
const twenty = Array.from({ length: 20 }, (_, i) => ({ ...oneCase(2, 8), targetFirst: i % 2 === 0 }));
const each = reachedShare(twenty);
assert(each != null && each.n === 20, "twenty cases is the measured floor");
assert(Math.abs(each.share - 0.5) < 1e-9, "ten of twenty reached the target first");
assert(Math.abs(each.expected - 0.2) < 1e-9, "and chance alone gives the target one in five");

// ---- the events, on a series built to fire each one
const bars: Bar[] = [];
const flat = (i: number): Bar => ({ t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 100 });
for (let i = 0; i < 55; i += 1) bars.push(flat(i));
// the selling climax: a new 50-bar low, a wide range, heavy volume
bars.push({ t: 55 * 3600000, o: 100, h: 101, l: 98, c: 99, v: 300 });
// the automatic rally completes the range at the next bar
bars.push(flat(56));
// a spring: trades below the range and closes back inside
bars.push({ t: 57 * 3600000, o: 99, h: 99.5, l: 97, c: 99.2, v: 150 });
// an upthrust: trades above the range and closes back inside
bars.push({ t: 58 * 3600000, o: 99.2, h: 101.2, l: 99, c: 100.8, v: 100 });
// a close above the range by the measured margin is a sign of strength
bars.push({ t: 59 * 3600000, o: 100.8, h: 101.8, l: 100.5, c: 101.5, v: 120 });

const atrAll = atrSeries(bars, 14);
const events = wyckoffEvents(bars, atrAll);
const kinds = events.map((e) => `${e.kind}@${e.idx}`);
assert(kinds.includes("spring@57"), "a bar below the range that closes back inside is a spring");
assert(kinds.includes("upthrust@58"), "a bar above it that closes back inside is an upthrust");
assert(kinds.includes("sos@59"), "a close beyond it by the measured margin is a sign of strength");
assert(!kinds.some((k) => k.startsWith("spring@59")), "a breakout is not also a spring");
const spring = events.find((e) => e.kind === "spring" && e.idx === 57)!;
assert(spring.range.low === 98 && spring.range.high === 101, "the range holds the climax's low and the rally's high");
assert(spring.range.climaxIdx === 55 && spring.range.arIdx === 56, "and names the two bars that made it");

// ---- how a spring resolves: the range top before a new low under it
const springCase = resolveWyckoffCase(bars, spring);
assert(springCase.decided === true && springCase.targetFirst === true, "the range top came before a new low under the spring");
assert(springCase.stop === 97 && springCase.target === 101, "the spring's own low is the barrier under it");
assert(Math.abs(springCase.expected - 2.2 / 4) < 1e-9, "chance alone weighs the two distances, 2.2 against 1.8");
assert(springCase.bars === 1, "and it is one bar away");

// the other way: a new low under the spring first
const down: Bar[] = [...bars.slice(0, 58)];
down.push({ t: 58 * 3600000, o: 99.2, h: 99.3, l: 95, c: 96, v: 100 });
const lost = resolveWyckoffCase(down, spring);
assert(lost.decided === true && lost.targetFirst === false, "a new low under the spring closes it first");

// both barriers on the same bar are left out, exactly as the script does
const both: Bar[] = [...bars.slice(0, 58)];
both.push({ t: 58 * 3600000, o: 99.2, h: 101.5, l: 95, c: 100, v: 100 });
const sameBar = resolveWyckoffCase(both, spring);
assert(sameBar.decided === false && sameBar.targetFirst === null, "both levels on one bar is no case at all");

// a case that runs out of window is not decided
const stale: Bar[] = bars.slice(0, 58);
for (let i = 0; i < WYCKOFF.decide_bars + 5; i += 1) stale.push(flat(58 + i));
assert(resolveWyckoffCase(stale, spring).decided === false, "a case undecided in its window is left out");

// ---- a sign of strength resolves against the range's middle: one range
// height higher is the target, the middle the other barrier
const sos = events.find((e) => e.kind === "sos")!;
const mid = (sos.range.low + sos.range.high) / 2;
const sosCase = resolveWyckoffCase(bars, sos);
assert(sosCase.stop === mid, "a sign of strength is stopped at the range's middle");
assert(sosCase.target === sos.range.high + sos.range.height, "and targets one range height higher");

// ---- the source: every live caller of the null baseline goes through one reader
const studySrc = Deno.readTextFileSync(new URL("./wyckoff_study.ts", import.meta.url));
assert(/reachedShare\(/.test(studySrc), "the study reads every event through the null baseline");
assert(/by distance/.test(studySrc), "and prints what chance alone gives beside it");

console.log(`\nwyckoff selftest passed: ${checks} checks`);
