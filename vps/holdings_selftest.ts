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
  sellAllowance,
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

// ---- what one trade may sell
assert(sellAllowance({ own: 5, bookQty: 5, held: 10 }) === 5, "a trade sells all of its own when the wallet holds it");
assert(sellAllowance({ own: 5, bookQty: 5, held: 3 }) === 3, "and only what the wallet actually holds when it is short");
assert(sellAllowance({ own: 5, bookQty: 10, held: 10 }) === 5, "half of a two-trade claim sells half of the pool");
assert(sellAllowance({ own: 5, bookQty: 10, held: 6 }) === 3, "a short pool hands each trade its own share");
assert(sellAllowance({ own: 5, bookQty: 6, held: 30 }) === 5, "a plump wallet never lets a trade sell more than it bought");
assert(sellAllowance({ own: 0, bookQty: 5, held: 10 }) === 0, "a trade with no quantity sells nothing");
assert(sellAllowance({ own: 5, bookQty: 5, held: 0 }) === 0, "a wallet holding none sells nothing");
assert(sellAllowance({ own: 5, bookQty: 5 }) === 0, "an unread wallet sells nothing");
assert(sellAllowance({}) === 0, "no arguments, no sale");

// ---- the case this rule exists for: one coin open in both books
const usdTrade = { symbol: "SOL", mode: "real", status: "open", quote_asset: "USD", quantity: 5 };
const btcTrade = { symbol: "SOL", mode: "real", status: "open", quote_asset: "BTC", quantity: 5 };
const both = [usdTrade, btcTrade];
const usdClaim = bookQuantity(both, { desk: "live", book: "USD", symbol: "SOL" });
const btcClaim = bookQuantity(both, { desk: "live", book: "BTC", symbol: "SOL" });
const usdSell = sellAllowance({ own: ownedQuantity(usdTrade), bookQty: usdClaim, otherQty: btcClaim, held: 10 });
const btcSell = sellAllowance({ own: ownedQuantity(btcTrade), bookQty: btcClaim, otherQty: usdClaim, held: 10 });
assert(usdSell === 5 && btcSell === 5, "each book sells its own five and no more of the ten held");
assert(usdSell + btcSell === 10, "together they take the wallet, never more than it holds");
assert(usdSell <= ownedQuantity(usdTrade) && btcSell <= ownedQuantity(btcTrade), "and neither ever exceeds what it bought");

// the wallet holds 3 across two books claiming 5 each: half each, not the whole
// claim, so the first close cannot empty the pool the other book's coins are in
assert(
  sellAllowance({ own: 5, bookQty: 5, otherQty: 5, held: 3 }) === 1.5,
  "a short shared pool is split between the books",
);

// a row that overstates its own quantity cannot take the other book's coins:
// both rows claim the whole wallet, so each may take half of it and no more
const inflated = sellAllowance({ own: 10, bookQty: 10, otherQty: 10, held: 10 });
assert(inflated === 5, "an overstated claim sells half the pool, never all of it");

// ---- the sale can never exceed what the trade bought, whatever is asked for
for (const held of [0.5, 3, 5, 10, 1000]) {
  for (const bookQty of [5, 10, 40]) {
    for (const otherQty of [0, 5, 40]) {
      const allowance = sellAllowance({ own: 5, bookQty, otherQty, held });
      assert(
        allowance <= 5 + 1e-9,
        `held ${held}, claim ${bookQty}, other ${otherQty}: the sale stays inside what the trade bought`,
      );
      assert(allowance <= held + 1e-9, `held ${held}, claim ${bookQty}, other ${otherQty}: and inside the wallet`);
    }
  }
}

// ---- every real sell names its own coins, and the order path holds it to them.
// Read from the source, so dropping one breaks the suite instead of the account.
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
  assert(/owned: ownedQuantity\(/.test(src), `${name} sell only what the position bought`);
  assert(/bookQty: bookQuantity\(/.test(src), `${name} hold the sale to its own book's claim`);
  assert(/otherQty: bookQuantity\(/.test(src), `${name} leave the other book's claim on the coin alone`);
  assert(/book: (?:posBook|closeBook|legBook|quote)\b/.test(src), `${name} say which book is selling`);
}
assert(
  /sellAllowance\(\{ own: want, bookQty: params\.bookQty, otherQty: params\.otherQty, held: total \}\)/.test(ordersSrc),
  "the order path works the allowance out from the trade's own quantity",
);
assert(
  /Math\.min\(want, allowance, total \* 0\.995\)/.test(ordersSrc),
  "and caps every sale at it, not at the account's total",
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
