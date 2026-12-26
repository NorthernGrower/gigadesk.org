// Self-test for the V3 algorithm port: run with
//   deno run --allow-read vps/v3algo_selftest.ts
// It exercises the same pure functions the bot calls, on synthetic daily bars,
// and exits non-zero on the first failed assertion.

import { atrSeries, closedBars, evaluateV3, v3ExitDue, v3Plan } from "../base44/shared/v3algo.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const DAY = 86400000;
const now = Date.now();
const candles: any[] = [];
let price = 100;
for (let i = 0; i < 120; i++) {
  const o = price;
  const c = i === 119 ? price + 4 : price + 0.05;
  const h = Math.max(o, c) + 0.05;
  const l = Math.min(o, c) - 0.05;
  candles.push({ t: now - (120 - i) * DAY, o, h, l, c, v: 120_000 });
  price = c;
}

// 1. closedBars: a forming bar (t = now) is dropped, a closed one is kept
const withForming = [...candles, { t: now, o: price, h: price + 1, l: price - 1, c: price, v: 1 }];
assert(closedBars(withForming).length === candles.length, "closedBars drops the forming bar");
assert(closedBars(candles).length === candles.length, "closedBars keeps a closed series");

// 2. evaluateV3: the synthetic breakout + formation passes on its own — the
// liquidity, regime and history gates are no longer requirements
// (the volatility band is held open here: these bars move ~0.15% a day, far
// below the 2-6% the 2xATR stop is measured in, and section 9 tests the band)
const OPEN_BAND = [0, 100];
const ev = evaluateV3({ candles, btcAboveSma200: true, atrBand: OPEN_BAND });
assert(ev.state === "entry", "evaluateV3 returns entry for the synthetic setup");
assert(ev.gates.entry_signal && ev.gates.liquidity && ev.gates.regime && ev.gates.confluence,
  "the gates report true: the entry signal is the only one required");
assert(ev.formations.length > 0, "a survivor formation is named");
assert(ev.atr > 0, "ATR is positive");
const atrNow = Number(ev.atr);

// 9. the volatility band, from the coin-selection study: a 2xATR stop is the
// right distance in the 2-6% daily range and the wrong one outside it. It is a
// study result and never a default gate: a caller passes its own band, and with
// none passed every setup is let through, which is what the desks rely on.
const quiet = evaluateV3({ candles, btcAboveSma200: true, atrBand: [2, 6] });
assert(quiet.state === "none" && quiet.gates.volatility === false,
  "a coin ranging under 2% a day is refused when a caller passes the band");
assert((quiet.reason || "").includes("band"), "and the reason names the band");
assert(quiet.passed === false, "so the setup is not an entry");
const wideBand = evaluateV3({ candles, btcAboveSma200: true, atrBand: [0, 100] });
assert(wideBand.gates.volatility === true, "an open band lets the same bar through");
assert(wideBand.atr_pct > 0 && wideBand.atr_pct < 2, "and the reading says how quiet it was");
const defaulted = evaluateV3({ candles, btcAboveSma200: true });
assert(defaulted.gates.volatility === true,
  "with no band passed the gate is open, so no desk is silently filtered");
assert(defaulted.state === "entry", "and the same setup is a trade again");

// 3. the regime gate is off: a BTC tape under its 200-day average no longer
// refuses the setup, on any profile
const off = evaluateV3({ candles, btcAboveSma200: false, atrBand: OPEN_BAND });
assert(off.state === "entry" && off.gates.regime === true, "the BTC regime gate no longer stands a setup down");

// 4. liquidity: a floor is only there when a caller or profile sets one
const thin = evaluateV3({ candles, btcAboveSma200: true, minAdvUsd: 1e12, atrBand: OPEN_BAND });
assert(thin.state === "none" && thin.gates.liquidity === false, "an explicit liquidity floor still rejects thin pairs");
const noFloor = evaluateV3({ candles, btcAboveSma200: true, minAdvUsd: 0, atrBand: OPEN_BAND });
assert(noFloor.state === "entry" && noFloor.gates.liquidity === true, "with no floor set nothing is refused for liquidity");
const strictFloor = evaluateV3({ candles, btcAboveSma200: true, profile: "strict", atrBand: OPEN_BAND });
assert(strictFloor.gates.liquidity === true, "and the strict profile sets no liquidity floor either");

// 5. the plan: a 2xATR stop below entry, no target
const plan = v3Plan({ entryPx: 104, atr: atrNow });
assert(plan != null && plan.stop < 104, "v3Plan puts the stop below the entry");
assert(Math.abs((104 - plan!.stop) - 2 * atrNow) < 1e-9, "the stop is exactly 2xATR");
assert(!("target" in plan!), "the plan carries no target");
assert(v3Plan({ entryPx: 1, atr: 5 }) === null, "a stop wider than price is refused");

// 6. exits: stop breach fills at the stop, the horizon closes on time
const stopHit = v3ExitDue({
  trade: { v3_stop: 100, v3_horizon_bars: 30, opened_at: new Date(now - 2 * DAY).toISOString() },
  price: 99,
});
assert(stopHit.exit && stopHit.reason === "stop" && stopHit.price === 100, "stop breach exits at the stop");

const running = v3ExitDue({
  trade: { v3_stop: 100, v3_horizon_bars: 30, opened_at: new Date(now - 2 * DAY).toISOString() },
  price: 120,
});
assert(!running.exit && running.days_held === 2, "a healthy position keeps running");

const timedOut = v3ExitDue({
  trade: { v3_stop: 100, v3_horizon_bars: 30, opened_at: new Date(now - 31 * DAY).toISOString() },
  price: 120,
});
assert(timedOut.exit && timedOut.reason === "time" && timedOut.price === 120, "horizon exits at the live price");

// 7. profiles: no profile gates on the BTC regime; strict still demands a
// survivor formation, the other two do not
const aggressive = evaluateV3({ candles, btcAboveSma200: false, profile: "aggressive", atrBand: OPEN_BAND });
assert(aggressive.state === "entry", "the aggressive profile trades without the BTC trend gate");
assert(aggressive.gates.regime === true, "a gate the profile does not require reports true");
const looseBelow = evaluateV3({ candles, btcAboveSma200: false, profile: "loose", atrBand: OPEN_BAND });
assert(looseBelow.state === "entry", "and so does the loose default below the 200-day average");
const strict = evaluateV3({ candles, btcAboveSma200: true, profile: "strict", atrBand: OPEN_BAND });
assert(strict.state === "entry" && strict.gates.confluence === true,
  "strict profile still requires a survivor formation");

// 8. ATR sanity
const atr = atrSeries(candles);
assert(Number(atr[atr.length - 1]) > 0 && atr[10] === null, "ATR warms up then produces a value");

// 9. no minimum stop: a stop closer than the round trip is still a plan (the
// 0.68% floor was a hidden gate and is gone)
const hairStop = v3Plan({ entryPx: 100, atr: 0.2 });
assert(hairStop != null && Math.abs(hairStop.risk_pct - 0.4) < 1e-9, "a 0.4% stop plans as a 0.4% stop");
const feeStop = v3Plan({ entryPx: 100, atr: 0.34 });
assert(feeStop != null && feeStop.stop < 100, "a stop at the round trip is no longer refused");
const realStop = v3Plan({ entryPx: 100, atr: 2 });
assert(realStop != null && Math.abs(realStop.risk_pct - 4) < 1e-9, "a 4% stop plans as it always did");
assert(v3Plan({ entryPx: 100, atr: 0 }) === null, "no ATR is no plan");

console.log("all V3 self-tests passed");
