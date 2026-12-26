// Self-test for the portfolio risk controls: run with
//   deno run vps/risk_selftest.ts
// Pure functions, synthetic inputs, non-zero exit on the first failed assertion.

import { capPositionSize, drawdownPct, losingStreak, lockArmed, lockPeak, profitLock, riskState, safetyExit, trailingStop, riskUnitPct, pctFromR, seedBaseline, singleExit } from "../base44/shared/risk.ts";
import { v3ExitDue } from "../base44/shared/v3algo.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const base = {
  starting_balance: 10_000,
  realized_pnl_total: 0,
  realized_pnl_today: 0,
  open_size_usd: 0,
  losing_streak: 0,
};

// a clean desk trades at full size
const clean = riskState(base);
assert(clean.size_multiplier === 1 && !clean.block_entries, "a clean desk trades full size");
assert(clean.reason === null, "a clean desk has no reason");

// drawdown from the peak: 500 lost is a 5% drawdown, which halves size
assert(Math.abs(drawdownPct(10_000, -500) - 5) < 1e-9, "5% drawdown is measured from the peak");
const reduced = riskState({ ...base, realized_pnl_total: -600 });
assert(reduced.size_multiplier === 0.5 && !reduced.block_entries, "a 6% drawdown halves size");
assert((reduced.reason || "").includes("drawdown"), "the drawdown reason is reported");

// a 10% drawdown stops new entries
const stopped = riskState({ ...base, realized_pnl_total: -1000 });
assert(stopped.block_entries && stopped.size_multiplier === 0, "a 10% drawdown blocks entries");

// a daily loss stops entries even with no drawdown
const daily = riskState({ ...base, realized_pnl_today: -350 });
assert(daily.block_entries, "a 3.5% daily loss blocks entries");

// profit is not a reason to stop
const up = riskState({ ...base, realized_pnl_total: 2000, realized_pnl_today: 200 });
assert(!up.block_entries && up.size_multiplier === 1, "a profitable desk is unrestricted");

// losing streaks: 3 halves, 6 stops
const three = riskState({ ...base, losing_streak: 3 });
assert(three.size_multiplier === 0.5 && !three.block_entries, "3 losses halve size");
const six = riskState({ ...base, losing_streak: 6 });
assert(six.block_entries, "6 losses block entries");

// deployment ceiling
const deployed = riskState({ ...base, open_size_usd: 6500 });
assert(deployed.block_entries, "65% deployed blocks new entries");

// the strictest rule wins
const both = riskState({ ...base, realized_pnl_total: -600, losing_streak: 4 });
assert(both.size_multiplier === 0.5, "two reductions do not compound below half");

// position cap: 10% of 10k
assert(capPositionSize(3000, 10_000) === 1000, "a position is capped at 10% of equity");
assert(capPositionSize(400, 10_000) === 400, "a small position is left alone");

// losing streak from closed trades, newest first
assert(losingStreak([{ pnl_usd: -1 }, { pnl_usd: -2 }, { pnl_usd: 5 }]) === 2, "streak counts leading losses");
assert(losingStreak([{ pnl_usd: 5 }]) === 0, "a win ends the streak");
assert(losingStreak([]) === 0, "no trades is no streak");

// a zero balance cannot divide by zero
const empty = riskState({ ...base, starting_balance: 0 });
assert(Number.isFinite(empty.drawdown_pct), "a zero balance does not produce NaN");

