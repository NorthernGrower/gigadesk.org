// Self-test for the always-take top-picks selection: run with
//   deno run vps/toppicks_selftest.ts
// Pure function, synthetic rows, non-zero exit on the first failed assertion.

import { entryReady, pickTopPicks, topPickRoom, topPickSlots } from "../base44/shared/topPicks.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const row = (symbol: string, score: number, extra: any = {}) => ({
  symbol,
  score,
  entry: 100,
  stop: 95,
  side: "long",
  ...extra,
});

const rows = [
  row("A", 55),
  row("B", 92),
  row("C", 71),
  row("D", 88),
  row("E", 60),
  row("F", 80),
];

// takes the highest scores, in order
const top3 = pickTopPicks(rows, { blocked: new Set(), openSymbols: new Set(), count: 3 });
assert(top3.length === 3, "three picks returned");
assert(top3[0].symbol === "B" && top3[1].symbol === "D" && top3[2].symbol === "F", "highest scores first");
assert(top3.every((r: any) => r.top_pick === true), "every pick is marked");

// blocked and open symbols are skipped
const blocked = pickTopPicks(rows, {
  blocked: new Set(["B"]),
  openSymbols: new Set(["D"]),
  count: 3,
});
assert(blocked.map((r: any) => r.symbol).join(",") === "F,C,E", "blocked and open symbols are skipped");

// a row without usable levels is skipped
const noLevels = pickTopPicks([row("X", 99, { stop: 100 }), row("Y", 50)], {
  blocked: new Set(),
  openSymbols: new Set(),
  count: 2,
});
assert(noLevels.length === 1 && noLevels[0].symbol === "Y", "a stop on the wrong side is refused");

// shorts are skipped unless the venue can short
const withShort = [row("S", 99, { side: "short" }), row("L", 90)];
assert(pickTopPicks(withShort, { blocked: new Set(), openSymbols: new Set(), count: 2 }).length === 1,
  "a short is skipped when shorts are off");
assert(pickTopPicks(withShort, { blocked: new Set(), openSymbols: new Set(), count: 2, allowShorts: true }).length === 2,
  "a short is kept when shorts are allowed");

// duplicates keep the higher score
const dupes = [row("A", 50), row("A", 90)];
const deduped = pickTopPicks(dupes, { blocked: new Set(), openSymbols: new Set(), count: 5 });
assert(deduped.length === 1 && deduped[0].score === 90, "duplicates collapse to the best row");

// count bounds
assert(pickTopPicks(rows, { blocked: new Set(), openSymbols: new Set(), count: 0 }).length === 0,
  "a zero count returns nothing");
assert(pickTopPicks(rows, { blocked: new Set(), openSymbols: new Set(), count: 99 }).length === 6,
  "the count is capped at ten, and never exceeds the rows available");
assert(pickTopPicks([], { blocked: new Set(), openSymbols: new Set(), count: 5 }).length === 0,
  "no rows is no picks");

// entry timing: near the mean is ready, extended is not
const at = (price: number, ema20: number, atr: number, rsi: number, side = "long") =>
  row("T", 80, { side, price, entry: price, indicators: { ema20, atr, rsi } });

assert(entryReady(at(100, 99.6, 1, 55)), "a long near its 20 EMA is ready");
assert(!entryReady(at(104, 100, 2, 60)), "a long two ATR above its 20 EMA waits");
assert(entryReady(at(100, 99.6, 1, 74)), "RSI below 75 does not block a long");
assert(!entryReady(at(100, 100, 1, 78)), "RSI at 78 waits for a long");
assert(entryReady(at(99, 100, 2, 45, "short")), "a short near its 20 EMA is ready");
assert(!entryReady(at(92, 100, 2, 45, "short")), "a short four ATR below its 20 EMA waits");
assert(!entryReady(at(100, 100, 1, 22, "short")), "RSI at 22 waits for a short");
assert(entryReady(row("N", 70)), "a row without indicators is not blocked");

const extended = [row("H", 99, { price: 110, entry: 110, indicators: { ema20: 100, atr: 2, rsi: 60 } }), row("K", 70)];
const timed = pickTopPicks(extended, { blocked: new Set(), openSymbols: new Set(), count: 2, requireEntry: true });
assert(timed.length === 1 && timed[0].symbol === "K", "requireEntry skips the extended pick");
assert(pickTopPicks(extended, { blocked: new Set(), openSymbols: new Set(), count: 2 }).length === 2,
  "without requireEntry both rows are taken");

