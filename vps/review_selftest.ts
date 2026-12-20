// Pins the eight review-batch votes (vps/REVIEW_RESULTS.md) to the definitions
// the replay priced, so a later edit cannot quietly change what was measured.
//   deno run --allow-read vps/review_selftest.ts
//
// What is checked is arithmetic and causality, not edge: the replay decides
// edge, and its numbers are in the study. Every vote must read only bars up to
// its own, stay in {-1, 0, +1}, and read the way the source definition says.
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF, directionRead } from "../base44/shared/direction.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number };
const bar = (t: number, o: number, h: number, l: number, c: number, v = 1000, tb?: number): Bar =>
  tb == null ? { t, o, h, l, c, v } : { t, o, h, l, c, v, tb };

const NAMES = [
  "fisher_9",
  "cmo_14",
  "cmf_20",
  "coppock_curve",
  "connors_rsi",
  "schaff_trend_cycle",
  "wavetrend_10_21",
  "taker_buy_share_10",
];
const byName = new Map(INDICATORS.map((i) => [i.name, i]));
for (const n of NAMES) assert(!!byName.get(n), `${n} is in the pool`);
const last = (v: Int8Array) => v[v.length - 1];

// A deterministic walk (with taker volume), plus the tapes the tests need.
let seed = 24681357;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const walk: Bar[] = [];
let px = 100;
for (let i = 0; i < 420; i++) {
  const o = px;
  const c = Math.max(1, px + (rnd() - 0.5) * 4);
  const v = 500 + rnd() * 2000;
  walk.push(
    bar(i * 3600000, o, Math.max(o, c) + rnd() * 1.5, Math.min(o, c) - rnd() * 1.5, c, v, v * (0.35 + rnd() * 0.3)),
  );
  px = c;
}
// A steady advance and decline, close on the high / close on the low.
const rise: Bar[] = Array.from({ length: 200 }, (_, i) => bar(i * 86400000, 100 + i * 2, 101 + i * 2, 99 + i * 2, 100.9 + i * 2, 1000, 600));
const fall: Bar[] = Array.from({ length: 200 }, (_, i) => bar(i * 86400000, 400 - i * 2, 401 - i * 2, 399 - i * 2, 399.1 - i * 2, 1000, 400));
// An accelerating advance and crash (the fast RSI and the streak RSI need it).
const accelUp: Bar[] = [];
const accelDn: Bar[] = [];
{
  let p = 100;
  for (let i = 0; i < 200; i++) {
    p *= 1.004 + i * 0.00008;
    accelUp.push(bar(i * 3600000, p * 0.999, p * 1.001, p * 0.998, p, 1000, 600));
  }
  p = 100;
  for (let i = 0; i < 200; i++) {
    p *= 1 - (0.004 + i * 0.00008);
    accelDn.push(bar(i * 3600000, p * 1.001, p * 1.002, p * 0.999, p, 1000, 400));
  }
}
const flat: Bar[] = Array.from({ length: 200 }, (_, i) => bar(i * 86400000, 100, 100, 100, 100, 1000, 500));
const bare: Bar[] = Array.from({ length: 40 }, (_, i) => bar(i * 3600000, 100, 101, 99, 100));

// ---- 1. causality: a vote at bar i may only read bars 0..i --------------------
for (const n of NAMES) {
  const ind = byName.get(n)!;
  const full = ind.votes(walk);
  for (const i of [60, 150, 233, 311, 419]) {
    const prefix = ind.votes(walk.slice(0, i + 1));
    assert(prefix[i] === full[i], `${n} at bar ${i} reads only bars up to ${i}`);
  }
}

// ---- 2. every vote stays in {-1, 0, +1} --------------------------------------
for (const n of NAMES) {
  const v = byName.get(n)!.votes(walk);
  assert([...v].every((x) => x === -1 || x === 0 || x === 1), `${n} votes only -1, 0 or +1`);
}

// ---- 3. the trend readers follow their sign ----------------------------------
const cmo = byName.get("cmo_14")!;
assert(last(cmo.votes(rise)) === 1, "CMO is +1 on a rising tape (up-momentum)");
assert(last(cmo.votes(fall)) === -1, "CMO is -1 on a falling tape");
assert([...cmo.votes(flat)].every((x) => x === 0), "a dead-flat tape gives CMO nothing to weigh");

const cmf = byName.get("cmf_20")!;
assert(last(cmf.votes(rise)) === 1, "CMF is +1 when closes sit on the highs");
assert(last(cmf.votes(fall)) === -1, "CMF is -1 when closes sit on the lows");
assert([...cmf.votes(flat)].every((x) => x === 0), "a zero-range tape leaves CMF silent");

const coppock = byName.get("coppock_curve")!;
assert(last(coppock.votes(accelUp)) === 1, "Coppock is +1 in an accelerating advance");
assert(last(coppock.votes(accelDn)) === -1, "Coppock is -1 in an accelerating decline");
assert([...coppock.votes(flat)].every((x) => x === 0), "a flat tape gives Coppock no turn");

// ---- 4. the mean-reversion readers -------------------------------------------
// Ehlers' Fisher is mean-reverting at its extremes: a straight advance pins the
// transform above +2.5 (a sell reading), a straight decline below -2.5 (a buy).
const fisher = byName.get("fisher_9")!;
assert(last(fisher.votes(rise)) === -1, "Fisher is -1 on a stretched rally (fisher > 2.5)");
assert(last(fisher.votes(fall)) === 1, "Fisher is +1 on a stretched decline (fisher < -2.5)");
assert([...fisher.votes(flat)].every((x) => x === 0), "a flat tape leaves Fisher silent");

