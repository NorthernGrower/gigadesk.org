// Self-test for the V2 structural engine: run with
//   deno run --allow-read vps/v2algo_selftest.ts
// It exercises the same pure functions the bot calls, on synthetic scanned rows,
// and exits non-zero on the first failed assertion.

import { V2, v2Candidates, v2LevelsOk, v2Reason, v2Stretch } from "../base44/shared/v2algo.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// A scanned row that passes every structural check: price on its mean, an ADX
// with a trend, the long's DI pair owned, four confluences and a plain plan.
function row(symbol: string, over: any = {}): any {
  return {
    symbol,
    side: "long",
    entry: 100,
    stop: 98,
    target: 104,
    price: 100,
    score: 80,
    confluence: 4,
    htf_trend: "up",
    fib_phase: "none",
    indicators: { adx: 22, plus_di: 28, minus_di: 18, ema20: 100 },
    ...over,
  };
}

// 1. a clean setup passes, and passes the level test
assert(v2Reason(row("ADAUSD")) === null, "a setup that clears every structural check is accepted");
assert(v2LevelsOk(row("ADAUSD")), "its own entry, stop and target are tradable");

// 2. each check refuses on its own, and names itself
assert(v2Reason(row("A", { htf_trend: "down" })) === "higher timeframe opposes the trade",
  "an opposing higher timeframe is refused");
assert(v2Reason(row("A", { indicators: { adx: 10, plus_di: 28, minus_di: 18, ema20: 100 } })) === `ADX under ${V2.adx_min}`,
  "an ADX under the floor is refused");
assert(v2Reason(row("A", { indicators: { adx: 22, plus_di: 15, minus_di: 25, ema20: 100 } })) === "momentum opposes the trade",
  "a long whose DI pair points the other way is refused");
assert(v2Reason(row("A", { confluence: 2 })) === `under ${V2.confluence_min} confluences`,
  "fewer confluences than the floor is refused");
assert(v2Reason(row("A", { price: 106 })) === `stretch over ${V2.stretch_max_pct}%`,
  "a long stretched over 5% from its mean is refused");
assert(v2Reason(row("A", { fib_phase: "chasing" })) === "entry is chasing",
  "a chasing Fibonacci phase is refused");

// 3. the checks are side-aware: a short agrees with a falling higher timeframe,
// owns the other DI and is refused for a stretch below its mean, not above it
const shortRow = (over: any = {}) =>
  row("A", { side: "short", stop: 102, target: 96, htf_trend: "down", indicators: { adx: 22, plus_di: 15, minus_di: 25, ema20: 100 }, ...over });
assert(v2Reason(shortRow()) === null, "a short with the falling timeframe and its own DI pair is accepted");
assert(v2Reason(shortRow({ htf_trend: "up" })) === "higher timeframe opposes the trade",
  "a short against a rising timeframe is refused");
assert(v2Reason(shortRow({ price: 94 })) === `stretch over ${V2.stretch_max_pct}%`,
  "a short stretched over 5% below its mean is refused");
assert(v2Reason(shortRow({ price: 106 })) === null,
  "a short above its mean is not stretched: the check is signed for the side");

// 4. the level test refuses a plan the desk could not size
assert(!v2LevelsOk(row("A", { stop: 0 })), "a missing stop is not a tradable plan");
assert(!v2LevelsOk(row("A", { target: 0 })), "a missing target is not a tradable plan");
assert(!v2LevelsOk(row("A", { stop: 101 })), "a long whose stop sits above its entry is refused");
assert(!v2LevelsOk(row("A", { target: 99 })), "a long whose target sits below its entry is refused");
assert(v2LevelsOk(row("A", { side: "short", stop: 102, target: 96 })), "a short's plan faces its own way");

// 5. the candidate list: only setups that pass, each tagged as the engine's own
const board = [
  row("GOOD", { score: 85 }),
  row("WEAK", { confluence: 1 }),
  row("FLAT", { indicators: { adx: 9, plus_di: 28, minus_di: 18, ema20: 100 } }),
  row("OPEN", {}),
  row("HELD", {}),
  row("SHORTY", { side: "short", stop: 102, target: 96, htf_trend: "down", indicators: { adx: 22, plus_di: 15, minus_di: 25, ema20: 100 } }),
];
const got = v2Candidates(board, {
  blocked: new Set(["OPEN"]),
  openSymbols: new Set(["HELD"]),
  allowShorts: true,
  minScore: 70,
});
assert(got.length === 2, "only the setups that clear the checks become candidates");
assert(got.every((r: any) => r.v2 === true), "every candidate is tagged as the V2 engine's");
assert(got[0].symbol === "GOOD", "a clean long is taken");
assert(got[1].symbol === "SHORTY", "a short is taken when the desk allows shorts");
assert(got.every((r: any) => (r.reasons || []).some((line: string) => line.startsWith("V2 structure:"))),
  "each candidate carries its own reason line");

// 6. the desk's own guards still apply
assert(v2Candidates(board, { allowShorts: false, minScore: 70 }).every((r: any) => r.side === "long"),
  "a long-only desk takes no short from this engine");
assert(v2Candidates(board, { allowShorts: true, minScore: 90 }).length === 0,
  "a board under the desk's score bar opens nothing");
assert(v2Candidates([row("GOOD")], { blocked: new Set(["GOOD"]) }).length === 0,
  "a blocked symbol is never a candidate");
assert(v2Candidates([row("HELD")], { openSymbols: new Set(["HELD"]) }).length === 0,
  "a coin already open in the book is never a candidate");
assert(v2Candidates([], {}).length === 0, "nothing scanned is nothing to take");
assert(v2Candidates([null, {}, { symbol: "" }], {}).length === 0, "rows without a symbol are skipped");

// 7. the stretch reading itself
assert(Math.abs(v2Stretch(row("A", { price: 103 })) - 3) < 1e-9, "a long 3% above its mean reads 3");
assert(Math.abs(v2Stretch(row("A", { price: 97 })) + 3) < 1e-9, "a long 3% below its mean reads -3");
assert(Math.abs(v2Stretch(row("A", { side: "short", price: 97 })) - 3) < 1e-9, "a short 3% below its mean reads 3");
assert(v2Stretch(row("A", { indicators: { ema20: 0 } })) === 0, "no mean to measure against reads 0");

console.log("all V2 engine assertions passed");