// ---- the count is the count: a board full of eligible rows never returns more
const many = Array.from({ length: 12 }, (_, i) => row(`M${i}`, 50 + i));
for (const count of [1, 2, 3, 5, 10]) {
  const got = pickTopPicks(many, { blocked: new Set(), openSymbols: new Set(), count });
  assert(got.length === count, `count ${count} of twelve eligible rows returns ${count}`);
  assert(got.every((r: any) => r.top_pick === true), `count ${count}: every row returned is a pick`);
}
// ... and the two-sided fill can never add one beyond it either
const oneSided = [...many.slice(0, 6).map((r: any) => r), row("SHORT1", 49, { side: "short" })];
for (const count of [1, 2, 3]) {
  const got = pickTopPicks(oneSided, { blocked: new Set(), openSymbols: new Set(), count, allowShorts: true });
  assert(got.length === count, `count ${count} with a short available still returns ${count}`);
  // one slot has no room for both sides: the swap only happens with two or more
  if (count > 1) assert(got.some((r: any) => r.side === "short"), `count ${count} with a short available keeps the other side`);
}
// a count above ten is clamped to ten, like the panel and the cycle both clamp it
assert(pickTopPicks(many, { blocked: new Set(), openSymbols: new Set(), count: 40 }).length === 10,
  "the count is never more than ten, however many are asked for");

// ---- each of the four books reads its own count. Read from the source, so a
// book wired to another's setting breaks the suite instead of the desk.
const cycleSrc = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(
  /const topCount = \(view\) => Math\.max\(1, Math\.min\(10, Number\(view\.always_take_count\) \|\| 5\)\)/.test(cycleSrc),
  "the cycle clamps the count it reads, one to ten",
);
for (const [view, where] of [
  ["liveView", "the live dollar book"],
  ["paperView", "the paper dollar book"],
  ["paperBtcView", "the paper Bitcoin book"],
  ["liveBtcView", "the live Bitcoin book"],
] as [string, string][]) {
  assert(new RegExp(`topCount\\(${view}\\)`).test(cycleSrc), `${where} takes its own top-picks count`);
}
assert(
  /topPicksFor\(tradableLive, "live", topCount\(liveView\)\)/.test(cycleSrc),
  "the live dollar picks are its own list, its own desk and its own count",
);
assert(
  /topPicksFor\(tradable, "paper", topCount\(paperView\), liveSymbols\)/.test(cycleSrc),
  "the paper dollar picks are its own",
);
assert(
  /topPicksFor\(btcTradable, "paper", topCount\(paperBtcView\), undefined, true\)/.test(cycleSrc),
  "the paper Bitcoin picks are its own",
);
assert(
  /topPicksFor\(btcTradableLive, "live", topCount\(liveBtcView\), undefined, true, true\)/.test(cycleSrc),
  "the live Bitcoin picks read a backfill pool, so a sizing refusal does not leave a slot empty",
);
// the panels save the count into the book being edited, never into the other
const bookRulesSrc = Deno.readTextFileSync(new URL("../src/lib/bookRules.js", import.meta.url));
assert(/always_take_count/.test(bookRulesSrc), "the count is one of a book's own saved rules");
const paperPanel = Deno.readTextFileSync(new URL("../src/components/bot/PaperRules.jsx", import.meta.url));
const livePanel = Deno.readTextFileSync(new URL("../src/components/bot/LiveRules.jsx", import.meta.url));
for (const [name, src] of [["paper", paperPanel], ["live", livePanel]] as [string, string][]) {
  assert(
    /always_take_count: Math\.max\(1, Math\.min\(10, Math\.round\(Number\((?:paper|live)\.always_take_count\) \|\| 5\)\)\)/.test(src),
    `the ${name} panel saves the count it shows, clamped one to ten`,
  );
  assert(
    /always_take_count: (?:view|lr)\.always_take_count \?\? 5/.test(src),
    `the ${name} panel shows this book's own count`,
  );
}

