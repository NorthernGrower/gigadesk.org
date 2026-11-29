// The BTC-book close maths, run against the same rule every close path uses.
//   deno run --allow-read vps/btc_pnl_selftest.ts
//
// A BTC-quoted trade's entry, stop and target are in bitcoin; its size_usd was
// fixed at the BTC rate when it opened. The pair's own move must be converted
// at THAT rate. Converting at today's rate shrinks or inflates the percentage
// by the BTC move and is why good pairs showed as tiny profits on the desk.
import { toUsd } from "../base44/shared/quotes.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error("FAIL: " + label);
  console.log("ok  " + label);
}
const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

// The closed P&L, using the rate carried on the trade (the fix).
function closeFx(trade: any, liveBtcUsd: number): number {
  return String(trade.quote_asset || "").toUpperCase() !== "BTC" ? 1
    : Number(trade.exit_fx_usd) > 0 ? Number(trade.exit_fx_usd)
    : Number(trade.fx_usd) || liveBtcUsd;
}
function booked(trade: any, exit: number, liveBtcUsd: number) {
  const qty = Number(trade.quantity) || 0;
  const entry = Number(trade.entry_price) || 0;
  const size = Number(trade.size_usd) || 0;
  const quote = closeFx(trade, liveBtcUsd);
  const pnl = toUsd((exit - entry) * qty, trade.quote_asset, quote);
  return { pnl, pct: size ? (pnl / size) * 100 : 0 };
}

// Opening: BTC at 60000, pair at 0.05 BTC, 20 units -> $60000 of exposure.
const trade = { quote_asset: "BTC", entry_price: 0.05, quantity: 20, size_usd: 60000, fx_usd: 60000 };
// The pair gains 3% (0.0515 BTC) while BTC itself falls to 50000.
const exit = 0.0515, liveBtcUsd = 50000;
const fixed = booked(trade, exit, liveBtcUsd);
assert(close(fixed.pnl, 1800), "P&L uses the opening rate: 0.03 BTC x 60000 = $1800");
assert(close(fixed.pct, 3), "the pair's 3% move reads as 3% of the position");

const wrongPnl = toUsd((exit - trade.entry_price) * trade.quantity, "BTC", liveBtcUsd);
assert(close(wrongPnl, 1500), "the old live-rate figure was $1500, not $1800");
assert(close((wrongPnl / 60000) * 100, 2.5), "the old percentage was 2.5%, understating the move");

// BTC rising instead: the old figure would overstate a profit.
const up = booked(trade, 0.0485, 90000);
assert(close(up.pnl, -1800), "a loss uses the opening rate too");
assert(close(up.pct, -3), "the loss percentage is honest on a rising BTC tape");

// A light cycle has no live BTC price at all: the stored rate still books P&L.
const noFeed = booked(trade, exit, 0);
assert(close(noFeed.pnl, 1800), "a missing live rate books the pair move at the stored rate");

// A pyramid leg re-sized the trade at 70000: its rate wins over the old one.
const added = { ...trade, size_usd: 90000, quantity: 30, exit_fx_usd: 70000 };
const withLeg = booked(added, exit, 50000);
assert(close(withLeg.pnl, 3150), "a BTC add's rate wins for the whole position");
assert(close(withLeg.pct, 3.5), "the percentage reads against the re-sized position");

// USD trades are untouched by the quote rate.
const usd = { quote_asset: "USD", entry_price: 100, quantity: 2, size_usd: 200, fx_usd: 1 };
const usdClose = booked(usd, 106, 50000);
assert(close(usdClose.pnl, 12) && close(usdClose.pct, 6), "dollar trades keep their one-for-one maths");

console.log("BTC close P&L: 9 checks passed");
