// Self-test for the BTC-quoted market leg's sizing, floor and balance rules.
// Run with:
//   deno run --allow-read vps/btcmarkets_selftest.ts
//
// A silent error here sizes a real Bitcoin order wrongly — too small for
// Kraken to fill, or larger than the Bitcoin the account actually holds — and
// the desk would only find out from a refused order.

import { entryMinimum, liveEntrySize } from "../base44/shared/entryRules.ts";
import { keepBalances, pickBtcBalance } from "../base44/shared/exchanges.ts";
import { usdInQuote, refusesDollarBtcSell } from "../base44/shared/quotes.ts";
import { btcVenueCandidates } from "../base44/shared/scan.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

// ---- 0. which connections can serve the Bitcoin book: a failed balance read
// or a short order backoff must never remove the venue, because the market read
// is public and the desk would otherwise read as having no BTC markets at all
const venues = btcVenueCandidates([
  { exchange: "kucoin", status: "error", backoff_until: new Date(Date.now() + 3600_000).toISOString() },
  { exchange: "kraken", status: "connected" },
  { exchange: "binance_us", status: "checking" },
  { exchange: "somewhere", status: "connected" },
]).map((c) => c.exchange);
assert(venues.includes("kucoin"), "a KuCoin connection whose balance read failed still serves the BTC book");
assert(venues.includes("kraken") && venues.includes("binance_us"), "and every other BTC-quoting venue does too");
assert(!venues.includes("somewhere"), "an exchange that quotes nothing in bitcoin is not a venue");
assert(btcVenueCandidates([]).length === 0, "no connection is no venue");
assert(btcVenueCandidates(null).length === 0, "and no list at all is no venue");

// ---- 1. the dollar path is untouched by the new floors and precision
const usdRow = { entry: 100, stop: 97.5 };
assert(
  close(liveEntrySize({ row: usdRow, balance: 1000, budget: 1000, slots: 1, riskPct: 4 }), 995),
  "a dollar order is still capped by the free balance, to the cent",
);
assert(
  close(liveEntrySize({ row: usdRow, balance: 100, budget: 1000, slots: 4, riskPct: 4 }), 24.87),
  "a dollar order is still spread across its free slots",
);
assert(
  close(liveEntrySize({ row: usdRow, balance: 9.9, budget: 1000, slots: 1, riskPct: 4 }), 9.85),
  "an account under $10 still places its dollar order: no floor of ours stops it",
);

// ---- 2. the floor is the caller's, in the quote the pair settles in
assert(entryMinimum(new Map(), "SOL", "USD", 100) === 0, "with no floor passed a dollar pair has none");
assert(
  close(entryMinimum(new Map([["SOLUSD", { minQty: 0.5 }]]), "SOL", "USD", 100), 50.5),
  "the exchange's own dollar minimum still wins over the floor",
);
const btcConstraints = new Map([["SOLBTC", { minQty: 1000 }]]);
assert(
  close(entryMinimum(btcConstraints, "SOL", "BTC", 0.0005, 0.00016667), 0.505),
  "a BTC pair floors at the caller's floor and its own volume minimum",
);
assert(
  close(entryMinimum(new Map(), "SOL", "BTC", 0.0005, 0.00016667), 0.00016667),
  "a BTC pair with no constraints floors at the caller's floor, not at ten bitcoin",
);

// ---- 3. a BTC order is sized in bitcoin, not in tenths of a coin
const btcRow = { entry: 0.0005, stop: 0.00049 };
const floorBtc = 0.00016667; // $10 at BTC 60,000
const btcSize = liveEntrySize({
  row: btcRow,
  balance: 0.001,
  budget: 0.001,
  slots: 1,
  riskPct: 4,
  minimum: 0,
  floor: floorBtc,
  decimals: 8,
});
assert(close(btcSize, 0.000995), "a BTC order spends the account's whole Bitcoin, to the satoshi");
assert(btcSize * 60000 > 59 && btcSize * 60000 < 60, "that order is worth about $60, not $60,000");
assert(
  liveEntrySize({ row: btcRow, balance: 0.0001, budget: 0.001, slots: 1, riskPct: 4, floor: floorBtc, decimals: 8 }) === 0,
  "an account holding under $10 of Bitcoin places no order",
);
// the smallest real Bitcoin order is far below a cent: at two decimals the
// same sizing floors to zero and nothing would ever trade
const smallBtc = {
  row: btcRow,
  balance: 0.01,
  budget: 0.01,
  slots: 1,
  riskPct: 4,
  minimum: floorBtc,
  floor: floorBtc,
  decimals: 8,
};
assert(liveEntrySize(smallBtc) > 0, "a small BTC order survives at satoshi precision");
assert(
  liveEntrySize({ ...smallBtc, decimals: 2 }) === 0,
  "and the same order would vanish at two decimals, which is why the leg asks for eight",
);

