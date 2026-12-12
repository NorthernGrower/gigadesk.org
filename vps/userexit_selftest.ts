// Self-test for the owner's own exit figures: run with
//   deno run --allow-read vps/userexit_selftest.ts
//
// The per-trade loss cap is the owner's number, typed on the rules page of the
// desk and book being traded — 3%, 5%, 12%, whatever it is. This proves the
// rule closes exactly at the figure it is handed, for a long and for a short,
// and that nothing in it is fixed: the figure is read, never assumed. It also
// pins the stop's precedence and the bars a V3 position is held on, so the
// cycle and the five-minute guard can never disagree about either.
//
// Pure: no network, no keys, no orders.

import { EXIT_HORIZON_BARS, barMsFor, lossCapHit, safetyExit, singleExit } from "../base44/shared/risk.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

// 1. the cap closes a long and a short at the figure it is handed, whichever
// figure that is — a 5 never hardcoded into the rule
for (const cap of [2.5, 3, 5, 7.5, 12]) {
  const longAt = singleExit({ side: "long", entry: 100, stop: 0, price: 100 - cap, maxLossPct: cap });
  assert(longAt.exit && longAt.reason === "max_loss", `a long closes at the ${cap}% cap`);

  const longInside = singleExit({ side: "long", entry: 100, stop: 0, price: 100 - cap + 0.5, maxLossPct: cap });
  assert(!longInside.exit, `a long half a point inside the ${cap}% cap stays open`);

  const shortAt = singleExit({ side: "short", entry: 100, stop: 0, price: 100 + cap, maxLossPct: cap });
  assert(shortAt.exit && shortAt.reason === "max_loss", `a short closes at the ${cap}% cap`);

  const shortInside = singleExit({ side: "short", entry: 100, stop: 0, price: 100 + cap - 0.5, maxLossPct: cap });
  assert(!shortInside.exit, `a short half a point inside the ${cap}% cap stays open`);
}

// 2. the cap is a percent of the entry, so the same figure holds on a coin at
// 0.02 and one at 40,000
const cheap = singleExit({ side: "long", entry: 0.0259, stop: 0, price: 0.0259 * 0.95, maxLossPct: 5 });
assert(cheap.exit && cheap.reason === "max_loss", "5% closes a position under a cent at 5%");
const dear = singleExit({ side: "long", entry: 40000, stop: 0, price: 40000 * 0.95, maxLossPct: 5 });
assert(dear.exit && dear.reason === "max_loss", "5% closes a position at 40,000 at 5%");

// 3. 0 is the switch that turns the cap off: the stop alone then protects it
const off = singleExit({ side: "long", entry: 100, stop: 0, price: 50, maxLossPct: 0 });
assert(!off.exit, "a cap of 0 turns the cap off");

// 4. the stop decides first, and fills at its own level — the case the desk
// threw at itself on 2026-12-11: XDC entered at 0.02590, stop 0.02519, price
// 0.02443, and a 5% cap. The stop is 2.7% away, so it fires before the cap
// and books its own level, never the later market price.
const xdc = singleExit({ side: "long", entry: 0.0259, stop: 0.02519, price: 0.02443, maxLossPct: 5 });
assert(xdc.exit && xdc.reason === "stop", "a position past its stop closes at the stop, not the cap");
assert(close(xdc.price, 0.02519), "the stop fills at the stop's own level");
const xdcSafety = safetyExit({ side: "long", entry: 0.0259, stop: 0.02519, price: 0.02443, maxLossPct: 5 });
assert(xdcSafety && xdcSafety.reason === "stop", "the safety rule agrees: the stop, not the cap");

// 5. a wider cap never rescues a breached stop
const wide = singleExit({ side: "long", entry: 0.0259, stop: 0.02519, price: 0.02443, maxLossPct: 40 });
assert(wide.exit && wide.reason === "stop", "a breached stop closes whatever the cap says");

// 6. the horizon is counted in the trade's own bars: a V3 position is held on
// daily bars, so fifteen bars is fifteen days. The guard used to count its
// book's scan bars (one hour), and closed a V3 trade after fifteen hours —
// the same row, read both ways, is the proof it was doing so.
const now = Date.now();
const dayMs = barMsFor("1d");
assert(dayMs === 86400000, "a daily bar is a day");
const v3Opened = new Date(now - 20 * dayMs).toISOString();
const onDays = singleExit({
  side: "long",
  entry: 100,
  stop: 90,
  price: 100,
  openedAt: v3Opened,
  nowMs: now,
  barMs: barMsFor("1d"),
  horizonBars: 30,
  maxLossPct: 5,
});
assert(!onDays.exit, "a V3 trade 20 days into a 30-day horizon is still held");
const onHours = singleExit({
  side: "long",
  entry: 100,
  stop: 90,
  price: 100,
  openedAt: v3Opened,
  nowMs: now,
  barMs: barMsFor("1h"),
  horizonBars: EXIT_HORIZON_BARS,
  maxLossPct: 5,
});
assert(onHours.exit && onHours.reason === "time", "the same row on hourly bars was cut at the horizon — the disagreement");

