// Self-test for price precision on bitcoin-quoted markets. Run with
//   deno run --allow-read vps/priceprecision_selftest.ts
//
// A price is not a percentage: a fixed number of decimals is the wrong unit for
// it. Six decimals fitted a dollar pair and destroyed a bitcoin one, where
// ADA/XBT trades near 0.0000077 — the stop and the target were rounded onto the
// entry, so a BTC-book trade opened already at its own target and the desk
// booked it as a cut at a sliver of a gain. These checks fail on that arithmetic.

import { roundPrice } from "../base44/shared/quotes.ts";
import { analyzeCoin } from "../base44/shared/strategy.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

/** A price kept to within a millionth of itself: the rounding never moves it. */
const keeps = (value: number) => Math.abs(roundPrice(value) - value) <= Math.abs(value) * 1e-6;

// ---- the rounding itself
assert(keeps(0.0000077), "a 0.0000077 bitcoin price survives the rounding");
assert(keeps(0.0000013), "a 0.0000013 bitcoin price survives the rounding");
assert(keeps(0.000000081), "an 8.1e-9 bitcoin price survives the rounding");
assert(keeps(3.4567), "a dollar price survives the rounding");
assert(keeps(118234.57), "a five-figure dollar price survives the rounding");
assert(roundPrice(0) === 0 && roundPrice(null) === 0, "a missing price is 0, never a garbage number");
// the exact arithmetic that broke the book, kept here as the reason for this file
assert(Math.round(0.0000013 * 1e6) / 1e6 === 0.000001, "six decimals moved a 1.3e-6 price by 23%");
assert(Math.round(0.000000081 * 1e8) / 1e8 === 0.00000008, "eight decimals moved an 8.1e-9 price by 1%");

// ---- a row read off a bitcoin-quoted chart keeps its geometry
const start = 0.0000023;
const candles = [];
for (let i = 0; i < 180; i++) {
  const close = start * (1 + i * 0.0022);
  candles.push({
    t: i * 3600000,
    o: close * 0.998,
    h: close * 1.004,
    l: close * 0.996,
    c: close,
    v: 120 + i,
  });
}
const price = candles[candles.length - 1].c;
const coin = {
  symbol: "ADA",
  name: "Cardano",
  image: "",
  price,
  change24h: 2.1,
  change7d: 6.4,
  market_cap: 12e9,
  volume24h: 4.1e8,
  bucket: "large",
};
const row = analyzeCoin(coin, candles, {
  medianChange24h: 0.4,
  dailyTargetPct: 2,
  barsPerDay: 24,
  confluenceV2: true,
});
assert(row != null, "the bitcoin-quoted chart is analysed");
assert(row.entry > 0 && row.stop > 0 && row.target > 0, "entry, stop and target are all priced");
assert(Math.abs(row.entry - price) <= price * 1e-5, "the entry is the chart's own close, at its own scale");
assert(row.stop !== row.entry, "the stop never lands on the entry");
assert(row.target !== row.entry, "the target never lands on the entry");
const risk = Math.abs(row.entry - row.stop);
const reward = Math.abs(row.target - row.entry);
assert(reward >= risk * 1.5, "the target is at least 1.5x the risk away, as the geometry sets it");
assert(row.required_move_pct >= row.stop_pct * 1.5, "the target's percent agrees with its own price");
assert(row.stop_pct > 0.1, "the stop is a real percent of a bitcoin price, not a rounding error");

// the same read on a dollar chart is unchanged by all of this
const dollarCandles = candles.map((c) => ({ ...c, o: c.o * 1e6, h: c.h * 1e6, l: c.l * 1e6, c: c.c * 1e6 }));
const dollarPrice = dollarCandles[dollarCandles.length - 1].c;
const dollarRow = analyzeCoin(
  { ...coin, price: dollarPrice, market_cap: 12e9 },
  dollarCandles,
  { medianChange24h: 0.4, dailyTargetPct: 2, barsPerDay: 24, confluenceV2: true },
);
assert(dollarRow != null, "the dollar chart is analysed");
assert(Math.abs(dollarRow.entry - dollarPrice) <= dollarPrice * 1e-5, "the dollar entry is unchanged");
assert(dollarRow.stop !== dollarRow.entry && dollarRow.target !== dollarRow.entry, "a dollar row keeps its geometry too");

// ---- the desk guard marks a pair at today's rate, never the one it was sized at
const guard = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
assert(/const price = quote === "BTC" \? priceUsd \/ \(btcUsd > 0 \? btcUsd : fx\) : priceUsd;/.test(guard), "the guard converts the tape at today's rate");
assert(!/priceUsd \/ fx/.test(guard), "and never at the rate the trade was sized at");
assert(/const pnl = toUsd\(pnlInQuote, quote, fx\);/.test(guard), "the trade's P&L keeps the rate it was sized at");

// ---- a percentage is not a price. The price formatter keeps a *price* at the
// scale it needs, and half a percent is a tiny price: a −0.55% loser printed
// through it as −0.55000% on the live dollar desk. A percent has its own
// formatter, and no component may print a percent through the price one.
const formatSrc = Deno.readTextFileSync(new URL("../src/lib/format.js", import.meta.url));
assert(/export function fmtPct\(v, digits = 2\)/.test(formatSrc), "a percent has its own formatter");
assert(
  /\$\{n > 0 \? '\+' : ''\}\$\{n\.toFixed\(digits\)\}%/.test(formatSrc),
  "rounded to the digits it is given, and signed",
);
const movers = Deno.readTextFileSync(new URL("../src/components/desk/DayMovers.jsx", import.meta.url));
assert(
  /import \{[^}]*fmtPct[^}]*\} from '@\/lib\/format'/.test(movers),
  "the day movers format a percent as a percent",
);
assert(!/fmtPrice\(/.test(movers), "and never calls the price formatter");
assert(/pnl_pct == null[\s\S]{0,80}fmtPct\(trade\.pnl_pct\)/.test(movers), "a close with no percent shows none");
const closesSrc = Deno.readTextFileSync(new URL("../src/components/desk/RecentCloses.jsx", import.meta.url));
assert(/fmtPct\(t\.pnl_pct\)/.test(closesSrc), "the recent closes format theirs the same way");
assert(!/\{t\.pnl_pct \?\? 0\}%/.test(closesSrc), "never the raw number, at however many decimals it carries");

// every component, not just these two: a percent handed to the price formatter
// is the bug, wherever it is written
const SRC = new URL("../src/", import.meta.url);
async function sourceFiles(dir: URL, out: URL[] = []): Promise<URL[]> {
  for await (const entry of Deno.readDir(dir)) {
    const child = new URL(`${entry.name}${entry.isDirectory ? "/" : ""}`, dir);
    if (entry.isDirectory) await sourceFiles(child, out);
    else if (/\.(jsx?|tsx?)$/.test(entry.name)) out.push(child);
  }
  return out;
}
const offenders: string[] = [];
for (const file of await sourceFiles(SRC)) {
  if (/fmtPrice\([^)\n]*pct/i.test(await Deno.readTextFile(file))) {
    offenders.push(file.pathname.split("/").pop() || file.pathname);
  }
}
assert(offenders.length === 0, `no component prints a percentage as a price (found: ${offenders.join(", ") || "none"})`);

console.log("priceprecision selftest passed");
