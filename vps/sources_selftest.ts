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
assert(sourceOfRow({ symbol: "ETH", v2: true }) === "v2", "a structural-engine row is the V2 source");
assert(sourceOfRow({ symbol: "ETH" }) === "gated", "anything else came through the scored gates");
assert(sourceOfRow(null) === "gated", "an empty row is not a source");
assert(Object.keys(SOURCE_LABEL).length === 5, "every source is named for the record");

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

// ---- the rule that opened a trade is named on the desk, not left to guess.
// The cycle copies the source onto every position row it lists, and both lists
// print it: the desk's own positions and the journal's trades.
const cycleSrc = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(/entry_source: t\.entry_source \|\| "v3"/.test(cycleSrc), "a V3 position carries the rule it was opened under");
assert(/entry_source: t\.entry_source \|\| null/.test(cycleSrc), "so does an ordinary position, on both desks");
const badge = Deno.readTextFileSync(new URL("../src/components/common/SourceBadge.jsx", import.meta.url));
const badgeLabels: [string, string][] = [
  ["v3", "V3"],
  ["top_pick", "Top pick"],
  ["harmonic", "Harmonic"],
  ["gated", "Gated"],
  ["manual", "Manual"],
  ["imported", "Imported"],
];
for (const [key, label] of badgeLabels)
  assert(new RegExp(`${key}: \\{[\\s\\S]*?label: '${label}'`).test(badge), `the desk names a ${label} trade`);
assert(/manual === true\) return 'manual'/.test(badge), "a manual buy is its own source");
assert(/imported === true\) return 'imported'/.test(badge), "and an imported holding is too");
assert(/v3_algo === true\) return 'v3'/.test(badge), "an older row still names V3 from its own flag");
const panel = Deno.readTextFileSync(new URL("../src/components/dashboard/PositionsPanel.jsx", import.meta.url));
assert(/<SourceBadge trade=\{p\} \/>/.test(panel), "every desk position shows its source");
assert(/flex flex-wrap items-center gap-1\.5/.test(panel), "a position's badges wrap instead of running under its profit");
assert(/flex flex-wrap items-start justify-between/.test(panel), "and the row drops the profit block to its own line when it must");
const journal = Deno.readTextFileSync(new URL("../src/components/journal/TradeTable.jsx", import.meta.url));
assert(/<SourceBadge trade=\{trade\} \/>/.test(journal), "every journal row shows its source");
const closes = Deno.readTextFileSync(new URL("../src/components/desk/RecentCloses.jsx", import.meta.url));
assert(/sourceLabel\(t\)/.test(closes), "the recent closes name the rule too");

// ---- NEVER: the dollar desk can never sell bitcoin. Every path that could is
// guarded, and this test reads each one from the source, so dropping a guard
// breaks the suite instead of the account. A dollar BTC holding is left open by
// the cycle, the scheduled guard, the close button, close-everything and the
// order path alike — and the desk never opens one in the first place.
const tradeActionSrc = Deno.readTextFileSync(new URL("../base44/functions/tradeAction/entry.ts", import.meta.url));
assert(
  /action === "approve" && isDollarBtcTrade\(trade\)/.test(tradeActionSrc),
  "an approval cannot buy bitcoin for the dollar desk",
);
assert(
  /action === "close"[\s\S]{0,1500}?isDollarBtcTrade\(trade\)/.test(tradeActionSrc),
  "the single close refuses a dollar BTC sell before it prices it",
);
assert(
  /const closeable = inBook\.filter\([\s\S]{0,120}?!isDollarBtcTrade\(t\)/.test(tradeActionSrc),
  "close-everything skips the BTC holding and closes the rest",
);
assert(
  /\((?:posQuote|quote) === "USD" && String\(t\.symbol \|\| ""\)\.toUpperCase\(\) === "BTC"\)/.test(cycleSrc),
  "the cycle leaves a dollar BTC position alone",
);
const guardSrc = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
assert(
  /\((?:posQuote|quote) === "USD" && String\(t\.symbol \|\| ""\)\.toUpperCase\(\) === "BTC"\)/.test(guardSrc),
  "and so does the scheduled guard",
);
assert(
  /isDollarBtcTrade\(\{ symbol: r\.symbol, quote_asset: "USD" \}\)/.test(cycleSrc),
  "and the cycle never opens one",
);
const buySrc = Deno.readTextFileSync(new URL("../base44/functions/manualBuy/entry.ts", import.meta.url));
assert(/isDollarBtcTrade\(\{ symbol, quote_asset: "USD" \}\)/.test(buySrc), "nor can a manual buy");
const ordersSrc = Deno.readTextFileSync(new URL("../base44/shared/orders.ts", import.meta.url));
assert(/if \(refusesDollarBtcSell\(paramsIn\)\)/.test(ordersSrc), "and the order path refuses it last");
assert(
  /The dollar desk does not sell bitcoin/.test(ordersSrc) && /The dollar desk does not sell bitcoin/.test(tradeActionSrc),
  "the refusal says so in words on both paths",
);

console.log(`\nsources selftest passed: ${checks} checks`);