const crsi = byName.get("connors_rsi")!;
assert(last(crsi.votes(accelUp)) === -1, "Connors RSI is -1 in an accelerating rally (>= 80)");
assert(last(crsi.votes(accelDn)) === 1, "Connors RSI is +1 in an accelerating crash (<= 20)");
assert([...crsi.votes(flat)].every((x) => x === 0), "a flat tape leaves Connors RSI silent");

// ---- 5. the two smoothed oscillators -------------------------------------------
const stc = byName.get("schaff_trend_cycle")!;
const stcWalk = stc.votes(walk);
assert([...stc.votes(flat)].every((x) => x === 0), "a flat tape leaves the STC flat");
assert(stcWalk.some((x) => x === 1) && stcWalk.some((x) => x === -1), "the STC takes both slopes on a noisy walk");
assert(stcWalk.findIndex((x) => x !== 0) >= 68, "the STC claims nothing before its double 10-bar warm-up");

const wt = byName.get("wavetrend_10_21")!;
const wtWalk = wt.votes(walk);
assert([...wt.votes(flat)].every((x) => x === 0), "a flat tape leaves WaveTrend silent");
assert(wtWalk.some((x) => x === 1) && wtWalk.some((x) => x === -1), "WaveTrend takes both crosses on a noisy walk");

// ---- 6. the taker-flow vote ---------------------------------------------------
const taker = byName.get("taker_buy_share_10")!;
assert(last(taker.votes(rise)) === 1, "taker buy share 0.60 votes +1");
assert(last(taker.votes(fall)) === -1, "taker buy share 0.40 votes -1");
assert([...taker.votes(flat)].every((x) => x === 0), "an even 0.50 taker split votes 0");
assert([...taker.votes(bare)].every((x) => x === 0), "candles without taker volume leave the vote silent");

// ---- 7. the wiring: the wide-tape tables the direction read composes -------
// The 1h and 4h tables are the fifty-coin significance pass's (2026-12-20):
// every vote it kept, each at its mean(train, validation) edge rescaled to
// 100; the 1d table is the first replay's, untouched.
const t1h = WEIGHTS_BY_TF["1h"];
const t4h = WEIGHTS_BY_TF["4h"];
const sumOf = (table: [string, number][]) => table.reduce((s, [, w]) => s + w, 0);
assert(t1h.length === 18, "the 1h table holds the eighteen votes the wide tape kept");
assert(t4h.length === 15, "the 4h table holds the fifteen votes the wide tape kept");
assert(Math.abs(sumOf(t1h) - 100) < 1e-9, "the 1h weights sum 100");
assert(Math.abs(sumOf(t4h) - 100.1) < 1e-9, "the 4h weights sum 100.1 (one decimal each)");
assert(t1h.some(([n]) => n === "connors_rsi") && t4h.some(([n]) => n === "connors_rsi"), "connors_rsi is in both intraday tables");
assert(!WEIGHTS_BY_TF["1d"].some(([n]) => n === "connors_rsi"), "the 1d table is untouched (connors_rsi failed train there)");
assert(t1h.some(([n]) => n === "vwap_band_revert_20") && t1h.some(([n]) => n === "stoch_zscore_50"), "the 1h table carries the page-4 and page-6 keepers");
assert(t4h.some(([n]) => n === "vsa_climax") && t4h.some(([n]) => n === "three_white_soldiers"), "the 4h table carries the wide-tape keepers");
assert(!t1h.some(([n]) => n === "gravestone_doji" || n === "shooting_star"), "gravestone_doji and shooting_star left the 1h table (negative on the wide tape)");
assert(!t4h.some(([n]) => n === "obv_price_divergence"), "obv_price_divergence left the 4h table (validation-negative on the wide tape)");

// the live read with no htf score is the measured composed read: the weighted
// sum of the table's votes at the ±20 thresholds (directionSeries's ruler)
function weightedSum(cs: Bar[], tf: string) {
  let s = 0;
  for (const [name, w] of WEIGHTS_BY_TF[tf]) {
    const ind = byName.get(name);
    if (!ind) throw new Error(`missing vote ${name}`);
    s += w * ind.votes(cs)[cs.length - 1];
  }
  return s;
}
const live1h = directionRead(walk, { timeframe: "1h" });
const rawSum = weightedSum(walk, "1h");
const expectScore = Math.max(-100, Math.min(100, rawSum));
assert(
  Math.abs(live1h.score - Math.round(expectScore * 1000) / 1000) < 1e-9,
  "the 1h read without an htf score equals the measured composed sum",
);
assert(
  live1h.direction === (expectScore >= 20 ? "up" : expectScore <= -20 ? "down" : "neutral"),
  "the 1h direction follows the ±20 thresholds",
);

// direction_scan.ts: the scan reads 1h, and passes the daily htf score only to 4h
const scanSrc = await Deno.readTextFile(new URL("./direction_scan.ts", import.meta.url));
assert(/const TIMEFRAMES = \["1d", "4h", "1h"\];/.test(scanSrc), "direction_scan reads 1h");
assert(/interval === "4h" \? dailyScore : undefined/.test(scanSrc), "1h takes no htf score (the measured path)");

console.log("all review-batch vote assertions passed");
