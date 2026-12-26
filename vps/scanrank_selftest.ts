// Self-test for the scanner's combined score: run with
//   deno run --allow-read vps/scanrank_selftest.ts
//
// The score is the daily read and the hourly read weighted, with the daily side's
// agreement nudging it — and the owner's bar sits on top of it, deciding which
// setups are entered and never dropping one before the analysis ran.
import { combinedScore, enterable, rankScans, SCAN_WEIGHTS } from "../base44/shared/scanScore.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

// ---- 1. both timeframes, weighted, and the agreement nudging it
const both = combinedScore({ hourly: { score: 80, side: "long" }, daily: { score: 80, side: "long" } });
assert(close(both!, 0.7 * 80 + 0.3 * 80 + SCAN_WEIGHTS.agree), "both reads score weighted, plus the agreement");
const against = combinedScore({ hourly: { score: 80, side: "long" }, daily: { score: 80, side: "short" } });
assert(close(against!, 0.7 * 80 + 0.3 * 80 - SCAN_WEIGHTS.agree), "an opposing daily side takes the same points away");
assert(both! > against!, "so an agreeing coin ranks above an opposing one");
assert(against! > 0, "while the opposing coin is still scored: agreement is not a gate");

// ---- 2. one read missing is not a zero
assert(close(combinedScore({ daily: { score: 80 } })!, 80), "a coin with only the daily read is scored on it");
assert(close(combinedScore({ hourly: { score: 80 } })!, 80 * SCAN_WEIGHTS.no_daily), "a coin with no daily read is discounted, never dropped");
assert(combinedScore({}) === null, "a coin with no read at all has no score");
assert(combinedScore({ hourly: {}, daily: {} }) === null, "an empty read is not a score of zero");
const shortSide = combinedScore({ hourly: { score: 80, side: "short" }, daily: { score: 80, side: "short" } });
assert(close(shortSide!, both!), "a short's agreement scores the same as a long's");

// ---- 3. the owner's bar decides entry, and 0 turns it off
assert(enterable(both, 70), "a score over the bar is entered");
assert(!enterable(both, 90), "a score under the bar is not entered");
assert(enterable(both, 0), "a bar of 0 turns the bar off");
assert(!enterable(0, 0), "a score of 0 is never entered");
assert(enterable(70, 70), "a score exactly at the bar is entered");

// ---- 4. the list: best to worst, the bar on top, nothing dropped
const rows = [
  { symbol: "HIGH", hourly: { score: 90, side: "long" }, daily: { score: 90, side: "long" } },
  { symbol: "MID", hourly: { score: 70, side: "long" }, daily: { score: 70, side: "long" } },
  { symbol: "LOW", hourly: { score: 40, side: "long" }, daily: { score: 40, side: "long" } },
  { symbol: "NONE" },
];
const ranked = rankScans(rows, 70);
assert(ranked.length === 3, "a coin with no read at all is the only one left out");
assert(ranked[0].symbol === "HIGH" && ranked[1].symbol === "MID" && ranked[2].symbol === "LOW", "the list reads best to worst");
assert(ranked[0].entered && ranked[1].entered && !ranked[2].entered, "the bar marks which are entered");
assert(ranked[2].scan_score > 0, "and a setup under the bar still carries its score");
const all = rankScans(rows, 0);
assert(all.length === 3 && all.every((r: any) => r.entered), "a bar of 0 enters every scored setup");
// the paid-long read sits on the row itself, exactly as the scanner's own rows
// carry it: the hourly and daily reads are nested, the recovered-signal block is
// not part of either read
const paidRanked = rankScans([
  { symbol: "HIGH", hourly: { score: 90, side: "long" }, daily: { score: 90, side: "long" } },
  {
    symbol: "PAID",
    hourly: { score: 70, side: "long" },
    daily: { score: 70, side: "long" },
    paid_long: { priority: true },
  },
], 70);
assert(paidRanked[0].symbol === "PAID", "the recovered 4h long priority is the scanner's ranking key");
assert(paidRanked[1].symbol === "HIGH", "and a plain row above the bar keeps its score order beneath it");

console.log("all scanner-score assertions passed");
