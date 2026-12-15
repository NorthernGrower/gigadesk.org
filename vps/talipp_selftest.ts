// Pins the six talipp votes (vps/TALIPP_RESULTS.md) to the definitions the replay
// priced, so a later edit cannot quietly change what was measured.
//   deno run --allow-read vps/talipp_selftest.ts
//
// What is checked is arithmetic and causality, not edge: the replay decides edge,
// and its numbers are in the study. The properties that must hold are that every
// vote reads only bars up to its own, and that each reads the way the published
// definition says — in particular that choppiness arrives as a TREND test (small
// number, trending tape) rather than as a direction, and that the three whose
// borrowed site differs from convention follow the convention (see §5 of the study).
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
const bar = (t: number, o: number, h: number, l: number, c: number, v = 1000): Bar => ({ t, o, h, l, c, v });

const NAMES = ["chop_14_trend", "ao_5_34", "tsi_25_13", "vortex_14", "kst_confirm", "force_index_13"];
const byName = new Map(INDICATORS.map((i) => [i.name, i]));
for (const n of NAMES) assert(!!byName.get(n), `${n} is in the pool`);

// A deterministic walk, plus the two tape shapes the tests need.
let seed = 987654;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const walk: Bar[] = [];
let px = 100;
for (let i = 0; i < 420; i++) {
  const o = px;
  const c = Math.max(1, px + (rnd() - 0.5) * 4);
  walk.push(bar(i * 3600000, o, Math.max(o, c) + rnd() * 1.5, Math.min(o, c) - rnd() * 1.5, c, 500 + rnd() * 2000));
  px = c;
}
const trendUp: Bar[] = Array.from({ length: 120 }, (_, i) => bar(i * 86400000, 100 + i * 2, 101 + i * 2, 99 + i * 2, 100.9 + i * 2));
const trendDn: Bar[] = Array.from({ length: 120 }, (_, i) => bar(i * 86400000, 400 - i * 2, 401 - i * 2, 399 - i * 2, 400.9 - i * 2));
// a pure range: every bar returns to the middle of the same band
const chop: Bar[] = Array.from({ length: 120 }, (_, i) => {
  const up = i % 2 === 0;
  return bar(i * 86400000, 100, 101, 99, up ? 100.8 : 99.2);
});

// ---- 1. causality: a vote at bar i may only read bars 0..i --------------------
for (const n of NAMES) {
  const ind = byName.get(n)!;
  const full = ind.votes(walk);
  for (const i of [90, 150, 233, 311, 419]) {
    const prefix = ind.votes(walk.slice(0, i + 1));
    assert(prefix[i] === full[i], `${n} at bar ${i} reads only bars up to ${i}`);
  }
}

// ---- 2. every vote stays in {-1, 0, +1} --------------------------------------
for (const n of NAMES) {
  const v = byName.get(n)!.votes(walk);
  assert([...v].every((x) => x === -1 || x === 0 || x === 1), `${n} votes only -1, 0 or +1`);
}

// ---- 3. choppiness is a TREND test, not a direction -------------------------
// A trending tape gives a small index, so the vote is allowed to speak and follows
// the trend's own direction; a pure range gives a large index and the vote is silent.
const chopVote = byName.get("chop_14_trend")!;
assert(chopVote.votes(trendUp)[trendUp.length - 1] === 1, "in an uptrend the vote leans with it (+1)");
assert(chopVote.votes(trendDn)[trendDn.length - 1] === -1, "in a downtrend the vote leans with it (-1)");
assert([...chopVote.votes(chop)].every((x) => x === 0), "in a pure range the index is high and the vote says nothing");
assert(chopVote.votes(walk)[0] === 0 && chopVote.votes(walk)[13] === 0, "choppiness claims nothing before its 14-bar window fills");

// ---- 4. the oscillators follow their own sign -------------------------------
for (const [name, up, down] of [["ao_5_34", 1, -1], ["tsi_25_13", 1, -1], ["force_index_13", 1, -1]] as const) {
  const ind = byName.get(name)!;
  const vUp = ind.votes(trendUp);
  const vDn = ind.votes(trendDn);
  assert(vUp[vUp.length - 1] === up, `${name} reads +1 on a rising tape`);
  assert(vDn[vDn.length - 1] === down, `${name} reads -1 on a falling tape`);
}

// ---- 5. vortex and KST: the two composite reads -----------------------------
// Vortex puts +VI over -VI in an uptrend, and the other way round in a downtrend.
const vortex = byName.get("vortex_14")!;
assert(vortex.votes(trendUp)[trendUp.length - 1] === 1, "vortex +VI leads in an uptrend (+1)");
assert(vortex.votes(trendDn)[trendDn.length - 1] === -1, "vortex -VI leads in a downtrend (-1)");
const kst = byName.get("kst_confirm")!;
assert(kst.votes(trendUp)[trendUp.length - 1] === 1, "KST is positive on a rising tape (+1)");
assert(kst.votes(trendDn)[trendDn.length - 1] === -1, "KST is negative on a falling tape (-1)");
// a flat tape has no rate of change at all, so KST claims nothing
const flat: Bar[] = Array.from({ length: 120 }, (_, i) => bar(i * 86400000, 100, 100, 100, 100));
assert([...kst.votes(flat)].every((x) => x === 0), "a dead-flat tape gives KST nothing to weigh");

// ---- 6. the incumbents are still there, and so is the earlier borrowed vote --
// Deliberately not a fixed pool size: every study that adds a vote changes it, and
// a pinned count turns each of those into a false failure in this file.
assert(!!byName.get("stoch_rsi_14_extreme") && !!byName.get("stoch_overbought_meanrev"),
  "the earlier borrowed vote and the incumbent it was compared against are untouched");

console.log("all talipp-vote assertions passed");