// the two exits a live position can never wait on: the scheduled desk guard
// and the bot cycle decide them from this one function
const stopHit = safetyExit({ side: "long", entry: 100, stop: 97.5, price: 97 });
assert(stopHit != null && stopHit.reason === "stop", "a breached stop is a stop");
assert(stopHit!.price === 97.5, "the stop fills at its own level, not the gap's print");
assert(
  safetyExit({ side: "long", entry: 100, stop: 97.5, price: 97.5 })!.reason === "stop",
  "a bar that only touches the stop still closes it",
);
assert(
  safetyExit({ side: "long", entry: 100, stop: 97.5, price: 96, maxLossPct: 3 })!.reason === "stop",
  "a bar past both levels books as the stop, the conservative order",
);
assert(safetyExit({ side: "long", entry: 100, stop: 97.5, price: 98 }) === null, "a trade above its stop is left alone");
assert(
  safetyExit({ side: "long", entry: 100, stop: 80, price: 89, maxLossPct: 10 })!.reason === "max_loss",
  "a wide stop still closes at the loss cap",
);
assert(
  safetyExit({ side: "long", entry: 100, stop: 80, price: 89, maxLossPct: 20 }) === null,
  "and the same trade is held while the cap is wider",
);
const shortUp = safetyExit({ side: "short", entry: 100, stop: 102.5, price: 103 });
assert(shortUp != null && shortUp.reason === "stop" && shortUp.price === 102.5, "a short stops out as the price rises");
assert(
  safetyExit({ side: "short", entry: 100, stop: 102.5, price: 98 }) === null,
  "and a short in profit is left alone",
);
assert(safetyExit({ side: "long", entry: 0, stop: 0, price: 50 }) === null, "an entry of zero decides nothing");

// the profit lock: a run that reached +5% keeps half of it, so the stop sits
// at +2.5% instead of the entry stop — and the close still comes from the
// ordinary stop check, never from the lock itself
const run = profitLock({ side: "long", entry: 100, stop: 97.5, peak: 105, price: 104, armPct: 2, givebackPct: 50 });
assert(run != null && run.raised, "a +5% run raises the stop");
assert(Math.abs(run!.stop - 102.5) < 1e-9, "it keeps half of the move, at +2.5%");
assert(run!.peak === 105, "the peak it reached is kept for the next pass");
const kept = profitLock({ side: "long", entry: 100, stop: run!.stop, peak: run!.peak, price: 104.5, armPct: 2, givebackPct: 50 });
assert(kept != null && !kept.raised && Math.abs(kept.stop - 102.5) < 1e-9, "a new high tightens it, a pullback never loosens it");
const higher = profitLock({ side: "long", entry: 100, stop: 102.5, peak: 110, price: 109, armPct: 2, givebackPct: 50 });
assert(higher != null && higher.raised && Math.abs(higher.stop - 105) < 1e-9, "a further run lifts the lock with it");
assert(
  profitLock({ side: "long", entry: 100, stop: 97.5, peak: 101, price: 101, armPct: 2, givebackPct: 50 })!.raised === false,
  "a trade under the arm threshold keeps its stop",
);
assert(
  profitLock({ side: "long", entry: 100, stop: 97.5, peak: 105, price: 104, armPct: 0, givebackPct: 50 })!.raised === false,
  "an arm threshold of zero switches the lock off but still records the peak",
);
const shortRun = profitLock({ side: "short", entry: 100, stop: 102.5, peak: 95, price: 96, armPct: 2, givebackPct: 50 });
assert(shortRun != null && shortRun.raised && Math.abs(shortRun.stop - 97.5) < 1e-9, "a short's lock moves down with it");
assert(
  profitLock({ side: "short", entry: 100, stop: 102.5, peak: 95, price: 96, armPct: 2, givebackPct: 100 })!.raised === false,
  "a give-back of 100 keeps nothing and switches the lock off",
);
// the lock is no substitute for the stop check: a locked run that reverses
// still closes, at its locked level
const locked = profitLock({ side: "long", entry: 100, stop: 97.5, peak: 105, price: 96, armPct: 2, givebackPct: 50 });
const closed = safetyExit({ side: "long", entry: 100, stop: locked!.stop, price: 96 });
assert(closed != null && closed.reason === "stop" && Math.abs(closed.price - 102.5) < 1e-9, "a locked stop books the profit");

