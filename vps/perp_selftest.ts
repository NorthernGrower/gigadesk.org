// Self-test for the perp book's rules: run with
//   deno run --allow-read vps/perp_selftest.ts
// These rules decide which book may close a position, how large a margin wager
// is and where it would be liquidated, so a silent error here is a wrong order
// on a live venue rather than a crash. Pure: no network, no keys, no orders.

import { BOOK_RULE_DEFAULTS } from "../base44/shared/bookRules.ts";
import {
  PERP_MAX_LEVERAGE,
  PERP_MIN_NOTIONAL,
  PERP_RULE_DEFAULTS,
  PERP_RULE_KEYS,
  PERP_SHORT_HORIZON_BARS,
  PERP_SHORT_STOP_ATR,
  bookOfTrade,
  clampLeverage,
  isPerpBook,
  perpBookView,
  perpBasisPct,
  perpFundingApr,
  perpFundingCost,
  perpFundingDaily,
  perpLiquidationPrice,
  perpOiUsd,
  perpPlan,
  perpPositions,
  perpQuantity,
  perpRows,
  perpShortFires,
  perpShortPlan,
  perpSizing,
  perpSpendLimit,
  perpStopHit,
  refusesCrossBookClose,
} from "../base44/shared/perp.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

// 1. the three books, read from the row: a perp row is funded in USDC, a spot
// row by its quote — a perp coin called BTC is still the perp book's
assert(isPerpBook("USDC") && isPerpBook("usdc"), "a perp row is funded in USDC");
assert(!isPerpBook("USD") && !isPerpBook("BTC") && !isPerpBook(undefined), "a spot row is not a perp row");
assert(bookOfTrade({ funded_from: "USDC", quote_asset: "USD" }) === "PERP", "a USDC-funded row is the perp book's");
assert(bookOfTrade({ quote_asset: "BTC", funded_from: "BTC" }) === "BTC", "a BTC-funded row is the Bitcoin book's");
assert(bookOfTrade({ quote_asset: "USD" }) === "USD", "a row with no book is the dollar book's");
assert(
  bookOfTrade({ funded_from: "USDC", quote_asset: "BTC" }) === "PERP",
  "the venue that settles decides, not the price's own quote",
);

// 2. no book closes another's position. A perp close names the perp book; a
// spot close never does — a perp BTC position reads exactly like a spot one
assert(!refusesCrossBookClose({ book: "PERP", perp: true }), "a perp close is the perp book's own");
assert(refusesCrossBookClose({ book: "USD", perp: true }), "a dollar close never closes a perp position");
assert(refusesCrossBookClose({ book: "BTC", perp: true }), "a Bitcoin close never closes a perp position");
assert(refusesCrossBookClose({ book: "PERP" }), "a spot close never reaches the perp venue");
assert(refusesCrossBookClose({ perp: true }), "a close that names no book is the dollar book's");
assert(!refusesCrossBookClose({ book: "USD" }) && !refusesCrossBookClose({ book: "BTC" }), "both spot books keep their own closes");

// 3. sizing: a stop-out costs the book its risk share, whatever the leverage
const sized = perpSizing({ bankrollUsd: 10000, riskPct: 1, stopPct: 2.5, leverage: 3 });
assert(sized.ok, "a 1% risk on a 2.5% stop is sizeable");
assert(close(sized.riskUsd, 100), "a 1% risk on a 10,000 book risks 100");
assert(close(sized.notionalUsd, 4000), "risking 100 on a 2.5% stop is a 4,000 notional");
assert(close(sized.marginUsd, 1333.33, 1e-4), "3x divides a 4,000 notional into 1,333.33 of margin");

const capped = perpSizing({ bankrollUsd: 10000, riskPct: 1, stopPct: 2.5, leverage: 3, capUsd: 500 });
assert(close(capped.marginUsd, 500), "the book's own cap holds the margin at 500");
assert(close(capped.notionalUsd, 1500), "500 of margin at 3x is a 1,500 notional");
assert(close(capped.riskUsd, 37.5), "a trimmed position risks 37.5 on a 2.5% stop, not the 100 asked for");

const trimmed = perpSizing({ bankrollUsd: 20, riskPct: 10, stopPct: 1, leverage: 3 });
assert(close(trimmed.marginUsd, 20), "the margin never exceeds the book's own bankroll");
assert(close(trimmed.notionalUsd, 60), "20 of margin at 3x is a 60 notional");
assert(close(trimmed.riskUsd, 0.6), "what a stop-out costs is recomputed after the trim");

