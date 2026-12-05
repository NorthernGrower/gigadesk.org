// Self-test for whose coins a sale may take. The dollar book and the Bitcoin
// book can hold the same coin at once over one wallet, so a close must sell only
// what its own trade bought — and when the wallet holds less than the books
// claim, each trade gets its own share of what is there instead of the first
// close taking coins another trade bought.
//   deno run --allow-read vps/holdings_selftest.ts
// Pure functions, synthetic inputs, non-zero exit on the first failed assertion.

import {
  bookOf,
  fundingBook,
  ownedQuantity,
  bookQuantity,
  oppositeBook,
  assetOf,
  settlementQuote,
  walletUnits,
  explicitBook,
  canUseMarket,
  canReleaseLot,
} from "../base44/shared/holdings.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-8;

// ---- which book a trade belongs to
assert(fundingBook("BTC") === "BTC", "a bitcoin-quoted market is the Bitcoin book's");
assert(fundingBook("USD") === "USD", "a dollar market is the dollar book's");
assert(fundingBook(undefined) === "USD", "no quote is the dollar book, as every old row was");
assert(bookOf({ quote_asset: "BTC" }) === "BTC", "a BTC-quoted row without funding reads as the Bitcoin book");
assert(bookOf({ quote_asset: "USD" }) === "USD", "a dollar row reads as the dollar book");
assert(
  bookOf({ quote_asset: "BTC", funded_from: "USD" }) === "BTC",
  "a BTC-quoted row is the Bitcoin book's, whatever a stale funding record says",
);
assert(bookOf({ quote_asset: "USD", funded_from: "BTC" }) === "USD", "and a dollar-quoted row is the dollar book's");
assert(bookOf({ funded_from: "btc" }) === "USD", "a row with no BTC quote stays the dollar book's");
assert(bookOf(null) === "USD", "no trade is no book");
assert(oppositeBook("BTC") === "USD", "the other book to the Bitcoin book is the dollar book");
assert(oppositeBook("USD") === "BTC", "and the other way round");

// ---- the quantity a trade bought is its own ceiling
assert(ownedQuantity({ quantity: 5 }) === 5, "a trade owns the quantity it bought");
assert(near(ownedQuantity({ quantity: 1.234567891 }), 1.23456789), "and it is kept to eight places");
assert(ownedQuantity({}) === 0, "a row with no quantity owns nothing");
assert(ownedQuantity({ quantity: -3 }) === 0, "and a corrupt negative owns nothing either");

// ---- how much of one coin one book holds
const rows = [
  { symbol: "SOL", mode: "real", status: "open", quote_asset: "USD", quantity: 5 },
  { symbol: "SOL", mode: "real", status: "open", quote_asset: "BTC", quantity: 3 },
  { symbol: "SOL", mode: "paper", status: "open", quote_asset: "USD", quantity: 4 },
  { symbol: "sol", mode: "real", status: "open", quote_asset: "USD", quantity: 2 },
  { symbol: "SOL", mode: "real", status: "closed", quote_asset: "USD", quantity: 9 },
  { symbol: "ETH", mode: "real", status: "open", quote_asset: "USD", quantity: 1 },
];
assert(
  bookQuantity(rows, { desk: "live", book: "USD", symbol: "SOL" }) === 7,
  "the dollar book's live SOL is its own open rows and nothing else",
);
assert(
  bookQuantity(rows, { desk: "live", book: "BTC", symbol: "SOL" }) === 3,
  "the Bitcoin book's SOL is counted apart from the dollar book's",
);
assert(
  bookQuantity(rows, { desk: "paper", book: "USD", symbol: "SOL" }) === 4,
  "a paper position is never counted on the live book",
);
assert(
  bookQuantity(rows, { desk: "live", book: "USD", symbol: "sol" }) === 7,
  "the symbol is read in any case",
);
assert(bookQuantity(rows, { desk: "live", book: "USD", symbol: "DOGE" }) === 0, "a coin no book holds is zero");
assert(bookQuantity([], { desk: "live", book: "USD", symbol: "SOL" }) === 0, "nothing open is nothing held");
assert(bookQuantity(rows, { desk: "live", book: "USD", symbol: "" }) === 0, "no symbol is no holding");

// ---- what one trade may sell is simply what it bought: no split, no sharing
// out, and no claim from the other book changes it
const usdTrade = { symbol: "SOL", mode: "real", status: "open", quote_asset: "USD", quantity: 5 };
const btcTrade = { symbol: "SOL", mode: "real", status: "open", quote_asset: "BTC", quantity: 5 };
const both = [usdTrade, btcTrade];
const usdClaim = bookQuantity(both, { desk: "live", book: "USD", symbol: "SOL" });
const btcClaim = bookQuantity(both, { desk: "live", book: "BTC", symbol: "SOL" });
assert(usdClaim === 5 && btcClaim === 5, "each book holds the five its own trade bought");
assert(
  ownedQuantity(usdTrade) === 5 && ownedQuantity(btcTrade) === 5,
  "and each trade sells the five it bought, whichever book it is in",
);