// ---- the trailing rule, shared by the cycle, the V3 branch and this test
const under = trailingStop({ side: "long", entry: 100, stop: 97.5, peak: 100, price: 101, triggerPct: 3, distancePct: 1.5 })!;
assert(under.raised === false && under.stop === 97.5, "under its trigger the trailing leaves the stop alone");
assert(under.peak === 101, "but the peak still follows the price");
const trailed = trailingStop({ side: "long", entry: 100, stop: 97.5, peak: 105, price: 105, triggerPct: 3, distancePct: 1.5 })!;
assert(trailed.raised === true && Math.abs(trailed.stop - 105 * 0.985) < 1e-9, "past the trigger the stop trails the peak by the distance");
const tighter = trailingStop({ side: "long", entry: 100, stop: 103, peak: 104, price: 104, triggerPct: 3, distancePct: 1.5 })!;
assert(tighter.stop === 103 && tighter.raised === false, "a stop already tighter than the trail is never loosened");
const shortTrail = trailingStop({ side: "short", entry: 100, stop: 102.5, peak: 95, price: 95, triggerPct: 3, distancePct: 1.5 })!;
assert(shortTrail.raised === true && Math.abs(shortTrail.stop - 95 * 1.015) < 1e-9, "a short's trail ratchets down with it");
assert(trailingStop({ side: "long", entry: 100, stop: 97.5, peak: 105, price: 105, on: false }) === null, "with trailing off the stop is left alone");

// ---- the stop always outranks V3's hold: a raised stop closes a run the
// 30-bar horizon would still be holding
const v3Trade = { v3_stop: 97.5, v3_horizon_bars: 30, opened_at: new Date().toISOString() };
const v3Ride = trailingStop({ side: "long", entry: 100, stop: 97.5, peak: 110, price: 110, triggerPct: 3, distancePct: 1.5 })!;
assert(v3Ride.stop > 97.5, "a V3 run raises its own 2xATR stop once it is up");
assert(Math.abs(v3Ride.stop - 110 * 0.985) < 1e-9, "to the trail it should carry");
const back = v3Ride.stop - 0.5;
assert(safetyExit({ side: "long", entry: 100, stop: v3Ride.stop, price: back }) !== null, "the raised stop closes the trade there");
assert(v3ExitDue({ trade: v3Trade, price: back }).exit === false, "while V3's own exit would still be holding it");
assert(safetyExit({ side: "long", entry: 100, stop: v3Ride.stop, price: 109 }) === null, "above the raised stop the trade keeps running");

// the guard enforces the tighter of the two stop fields a V3 row can carry:
// a trade whose v3_stop was raised while stop_price stayed stale still stops.
const guardStop = (t: any, price: number) => {
  let stop = Number(t.stop_price) || t.entry_price * 0.975;
  if (t.v3_algo === true && Number(t.v3_stop) > 0)
    stop = Math.max(stop, Number(t.v3_stop));
  return safetyExit({ side: "long", entry: t.entry_price, stop, price });
};
const staleRow = { v3_algo: true, entry_price: 100, stop_price: 97.5, v3_stop: 105 };
assert(guardStop(staleRow, 104.9) != null, "the guard closes a V3 row at a raised v3_stop, even with a stale stop_price");
assert(guardStop(staleRow, 106) === null, "above both stops the guard leaves the V3 row running");
const shortRow = { v3_algo: true, entry_price: 100, stop_price: 102.5, v3_stop: 96 };
const shortGuard = (t: any, price: number) => {
  let stop = Number(t.stop_price) || t.entry_price * 1.025;
  if (t.v3_algo === true && Number(t.v3_stop) > 0)
    stop = Math.min(stop, Number(t.v3_stop));
  return safetyExit({ side: "short", entry: t.entry_price, stop, price });
};
assert(shortGuard(shortRow, 96.1) != null, "the same holds for a short with a raised v3_stop");

// the per-trade loss cap outranks the horizon on V3 too: a wide 2xATR stop
// still closes at the cap before the 30-bar hold is up.
const wide = { v3_stop: 80, v3_horizon_bars: 30, opened_at: new Date().toISOString() };
assert(v3ExitDue({ trade: wide, price: 89 }).exit === false, "V3's own exit would hold an 11% loser to the horizon");
assert(safetyExit({ side: "long", entry: 100, stop: wide.v3_stop, price: 89, maxLossPct: 10 })!.reason === "max_loss", "the desk's loss cap closes it first");