const tiny = perpSizing({ bankrollUsd: 20, riskPct: 1, stopPct: 5, leverage: 3 });
assert(!tiny.ok, "a position under the venue's minimum is refused, never inflated");
assert(tiny.notionalUsd === 0 && tiny.marginUsd === 0, "a refused position sizes nothing");

const nothing = perpSizing({ bankrollUsd: 0, riskPct: 1, stopPct: 2.5, leverage: 3 });
assert(!nothing.ok, "no bankroll, no position");

// 4. leverage: the desk's own ceiling, under the coin's
assert(clampLeverage(3) === 3, "3x is 3x");
assert(clampLeverage(50, 40) === PERP_MAX_LEVERAGE, "the desk caps what a coin allows");
assert(clampLeverage(50, 2) === 2, "a coin that allows 2x is traded at 2x");
assert(clampLeverage(0.5, 40) === 1, "a leverage under 1x is 1x");
assert(clampLeverage(5) <= PERP_MAX_LEVERAGE, "no coin trades above the desk's ceiling");

// 5. where a position would be liquidated: 1/leverage of adverse move, less
// the venue's maintenance rate
assert(close(perpLiquidationPrice({ entry: 100, leverage: 4, side: "long" }), 77.5), "a 4x long liquidates 22.5% lower");
assert(close(perpLiquidationPrice({ entry: 100, leverage: 4, side: "short" }), 122.5), "a 4x short liquidates 22.5% higher");
assert(close(perpLiquidationPrice({ entry: 100, leverage: 10, side: "long" }), 92.5), "a 10x long liquidates 7.5% lower");
assert(close(perpLiquidationPrice({ entry: 100, leverage: 2, side: "long" }), 52.5), "a 2x long liquidates 47.5% lower");
assert(perpLiquidationPrice({ entry: 0, leverage: 4 }) === 0, "no entry, no liquidation price");

// 6. a plan: the stop the study measured, sized from the risk it allows
const plan = perpPlan({
  symbol: "ETH",
  side: "long",
  price: 100,
  atr: 2,
  stopMultiplier: 2,
  leverage: 4,
  bankrollUsd: 10000,
  riskPct: 1,
  szDecimals: 2,
});
assert(plan.ok, "a 2xATR stop clear of liquidation is a plan");
assert(close(plan.stop, 96), "a 2xATR stop on a 2 ATR is 4 below the entry");
assert(close(plan.stopPct, 4), "the stop is 4% away");
assert(close(plan.quantity, 25), "a 4,000 notional at 100 is 25 coins");
assert(close(plan.liquidation, 77.5), "the plan carries its own liquidation price");
assert(plan.leverage === 4, "the plan trades at the leverage it was sized at");

// a stop that sits inside the liquidation distance is refused: the venue would
// close the position before the stop the study measured ever fired
const tooTight = perpPlan({
  symbol: "ETH",
  side: "long",
  price: 100,
  atr: 2,
  stopMultiplier: 3.5,
  leverage: 10,
  bankrollUsd: 10000,
  riskPct: 1,
  szDecimals: 2,
});
assert(!tooTight.ok, "a 7% stop at 10x sits inside the 7.5% liquidation distance and is refused");
assert(tooTight.quantity === 0, "a refused plan sizes nothing");
assert(close(tooTight.stop, 93), "the refused plan still reports the stop it would have used");

const shortPlan = perpPlan({
  symbol: "ETH",
  side: "short",
  price: 100,
  atr: 2,
  stopMultiplier: 2,
  leverage: 4,
  bankrollUsd: 10000,
  riskPct: 1,
  szDecimals: 2,
});
assert(shortPlan.ok && close(shortPlan.stop, 104), "a short's stop sits above the entry");
assert(close(shortPlan.stopPct, 4), "a short's stop is 4% away");

const noAtr = perpPlan({ symbol: "ETH", price: 100, leverage: 4, bankrollUsd: 10000, riskPct: 1 });
assert(!noAtr.ok, "no ATR, no stop, no plan");

// 7. a quantity is floored to the venue's own step, never rounded up
assert(perpQuantity(2500, 100, 0) === 25, "a whole-coin market takes 25 coins");
assert(close(perpQuantity(2500, 3, 2), 833.33), "a 2-decimal market floors 833.3333 to 833.33");
assert(perpQuantity(0, 100, 2) === 0 && perpQuantity(100, 0, 2) === 0, "no price or notional, no quantity");