// ---- every real sell sends the quantity the position bought, and the order
// path holds it to that. Read from the source, so dropping it breaks the suite
// instead of the account.
const cycleSrc = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
const actionSrc = Deno.readTextFileSync(new URL("../base44/functions/tradeAction/entry.ts", import.meta.url));
const guardSrc = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
const ordersSrc = Deno.readTextFileSync(new URL("../base44/shared/orders.ts", import.meta.url));
const syncSrc = Deno.readTextFileSync(new URL("../base44/shared/reconcile.ts", import.meta.url));
for (const [name, src] of [
  ["the cycle", cycleSrc],
  ["the close buttons", actionSrc],
  ["the scheduled guard", guardSrc],
] as [string, string][]) {
  assert(/quantity: (?:ownedQuantity\(|Number\(openTrade\.quantity\)|Number\(trade\.quantity\)|halfQty)/.test(src), `${name} sells the quantity the position bought`);
  assert(/book: (?:posBook|closeBook|legBook|quote)\b/.test(src), `${name} say which book is selling`);
}
assert(
  /const want = Number\(params\.quantity\) \|\| 0/.test(ordersSrc),
  "the order path sells the quantity the position recorded",
);
assert(
  /const want = Number\(params\.quantity\) \|\| 0/.test(ordersSrc),
  "a close sells the quantity the trade bought",
);
assert(
  !/total \* 0\.995/.test(ordersSrc) && !/readAccount\(/.test(ordersSrc),
  "and never the exchange wallet's holding: what another book holds there is not this close's",
);
assert(
  /if \(refusesDollarBtcSell\(paramsIn\)\)/.test(ordersSrc),
  "the dollar book still cannot sell bitcoin at the order path",
);

// ---- the wallet sync never hands one book's coins to the other, and never
// creates a tradable lot: a shared wallet balance proves units, not ownership
assert(!/Trade\.create\(/.test(syncSrc), "the sync never creates a position from a wallet balance");
assert(!/status: "closed"/.test(syncSrc), "the sync never closes a position");
assert(!/status: "open"/.test(syncSrc), "and never opens one");
assert(!/funded_from:/.test(syncSrc), "and never books one into a book");
assert(/discrepancies/.test(syncSrc), "it reports the difference for the desk to review instead");

// ---- a market belongs to exactly one book, and neither book trades the other's
assert(canUseMarket("USD", "SOL", "USD") === true, "the dollar book trades a dollar market");
assert(canUseMarket("BTC", "SOL", "BTC") === true, "the Bitcoin book trades a BTC-quoted market");
assert(canUseMarket("USD", "SOL", "BTC") === false, "the dollar book never trades a BTC-quoted market");
assert(canUseMarket("BTC", "SOL", "USD") === false, "the Bitcoin book never trades a dollar market");
assert(canUseMarket("USD", "BTC", "USD") === false, "bitcoin itself is funding, never a trade");
assert(canUseMarket("BTC", "USDT", "USDT") === false, "nor is a stablecoin");
assert(canUseMarket("USD", "", "USD") === false, "and a row with no coin is no market");
assert(
  /if \(!canUseMarket\(wantBook, paramsIn && paramsIn\.symbol, wantQuote\)\)/.test(ordersSrc),
  "the order path refuses a market the book does not own",
);

// ---- how much of one coin the wallet holds, and what a lot may release
const wallet = [
  { asset: "SOL", spot: 4 },
  { asset: "SOL", total: 7 },
  { asset: "XBT", total: 0.25 },
  { asset: "BTC", total: 0.001 },
  { asset: "USD", total: 500 },
];
assert(walletUnits(wallet, "SOL") === 11, "the wallet's units of a coin are its own rows only");
assert(walletUnits(wallet, "BTC") === 0.251, "and bitcoin is read whatever its spelling");
assert(walletUnits(wallet, "USD") === 500, "while cash is not a coin holding");
assert(canReleaseLot(10, 0, 10, 10) === true, "a lot may release what it bought");
assert(canReleaseLot(10, 10, 10, 5) === false, "but never more than the wallet still frees");
assert(canReleaseLot(10, 8, 4, 4) === false, "and never beyond what the lot itself bought");

// ---- every opening path records which book paid
const entitySrc = Deno.readTextFileSync(new URL("../base44/entities/Trade.jsonc", import.meta.url));
assert(/"funded_from"/.test(entitySrc), "a trade carries the book that funded it");
assert(
  (cycleSrc.match(/funded_from: "(?:USD|BTC)"/g) || []).length >= 5,
  "the cycle records the funding on every position it opens",
);
assert(/funded_from: snapshotBook/.test(actionSrc), "an approved proposal records its book");

console.log(`\nholdings selftest passed: ${checks} checks`);
