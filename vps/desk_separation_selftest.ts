// Self-test for the wall between the two books: the dollar desk must never spend
// the Bitcoin book's positions, and never bitcoin itself.
//   deno run --allow-read vps/desk_separation_selftest.ts
// The funding and order rules are pure, so they are called here directly; the
// cycle's own money figures are checked at the source, because they are built
// inside one long function. Non-zero exit on the first failed assertion.

import { pickBtcBalance, pickFundingQuote } from "../base44/shared/exchanges.ts";
import { canUseMarket, bookOf, ownedQuantity } from "../base44/shared/holdings.ts";
import { refusesDollarBtcSell } from "../base44/shared/quotes.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const read = (p: string) => Deno.readTextFileSync(new URL(p, import.meta.url));
const cycleSrc = read("../base44/functions/runBot/entry.ts");
const guardSrc = read("../base44/functions/deskGuard/entry.ts");
const actionSrc = read("../base44/functions/tradeAction/entry.ts");
const buySrc = read("../base44/functions/manualBuy/entry.ts");

// ---- 1. the only money the dollar desk can spend is a stablecoin balance.
// An account funded in bitcoin alone gives the dollar desk nothing at all, and a
// mixed account gives it the stablecoin — never the bitcoin.
const btcOnly = [{ asset: "BTC", spot: 0.5, total: 0.5 }];
const mixed = [{ asset: "BTC", spot: 0.5, total: 0.5 }, { asset: "USDT", spot: 250, total: 250 }];
const dollars = [{ asset: "USD", spot: 1000, total: 1000 }];
assert(pickFundingQuote(btcOnly, "kraken") === null, "an account holding only bitcoin funds no dollar entry");
assert(pickFundingQuote(mixed, "kraken")?.asset === "USDT", "a mixed account funds from the stablecoin, not the bitcoin");
assert(pickFundingQuote(dollars, "kraken")?.asset === "USD", "a dollar balance funds the dollar desk");
assert(pickFundingQuote([], "kraken") === null, "an empty account funds nothing");
assert(pickBtcBalance(btcOnly) === 0.5, "the bitcoin is read as the Bitcoin book's own balance");
assert(pickBtcBalance(mixed) === 0.5, "and is never converted into dollars the other book could hold");

// ---- 2. a book may only trade a market that settles in its own currency, and
// bitcoin itself is funding, never a market
assert(canUseMarket("USD", "SOL", "BTC") === false, "the dollar desk never trades a BTC-quoted market");
assert(canUseMarket("USD", "BTC", "USD") === false, "the dollar desk never buys bitcoin");
assert(canUseMarket("USD", "SOL", "USD") === true, "it trades its own dollar market");
assert(canUseMarket("BTC", "SOL", "BTC") === true, "the Bitcoin book trades its own market");
assert(canUseMarket("BTC", "SOL", "USD") === false, "and never a dollar one");

// ---- 3. and the sale side of the same wall
assert(refusesDollarBtcSell({ symbol: "BTC", side: "sell", quote: "USD" }) === true, "the dollar desk never sells bitcoin");
assert(refusesDollarBtcSell({ symbol: "SOL", side: "sell", quote: "BTC" }) === true, "nor a BTC-quoted position");
assert(refusesDollarBtcSell({ symbol: "SOL", side: "sell", quote: "USD", book: "BTC" }) === true, "nor one it does not own");
assert(refusesDollarBtcSell({ symbol: "SOL", side: "sell", quote: "USD" }) === false, "its own dollar position closes");

// ---- 4. one position per coin per book: a sale takes only what its own book
// bought, and a BTC-quoted position is the Bitcoin book's whatever a stale row says
assert(bookOf({ quote_asset: "BTC", funded_from: "USD" }) === "BTC", "a BTC-quoted position belongs to the Bitcoin book");
assert(bookOf({ quote_asset: "USD" }) === "USD", "a dollar position to the dollar book");
assert(ownedQuantity({ quantity: 3 }) === 3, "a close may sell exactly what the trade bought");
assert(ownedQuantity({ quantity: -5 }) === 0, "a corrupt quantity sells nothing");