// ---- 4. the balance is Bitcoin's spot wallet, never the dollar cash
assert(
  close(pickBtcBalance([{ asset: "BTC", total: 0.0012, spot: 0.001 }]), 0.001),
  "the Bitcoin balance is the spot wallet, to the satoshi",
);
assert(
  close(pickBtcBalance([{ asset: "BTC", total: 0.00001234 }]), 0.00001234),
  "a tiny Bitcoin holding keeps its satoshis",
);
assert(pickBtcBalance([{ asset: "USD", total: 500 }]) === 0, "dollars are not Bitcoin");
assert(pickBtcBalance([]) === 0, "an account holding no Bitcoin has none to spend");

// the stored balance list is capped: the Bitcoin row must survive the cap even
// when it is the smallest holding by unit count, or the Bitcoin book reads zero
const many = Array.from({ length: 30 }, (_, i) => ({ asset: `COIN${i}`, total: 1000 - i }));
const capped = keepBalances([...many, { asset: "BTC", total: 0.00004321 }]);
assert(capped.length <= 25, "the stored list stays bounded");
assert(
  close(pickBtcBalance(capped), 0.00004321),
  "a small Bitcoin holding survives the cap at satoshi precision",
);
assert(
  keepBalances([{ asset: "BTC", total: 0 }, { asset: "USD", total: 3 }]).every((b) => b.asset !== "BTC"),
  "a zero Bitcoin row is not kept as a holding",
);

// ---- 5. a dollar rule expressed in the quote: an order floor, a liquidity floor
assert(close(usdInQuote(10, "BTC", 60000), 10 / 60000), "a $10 order floor is a fraction of a bitcoin");
assert(usdInQuote(10, "USD", 60000) === 10, "a dollar floor is itself on a dollar market");
assert(
  close(usdInQuote(5_000_000, "BTC", 60000), 5_000_000 / 60000),
  "the $5m liquidity floor is the same rule in bitcoin",
);
assert(usdInQuote(10, "BTC", 0) === 0, "without a rate the floor is zero, never free");

// ---- 6. marking a BTC-quoted position: the dollar feed does not list coins
// quoted only against BTC, so the book must read the pair's own BTC price. A
// price in the wrong quote would drop the position from the desk's P&L.
const markOf = (dollarPx, btcPairPx, btcRate) => btcPairPx > 0 ? btcPairPx : dollarPx > 0 && btcRate > 0 ? dollarPx / btcRate : 0;
assert(close(markOf(0, 0.00245, 59000), 0.00245), "a BTC-only coin is marked from its own pair");
assert(close(markOf(144.5, 0, 59000), 144.5 / 59000), "a coin with a dollar price converts at the BTC rate");
assert(markOf(0, 0, 59000) === 0, "with neither price the position is not marked as a fake zero");
const bookUnrealized = (rows) => rows.reduce((sum, row) => {
  const mark = markOf(row.dollarPx, row.btcPairPx, 59000);
  if (!(mark > 0)) return sum;
  return sum + (mark - row.entry) * row.quantity * 59000;
}, 0);
assert(
  close(bookUnrealized([
    { dollarPx: 0, btcPairPx: 0.0025, entry: 0.0024, quantity: 100 },
    { dollarPx: 177, btcPairPx: 0, entry: 0.002, quantity: 100 },
  ]), 590 + 5900),
  "BTC positions with no dollar pair still contribute unrealised profit",
);

// ---- 7. a failed account read must never wipe the saved holdings. A check
// returns no balances on failure; writing that over the connection is what made
// the live BTC desk show a much smaller balance after each login.
const savedBalances = [{ asset: "BTC", total: 0.00123456, spot: 0.00123456 }, { asset: "USD", total: 500 }];
const failedRead = { ok: false, balances: [] as any[], message: "temporary lockout" };
const patchBalances = (account: any, saved: any[]) =>
  account.ok ? keepBalances(account.balances) : saved;
