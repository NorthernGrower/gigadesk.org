// Self-test for the equity chart reset from today. A reset that clears the
// wrong days, or the wrong desk's or book's candles, would wipe a chart the
// other desk is still reading; and today's candle seeded with the wrong figure
// would make the chart jump back to the starting balance.
//   deno run --allow-read vps/equitychart_selftest.ts
// Pure functions, synthetic inputs, non-zero exit on the first failed assertion.

import { candleOwner, dayOf, daysBefore, seedFrom, todayDay } from "../base44/shared/equityChart.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// ---- one owner key per desk and book: the panel's four keys
assert(candleOwner("u1", "paper", "USD") === "u1", "the paper dollar chart is the user's own key");
assert(candleOwner("u1", "live", "USD") === "u1|live", "the live dollar chart has its own key");
assert(candleOwner("u1", "paper", "BTC") === "u1|btc", "the paper bitcoin chart has its own key");
assert(candleOwner("u1", "live", "BTC") === "u1|livebtc", "and the live bitcoin chart has its own");
assert(candleOwner("u1", "paper", "btc") === "u1|btc", "the book is read in any case");
assert(candleOwner("u1", "LIVE", "BTC") === "u1|livebtc", "and so is the desk");
assert(candleOwner("u1", undefined, undefined) === "u1", "no desk and no book is the paper dollar chart");
assert(candleOwner("", "live", "BTC") === "", "no user is no key, never one chart shared by everyone");

const keys = [
  candleOwner("u1", "paper", "USD"),
  candleOwner("u1", "live", "USD"),
  candleOwner("u1", "paper", "BTC"),
  candleOwner("u1", "live", "BTC"),
];
assert(new Set(keys).size === 4, "the four charts never share a key: one reset cannot clear another");
assert(keys.every((k) => k.startsWith("u1")), "and every key belongs to that user alone");
assert(
  candleOwner("u2", "paper", "USD") !== candleOwner("u1", "paper", "USD"),
  "another user's chart is another key",
);

// ---- today is read in UTC, and a candle by its own date part
assert(todayDay(new Date("2025-03-04T23:59:59Z")) === "2025-03-04", "today is the UTC day, never a local one");
assert(todayDay(new Date("2025-03-05T00:00:00Z")) === "2025-03-05", "and it rolls over at midnight UTC");
assert(todayDay(new Date("nonsense")) === "", "an unreadable clock is no day at all");
assert(dayOf({ day: "2025-03-04T12:00:00.000Z" }) === "2025-03-04", "a stored candle's day is its date part");
assert(dayOf({ day: "2025-03-04" }) === "2025-03-04", "a bare day reads as it is");
assert(dayOf(null) === "", "no candle is no day");

// ---- a reset removes every earlier day, and never today's own candle
const today = "2025-03-04";
const candles = [
  { day: "2025-03-01" },
  { day: "2025-03-02" },
  { day: "2025-03-03" },
  { day: "2025-03-04" },
];
const stale = daysBefore(candles, today);
assert(stale.join(",") === "2025-03-01,2025-03-02,2025-03-03", "a reset removes every day before today");
assert(!stale.includes(today), "and never today's own candle, which the chart starts from");
assert(daysBefore(candles, today).join(",") === stale.join(","), "the same history resets the same way twice");
assert(daysBefore([], today).length === 0, "no candles is nothing to remove");
assert(daysBefore(candles, "").length === 0, "no today is nothing to remove");
assert(daysBefore([{ day: today }], today).length === 0, "today alone leaves nothing to remove");
assert(daysBefore([{ day: "2025-03-05" }], today).length === 0, "a candle after today is left alone");
assert(
  daysBefore([{ day: "2025-03-03T18:30:00.000Z" }], today).join(",") === "2025-03-03",
  "a candle with a time still resets by its day",
);
assert(daysBefore([{ day: "" }, null], today).length === 0, "a row with no day removes nothing");
assert(
  daysBefore([{ day: "2025-03-02" }, { day: "2025-03-02" }], today).length === 1,
  "a day is removed once, however many rows carry it",
);

// ---- today's candle starts at the figure the desk shows now, not the start
assert(seedFrom(10570.123456, "USD") === 10570.12, "a dollar candle seeds at the cent");
assert(seedFrom(10570.126, "USD") === 10570.13, "and rounds, never truncates");
assert(seedFrom(0.00123456789, "BTC") === 0.00123457, "a bitcoin candle seeds at eight places");
assert(seedFrom("10570.5", "USD") === 10570.5, "a figure that arrives as text still seeds");
assert(seedFrom(null, "USD") === null, "no figure seeds no candle");
assert(seedFrom(0, "USD") === null, "a zero balance seeds no candle");
assert(seedFrom(-5, "USD") === null, "never a negative one");
assert(seedFrom(NaN, "BTC") === null, "and never an unreadable one");

// ---- the reset itself: reads from the source, so dropping it breaks the
// suite instead of the chart
const resetSrc = Deno.readTextFileSync(
  new URL("../base44/functions/resetEquityChart/entry.ts", import.meta.url),
);
const panelSrc = Deno.readTextFileSync(
  new URL("../src/components/dashboard/EquityPanel.jsx", import.meta.url),
);
assert(/daysBefore\(candles, day\)/.test(resetSrc), "the reset removes the earlier days only");
assert(
  /EquityCandle\.deleteMany\(\{ owner, day: \{ \$in: batch \} \}\)/.test(resetSrc),
  "and only this desk's and book's own candles",
);
assert(
  /EquityCandle\.deleteMany\([^)]*day: \{ \$lt/.test(resetSrc) === false,
  "never by a day range that could take today's candle with it",
);
assert(/key: \['owner', 'day'\]/.test(resetSrc), "today's candle is seeded under the key the cycle writes");
assert(/open: seeded,[\s\S]*close: seeded,/.test(resetSrc), "seeded flat, so its open is the figure on the desk");
assert(
  !/entities\.(?:Trade|BotConfig|Alert|Lesson)/.test(resetSrc),
  "a chart reset never touches a trade, a balance, an alert or a lesson",
);
assert(/"?dry_run"?/.test(resetSrc), "and it can be asked what it would remove without removing it");
assert(/base44\.functions\.invoke\('resetEquityChart'/.test(panelSrc), "the chart's own button calls the reset");
assert(
  /\|livebtc/.test(panelSrc) && /\|btc/.test(panelSrc) && /\|live/.test(panelSrc),
  "and the panel reads the same three suffixed keys the reset clears",
);
assert(
  /historyCaches\.delete\(/.test(panelSrc),
  "the button drops the chart's cached history, so the reset is what it shows",
);

console.log(`\nequity chart selftest passed: ${checks} checks`);
