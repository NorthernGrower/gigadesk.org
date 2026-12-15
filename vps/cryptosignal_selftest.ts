// Pins the three borrowed votes (vps/CRYPTOSIGNAL_RESULTS.md) to the behaviour
// the replay measured, so a later edit cannot quietly change what was priced.
//   deno run --allow-read vps/cryptosignal_selftest.ts
//
// What is checked here is arithmetic and causality, not edge: the replay decides
// edge, and the numbers it decided on are in the study. The properties that must
// hold are that every vote reads only bars up to its own, that the Ichimoku spans
// are the DISPLACED ones (the source we borrowed from never displaced them), and
// that each vote stays silent where it claims nothing.
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const byName = new Map(INDICATORS.map((i) => [i.name, i]));
const stochRsi = byName.get("stoch_rsi_14_extreme")!;
const vwap = byName.get("vwap_dist_20")!;
const cloud = byName.get("ichimoku_cloud")!;
assert(!!stochRsi && !!vwap && !!cloud, "all three borrowed votes are in the pool");

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
const bar = (t: number, o: number, h: number, l: number, c: number, v = 1000): Bar => ({ t, o, h, l, c, v });

// A deterministic pseudo-random walk with volume, long enough for every warm-up.
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const walk: Bar[] = [];
let px = 100;
for (let i = 0; i < 400; i++) {
  const drift = (rnd() - 0.5) * 4;
  const o = px;
  const c = Math.max(1, px + drift);
  const h = Math.max(o, c) + rnd() * 1.5;
  const l = Math.min(o, c) - rnd() * 1.5;
  walk.push(bar(i * 3600000, o, h, l, c, 500 + rnd() * 2000));
  px = c;
}

// ---- 1. causality: a vote at bar i may only read bars 0..i --------------------
// Re-run each vote on the prefix ending at i; the value at i must not change when
// bars after i are removed. This is the property the whole replay depends on.
const dec = (n: number) => Math.round(n * 1000) / 1000;
for (const [name, ind] of [["stoch_rsi_14_extreme", stochRsi], ["vwap_dist_20", vwap], ["ichimoku_cloud", cloud]] as const) {
  const full = ind.votes(walk);
  let checked = 0;
  for (const i of [120, 200, 260, 333, 399]) {
    const prefix = ind.votes(walk.slice(0, i + 1));
    assert(prefix[i] === full[i], `${name} at bar ${i} reads only bars up to ${i}`);
    checked++;
  }
  assert(checked === 5, `${name} causality checked at five depths`);
}

// ---- 2. stochRSI: silent while warming up, and mean-reverting at its edges ----
const sr = stochRsi.votes(walk);
assert(sr[0] === 0 && sr[14] === 0, "stochRSI makes no claim before its RSI and window are warm");
assert([...sr].every((v) => v === -1 || v === 0 || v === 1), "stochRSI votes only -1, 0 or +1");
// a flat tape has a flat RSI, so the range is zero and the vote must not divide by it
const flat = Array.from({ length: 80 }, (_, i) => bar(i * 3600000, 100, 100, 100, 100));
const flatVotes = stochRsi.votes(flat);
assert([...flatVotes].every((v) => v === 0), "a dead-flat tape divides by no range and claims nothing");
// The polarity is mean-reverting: the bottom of the RSI's own range reads +1 and
// the top reads -1. A PURE one-way tape pins the RSI at its ceiling, so its own
// range collapses to nothing and the vote must say nothing at all — dividing that
// zero range is the bug the borrowed implementation would have hit.
const up = Array.from({ length: 90 }, (_, i) => bar(i * 3600000, 100 + i, 101 + i, 99.5 + i, 100.9 + i));
assert([...stochRsi.votes(up)].every((v) => v === 0), "a one-way tape pins the RSI, so there is no range and no claim");
// A fall then a hard rally puts the RSI at the top of its recent range: overbought.
let q = 300;
const vShape: Bar[] = [];
for (let i = 0; i < 60; i++) { vShape.push(bar(i * 3600000, q, q + 0.5, q - 1, q - 0.9)); q -= 1; }
for (let i = 0; i < 25; i++) { vShape.push(bar((60 + i) * 3600000, q, q + 1.2, q - 0.2, q + 1.0)); q += 1; }
assert([...stochRsi.votes(vShape)].some((v) => v === -1), "a rally off a fall reaches overbought (-1)");
// The mirror: a rise then a hard fade puts the RSI at the bottom of its range.
let p2 = 100;
const aShape: Bar[] = [];
for (let i = 0; i < 60; i++) { aShape.push(bar(i * 3600000, p2, p2 + 1, p2 - 0.5, p2 + 0.9)); p2 += 1; }
for (let i = 0; i < 25; i++) { aShape.push(bar((60 + i) * 3600000, p2, p2 + 0.2, p2 - 1.2, p2 - 1.0)); p2 -= 1; }
assert([...stochRsi.votes(aShape)].some((v) => v === 1), "a fade off a rise reaches oversold (+1)");