const past = singleExit({
  side: "long",
  entry: 100,
  stop: 90,
  price: 100,
  openedAt: new Date(now - 31 * dayMs).toISOString(),
  nowMs: now,
  barMs: barMsFor("1d"),
  horizonBars: 30,
  maxLossPct: 5,
});
assert(past.exit && past.reason === "time", "a V3 trade past its 30-day horizon is closed on time");

// 7. the cap can only close a position it has a price for. The cycle skipped a
// position the board did not return, so neither its stop nor its cap ran — the
// paper pick that sat at −6.4% through a −2.7% stop. Every open position is
// priced before the exit loop reads it.
const cycleSrc = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
const exitLoop = cycleSrc.indexOf("for (const t of dryRun ? [] : openTrades)");
const pricing = cycleSrc.indexOf("const unpriced = [...new Set(");
assert(pricing > 0 && pricing < exitLoop, "the cycle prices an unpriced position before it manages it");
assert(/const dollarPx = [\s\S]{0,160}?exitPx\.get\(/.test(cycleSrc), "and the exit loop reads that fallback price");
assert(/maxLossPct: Number\(deskCfg\.max_trade_loss_pct\) \|\| 0/.test(cycleSrc),
  "both exit loops read the owner's own cap from the book being traded");

// 8. the cap is the law on the position, whatever any other exit says: it is
// cut at the owner's own figure, before V3's plan, the lock and the horizon
for (const cap of [3, 5, 20]) {
  const longAt = lossCapHit({ side: "long", entry: 100, price: 100 - cap, maxLossPct: cap });
  assert(longAt != null && longAt.cap_pct === cap, `a long at the ${cap}% cap is cut`);
  assert(
    lossCapHit({ side: "long", entry: 100, price: 100 - cap + 0.01, maxLossPct: cap }) === null,
    `a long inside the ${cap}% cap is left to the other exits`,
  );
  const shortAt = lossCapHit({ side: "short", entry: 100, price: 100 + cap, maxLossPct: cap });
  assert(shortAt != null && shortAt.cap_pct === cap, `a short at the ${cap}% cap is cut`);
}
assert(lossCapHit({ side: "long", entry: 100, price: 0, maxLossPct: 5 }) === null, "no price is not a measurement");
assert(lossCapHit({ side: "long", entry: 0, price: 50, maxLossPct: 5 }) === null, "no entry is not a measurement");
assert(lossCapHit({ side: "long", entry: 100, price: 50, maxLossPct: 0 }) === null, "a cap of 0 turns it off");
const capCheckAt = cycleSrc.indexOf("const capHit = lossCapHit(");
const v3BranchAt = cycleSrc.indexOf("if (t.v3_algo === true) {");
assert(capCheckAt > 0 && capCheckAt < v3BranchAt, "the cycle checks the cap before the V3 branch and every other exit");

// 9. a V3 position's stop is named for what it is: the journal and the desk
// show which stop closed the trade, and no other stop is renamed
const v3Stop = singleExit({ side: "long", entry: 100, stop: 98, price: 97.9, stopReason: "v3stop" });
assert(v3Stop.exit && v3Stop.reason === "v3stop", "a V3 position's stop closes as v3stop");
const plainStop = singleExit({ side: "long", entry: 100, stop: 98, price: 97.9 });
assert(plainStop.exit && plainStop.reason === "stop", "every other stop is still called stop");
const shortV3Stop = singleExit({ side: "short", entry: 100, stop: 102, price: 102.1, stopReason: "v3stop" });
assert(shortV3Stop.exit && shortV3Stop.reason === "v3stop", "and a short's V3 stop too");
assert(
  /stopReason: "v3stop"/.test(cycleSrc),
  "the cycle hands a V3 position its own stop name",
);

// 10. an exit inside the round trip the order pays is not taken: cutting there
// only pays the fees, so the trade is left to develop. The loss cap is exempt.
const hairStop = singleExit({ side: "long", entry: 100, stop: 99.9, price: 99.8 });
assert(!hairStop.exit, "a stop 0.2% away does not close a trade for nothing");
const hairShort = singleExit({ side: "short", entry: 100, stop: 100.1, price: 100.2 });
assert(!hairShort.exit, "and a short's stop that close is left alone too");
const hairTime = singleExit({
  side: "long",
  entry: 100,
  stop: 90,
  price: 100.5,
  openedAt: new Date(now - 2 * dayMs).toISOString(),
  nowMs: now,
  barMs: dayMs,
  horizonBars: 1,
});
assert(!hairTime.exit, "a trade inside the round trip is not timed out either");
const capStillCuts = singleExit({ side: "long", entry: 100, stop: 90, price: 98, maxLossPct: 2 });
assert(capStillCuts.exit && capStillCuts.reason === "max_loss", "the owner's loss cap still closes it");
const realStopExit = singleExit({ side: "long", entry: 100, stop: 98, price: 97.9 });
assert(realStopExit.exit && realStopExit.reason === "stop", "a stop past the fee band still closes");

console.log("all user-exit self-tests passed");