// ---- the overlays stated in R instead of percent of price. 1R is the trade's
// own stop distance, read from its plan, so the same multiple means the same
// risk on a pair whose stop is 2% away and one whose stop is 9% away.
const unit5 = riskUnitPct({ entry: 100, target: 110, targetR: 2 });
assert(Math.abs(unit5 - 5) < 1e-9, "1R is the stop distance read from the plan, not a percent");
const unit9 = riskUnitPct({ entry: 100, target: 118, targetR: 2 });
assert(Math.abs(unit9 - 9) < 1e-9, "a wider stop is a wider R");
assert(riskUnitPct({ entry: 100 }) === 0, "a row with no plan has no R");
assert(riskUnitPct({ entry: 0, target: 10, targetR: 2 }) === 0, "an entry of zero has no R");
assert(Math.abs(pctFromR(unit5, 1.5, 2) - 7.5) < 1e-9, "a 1.5R arm is 7.5% of price on a 5% unit");
assert(Math.abs(pctFromR(unit9, 1.5, 2) - 13.5) < 1e-9, "and 13.5% on a 9% unit — the same risk");
assert(pctFromR(0, 1.5, 2) === 2, "with no readable R the stored percent stands");
assert(pctFromR(5, 0, 2) === 2, "a zero R multiple falls back to the percent too");
// the point of the change: the same percent was a different rule on every pair
assert(Math.abs(2 / unit5 - 0.4) < 1e-9 && Math.abs(2 / unit9 - 0.2222) < 0.001,
  "the old flat 2% arm was 0.4R on a 5% stop and 0.22R on a 9% one");

