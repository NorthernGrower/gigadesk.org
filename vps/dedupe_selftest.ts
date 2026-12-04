// One position per coin: the helper, and the picks that use it.
//   deno run --allow-read vps/dedupe_selftest.ts
//
// The rule shipped from vps/PORTFOLIO_RESULTS.md: a book may hold ADA/USD or
// ADA/USDT, never both. Measured cost of allowing both: 25 trades and $11,880,
// with seven points more drawdown. Pure functions, non-zero exit on failure.
import { baseAsset, basesOf } from "../base44/shared/sources.ts";
import { pickTopPicks } from "../base44/shared/topPicks.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// ---- the coin behind the pair
assert(baseAsset("ADAUSD") === "ADA", "a dollar pair names its coin");
assert(baseAsset("ADAUSDT") === "ADA", "and so does a tether pair, to the same coin");
assert(baseAsset("SOLXBT") === "SOL", "a bitcoin pair names its coin");
assert(baseAsset("ETHBTC") === "ETH", "and a bitcoin-quoted suffix is stripped too");
assert(baseAsset("BTC") === "BTC", "a bare symbol is left alone");
assert(baseAsset("XBTUSD") === "XBT", "a four-letter coin is not mistaken for a quote");
assert(baseAsset("") === "", "an empty symbol has no coin");

const bases = basesOf(["ADAUSD", "ADAUSDT", "SOLUSD"]);
assert(bases.size === 2 && bases.has("ADA") && bases.has("SOL"), "two quotes of ADA are one coin in the set");

// ---- the picks: one per coin, never two quotes
type Row = { symbol: string; entry: number; stop: number; score: number; side?: string };
const row = (symbol: string, score: number): Row => ({ symbol, entry: 100, stop: 95, score, side: "long" });
const none = new Set<string>();

const picked = pickTopPicks([row("ADAUSD", 90), row("ADAUSDT", 85), row("SOLUSD", 80)], {
  blocked: none,
  openSymbols: none,
  allowShorts: false,
  count: 5,
});
const symbols = picked.map((r) => r.symbol);
assert(symbols.includes("ADAUSD"), "the higher scoring quote of the coin is taken");
assert(!symbols.includes("ADAUSDT"), "and its sibling quote is not taken beside it");
assert(symbols.includes("SOLUSD"), "a different coin is still taken");

// a coin already open closes its other quotes
const held = new Set(["ADAUSD"]);
const afterOpen = pickTopPicks([row("ADAUSDT", 85), row("SOLUSD", 80)], {
  blocked: none,
  openSymbols: held,
  allowShorts: false,
  count: 5,
});
const afterSymbols = afterOpen.map((r) => r.symbol);
assert(!afterSymbols.includes("ADAUSDT"), "an open ADA/USD closes ADA/USDT to the book");
assert(afterSymbols.includes("SOLUSD"), "and leaves the other coin alone");

// a cooldown on one quote does not close the coin's other quote: the rule is
// about positions, which is what the study priced
const cooled = pickTopPicks([row("ADAUSD", 90), row("ADAUSDT", 85)], {
  blocked: new Set(["ADAUSDT"]),
  openSymbols: none,
  allowShorts: false,
  count: 5,
});
const cooledSymbols = cooled.map((r) => r.symbol);
assert(cooledSymbols.length === 1 && cooledSymbols[0] === "ADAUSD", "a blocked quote leaves its sibling free");

// the cap still holds, and it is a count of coins, not quotes
const many = pickTopPicks(
  [row("ADAUSD", 99), row("ADAUSDT", 98), row("SOLUSD", 97), row("SOLUSDT", 96), row("DOTUSD", 95)],
  { blocked: none, openSymbols: none, allowShorts: false, count: 2 },
);
assert(many.length === 2, "the count is still respected");
assert(new Set(many.map((r) => baseAsset(r.symbol))).size === 2, "and two picks are two coins");

// a row with no usable levels is still refused before any of this
const broken = pickTopPicks([{ ...row("ADAUSD", 90), stop: 0 }], {
  blocked: none,
  openSymbols: none,
  allowShorts: false,
  count: 5,
});
assert(broken.length === 0, "an unusable stop still refuses the row");

console.log(`\ndedupe selftest passed: ${checks} checks`);