// ---- the number is the TOTAL open picks for that desk and book, not per cycle:
// with its number already open a desk takes nothing, and one closing frees one
assert(topPickRoom({ count: 2, open: 0 }) === 2, "a desk with nothing open may take its whole number");
assert(topPickRoom({ count: 2, open: 1 }) === 1, "one closing frees exactly one place");
assert(topPickRoom({ count: 2, open: 2 }) === 0, "and with its number already open it takes nothing");
assert(topPickRoom({ count: 2, open: 5 }) === 0, "more open than the number never opens another");
assert(topPickRoom({ count: 0, open: 0 }) === 0, "a count of zero takes nothing");
assert(topPickRoom({}) === 0, "no arguments, no picks");
assert(topPickRoom({ count: 50, open: 0 }) === 10, "the number is still clamped to ten");
assert(topPickSlots({ count: 5, openTop: 1, maxOpen: 8, openBook: 1, pending: 0 }) === 4, "three plus an open pick refills to five");
assert(topPickSlots({ count: 5, openTop: 2, maxOpen: 8, openBook: 2, pending: 2 }) === 3, "pending approvals hold a slot");
assert(topPickSlots({ count: 5, openTop: 0, maxOpen: 1, openBook: 0, pending: 0 }) === 1, "max open positions remains a cap");
assert(topPickSlots({ count: 5, openTop: 5, maxOpen: 8, openBook: 5, pending: 0 }) === 0, "a full count opens nothing");
const poolRows = Array.from({ length: 8 }, (_, i) => row(`P${i}`, 95 - i));
assert(
  pickTopPicks(poolRows, { blocked: new Set(), openSymbols: new Set(), count: 2, minScore: 70, pool: true }).length === 8,
  "the backfill pool returns every eligible ranked row beyond the requested count",
);
const priority = [row("PLAIN", 95), row("PAID", 70, { paid_long: { priority: true, tie: 0 } })];
assert(
  pickTopPicks(priority, { blocked: new Set(), openSymbols: new Set(), count: 1 })[0].symbol === "PAID",
  "a recovered 4h long signal ranks ahead of a plain row above the same score bar",
);
// every desk and book asks the room from its own open top picks, so the count
// is a total and never a per-cycle number
assert(
  /const room = topPickRoom\(\{ count, open: openTop \}\)/.test(cycleSrc),
  "every desk and book caps its picks at what it already has open",
);
// a proposal is a position the moment it is taken: counting only the open rows
// let approve mode open two more each cycle, so the desk ran past its number
assert(
  /const openTop = openTopPicksFor\(desk, btc\)/.test(cycleSrc) &&
    /\[\.\.\.stillOpen, \.\.\.pending\]\.filter\(/.test(cycleSrc),
  "the count is taken from positions still open after this pass's closes, never the pre-close snapshot",
);
assert(
  /t\.entry_source === "top_pick"/.test(cycleSrc),
  "counting the picks the rule opened, never a hand buy or an import",
);

// ---- the picks force the trades: the cycle applies no entry-readiness wait of
// its own. minScore is each book's own score bar, and a board with nothing over
// it opens nothing — those two rules together are what the owner turned on
assert(
  !/requireEntry:\s*true/.test(cycleSrc),
  "the bot cycle never waits for entry timing before taking a top pick",
);
// the picks arm on score, not on a chase: a setup stretched from its mean still
// buys, while the same board under the book's score bar opens nothing
const forcedPicks = pickTopPicks([row("STRETCH", 99, { price: 110, entry: 110, indicators: { ema20: 100, atr: 2, rsi: 60 } }), row("MEAN", 70)], {
  blocked: new Set(),
  openSymbols: new Set(),
  count: 5,
  minScore: 70,
});
assert(forcedPicks.length === 2 && forcedPicks[0].symbol === "STRETCH", "the stretched setup buys without waiting for its entry");
const barredPicks = pickTopPicks([row("STRETCH", 99, { price: 110, entry: 110, indicators: { ema20: 100, atr: 2, rsi: 60 } }), row("MEAN", 70)], {
  blocked: new Set(),
  openSymbols: new Set(),
  count: 5,
  minScore: 80,
});
assert(barredPicks.length === 1 && barredPicks[0].symbol === "STRETCH", "and a row under the score bar is not bought");
const noPicks = pickTopPicks([row("A", 55), row("B", 60)], { blocked: new Set(), openSymbols: new Set(), count: 5, minScore: 70 });
assert(noPicks.length === 0, "and with nothing over the user's score bar no position opens");
// a score exactly ON the bar is taken: the bar is a floor, not a ceiling to beat
const onTheBar = pickTopPicks([row("ON", 70), row("UNDER", 69.5)], {
  blocked: new Set(),
  openSymbols: new Set(),
  count: 5,
  minScore: 70,
});
assert(onTheBar.length === 1 && onTheBar[0].symbol === "ON", "a coin scoring exactly the bar is taken, one under it is not");
// a bar of 0 is the owner switching the bar off, so nothing is filtered by score
const noBar = pickTopPicks([row("A", 10), row("B", 5)], { blocked: new Set(), openSymbols: new Set(), count: 5, minScore: 0 });
assert(noBar.length === 2, "a bar of 0 filters nothing by score");
assert(
  /const view = btc\n\s+\? \(desk === "live" \? liveBtcView : paperBtcView\)\n\s+: \(desk === "live" \? liveView : paperView\)/.test(cycleSrc) &&
    /minScore: scoreBarFor\(view\)/.test(cycleSrc),
  "every book's picks read its own score bar, through the one reader",
);
// the reader takes the owner's figure exactly: 0 is no bar and 100 is a perfect
// score, and only a missing or unreadable value falls back to the tested 70
assert(
  /const scoreBarFor = \(view\) => \{[\s\S]*?if \(!Number\.isFinite\(raw\)\) return 70;[\s\S]*?Math\.max\(0, Math\.min\(100, raw\)\)/.test(cycleSrc),
  "the score bar is used exactly as saved, defaulting to 70 only when it is unreadable",
);
// and the desk says when the bar is what stood it down, on both live books
assert(
  /liveTopOnly && liveBestScore < liveBar/.test(cycleSrc),
  "the live dollar book names its score bar when nothing on the board reaches it",
);
assert(
  /No coin reached your \$\{liveBar\} score bar this cycle/.test(cycleSrc),
  "in words that say the bar did its job, with the best score beside it",
);
assert(
  /liveBtcView\.always_take_top === true[\s\S]*?btcBestLong < btcBar/.test(cycleSrc),
  "and the live Bitcoin book says the same of its own bar, measured on the longs it can take",
);

// ---- the option is a mode, not one more source: with it on, the picks are the
// desk's only buys — no scored gate, V3 plan or harmonic pattern may add a coin
// or take a pick's place, on any of the four books
for (const mode of ["liveTopOnly", "paperTopOnly", "btcTopPaperOnly", "btcTopLiveOnly"]) {
  assert(
    new RegExp(`const ${mode} = .*always_take_top === true`).test(cycleSrc),
    `${mode} is switched on by the rule the panel sets for the desk`,
  );
  const guarded =
    (cycleSrc.match(new RegExp(`!${mode}`, "g")) || []).length +
    (cycleSrc.match(new RegExp(`${mode}\\s*\\?\\s*\\[\\]`, "g")) || []).length;
  assert(
    guarded === 3,
    `${mode} stands the gated, harmonic and V2 sources down, and all three are guarded`,
  );
}

// ---- the live mode is the book's own rule, never the account's: with the same
// rules on, the live desk picks the same coins as paper. A locked key or an
// account on another venue decides the order, not the pick — and when it blocks,
// the desk names the gate in the way instead of a pick vanishing silently
assert(
  /const liveTopOnly = liveView\.always_take_top === true/.test(cycleSrc),
  "the live top-picks mode is the book's own rule",
);
assert(
  !/const liveTopOnly = liveReady &&/.test(cycleSrc),
  "and never the account's, so a locked key does not change the picks",
);
assert(
  /entry_blocked: liveEntryBlocked/.test(cycleSrc),
  "when the account cannot fire, the cycle says which gate is in the way",
);
assert(
  /const liveEntryBlocked = !live\.conn/.test(cycleSrc) === false,
  "the gate is not a const inside the scan block the response cannot read",
);
assert(
  cycleSrc.indexOf("let liveEntryBlocked = null;") > 0 &&
    cycleSrc.indexOf("let liveEntryBlocked = null;") < cycleSrc.indexOf('stage = "scan"'),
  "it is declared outside the scan block, so a light cycle still reports it",
);

// ---- the cycle imports every shared name it uses. topPickRoom was called in
// the entry pass and never imported, so every cycle threw "scan: topPickRoom is
// not defined" before it could buy anything. Named, so the next one is caught
// here instead of on the desk.
const sharedDir = new URL("../base44/shared/", import.meta.url);
const head = cycleSrc.slice(0, cycleSrc.indexOf("const DEFAULT_CONFIG"));
const missing: string[] = [];
for (const entry of Deno.readDirSync(sharedDir)) {
  if (!entry.name.endsWith(".ts")) continue;
  const text = Deno.readTextFileSync(new URL(entry.name, sharedDir));
  for (const m of text.matchAll(/export (?:function|const) ([a-zA-Z_][\w]*)/g)) {
    const name = m[1];
    if (!new RegExp(`(?<![\\w.])${name}\\s*[({]`).test(cycleSrc)) continue;
    if (!new RegExp(`(?<![\\w])${name}(?![\\w])`).test(head)) missing.push(`${name} (${entry.name})`);
  }
}
assert(missing.length === 0, `the cycle imports every shared name it uses: ${missing.join(", ") || "none missing"}`);

console.log("top-picks selftest passed");