// 8. the paper book's stop trigger, from a bar's own high and low
assert(perpStopHit({ side: "long", stop: 96, low: 95.9, high: 100 }), "a long stops when the low reaches it");
assert(!perpStopHit({ side: "long", stop: 96, low: 96.1, high: 100 }), "a long survives a low above its stop");
assert(perpStopHit({ side: "short", stop: 104, low: 100, high: 104.1 }), "a short stops when the high reaches it");
assert(!perpStopHit({ side: "short", stop: 104, low: 100, high: 103.9 }), "a short survives a high under its stop");
assert(!perpStopHit({ side: "long", stop: 0, low: 1, high: 2 }), "no stop, nothing to hit");

// 9. the venue's numbers as the desk reads them
assert(close(perpFundingApr(0.0000125), 10.95), "0.00125% an hour is 10.95% a year");
assert(close(perpFundingApr(-0.00005), -43.8), "a paid rate is negative — the short is paid to hold it");
assert(close(perpFundingDaily(0.0000125), 0.03), "0.00125% an hour is 0.03% a day");
assert(close(perpBasisPct(101, 100), 1), "a mark 1 above spot is a 1% premium");
assert(close(perpBasisPct(99, 100), -1), "a mark below spot is a discount");
assert(perpBasisPct(0, 100) === 0 && perpBasisPct(100, 0) === 0, "no price, no basis");
assert(perpOiUsd(1000, 50) === 50000, "1,000 coins at 50 is 50,000 of open interest");

// 10. the venue's two arrays as the desk's rows: aligned by index, delisted
// and unpriced coins dropped rather than shown at 0
const meta = {
  universe: [
    { name: "BTC", szDecimals: 5, maxLeverage: 40 },
    { name: "MATIC", szDecimals: 1, maxLeverage: 20, isDelisted: true },
    { name: "ETH", szDecimals: 4, maxLeverage: 25 },
    { name: "DEAD", szDecimals: 2, maxLeverage: 5 },
  ],
};
const ctxs = [
  { markPx: "50000", oraclePx: "49900", funding: "0.0000125", openInterest: "100", prevDayPx: "49000", dayNtlVlm: "1000000" },
  { markPx: "1", oraclePx: "1", funding: "0", openInterest: "1", prevDayPx: "1", dayNtlVlm: "1" },
  { markPx: "3000", oraclePx: "2990", funding: "-0.00005", openInterest: "1000", prevDayPx: "3100", dayNtlVlm: "500000" },
  { markPx: "0", oraclePx: "0", funding: "0", openInterest: "0", prevDayPx: "0", dayNtlVlm: "0" },
];
const rows = perpRows(meta, ctxs);
assert(rows.length === 2, "a delisted coin and a coin with no mark are dropped");
assert(rows[0].symbol === "BTC" && rows[1].symbol === "ETH", "the rows keep the universe's order");
assert(close(rows[0].change24h, 2.04), "BTC's 24h move is read from the previous day's price");
assert(close(rows[0].funding_apr, 10.95), "the row carries its annualised funding");
assert(rows[0].open_interest_usd === 5000000, "the row carries open interest in dollars");
assert(rows[0].max_leverage === 40, "the row carries the coin's own leverage ceiling");
assert(close(rows[1].change24h, -3.23), "a falling coin's move is negative");
assert(close(rows[1].funding_apr, -43.8), "a paid rate reads negative on the row");
assert(perpRows({ universe: [] }, []).length === 0, "an empty universe has no rows");

// 11. a position read from the venue's account: a signed size is the side
const state = {
  marginSummary: { accountValue: "10000.0", totalMarginUsed: "2500.0", withdrawable: "7500.0" },
  assetPositions: [
    { position: { coin: "ETH", szi: "-2.5", entryPx: "3000", liquidationPx: "3200", unrealizedPnl: "125", leverage: { type: "cross", value: 3 }, marginUsed: "2500" } },
    { position: { coin: "BTC", szi: "0", entryPx: "50000", unrealizedPnl: "0", leverage: { value: 5 } } },
    { position: { coin: "SOL", szi: "10", entryPx: "100", liquidationPx: "70", unrealizedPnl: "-20", leverage: { value: 4 }, marginUsed: "250" } },
  ],
};
const positions = perpPositions(state);
assert(positions.length === 2, "a flat position is not a position");
assert(positions[0].symbol === "ETH" && positions[0].side === "short", "a negative size is a short");
assert(close(positions[0].quantity, 2.5), "the size is the unsigned quantity");
assert(close(positions[0].liquidation_price, 3200), "the venue's liquidation price travels with it");
assert(positions[1].side === "long" && close(positions[1].unrealized_usd, -20), "a positive size is a long, its loss kept");