// ---- 5. every close names the book that owns the position, so no close can be
// taken as the dollar book's by default: the cycle, the five-minute guard and
// the manual action each pass the position's own book
assert(/book: posBook/.test(cycleSrc), "the bot cycle closes in the position's own book");
assert(/book: quote/.test(guardSrc), "the desk guard closes in the position's own book");
assert(/book: closeBook/.test(actionSrc), "the manual action closes in the position's own book");
assert(/book: "BTC"/.test(actionSrc), "and the bitcoin sale is the Bitcoin book's own");

// ---- 6. the dollar desk's spent money is its own cash, never the account
// total: the scan's funding read, the live budget and the paper bankroll
assert(
  /const funding = connRow \? pickFundingQuote\(connRow\.balances/.test(cycleSrc),
  "the live desk funds from the stablecoin balance",
);
assert(/const spendableQuote = funding \? funding\.amount : 0/.test(cycleSrc), "and sizes from that balance alone");
assert(
  /const paperDeployedNow = openTrades[\s\S]{0,240}?quoteOf\(t\.quote_asset\) === "USD"/.test(cycleSrc),
  "the paper bankroll counts only its own dollar positions",
);
assert(/const paperEquityBankroll = Math\.max\(paperStart, cash \+ paperDeployedNow\)/.test(cycleSrc),
  "and is built from that cash plus those positions");
assert(
  /const liveExposure =[\s\S]{0,200}?quoteOf\(p\.quote_asset\) === "USD"/.test(cycleSrc),
  "the live deployed figure counts only dollar positions",
);
assert(/balance: quoteLeft, budget: liveBudget/.test(cycleSrc), "the live sizing spends its own cash and budget");

// ---- 7. the paper cash is anchored per book: the dollar total is the booked
// total minus the Bitcoin book's, never the two added together
assert(
  /const realizedTotal = .*btcRealizedAgg/.test(cycleSrc) &&
    /const deployedTotal = .*btcDeployedAgg/.test(cycleSrc),
  "the dollar book's booked and deployed totals have the Bitcoin book taken out",
);
assert(
  /posBook === "BTC"\)\s*\n\s*btcCash \+=/.test(cycleSrc),
  "a close pays back the book that opened the trade",
);

// ---- 8. the dollar desk's day goal is a percent of its own dollars: the
// account total prices every holding, bitcoin included, so it is never the base
const goalStart = cycleSrc.indexOf("const liveGoalBase =");
assert(goalStart > 0, "the live desk still sets a goal base");
const goalStmt = cycleSrc.slice(goalStart, cycleSrc.indexOf(";", goalStart) + 1);
assert(goalStmt.includes("liveCashUsd"), "the goal falls back to the dollar desk's own cash");
assert(!goalStmt.includes("exchangeBalance"), "never to the account total, which prices the bitcoin");
assert(!goalStmt.includes("balance_usd"), "and never to the stored total either");

// ---- 9. no order path can buy bitcoin with dollars: the scanned board leaves
// bitcoin out, and the market rule above refuses it even though the margin
// engine's universe lists the symbol
assert(/toUpperCase\(\) !== "BTC"/.test(cycleSrc), "the scanned board leaves bitcoin out of the dollar desk");

// ---- 10. the manual buy settles in dollars, in the dollar book
assert(/book: "USD"/.test(buySrc), "a manual ticket funds the dollar book");
assert(!/book: "BTC"/.test(buySrc), "and never the Bitcoin book");

// ---- 11. every order names the book that places it. The order path defaults a
// missing book to the dollar book, so a Bitcoin-book order that named none was
// read as the dollar book's and refused as a dollar trade on a BTC market: the
// live Bitcoin book could not open a position or add to one at all.
for (const [name, src] of [
  ["the bot cycle", cycleSrc],
  ["the manual action", actionSrc],
  ["the desk guard", guardSrc],
  ["the manual buy", buySrc],
] as [string, string][]) {
  const calls = src.match(/placeMarketOrder\([\s\S]*?\}\)[,;]/g) || [];
  assert(calls.length > 0, `${name} places orders`);
  const missing = calls.filter((call) => !/book:/.test(call));
  assert(
    missing.length === 0,
    `every order ${name} places names its book (${calls.length} call sites)`,
  );
}
assert(/book: "BTC"/.test(cycleSrc), "the live Bitcoin entry and add are the Bitcoin book's");

console.log("all desk-separation assertions passed");
