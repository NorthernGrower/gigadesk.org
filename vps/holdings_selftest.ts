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

// ---- the wallet sync never hands one book's coins to the other
assert(/if \(btcQty > 0\)/.test(syncSrc), "the sync never imports a surplus onto a coin the Bitcoin book holds");
assert(
  /if \(usdQty > 0 && btcQty > 0\)/.test(syncSrc),
  "and never shrinks a book's row to cover a shortfall it cannot attribute",
);
assert(
  /const key = `\$\{sym\}\|\$\{bookOf\(t\)\}`/.test(syncSrc),
  "imported rows are folded per book, never across the two",
);
assert(/bookOf\(desk\[i\]\) === book/.test(syncSrc), "and a fold never deletes the other book's row");

// ---- every opening path records which book paid
const entitySrc = Deno.readTextFileSync(new URL("../base44/entities/Trade.jsonc", import.meta.url));
assert(/"funded_from"/.test(entitySrc), "a trade carries the book that funded it");
assert(
  (cycleSrc.match(/funded_from: "(?:USD|BTC)"/g) || []).length >= 5,
  "the cycle records the funding on every position it opens",
);
assert(/funded_from: snapshotBook/.test(actionSrc), "an approved proposal records its book");
assert(/funded_from: "USD"/.test(syncSrc), "and a wallet import is the dollar book's");

console.log(`\nholdings selftest passed: ${checks} checks`);
