// Self-test for how the desk's rules share the coins they find: every rule
// scans on its own, one trade per coin per book, and a coin two rules agree on
// says so on the trade.
//   deno run vps/sources_selftest.ts
// Pure functions, synthetic inputs, non-zero exit on the first failed assertion.

import { mergeCandidates, openSymbolsFor, sourceOfRow, isDollarBtcTrade, SOURCE_LABEL } from "../base44/shared/sources.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// ---- which rule a row came from
assert(sourceOfRow({ symbol: "ETH", v3: true }) === "v3", "a V3 plan is the V3 source");
assert(sourceOfRow({ symbol: "ETH", harmonic: { name: "Gartley" } }) === "harmonic", "a pattern row is the harmonic source");
assert(sourceOfRow({ symbol: "ETH", top_pick: true }) === "top_pick", "a top-pick row is the top-pick source");
assert(sourceOfRow({ symbol: "ETH" }) === "gated", "anything else came through the scored gates");
assert(sourceOfRow(null) === "gated", "an empty row is not a source");
assert(Object.keys(SOURCE_LABEL).length === 4, "every source is named for the record");

// ---- one candidate per coin, from the first rule that claimed it
const gated = [{ symbol: "eth", entry: 100, stop: 97, reasons: ["gates"] }];
const picks = [{ symbol: "ETH", entry: 101, stop: 98, top_pick: true }];
const patterns = [{ symbol: "Eth", entry: 99, stop: 96, harmonic: { name: "Bat" } }];
const merged = mergeCandidates([gated, picks, patterns]);
assert(merged.length === 1, "three rules finding one coin is one trade");
assert(merged[0].entry === 100 && merged[0].stop === 97, "the first rule's levels are the ones used");
assert(Array.isArray(merged[0].sources) && merged[0].sources.length === 3, "the trade records every rule that found it");
assert(merged[0].reasons.length === 2, "and says so in its own reasons");
assert(String(merged[0].reasons[1]).includes("3 rules agree"), "the reason line counts the agreement");

// ---- coins only one rule found keep that rule alone
const solo = mergeCandidates([gated, [{ symbol: "SOL", entry: 20, stop: 19, top_pick: true }]]);
assert(solo.length === 2, "two coins, two trades");
assert(solo.every((row) => row.sources.length === 1), "a coin one rule found carries one source");
const sol = solo.find((row) => row.symbol === "SOL");
assert(sol.entry === 20 && sol.reasons === undefined, "and no agreement line");

// ---- a coin whose two rows are the same rule is still one source
const twice = mergeCandidates([[{ symbol: "ADA", entry: 1, stop: 0.9, top_pick: true }], [{ symbol: "ADA", entry: 1, stop: 0.95, top_pick: true }]]);
assert(twice.length === 1 && twice[0].sources.length === 1, "the same rule twice is one source");

// ---- an empty list is no candidates
assert(mergeCandidates([]).length === 0, "nothing scanned is nothing to take");
assert(mergeCandidates([[null], [{ symbol: "" }]]).length === 0, "rows without a symbol are skipped");

// ---- one open position per coin per book
const open = [
  { symbol: "ETH", mode: "paper", quote_asset: undefined },
  { symbol: "ETH", mode: "real", quote_asset: "USD" },
  { symbol: "BCH", mode: "paper", quote_asset: "BTC" },
  { symbol: "LINK", mode: "real", quote_asset: "BTC" },
];
assert(openSymbolsFor(open, "paper", "USD").has("ETH"), "the paper dollar book knows its own position");
assert(!openSymbolsFor(open, "paper", "USD").has("BCH"), "a Bitcoin-book position never blocks the dollar book");
assert(openSymbolsFor(open, "paper", "USD").size === 1, "a live position never blocks the paper desk");
assert(openSymbolsFor(open, "live", "USD").has("ETH"), "the live dollar book has its own");
assert(openSymbolsFor(open, "paper", "BTC").has("BCH"), "the paper Bitcoin book has its own");
assert(openSymbolsFor(open, "live", "BTC").has("LINK"), "the live Bitcoin book has its own");
assert(!openSymbolsFor(open, "live", "BTC").has("BCH"), "a paper Bitcoin position never blocks the live book");
assert(openSymbolsFor([], "paper", "USD").size === 0, "nothing open is nothing blocked");

// ---- bitcoin itself is never a dollar-book trade
assert(isDollarBtcTrade({ symbol: "BTC" }), "a BTC/USD trade is the one the dollar desk never makes");
assert(isDollarBtcTrade({ symbol: "btc", quote_asset: "USD" }), "and the symbol is read in any case");
assert(!isDollarBtcTrade({ symbol: "SOL", quote_asset: "BTC" }), "a BTC-quoted alt is the Bitcoin book's trade");
assert(!isDollarBtcTrade({ symbol: "ETH", quote_asset: "USD" }), "and an ordinary dollar coin is the dollar desk's");
assert(!isDollarBtcTrade(null), "no trade is no exception");

console.log(`\nsources selftest passed: ${checks} checks`);