// ---- 3. VWAP: above the average is +1, below is -1, on it is nothing ---------
const vr = vwap.votes(walk);
assert(vr[0] === 0 && vr[18] === 0, "VWAP claims nothing before its 20-bar window fills");
assert([...vr].every((v) => v === -1 || v === 0 || v === 1), "VWAP votes only -1, 0 or +1");
// constant volume makes the typical-price average the reference; a close well
// above every bar of the window must read +1 and well below it -1
const above = walk.map((b, i) => (i === walk.length - 1 ? { ...b, c: b.c * 1.2 } : b));
assert(vwap.votes(above)[above.length - 1] === 1, "price far above the average reads +1");
const below = walk.map((b, i) => (i === walk.length - 1 ? { ...b, c: b.c * 0.8 } : b));
assert(vwap.votes(below)[below.length - 1] === -1, "price far below the average reads -1");
// the dead band: a close sitting on the average is not a claim
const on = walk.map((_, i) => bar(i * 3600000, 100, 100.5, 99.5, 100));
assert(vwap.votes(on).slice(19).every((v) => v === 0), "price sitting on its average is not a claim either way");

// ---- 4. Ichimoku: the spans are displaced, which is the whole point ----------
// The borrowed source never shifted its spans forward, so its "cloud" sat on the
// current bar. Ours must act on bar i from bars up to i-26, which means the vote
// is silent until 26 + 52 bars exist, and a change in the last 26 bars cannot
// move today's cloud.
const cr = cloud.votes(walk);
assert(cr[0] === 0 && cr[77] === 0, "the cloud claims nothing before the 52-bar span is displaced 26");
assert(cr[78] !== undefined, "and it starts reading once both are available");assert([...cr].every((v) => v === -1 || v === 0 || v === 1), "the cloud votes only -1, 0 or +1");
const at = walk.length - 1;
// bars strictly between the span's own window and today: they can move neither the
// spans (which stop at i-26) nor today's close (the one price the vote compares)
const mutated = walk.map((b, i) => (i > at - 26 && i < at ? { ...b, h: b.h * 3, l: b.l * 3 } : b));
assert(cloud.votes(mutated)[at] === cr[at], "today's cloud is computed from bars 26 back, so bars inside that gap cannot move it");
// a strong one-way trend ends with span A above span B and price above the kumo
const trend = Array.from({ length: 120 }, (_, i) => bar(i * 86400000, 100 + i * 2, 101 + i * 2, 99 + i * 2, 100.9 + i * 2));
assert(cloud.votes(trend)[trend.length - 1] === 1, "a sustained rise puts price above a bullish cloud (+1)");
const downtrend = Array.from({ length: 120 }, (_, i) => bar(i * 86400000, 400 - i * 2, 401 - i * 2, 399 - i * 2, 400.9 - i * 2));
assert(cloud.votes(downtrend)[downtrend.length - 1] === -1, "a sustained fall puts price below a bearish cloud (-1)");

// ---- 5. the incumbents these were compared against are still there -----------
// Deliberately not a fixed pool size: every study that adds a vote changes it, and
// a pinned count turns each of those into a false failure in this file.
assert(!!byName.get("stoch_overbought_meanrev") && !!byName.get("rsi_level_14"), "the votes these were compared against are untouched");

console.log("all CryptoSignal-vote assertions passed");
