// Self-test for the top pick exit: the plan written at open, the capped stop,
// and the hold timer inside singleExit (stop first, loss cap, profit lock,
// then the timer — and no timer while the lock holds or inside the round trip).
import { pickExitSettings, pickStopFor, pickPlanFields, pickExitFor, PICK_EXIT_DEFAULTS } from "../base44/shared/pickExit.ts";
import { singleExit } from "../base44/shared/risk.ts";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${name} ${detail}`);
  }
}

// settings: defaults when unset, off when false
const d = pickExitSettings({});
check("defaults", d.on === true && d.stopCapPct === 5 && d.maxHoldHours === 96, JSON.stringify(d));
const off = pickExitSettings({ pick_exit: false });
check("off", off.on === false);
const custom = pickExitSettings({ pick_stop_cap_pct: 0, pick_max_hold_hours: 0 });
check("zeros kept", custom.on === true && custom.stopCapPct === 0 && custom.maxHoldHours === 0, JSON.stringify(custom));

// stop: the closer of the scan stop and the cap
check("scan closer", pickStopFor({ side: "long", entry: 100, stop: 98, capPct: 5 }) === 98);
check("cap closer", pickStopFor({ side: "long", entry: 100, stop: 90, capPct: 5 }) === 95);
check("short cap closer", pickStopFor({ side: "short", entry: 100, stop: 110, capPct: 5 }) === 105);
check("short scan closer", pickStopFor({ side: "short", entry: 100, stop: 102, capPct: 5 }) === 102);
check("no cap uses scan", pickStopFor({ side: "long", entry: 100, stop: 90, capPct: 0 }) === 90);
check("no scan uses cap", pickStopFor({ side: "long", entry: 100, stop: 0, capPct: 5 }) === 95);

// plan fields: only a top pick; off writes the plain base
const row = { top_pick: true, side: "long", entry: 100, stop: 90, target: 110, required_move_pct: 10 };
const now = Date.parse("2026-01-01T00:00:00.000Z");
const plan = pickPlanFields(row, {}, 100, now)!;
check("plan stop capped", plan.pick_stop === 95 && plan.pick_stop_pct === 5, JSON.stringify(plan));
check("plan target recorded", plan.pick_target === 110 && plan.pick_expected_pct === 10);
check("plan deadline", plan.pick_deadline_at === new Date(now + 96 * 3600000).toISOString());
check("plan keeps scan fields empty", plan.stop_price === 0 && plan.target_price === null && plan.target_r === 0);
check("not a pick is null", pickPlanFields({ symbol: "X" }, {}, 100, now) === null);
const planOff = pickPlanFields(row, { pick_exit: false }, 100, now)!;
check("off plan is base", planOff.pick_stop === undefined && planOff.pick_deadline_at === undefined && planOff.stop_price === 0);

// pickExitFor: saved stop wins; a legacy row derives one from the cap
const saved = pickExitFor({ side: "long", entry_price: 100, pick_stop: 96 }, {});
check("saved stop", saved.stop === 96 && saved.derivedStop === 0 && saved.maxHoldHours === 96, JSON.stringify(saved));
const legacy = pickExitFor({ side: "long", entry_price: 100 }, {});
check("legacy derives cap stop", legacy.stop === 95 && legacy.derivedStop === 95, JSON.stringify(legacy));
const exitOff = pickExitFor({ side: "long", entry_price: 100, pick_stop: 96 }, { pick_exit: false });
check("off carries no stop", exitOff.stop === 0 && exitOff.maxHoldHours === 0);

// singleExit with a pick
const openedAt = new Date(now - 50 * 3600000).toISOString(); // 50h ago
const base = {
  side: "long",
  entry: 100,
  stop: 95,
  openedAt,
  nowMs: now,
  maxLossPct: 20,
  pick: true,
  pickMaxHoldHours: 48,
  lockOn: true,
  lockArmPct: 2,
  lockKeepPct: 80,
};
const atLoss = singleExit({ ...base, price: 97 })!;
check("timer closes a pick in the red", atLoss.exit === true && atLoss.reason === "time", JSON.stringify(atLoss));
const stopHit = singleExit({ ...base, price: 94.9 })!;
check("stop fires before the timer", stopHit.exit === true && stopHit.reason === "stop" && stopHit.price === 95, JSON.stringify(stopHit));
const inFees = singleExit({ ...base, price: 100.3 })!;
check("inside the round trip is left to develop", inFees.exit === false, JSON.stringify(inFees));
const early = singleExit({ ...base, openedAt: new Date(now - 10 * 3600000).toISOString(), price: 97 })!;
check("timer waits for its window", early.exit === false, JSON.stringify(early));
const locked = singleExit({ ...base, price: 100.5, peak: 104 })!;
check("armed profit lock owns the pick", locked.exit === false || locked.reason === "trailing", JSON.stringify(locked));
const lockedTimer = singleExit({ ...base, price: 103.5, peak: 104 })!;
check("locked pick not timed out", lockedTimer.exit === false, JSON.stringify(lockedTimer));
const lockExit = singleExit({ ...base, price: 103.1, peak: 104 })!;
check("armed lock closes at its level, not the timer", lockExit.exit === true && lockExit.reason === "trailing" && lockExit.locked === true, JSON.stringify(lockExit));
const noTimer = singleExit({ ...base, price: 97, pickMaxHoldHours: 0 })!;
check("timer off never closes", noTimer.exit === false, JSON.stringify(noTimer));
const noStop = singleExit({ ...base, stop: 0, price: 94, openedAt: new Date(now - 10 * 3600000).toISOString() })!;
check("no stop, no timer yet: stays open", noStop.exit === false, JSON.stringify(noStop));
const capHit = singleExit({ ...base, price: 79, openedAt: new Date(now - 10 * 3600000).toISOString() })!;
check("loss cap still binds", capHit.exit === true && (capHit.reason === "max_loss" || capHit.reason === "stop"), JSON.stringify(capHit));

console.log(`pick exit selftest: ${pass} passed, ${fail} failed (defaults ${JSON.stringify(PICK_EXIT_DEFAULTS)})`);
if (fail) throw new Error(`${fail} pick exit checks failed`);