// ---- and the wiring, read off the source: every strategy decides its exit
// with the one rule — the stop, the per-trade loss cap, the owner's profit lock
// when the book has it on, and the horizon in bars of that book's timeframe.
const runBot = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
const guard = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
const v3Branch = runBot.slice(runBot.indexOf("if (t.v3_algo === true) {"), runBot.indexOf("const gainPct ="));
assert(v3Branch.length > 0, "the V3 exit branch is found");
assert(v3Branch.includes("singleExit("), "V3 decides its exit with the one rule");
assert(!v3Branch.includes("profitLock("), "and runs no lock function of its own");
assert(!v3Branch.includes("trailingStop("), "nor a trailing stop");
assert(runBot.includes("const decision = singleExit("), "the ordinary branch decides with the same rule");
assert(!runBot.includes("profitLock("), "the cycle runs no lock function of its own");
assert(!runBot.includes("trailingStop("), "and no trailing stop");
assert(!/await scaleOut\(/.test(runBot), "and no scale-out");
assert(guard.includes("singleExit("), "the five-minute guard runs the same rule");
assert(!guard.includes("profitLock("), "and no lock function of its own");

// ---- the profit lock the owner asked for: off unless switched on, and when it
// arms it overrides the horizon, because a locked run is chased, not timed out
const lockBase = {
  side: "long",
  entry: 100,
  stop: 95,
  openedAt: new Date(Date.now() - 40 * 86400000).toISOString(),
  barMs: 86400000,
  horizonBars: 15,
};
assert(singleExit({ ...lockBase, price: 101, peak: 101 }).reason === "time", "with the lock off the horizon ends a stale trade that has moved past the fees");
const armed = singleExit({ ...lockBase, price: 105, peak: 110, lockOn: true, lockArmPct: 6, lockKeepPct: 100 });
assert(armed.exit === true && armed.reason === "trailing", "a 10% peak armed at 6% books a pullback from the peak");
assert(Math.abs(armed.price - 110) < 0.01, "keeping all of the peak puts the stop at the peak");
const halfPeak = singleExit({ ...lockBase, price: 106, peak: 110, lockOn: true, lockArmPct: 6, lockKeepPct: 50 });
assert(halfPeak.exit === false, "keeping half lets a pullback to +6% stand");
const halfBooked = singleExit({ ...lockBase, price: 104, peak: 110, lockOn: true, lockArmPct: 6, lockKeepPct: 50 });
assert(halfBooked.exit === true && Math.abs(halfBooked.price - 105) < 0.01, "and books at half the peak gain");
const underArm = singleExit({ ...lockBase, price: 104, peak: 104, lockOn: true, lockArmPct: 6, lockKeepPct: 100 });
assert(underArm.exit === true && underArm.reason === "time", "before it arms the lock is dormant, so the horizon still manages the trade");
const running = singleExit({ ...lockBase, price: 108, peak: 109, lockOn: true, lockArmPct: 6, lockKeepPct: 50 });
assert(running.exit === false && running.bars_held > 15, "a locked run is never cut by the clock");
assert(
  singleExit({ ...lockBase, price: 94, peak: 110, lockOn: true, lockArmPct: 6, lockKeepPct: 100 }).reason === "stop",
  "the stop still wins, lock or no lock",
);
// the owner's own arm is law: a figure under the fees runs exactly as typed,
// and only the panel warns about it
const freshTrade = { ...lockBase, openedAt: new Date(Date.now() - 2 * 3600000).toISOString() };
assert(
  lockArmed({ side: "long", entry: 100, peak: 101.2, armPct: 0.5 }),
  "an arm of 0.5% arms a 1.2% peak, exactly as the owner typed it",
);
assert(
  singleExit({ ...freshTrade, price: 101.2, peak: 101.2, lockOn: true, lockArmPct: 0.5, lockKeepPct: 100 }).reason === "trailing",
  "and the engine books that run at the peak it was told to keep",
);
assert(
  singleExit({ ...freshTrade, price: 100, peak: 101.6, lockOn: true, lockArmPct: 3, lockKeepPct: 100 }).exit === false,
  "while an arm of 3% leaves the same 1.6% peak alone",
);
assert(
  singleExit({ ...lockBase, price: 101, peak: 102, lockOn: true, lockArmPct: 0, lockKeepPct: 100 }).reason === "time",
  "and an arm of 0 never arms, so the horizon still ends the trade",
);
// every branch that can close a position reads the lock from that position's
// own book: the cycle's two branches, and the guard's dollar book and Bitcoin
// book apart from each other
assert(
  /const v3Lock = lockSettings\(deskCfg\)/.test(runBot) &&
    /const deskLock = lockSettings\(deskCfg\)/.test(runBot) &&
    /\.\.\.v3Lock,/.test(runBot) &&
    /\.\.\.deskLock,/.test(runBot),
  "both of the cycle's exit branches spread the lock of the book the position belongs to",
);
assert(
  /lockSettings\(btcView\)/.test(guard) && /lockSettings\(LR\)/.test(guard),
  "and the five-minute guard reads the dollar book's lock and the Bitcoin book's separately",
);

// the lock has to arm on EVERY position, not only on rows that already carry a
// recorded peak or a stop of their own
const noPeak = singleExit({ ...lockBase, price: 103, lockOn: true, lockArmPct: 2, lockKeepPct: 80 });
assert(noPeak.exit === false && noPeak.reason === null, "a row with no excursion recorded yet is still locked, and not cut by the clock");
assert(
  Math.abs(singleExit({ ...lockBase, price: 102.3, peak: 103, lockOn: true, lockArmPct: 2, lockKeepPct: 80 }).price - 102.4) < 0.01,
  "and the level it books is a real price, not a NaN from a peak it never had",
);
const noStop = { side: "long", entry: 100, stop: 0, openedAt: lockBase.openedAt, barMs: 86400000, horizonBars: 15 };
assert(
  singleExit({ ...noStop, price: 103, lockOn: true, lockArmPct: 2, lockKeepPct: 80 }).exit === false,
  "a position with no stop of its own is locked too, so the horizon cannot cut a run the owner asked to chase",
);
// the owner's own arithmetic: a run to +6% keeping 80% books +4.8%
const sixPeak = singleExit({ ...lockBase, price: 104.7, peak: 106, lockOn: true, lockArmPct: 2, lockKeepPct: 80 });
assert(sixPeak.exit === true && Math.abs(sixPeak.price - 104.8) < 0.01, "a +6% run keeping 80% books +4.8%");
assert(
  singleExit({ ...lockBase, price: 105, peak: 106, lockOn: true, lockArmPct: 2, lockKeepPct: 80 }).exit === false,
  "and a pullback that stays above +4.8% is left alone",
);
// a caller that states no keep must not leave the level unpriced, which would
// stop the lock and the horizon both from ever answering
const noKeep = singleExit({ ...lockBase, price: 104, peak: 110, lockOn: true, lockArmPct: 6 });
assert(noKeep.exit === true && Math.abs(noKeep.price - 108) < 0.01, "a missing keep setting falls back to 80%, never a NaN level");

// ---- the lock dominates every other exit once it is armed: the owner's own
// instruction, because it made the good money — the sentiment pass included
assert(lockArmed({ side: "long", entry: 100, peak: 106, armPct: 2 }), "a +6% peak arms a 2% lock");
assert(!lockArmed({ side: "long", entry: 100, peak: 101, armPct: 2 }), "a +1% peak leaves it alone");
assert(lockArmed({ side: "short", entry: 100, peak: 94, armPct: 2 }), "a short arms when price falls 6%");
assert(!lockArmed({ side: "long", entry: 100, peak: 0, armPct: 2 }), "a run that never made a peak is not armed");
assert(!lockArmed({ side: "long", entry: 100, peak: 106, armPct: 0 }), "an arm of 0 is the switch that turns the lock off");
// and the exit that used to pre-empt it reads the same formula
const sentiment = runBot.slice(runBot.indexOf("const sentimentReads"), runBot.indexOf("const closedIds"));
assert(sentiment.length > 0, "the sentiment pass is found in the cycle");
assert(sentiment.includes("lockArmed("), "the sentiment pass yields to a lock that has armed");
assert(runBot.includes("!v3Locked"), "and the failed-breakout exit yields to the same armed lock");
assert(sentiment.includes("lockSettings("), "reading the lock of the book the position belongs to");
assert(!sentiment.includes("profitLock("), "and running no lock function of its own");

// ---- the live baseline: a stored one is never moved; the first one seeds from
// the book's own cash plus what its open positions cost, and a book with
// nothing to measure seeds nothing
const keptBase = seedBaseline(5000, 900, 100);
assert(keptBase.baseline === 5000 && keptBase.seeded === false, "a stored baseline is kept exactly");
const freshBase = seedBaseline(0, 900, 100);
assert(freshBase.baseline === 1000 && freshBase.seeded === true, "the first read seeds cash plus open cost");
const emptyBase = seedBaseline(0, 0, 0);
assert(emptyBase.seeded === false && emptyBase.baseline === 0, "an empty book seeds nothing");
assert(seedBaseline(-5, 10, 0).baseline === 10, "a negative stored value is not a baseline");

// ---- the lock must be able to see the run whichever field carries it: a
// missing mfe must not leave an armed lock unarmed while another exit closes
// the position it was meant to protect
assert(lockPeak({ mfe_price: 103, peak_price: 104 }, 100) === 103, "the excursion is the first peak read");
assert(lockPeak({ peak_price: 104 }, 100) === 104, "a row with only the stored peak still arms the lock");
assert(lockPeak({}, 100) === 100, "a row with neither peak is measured at the price in front of it");
assert(lockArmed({ side: "long", entry: 100, peak: lockPeak({ peak_price: 103 }, 100), armPct: 2 }) === true, "and that fallback is enough to arm a +3% run at a 2% arm");

// ---- a top pick's own exit: the profit lock on the way up and the desk's
// per-trade loss cap on the way down — never a stop of the scan's and no
// horizon (singleExit's pick). A pick is no V3 entry: the measured exit was
// measured on V3's own entries.
const pickBase = {
  side: "long",
  entry: 100,
  stop: 0,
  price: 96,
  openedAt: new Date(Date.now() - 40 * 3600000).toISOString(),
  barMs: 3600000,
  horizonBars: 15,
  // the hold timer is its own setting (pickMaxHoldHours); 0 here keeps these
  // cases on the old no-clock path — vps/pickexit_selftest.ts covers the timer
  pickMaxHoldHours: 0,
  maxLossPct: 20,
  lockArmPct: 2,
  lockKeepPct: 80,
  pick: true,
};
// a trade that is not a pick still closes on its own stop
const plainRow = singleExit({ ...pickBase, pick: false, stop: 94, price: 93.9, nowMs: Date.now() });
assert(plainRow.exit === true && plainRow.reason === "stop", "a trade that is not a pick still closes on its own stop");
// a top pick's stop is its own plan's (pickExit.ts), passed by the caller: one
// passed closes it, and none passed leaves the cap as the only floor
const pickStopHit = singleExit({ ...pickBase, stop: 94, price: 93.9, nowMs: Date.now() });
assert(pickStopHit.exit === true && pickStopHit.reason === "stop", "a top pick's own plan stop closes it");
const underStop = singleExit({ ...pickBase, price: 95, nowMs: Date.now() });
assert(!underStop.exit, "a pick with no stop is left to develop until its cap");
// the desk's per-trade loss cap closes the pick going down
const overCap = singleExit({ ...pickBase, price: 79, nowMs: Date.now() });
assert(overCap.exit === true && overCap.reason === "max_loss", "the desk's per-trade loss cap closes a top pick going down");
// the horizon never cuts a pick: 40 bars held on a 15-bar horizon and no lock
const pickNoHorizon = singleExit({ ...pickBase, price: 101, lockArmPct: 0, nowMs: Date.now() });
assert(!pickNoHorizon.exit, "a top pick is not timed out on the horizon");
// the profit lock is the pick's exit on the way up, even with the desk-wide
// switch off (no lockOn passed)
const pickLocked = singleExit({ ...pickBase, price: 102.3, peak: 103, nowMs: Date.now() });
assert(
  pickLocked.exit === true && pickLocked.reason === "trailing" && pickLocked.locked === true,
  "the profit lock closes a top pick giving back its run",
);
assert(Math.abs(pickLocked.price - 102.4) < 0.01, "keeping 80% of a +3% run books +2.4%");
// and the cap closes it first when both are hit
const pickCapFirst = singleExit({ ...pickBase, price: 79, peak: 103, nowMs: Date.now() });
assert(pickCapFirst.reason === "max_loss", "the per-trade loss cap closes a pick before any other rule");

// the wiring: the cycle and the guard hand a top pick its own exit, the
// measured V3 exit never books one, and it opens with no stop and no target
assert(
  /maxLossPct: Number\(deskCfg\.max_trade_loss_pct\) \|\| 0,[\s\S]{0,240}?\n\s*pick,/.test(runBot),
  "the cycle hands the one rule the pick's own exit",
);
assert(/if \(\(row \|\| \{\}\)\.top_pick\) return null;/.test(runBot), "the measured V3 exit never books a top pick");
assert(
  /const pickPlanFor = \(row, view, entryPx\) => pickPlanFields\(row, view, entryPx\);/.test(runBot),
  "a pick's plan is recorded at open (pickExit.ts)",
);
assert(/pickMaxHoldHours: pickX \? pickX\.maxHoldHours : 0,/.test(runBot), "the cycle hands the rule the pick's hold timer");
assert(/const pickX = pick \? pickExitFor\(t, deskCfg\) : null;/.test(runBot), "the cycle reads the pick's own plan on every pass");
assert(/if \(isTopPick\(t\)\) continue;/.test(runBot), "a chart flip never closes a top pick");
const guardSrc = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
assert(guardSrc.includes("isTopPick("), "the five-minute guard reads a pick's own exit too");
// ---- the guard's paper pass. The app's own cycle runs only while the app is
// open, so while it was closed a paper position was checked by nothing: two
// short top picks against a 5% cap were cut at −9.10% and −10.02% on the
// first cycle after the app opened. The guard now runs the same rule on every
// open paper position, at each paper book's own loss cap, and books the close
// on the paper desk — no order, no key.
assert(
  /const paperOpen = asArray\([\s\S]{0,400}?String\(t\.mode \|\| "paper"\) !== "real"/.test(guardSrc),
  "the five-minute guard reads the paper desk's open positions too",
);
assert(
  /const paperRules = \(quote: string\) => \{[\s\S]{0,200}?maxLossPct: Number\(view\.max_trade_loss_pct\) \|\| 0/.test(guardSrc),
  "with each paper book's own loss cap, never the live desk's",
);
assert(
  /mode: "paper",\n\s+kind: reason === "stop" \|\| reason === "max_loss" \? "stop_hit" : "bot_close"/.test(guardSrc),
  "and books its close on the paper desk, never as a live order",
);

console.log("risk selftest passed");