// 12. the perp book's own rules: never the dollar desk's underneath
const view = perpBookView(null);
for (const key of PERP_RULE_KEYS) {
  assert(view[key] !== undefined, `the perp book has its own ${key}`);
}
assert(view.leverage === PERP_RULE_DEFAULTS.leverage, "leverage starts at the perp book's own default");
assert(BOOK_RULE_DEFAULTS.leverage === undefined, "no spot book has a leverage rule to fall back to");
assert(perpBookView({ risk_per_trade_pct: 2 }).risk_per_trade_pct === 2, "a saved perp rule is used as saved");
assert(
  perpBookView({ risk_per_trade_pct: 2 }).score_bar === PERP_RULE_DEFAULTS.score_bar,
  "one saved rule never moves another",
);

// 13. what the book may put to work: its share, capped by its own ceiling
assert(perpSpendLimit(1000, 50, 0) === 500, "50% of 1,000 is 500");
assert(perpSpendLimit(1000, 100, 200) === 200, "a 200 cap holds a 1,000 bankroll at 200");
assert(perpSpendLimit(1000, 10, 500) === 100, "the smaller of the share and the cap wins");
assert(perpSpendLimit(0, 100, 0) === 0, "no bankroll, nothing to deploy");

// 14. funding is a cost the desk books: a long pays a positive rate, a short
// is paid it, and the other way round when the rate is negative
const paid = perpFundingCost({ notionalUsd: 5000, funding: 0.0000125, hours: 24, side: "long" });
assert(close(paid, 1.5), "a 5,000 long pays 1.50 a day at that rate");
assert(close(perpFundingCost({ notionalUsd: 5000, funding: 0.0000125, hours: 24, side: "short" }), -1.5), "the short is paid it");
assert(close(perpFundingCost({ notionalUsd: 5000, funding: -0.00005, hours: 24, side: "long" }), -6), "a negative rate pays the long");
assert(perpFundingCost({ notionalUsd: 0, funding: 0.0000125, hours: 24 }) === 0, "no position, no funding");
assert(PERP_MIN_NOTIONAL > 0 && PERP_MAX_LEVERAGE >= 1, "the venue's floor and the desk's ceiling are set");

// 15. the order path refuses a perp order before either spot rule below it.
// Both of those read a book that is not BTC as the dollar book, so the ordering
// is the rule: with the perp refusal second, a perp sell of BTC is refused with
// the dollar desk's explanation, and a perp alt sell passes the market check and
// goes out to a spot venue as a spot pair.
const orders = Deno.readTextFileSync(new URL("../base44/shared/orders.ts", import.meta.url));
const perpAt = orders.indexOf('String(asked.book || "").toUpperCase() === "PERP"');
const btcAt = orders.indexOf("refusesDollarBtcSell(paramsIn)");
const marketAt = orders.indexOf("canUseMarket(wantBook");
assert(perpAt > 0, "the order path refuses a perp order by name");
assert(btcAt > 0 && marketAt > 0, "both spot rules are still in the order path");
assert(perpAt < btcAt, "the perp refusal comes before the dollar-BTC rule");
assert(perpAt < marketAt, "the perp refusal comes before the market check");
assert(orders.includes("isPerpBook(asked.funded_from)"), "a perp row is refused by its own book");

// 16. the short side is its own setup, not the long rule mirrored. What earned
// on the venue's tape was a breakdown confirmed by volume — 1.5x its 20-bar
// average — cut at 10 bars, and every lever here is the study's own finding.
assert(
  perpShortFires({ close: 95, low20: 100, ema50: 90, ema200: 100, volume: 1500, avgVolume: 800 }),
  "a breakdown on 1.5x volume fires short",
);
assert(
  !perpShortFires({ close: 95, low20: 100, ema50: 90, ema200: 100, volume: 900, avgVolume: 800 }),
  "the same breakdown without the volume does not fire",
);
assert(
  !perpShortFires({ close: 95, low20: 100, ema50: 110, ema200: 100, volume: 1500, avgVolume: 800 }),
  "a breakdown in an uptrend does not fire",
);
assert(
  !perpShortFires({ close: 101, low20: 100, ema50: 90, ema200: 100, volume: 1500, avgVolume: 800 }),
  "a close inside the range does not fire",
);
assert(
  !perpShortFires({ close: 95, low20: 100, ema50: 90, ema200: 100, volume: 1500, avgVolume: 0 }),
  "no volume history, no signal",
);
const shortPlan = perpShortPlan({
  symbol: "ETH",
  price: 100,
  atr: 2,
  leverage: 4,
  bankrollUsd: 10000,
  riskPct: 1,
  szDecimals: 2,
});
assert(shortPlan.ok, "a short clear of liquidation is a plan");
assert(close(shortPlan.stop, 104), "a short's stop sits 2xATR above the entry");
assert(close(shortPlan.liquidation, 122.5), "a 4x short liquidates above the entry");
assert(close(shortPlan.quantity, 25), "a short is sized by the same risk maths as a long");
assert(PERP_SHORT_HORIZON_BARS === 10 && PERP_SHORT_STOP_ATR === 2, "the short side's own exit is 10 bars at 2xATR");

