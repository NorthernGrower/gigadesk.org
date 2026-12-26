// The coin behind the pair: the helper, and the picks that no longer dedupe by it.
//   deno run --allow-read vps/dedupe_selftest.ts
//
// The "one position per coin" rule (vps/PORTFOLIO_RESULTS.md: a book may hold
// ADA/USD or ADA/USDT, never both) was removed: it was a hidden gate nobody
// asked for. Two quotes of one coin are now two separate rows, and only the
// same symbol is refused. The helper stays, because the books still read a
// pair's coin where they always did. Pure functions, non-zero exit on failure.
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

// ---- the picks: each quote stands on its own now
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
assert(symbols.includes("ADAUSD") && symbols.includes("ADAUSDT"), "both quotes of one coin are taken");
assert(symbols.includes("SOLUSD"), "and a different coin beside them");

// an open ADA/USD no longer closes ADA/USDT: only the same symbol is refused
const held = new Set(["ADAUSD"]);
const afterOpen = pickTopPicks([row("ADAUSDT", 85), row("SOLUSD", 80)], {
  blocked: none,
  openSymbols: held,
  allowShorts: false,
  count: 5,
});
const afterSymbols = afterOpen.map((r) => r.symbol);
assert(afterSymbols.includes("ADAUSDT"), "an open ADA/USD leaves ADA/USDT open to the book");
assert(afterSymbols.includes("SOLUSD"), "and leaves the other coin alone");

// the same symbol is still refused, and exactly once
const sameSymbol = pickTopPicks([row("ADAUSD", 90), row("ADAUSD", 85)], {
  blocked: none,
  openSymbols: none,
  allowShorts: false,
  count: 5,
});
assert(sameSymbol.length === 1 && sameSymbol[0].score === 90, "a repeated symbol is still one pick, the best row");

// a blocked quote leaves its sibling free
const cooled = pickTopPicks([row("ADAUSD", 90), row("ADAUSDT", 85)], {
  blocked: new Set(["ADAUSDT"]),
  openSymbols: none,
  allowShorts: false,
  count: 5,
});
const cooledSymbols = cooled.map((r) => r.symbol);
assert(cooledSymbols.length === 1 && cooledSymbols[0] === "ADAUSD", "a blocked quote leaves its sibling free");

// the count is still respected, now in rows rather than coins
const many = pickTopPicks(
  [row("ADAUSD", 99), row("ADAUSDT", 98), row("SOLUSD", 97), row("SOLUSDT", 96), row("DOTUSD", 95)],
  { blocked: none, openSymbols: none, allowShorts: false, count: 2 },
);
assert(many.length === 2, "the count is still respected");
assert(new Set(many.map((r) => r.symbol)).size === 2, "and two picks are two rows");

// a row with no usable levels is still refused before any of this
const broken = pickTopPicks([{ ...row("ADAUSD", 90), stop: 0 }], {
  blocked: none,
  openSymbols: none,
  allowShorts: false,
  count: 5,
});
assert(broken.length === 0, "an unusable stop still refuses the row");

// the cycle no longer carries a coin-level hold at all
const cycleSrc = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(!/heldBase/.test(cycleSrc), "the cycle runs no one-position-per-coin guard");
assert(!/openNowBases/.test(cycleSrc), "and the harmonic tool does not close a coin's other quotes");

console.log(`\ndedupe selftest passed: ${checks} checks`);
