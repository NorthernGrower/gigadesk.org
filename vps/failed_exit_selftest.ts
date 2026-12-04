// The failed-breakout exit, as a pure rule.
//   deno run --allow-read vps/failed_exit_selftest.ts
//
// The rule ships off by default (vps/FORWARD_RESULTS.md). These checks pin the
// three conditions — enough bars, not enough gain, back under the breakout —
// and the cases that must never fire: a short, a trade with no recorded
// breakout, one that is still above the level, and one that has run.
import { failedBreakoutDue } from "../base44/shared/v3algo.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 4);
const daysAgo = (n: number) => new Date(now - n * DAY).toISOString();

const base = {
  side: "long",
  entry_price: 100,
  stop_price: 95,
  v3_stop: 95,
  risk_pct: 5,
  mfe_price: 100.5, // half a percent up: 0.1R
  v3_breakout: 100,
  opened_at: daysAgo(3),
};

const fire = failedBreakoutDue({ trade: base, price: 98, bars: 2, threshold: 0.25, nowMs: now });
assert(fire.exit === true && fire.reason === "failed_breakout", "three days in, 0.1R up, under the breakout: closed");
assert(fire.bars_held === 3, "and it says how many bars it took");
assert(Math.abs(fire.peak_r - 0.1) < 1e-9, "and how far it ever got, in R");

// still above the level it broke out of
assert(failedBreakoutDue({ trade: base, price: 101, nowMs: now }).exit === false, "above the breakout is still a live trade");

// it has run: the rule spares anything that reached its R
const ran = { ...base, mfe_price: 103 };
assert(failedBreakoutDue({ trade: ran, price: 98, nowMs: now }).exit === false, "a trade that reached 0.6R is spared at 0.25R");
assert(failedBreakoutDue({ trade: ran, price: 98, threshold: 1, nowMs: now }).exit === true, "a 1R threshold still cuts a trade that only reached 0.6R");

// not enough bars yet
const young = { ...base, opened_at: daysAgo(1) };
assert(failedBreakoutDue({ trade: young, price: 98, bars: 2, nowMs: now }).exit === false, "one day in is too early");
assert(failedBreakoutDue({ trade: { ...base, opened_at: daysAgo(2) }, price: 98, bars: 3, nowMs: now }).exit === false, "a three-bar rule waits three bars");

// cases that must never fire
assert(failedBreakoutDue({ trade: { ...base, side: "short" }, price: 98, nowMs: now }).exit === false, "a short is not managed by a long rule");
assert(failedBreakoutDue({ trade: { ...base, v3_breakout: 0 }, price: 98, nowMs: now }).exit === false, "no recorded breakout means no rule");
assert(failedBreakoutDue({ trade: null, price: 98, nowMs: now }).exit === false, "no trade, no exit");

// an older row with no risk_pct: the risk is read from its stop
const noRisk = { ...base, risk_pct: 0 };
const fromStop = failedBreakoutDue({ trade: noRisk, price: 98, nowMs: now });
assert(fromStop.exit === true, "without a saved risk percent, the stop still defines R");

// a profit lock may have raised v3_stop: the saved risk percent keeps R honest
const raised = { ...base, v3_stop: 100, risk_pct: 5 };
assert(failedBreakoutDue({ trade: raised, price: 98, nowMs: now }).exit === true, "a raised stop does not change the R the trade risked");

console.log(`\nfailed exit selftest passed: ${checks} checks`);