// 17. the downtrend regime, mirrored from the uptrend tools. The measurement is
// why the gate is the transition and not the state: shorting every bar under the
// SMA200 earned less than shorting anywhere, while the ten bars after the cross
// earned far more on the same setups.
assert(
  perpDownRegime({ close: 90, sma200: 100, barsSinceUnder200: 3 }) === "entering",
  "a coin three bars under its SMA200 has just entered the downtrend",
);
assert(
  perpDownRegime({ close: 90, sma200: 100, barsSinceUnder200: 25 }) === "under",
  "a coin twenty-five bars under its SMA200 is in it, not entering",
);
assert(
  perpDownRegime({ close: 110, sma200: 100, barsSinceUnder200: 0 }) === "none",
  "a coin above its SMA200 is not in the downtrend",
);
assert(
  perpDownRegime({ close: 90, sma200: 0, barsSinceUnder200: 1 }) === "none",
  "no SMA200, no regime read",
);
assert(
  perpShortGate({ close: 90, sma200: 100, barsSinceUnder200: 2, btcUnder: true }).ok,
  "entering the downtrend with BTC under its own SMA200 is a short gate that opens",
);
assert(
  !perpShortGate({ close: 90, sma200: 100, barsSinceUnder200: 2, btcUnder: false }).ok,
  "the same entry is refused while BTC is above its SMA200",
);
assert(
  !perpShortGate({ close: 90, sma200: 100, barsSinceUnder200: 30, btcUnder: true }).ok,
  "being under the SMA200 is not an entry: only the transition is",
);

// 18. the combined engine: the regime gate, then a setup, then the plan. Each
// part refused on its own must refuse the whole, and a bar that fails all three
// must open nothing — this is the switch that goes on the perp book's rules.
const engineInput = {
  // just broke under its daily SMA200, with BTC under its own
  close: 90,
  sma200: 100,
  barsSinceUnder200: 3,
  btcUnder: true,
  // the volume-confirmed breakdown
  low20: 95,
  ema50: 88,
  ema200: 100,
  volume: 1500,
  avgVolume: 800,
  // the plan
  price: 90,
  atr: 2,
  leverage: 4,
  bankrollUsd: 10000,
  riskPct: 1,
  szDecimals: 2,
  maxLeverage: 20,
};
const fired = perpShortEngine(engineInput);
assert(fired.ok, "a regime entry with a volume-confirmed breakdown is a short");
assert(fired.setup === "vol_break", "the volume-confirmed breakdown names the setup");
assert(fired.horizonBars === 30, "the engine holds 30 bars, the horizon that won every set");
assert(close(fired.stop, 94), "the stop sits 2xATR above the entry");

const noRegime = perpShortEngine({ ...engineInput, close: 110 });
assert(!noRegime.ok && noRegime.reason.includes("SMA200"), "above the SMA200 nothing opens, whatever fires");
const staleRegime = perpShortEngine({ ...engineInput, barsSinceUnder200: 40 });
assert(!staleRegime.ok, "being under the SMA200 is not enough: the engine needs the transition");
const noBtc = perpShortEngine({ ...engineInput, btcUnder: false });
assert(!noBtc.ok && noBtc.reason.includes("BTC"), "with BTC above its own SMA200 nothing opens");
const noSetup = perpShortEngine({
  ...engineInput,
  volume: 100,
  low20: 80,
  high5: 0,
  sma50: 0,
  sma60: 0,
  rsi: 60,
});
assert(!noSetup.ok && noSetup.setup === null, "no setup on the bar, no short");

// the Scanz helpers on their own, since the engine may take them
assert(
  perpRejectionAt50({ close: 94, high5: 100, sma50: 100 }),
  "a rejection at the 50-day: the high reached it and the close fell 6% under both",
);
assert(!perpRejectionAt50({ close: 99, high5: 100, sma50: 100 }), "a close just under the 50-day is not a rejection");
assert(
  perpDeathCross({ sma50: 90, sma60: 110, sma200: 100, rsi: 45 }),
  "a death cross with RSI under 50 fires",
);
assert(!perpDeathCross({ sma50: 90, sma60: 95, sma200: 100, rsi: 45 }), "without the 60-day still above the 200-day it is not one");

console.log("all perp self-tests passed");