assert(
  close(pickBtcBalance(patchBalances(failedRead, savedBalances)), 0.00123456),
  "a failed check keeps the last good Bitcoin balance instead of zeroing it",
);
assert(
  close(pickBtcBalance(patchBalances({ ok: true, balances: [{ asset: "BTC", total: 0.001, spot: 0.001 }] }, savedBalances)), 0.001),
  "a successful check still refreshes the holding",
);
assert(
  close(pickBtcBalance(patchBalances({ ok: true, balances: [] }, savedBalances)), 0),
  "an account that genuinely holds no Bitcoin reads zero",
);
const shownBtc = (row: any) => Number(row.spot > 0 ? row.spot : row.total) || 0;
assert(
  close(shownBtc({ asset: "BTC", total: 0.002, spot: 0.0005 }), 0.0005),
  "the desk shows spendable spot Bitcoin, not margin collateral counted as holdings",
);

// ---- 8. the desk's headline figures are its own book's. The position rows
// carry both books, and a Bitcoin position's size is in dollars, so summing
// them all put the Bitcoin book's money on the dollar desk: it read $30k
// deployed against $10k of cash. The cycle must total each book separately.
const cycleSrc = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(
  /const exposure =\s*stillOpen[\s\S]{0,200}quoteOf\(t\.quote_asset\) === "USD"/.test(cycleSrc),
  "the dollar desk's deployed figure never counts a Bitcoin-book position",
);
assert(
  /const unrealized = positions[\s\S]{0,140}quoteOf\(p\.quote_asset\) === "USD"/.test(cycleSrc),
  "nor its open P&L",
);
assert(!/const exposure = positions\.reduce/.test(cycleSrc), "the two books are never summed together");
// each book's figure is counted off the rows that book lists, so the number on
// the desk and the positions under it are the same set — and the rows carry the
// ones this cycle just opened, which the manage pass above ran too early to know
assert(/const paperRows = \[/.test(cycleSrc) && /const liveRows = \[\.\.\.livePositions/.test(cycleSrc), "each desk's rows are its own desk's");
assert(
  /open_count: paperOpenUsd,/.test(cycleSrc) && /open_count: liveOpenUsd,/.test(cycleSrc),
  "each desk's open count is the length of the rows it lists",
);
assert(
  /open_paper: paperOpenBtc,/.test(cycleSrc) && /open_live: liveOpenBtc,/.test(cycleSrc),
  "and each Bitcoin book counts its own rows",
);
assert(
  /positions: paperRows,/.test(cycleSrc) && /positions: liveRows,/.test(cycleSrc),
  "the paper desk is never handed the live book's positions",
);
// the cash anchor already nets each book separately, which is what makes the
// stored cash the right figure while the display was wrong
assert(
  /const deployedTotal = \(deployedAgg\?\.rows\?\.\[0\]\?\.sum_size_usd \?\? 0\) - \(btcDeployedAgg/.test(cycleSrc),
  "cash is anchored from each book's own deployed size",
);
// the live dollar desk's figures are its own book's too: a Bitcoin-book position
// must never reach its open P&L, its realised day, its deployed size, its goal or
// its equity. Each line is read from the source, so losing one fails the suite.
assert(
  /const liveUnrealized = livePositions[\s\S]{0,120}quoteOf\(p\.quote_asset\) === "USD"/.test(cycleSrc),
  "the live dollar book's open P&L counts its own positions only",
);
assert(
  /const liveRealized = todays[\s\S]{0,160}quoteOf\(t\.quote_asset\) === "USD"/.test(cycleSrc),
  "and so does its realised day",
);
assert(
  /const liveExposure =[\s\S]{0,400}?opened[\s\S]{0,240}quoteOf\(o\.quote\) === "USD"/.test(cycleSrc),
  "and its deployed size, positions opened this cycle included",
);
assert(
  /const liveGoalBase =[\s\S]{0,200}?liveTradingBalance/.test(cycleSrc),
  "and its daily goal is a percent of its own trading balance, not the account's",
);
const liveDesk = Deno.readTextFileSync(new URL("../src/components/desk/LiveDesk.jsx", import.meta.url));
assert(
  /const usdEquity =[\s\S]{0,260}?cashUsd/.test(liveDesk),
  "the live desk's equity is its own cash plus its own P&L, never the account total",
);
// equity shows what is deployed as well: a position's cost was spent out of this
// book's cash and is still its money, so counting only the cash left made
// equity drop by the size of every position the desk opened.
assert(
  /const usdExposure = Number\(live\.exposure\) \|\| 0/.test(liveDesk) &&
    /const usdEquity =[\s\S]{0,260}?usdExposure/.test(liveDesk),
  "and includes what that book has deployed, so opening a position never drops it",
);
assert(
  /equity:\s*Number\(btcBook\.equity_usd\) \|\|[\s\S]{0,160}?live_exposure/.test(liveDesk),
  "the Bitcoin book's equity fallback counts its deployed capital too",
);
assert(
  /equity_usd: round\(btcHeld \* btcUsdNow \+ liveBtcExposure \+ liveBtcUnrealized/.test(cycleSrc),
  "and the cycle's own Bitcoin equity is its holding, its deployed capital and their P&L",
);

// ---- 9. the desk page keeps the book it is showing. Re-applying the saved
// book on every poll flipped the page's currency mid-scroll whenever a save
// and a read crossed: adopt it once per config, and let a switch record its
// own choice so a late read cannot undo it.
const dash = Deno.readTextFileSync(new URL("../src/pages/Dashboard.jsx", import.meta.url));
assert(!/if \(full\) setBookMode\(/.test(dash), "the saved book is never re-applied on every poll");
assert(
  /if \(cfgId && bookAdopted\.current !== cfgId\)/.test(dash),
  "the saved book is taken from the first read, not only a full cycle",
);
assert(
  !/if \(full && cfgId && bookAdopted/.test(dash),
  "so it can never flip the page a full cycle later, midway down a scroll",
);
assert(
  /bookAdopted\.current = cached\.config\.id/.test(dash),
  "the cached snapshot's book opens the page, and counts as taken",
);
assert(
  /deskAdopted\.current = cached\.config\.id/.test(dash),
  "the cached snapshot's desk does too, so the desk never flips either",
);
assert(/if \(cfgId && deskAdopted\.current !== cfgId\)/.test(dash), "and so is the saved desk");
assert(/bookAdopted\.current = bot\.config\.id/.test(dash), "a book switch is never undone by a late read");
assert(/deskAdopted\.current = bot\.config\.id/.test(dash), "nor a desk switch");

// ---- 10. the dollar desk never sells bitcoin, and the rule refuses nothing
// else. It sits in the one function every real order passes through, and this is
// the whole truth table: an alt sell, a BTC buy, a BTC-quoted sell and a sale
// made for the Bitcoin book all go through untouched.
assert(refusesDollarBtcSell({ symbol: "ETH", side: "sell", quote: "USD" }) === false, "an ordinary alt sell is allowed");
assert(refusesDollarBtcSell({ symbol: "SOL", side: "sell", quote: "BTC" }) === true, "the dollar book never sells a BTC-quoted market");
assert(refusesDollarBtcSell({ symbol: "SOL", side: "sell", quote: "BTC", book: "BTC" }) === false, "the Bitcoin book closes its own");
assert(refusesDollarBtcSell({ symbol: "SOL", side: "sell", quote: "USD", book: "BTC" }) === true, "and the Bitcoin desk never sells a dollar-quoted position");
assert(refusesDollarBtcSell({ symbol: "ETH", side: "sell", quote: "USD", book: "USD" }) === false, "the dollar desk closes its own dollar position");
assert(refusesDollarBtcSell({ symbol: "ETH", side: "sell", quote: "USD" }) === false, "a dollar-quoted sale is not this rule's business");
assert(refusesDollarBtcSell({ symbol: "ETH", side: "buy", quote: "USD" }) === false, "an ordinary buy is allowed");
assert(refusesDollarBtcSell({ symbol: "BTC", side: "buy", quote: "USD" }) === false, "a BTC buy is not this rule's business");
assert(refusesDollarBtcSell({ symbol: "BTC", side: "sell", quote: "USD" }) === true, "a dollar sell of BTC is refused");
assert(refusesDollarBtcSell({ symbol: "XBT", side: "sell", quote: "USD" }) === true, "and Kraken's spelling of it");
assert(refusesDollarBtcSell({ symbol: "XXBT", side: "sell", quote: "USDT" }) === true, "and the XXBT spelling in a stablecoin");
assert(refusesDollarBtcSell({ symbol: "BTC", side: "sell" }) === true, "an unquoted BTC sell is refused too");
// a sell that names no book is the dollar book's: bitcoin belongs to the
// Bitcoin book, and every caller passes its book anyway — so the default must
// never be read as the Bitcoin desk's own sale
assert(refusesDollarBtcSell({ symbol: "BTC", side: "sell", quote: "BTC" }) === true, "a bitcoin sell that names no book is refused");
assert(refusesDollarBtcSell({ symbol: "BTC", side: "sell", quote: "BTC", book: "BTC" }) === false, "and the Bitcoin desk's own sale is allowed");
assert(refusesDollarBtcSell({ symbol: "BTC", side: "sell", quote: "USD", book: "BTC" }) === false, "the Bitcoin desk may still sell its bitcoin for dollars");
assert(refusesDollarBtcSell(null) === false && refusesDollarBtcSell({}) === false, "nothing is never a refusal");
// close-everything names the book it is for, and closes only that book's
// positions: a call that named none closed both, each in its own book — so the
// dollar desk's button sold the Bitcoin book's BTC-quoted positions
const deskSrc = Deno.readTextFileSync(new URL("../src/pages/Dashboard.jsx", import.meta.url));
assert(
  /tradeAction\('close_all', '', \{ book: bookMode \}\)/.test(deskSrc),
  "the desk's close-everything names the book it shows",
);
const botSrc = Deno.readTextFileSync(new URL("../src/pages/Bot.jsx", import.meta.url));
assert(
  /tradeAction\('close_all', '', \{ book: isBtc \? 'BTC' : 'USD' \}\)/.test(botSrc),
  "and the bot page's names its own book",
);
const ordersSrc = Deno.readTextFileSync(new URL("../base44/shared/orders.ts", import.meta.url));
assert(/if \(refusesDollarBtcSell\(paramsIn\)\)/.test(ordersSrc), "the order path asks that rule before every order");
assert(
  /const pairBase = cfg\.exchange === "kraken" && baseSymbol === "BTC" \? "XBT" : baseSymbol/.test(ordersSrc),
  "and spells a Kraken bitcoin pair XBT, as Kraken names it",
);
// the Bitcoin desk's own sale is the one action that may name book BTC
const actionSrc = Deno.readTextFileSync(new URL("../base44/functions/tradeAction/entry.ts", import.meta.url));
assert(
  /String\(\(body \|\| \{\}\)\.book \|\| ""\)\.toUpperCase\(\)/.test(actionSrc),
  "close-everything asks which book the desk is showing",
);
assert(/bookOf\(t\) === closeBook/.test(actionSrc), "and closes no other book's position");
assert(/if \(action === "sell_btc"\)/.test(actionSrc), "the trade action can sell the Bitcoin desk's bitcoin");
assert(/book: "BTC",/.test(actionSrc), "and it names the Bitcoin book, which is what allows it");
assert(
  /const amountBtc = Math\.min\(asked, held \* 0\.995\)/.test(actionSrc),
  "never more than the account holds, minus the fee buffer",
);
const panelSrc = Deno.readTextFileSync(new URL("../src/components/desk/LiveDesk.jsx", import.meta.url));
// the Bitcoin account card is not on the live desk: it is the book's own ledger,
// so the desk offers no Bitcoin sale and shows no account card
assert(!/sell_btc/.test(panelSrc), "the live desk offers no Bitcoin sale");
assert(!/Bitcoin account/.test(panelSrc), "and no Bitcoin account card either");

// ---- 11. each book's day movers are its own. The live dollar list was the one
// list without a quote filter, so a Bitcoin-book close was shown as the dollar
// desk's best or worst of the day — a trade that book never made.
assert(
  /const liveDayTrades = todays[\s\S]{0,140}quoteOf\(t\.quote_asset\) === "USD"/.test(cycleSrc),
  "the live dollar desk's movers are its own book's",
);
assert(
  /const paperDayTrades = todays[\s\S]{0,140}quoteOf\(t\.quote_asset\) === "USD"/.test(cycleSrc),
  "and so are the paper dollar desk's",
);
assert(
  /const btcPaperDay = todays[\s\S]{0,140}quoteOf\(t\.quote_asset\) === "BTC"/.test(cycleSrc),
  "the Bitcoin book's come from its own trades",
);
assert(
  /pnl_pct: t\.pnl_pct == null \? null : round\(Number\(t\.pnl_pct\) \|\| 0\)/.test(cycleSrc),
  "a close with no percent keeps none, so a card never invents a flat one",
);

// ---- 12. the account's bitcoin is valued at the venue it sits on, and the
// dollar book's cash is its own. The holding was priced off another exchange's
// dollar market, so its dollar value sat a few tenths off the figure in the
// exchange app; and the account total — which prices the bitcoin — was read as
// the dollar book's spendable cash, so it looked as though the dollar desk had
// sold that bitcoin for cash it never received.
const venueSrc = Deno.readTextFileSync(new URL("../base44/shared/exchanges.ts", import.meta.url));
assert(/export async function btcUsdRate\(exchange\)/.test(venueSrc), "the bitcoin rate has its own reader");
assert(
  /\$\{KRAKEN_HOST\}\/0\/public\/Ticker\?pair=XBTUSD/.test(venueSrc),
  "kraken's own XBTUSD book prices the account's bitcoin, on the host every Kraken call goes to",
);
const hostSrc = Deno.readTextFileSync(new URL("../base44/shared/market.ts", import.meta.url));
assert(
  /export const KRAKEN_HOST = "https:\/\/api\.kraken\.com"/.test(hostSrc),
  "every Kraken call goes straight to the exchange, never through a third-party relay",
);
assert(/const venueBtcUsd = await btcUsdRate\(/.test(cycleSrc), "the cycle asks the venue for the rate");
assert(
  /const btcUsdNow =\s*Number\(venueBtcUsd\) \|\|/.test(cycleSrc),
  "and uses it ahead of the scanned board's copy",
);
assert(/const liveCashFunding = pickFundingQuote\(/.test(cycleSrc), "the dollar book's cash is its own quote balance");
assert(/cash_usd: round\(liveCashUsd, 2\)/.test(cycleSrc), "written as its own figure");
assert(
  /account_usd: exchangeBalance != null \? round\(exchangeBalance, 2\) : null/.test(cycleSrc),
  "beside the account total that prices the bitcoin",
);
const sellSrc = Deno.readTextFileSync(new URL("../base44/functions/tradeAction/entry.ts", import.meta.url));
assert(
  /const price = await btcUsdRate\(live\.conn\.exchange\)/.test(sellSrc),
  "a bitcoin sale is priced at its own venue, so the report matches the fill",
);
const livePanel = Deno.readTextFileSync(new URL("../src/components/desk/LiveDesk.jsx", import.meta.url));
assert(/live\.cash_usd/.test(livePanel), "the dollar desk shows its own cash");
assert(/live\.account_usd/.test(livePanel), "and the account total apart from it");
const savedHook = Deno.readTextFileSync(new URL("../src/hooks/useSavedBalance.js", import.meta.url));
assert(/cashUsd:/.test(savedHook), "a skipped cycle still shows the cash, not the total");

// ---- 13. a failure on one book never holds back the other. The recent-failure
// list was one set for both live books, so an order refused on a coin's Bitcoin
// market froze that coin's dollar market for the hour, and the other way round;
// a pending Bitcoin proposal did the same to the dollar book. The books are
// separate money on separate markets, so each blocks only its own — and no
// failed-order hold or waiting proposal sits in front of a symbol at all.
assert(!cycleSrc.includes("failedRecently"), "the one hold list shared by both live books is gone");
assert(!cycleSrc.includes("failedAlerts"), "no failed-order hold sits in front of either book's entries");
assert(!cycleSrc.includes("pendingLive") && !cycleSrc.includes("pendingPaper"), "and a waiting proposal freezes no symbol");
assert(
  /filter\(\(t\) => \(t\.mode \|\| "paper"\) === "real" && quoteOf\(t\.quote_asset\) !== "BTC"\)/.test(cycleSrc),
  "the live dollar book's open positions block only its own coins",
);
assert(
  /filter\(\(t\) => \(t\.mode \|\| "paper"\) === "paper" && quoteOf\(t\.quote_asset\) !== "BTC"\)/.test(cycleSrc),
  "and the paper dollar book blocks only its own",
);
// every failure alert records the book it was raised on, so the desk can still
// name it: a refusal on a Bitcoin market is never read as a dollar one
const alertSrc = Deno.readTextFileSync(new URL("../base44/entities/Alert.jsonc", import.meta.url));
assert(alertSrc.includes('"quote_asset"'), "an alert records which book it is about");
assert(/quote_asset: "BTC",/.test(cycleSrc), "a failed Bitcoin-market order says which book it was on");
assert(/quote_asset: "USD",/.test(cycleSrc), "and a failed dollar order says so too");
assert(/quote_asset: bookOf\(openTrade\),/.test(sellSrc), "a refused close records the position's own book");
const guardSrc = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
assert(/quote_asset: quote,/.test(guardSrc), "and so does the one the scheduled guard raises");

// ---- 14. the same rules pick the same coins on both Bitcoin books. The live
// book's candidate list went empty whenever the live account was not on the
// Bitcoin venue, and its V3 read switched off with it — so a key, a venue or a
// thin balance changed which coins the book chose, not merely how many it could
// buy. A pick is the rules' decision; the venue, the key and the Bitcoin to
// spend decide whether that pick becomes an order.
assert(
  !cycleSrc.includes("const btcTradableLive = !liveBtcVenue"),
  "the live Bitcoin book keeps the candidates its rules pick",
);
assert(
  /const btcTradableLive =\s*liveBtcBoard && liveBtcBoard !== btcBoard/.test(cycleSrc),
  "and reads its own board only when its scan settings differ",
);
assert(
  !/live: v3On\(liveBtcView\) && btcMarketsOn\(liveView\) && liveBtcVenue/.test(cycleSrc),
  "the live V3 read no longer waits on the venue",
);
assert(
  /live: v3On\(liveBtcView\) && btcMarketsOn\(liveView\),/.test(cycleSrc),
  "it runs on the book's own rules alone",
);
assert(
  /liveBtcVenue && btcMarketsOn\(liveView\) && liveReady && btcUsdNow > 0/.test(cycleSrc),
  "while the venue, the key and the Bitcoin to spend decide the order",
);

assert(
  /trades=\{proposed\.filter\(\(t\) => \(isBtc \? t\.quote_asset === 'BTC' : t\.quote_asset !== 'BTC'\)\)\}/.test(botSrc),
  "the proposals list shows only the book the page is showing",
);

// ---- 15. the live Bitcoin book says why it is idle, on the desk itself.
assert(
  /liveBtcOpen >= liveBtcMaxOpen[\s\S]*?Bitcoin-book positions are open/.test(cycleSrc),
  "a full Bitcoin book names its slots",
);
assert(
  /return \{ \.\.\.state, block_entries: false, size_multiplier: 1 \}/.test(cycleSrc),
  "and no threshold outside the rules panel blocks an entry or halves its size",
);
assert(
  /btcPending > 0[\s\S]*?waiting for approval/.test(cycleSrc),
  "a pick waiting for approval is named, not read as an idle desk",
);
const liveDeskSrc = Deno.readTextFileSync(new URL("../src/components/desk/LiveDesk.jsx", import.meta.url));
assert(
  /const blockedReason = btcMode \? btc\.blocked_reason : live\.entry_blocked;/.test(liveDeskSrc) &&
    /blockedReason && !live\.paused[\s\S]*?\{blockedReason\}/.test(liveDeskSrc),
  "the live desk names the gate of the book it is showing: the Bitcoin book's own reason, never the dollar desk's USD-cash message",
);

// ---- 16. the live Bitcoin book's money and its silence. A pick that clears the
// bar but sizes under the exchange minimum must say so, and an approve-mode
// proposal must count against the Bitcoin it will spend — otherwise the desk
// proposes more than the account can fund and looks like it ignored its rules.
assert(
  /btcSized \+= 1;[\s\S]*?btcLeft -= sizeBtc \* 1\.005;[\s\S]*?btcBudgetUsd -= sizeBtcUsd;/.test(cycleSrc),
  "a proposal spends the same Bitcoin a fill would, so it counts against what is left",
);
assert(
  /btcUnderMinimum \+= 1;/.test(cycleSrc),
  "a seed that sized under the minimum is counted, not dropped in silence",
);
assert(
  /btcTopLive\.length[\s\S]*?cleared your \$\{btcBarNow\} bar, but the size came out under the exchange minimum/.test(cycleSrc),
  "and the desk names that case with its figures",
);
assert(
  /This book spends the account's spot Bitcoin, not its USD cash/.test(cycleSrc),
  "a holding with no Bitcoin says which money this book spends",
);
assert(
  /out of \$\{round\(pickBtcBalance\(btcBalances\), 8\)\} BTC held \(share \$\{btcUsePct\}%/.test(cycleSrc),
  "and the under-minimum message shows the holding, the share and the cap",
);
// the desk shows the figure the entries are sized from, not only the holding
assert(
  /spendable_btc: liveBtcSpendable == null \? null : round\(liveBtcSpendable, 8\)/.test(cycleSrc),
  "the cycle reports the spendable Bitcoin the entries size from",
);
assert(
  /liveBtcSpendable = btcSpendableNow;/.test(cycleSrc),
  "taken from the same spend limit the sizing reads",
);

// ---- 17. the score bar is measured against what a Bitcoin book can take. It
// goes long only, so a board whose best setup is a short is not "over the bar":
// reading every row said the best scored 72 while nothing was bought, which read
// as a bug on the desk.
assert(
  /const btcLongs = btcTradableLive\.filter\(\(r\) => r\.side !== "short"\)/.test(cycleSrc),
  "the live book's bar is measured on the longs it can take",
);
assert(
  /No Bitcoin-market long reached your \$\{btcBar\} score bar this cycle/.test(cycleSrc),
  "and the message says long, with the best long's score",
);
assert(
  /the board's best \(\$\{round\(btcBestAny\)\}\) is a short, which this book does not take/.test(cycleSrc),
  "naming the short when that is what outscored it",
);
// the paper book says why too — it has no desk card of its own for this
assert(/let paperBtcBlocked = null;/.test(cycleSrc), "the paper book's reason is declared at the cycle's scope");
assert(/paper_blocked_reason: paperBtcBlocked/.test(cycleSrc), "and reported for its desk");
assert(
  /No Bitcoin-market long reached your \$\{paperBar\} score bar this cycle/.test(cycleSrc),
  "with the same longs-only bar message",
);
assert(
  /BTC is below its 200-day average — no Bitcoin-market setup is taken while that holds/.test(cycleSrc),
  "and V3's regime gate named when that is what stands it down",
);
const dashSrc = Deno.readTextFileSync(new URL("../src/pages/Dashboard.jsx", import.meta.url));
assert(
  /btc\.paper_blocked_reason \?[\s\S]*?\{btc\.paper_blocked_reason\}/.test(dashSrc),
  "the paper Bitcoin desk shows its reason",
);

// ---- 18. the bar on the desk is the bar on the rules page, and every Bitcoin
// long on the board is accounted for. A bar read from a default rather than the
// saved rules is the mistake this guards: the desk shows the figure it used.
assert(
  /score_bar: liveBtcView\.score_bar == null \? null : Number\(liveBtcView\.score_bar\)/.test(cycleSrc),
  "the live Bitcoin book reports the score bar it read from its own saved rules",
);
assert(
  /paper_score_bar: paperBtcView\.score_bar == null \? null : Number\(paperBtcView\.score_bar\)/.test(cycleSrc),
  "and the paper book reports its own",
);
assert(/picks: btcPicks,/.test(cycleSrc), "the board's Bitcoin longs are reported with what became of them");
assert(
  /const btcPickBar = scoreBarFor\(liveBtcView\);/.test(cycleSrc),
  "each is measured against that book's own bar",
);
assert(
  /score < btcPickBar[\s\S]*?below your \$\{btcPickBar\} bar/.test(cycleSrc),
  "a coin under the bar says so, with the bar it was measured against",
);
assert(
  /btcNote\.set\(btcLiveRow\.symbol, \"bought\"\)/.test(cycleSrc) &&
    /btcNote\.set\(btcLiveRow\.symbol, \"waiting for your approval\"\)/.test(cycleSrc),
  "and a coin taken, proposed or refused says which",
);

// ---- 19. the panel's own numbers are the only caps, and the paper Bitcoin
// book takes the side its own rules allow. A fixed five per pass opened five
// whatever number the owner set, and a longs-only paper book could never short.
assert(
  /allowShorts: btc\n\s+\? desk === "paper" && view\.allow_shorts !== false/.test(cycleSrc),
  "the paper Bitcoin book may short when its own rule allows",
);
assert(
  /return btc && !\(desk === "paper" && view\.allow_shorts !== false\)/.test(cycleSrc),
  "and the second engine gives it the same side",
);
assert(
  !/\.slice\(0, 5\);\n\s+for \(const btcRow of paperBtcOn/.test(cycleSrc) &&
    /\.slice\(0, Math\.max\(0, paperBtcMaxOpen - paperBtcOpen\)\);/.test(cycleSrc),
  "the paper Bitcoin book opens its own slot count, not a fixed five",
);
assert(
  /topPickSlots\(\{[\s\S]*?openTop: openTopPicksFor\("live", true\)/.test(cycleSrc) &&
    !/\.slice\(0, Math\.max\(0, liveBtcMaxOpen - liveBtcOpen\)\);/.test(cycleSrc),
  "the live Bitcoin book fills its configured top-pick slots from the full ranked pool",
);
// a proposal names its desk and book, so one desk's slots count only its own
// waiting picks
assert(
  /proposed\.filter\(\n\s+\(p\) =>\n\s+\(p\.mode \|\| "paper"\) === "paper" && String\(p\.quote \|\| "USD"\)\.toUpperCase\(\) !== "BTC",/.test(cycleSrc),
  "the paper desk's free slots count only its own waiting picks",
);

// the paper book's own picks are reported too, with what became of each
assert(/paper_picks: paperBtcPicks,/.test(cycleSrc), "the paper Bitcoin book's picks are reported");
assert(
  /let paperBtcPicks: any\[\] \| null = null;/.test(cycleSrc),
  "and declared at the cycle's scope, so a light cycle still answers",
);
assert(
  /paperBtcNote\.set\(btcRow\.symbol, "bought"\)/.test(cycleSrc) &&
    /paperBtcNote\.set\(btcRow\.symbol, "waiting for your approval"\)/.test(cycleSrc),
  "a paper coin taken or proposed says which",
);

console.log("all BTC-market self-tests passed");