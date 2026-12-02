// Self-test for the correlation cap. Run with
//   deno run --allow-read vps/correlation_selftest.ts
//
// The failure this file exists for: eight slots filled with coins that move
// together is one wager dressed as eight, so a book could be far more
// concentrated than its per-position cap suggested. The cap only ever refuses a
// new entry — no open position is closed, resized or touched.

import {
  returnsOf,
  correlation,
  correlationCluster,
  correlationCap,
  CORRELATION_MIN_BARS,
} from "../base44/shared/correlation.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// a stable pseudo-random walk: the same series every run
function series(seed: number, bars = 70, drift = 0.002) {
  let s = seed;
  let price = 100;
  const out: number[] = [];
  for (let i = 0; i < bars; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const shock = s / 2147483648 - 0.5;
    price = price * (1 + drift + shock * 0.02);
    out.push(price);
  }
  return out;
}

// ---- returns
assert(returnsOf([100, 110, 99]).length === 2, "two bars make two returns");
assert(Math.abs(returnsOf([100, 110])[0] - 0.1) < 1e-9, "a 10% move is a 10% return");
assert(returnsOf([]).length === 0, "no bars is no return");
assert(returnsOf([0, 100, 120]).length === 1, "a bar with no price is skipped, never a fake return");

// ---- correlation
const a = series(7);
const twin = a.map((v) => v * 1.7);
const other = series(99);
const inverted = a.map((v) => 1 / v);
const twinR = returnsOf(twin);
const selfR = returnsOf(a);
assert(correlation(selfR, selfR) > 0.999, "a chart with itself is one bet");
assert(correlation(selfR, twinR) > 0.999, "the same chart at another price is still one bet");
assert(Math.abs(correlation(selfR, returnsOf(other))) < 0.6, "an unrelated chart is a different bet");
assert(correlation(selfR, returnsOf(inverted)) < -0.99, "an inverted chart is the other side of the same bet");
assert(correlation([], []) === 0, "no series is no evidence");
assert(
  correlation(returnsOf(series(1, CORRELATION_MIN_BARS)), returnsOf(series(2, CORRELATION_MIN_BARS))) === 0,
  "a chart with too few bars is no evidence, never a block",
);
assert(correlation([0.01, 0.01, 0.01, 0.01, 0.01], [0.02, 0.02, 0.02, 0.02, 0.02]) === 0, "a flat chart has no variance to read");

// ---- the cluster
const map = new Map<string, number[]>([
  ["SOL", a],
  ["ETH", twin],
  ["DOGE", other],
  ["NEW", a],
]);
const open = [
  { symbol: "SOL", size_usd: 2000 },
  { symbol: "DOGE", size_usd: 2000 },
];
const cluster = correlationCluster({ symbol: "ETH", open, series: map, threshold: 0.7 });
assert(cluster.members.includes("SOL"), "a coin that moves with the entry joins its cluster");
assert(!cluster.members.includes("DOGE"), "an unrelated coin does not");
assert(cluster.usd === 2000, "the cluster counts the size of its members");
const unreadable = correlationCluster({ symbol: "ETH", open: [{ symbol: "XYZ", size_usd: 500 }], series: map, threshold: 0.7 });
assert(unreadable.members.length === 0, "a chart that cannot be read is never assumed correlated");
const noCandidate = correlationCluster({ symbol: "NONE", open, series: map, threshold: 0.7 });
assert(noCandidate.measured === false, "an entry with no chart of its own is not measured");

// ---- the cap
const refused = correlationCap({ symbol: "ETH", sizeUsd: 2000, open, series: map, equity: 10000, limitPct: 30, threshold: 0.7 });
assert(refused.ok === false, "a cluster over its share of the book is refused");
assert(/SOL/.test(refused.reason || ""), "and the reason names the coin it moves with");
assert(refused.cluster_usd === 4000 && refused.cap_usd === 3000, "the sizes it refuses on are both named");
const allowed = correlationCap({ symbol: "ETH", sizeUsd: 500, open, series: map, equity: 10000, limitPct: 30, threshold: 0.7 });
assert(allowed.ok === true, "an entry inside the share is allowed");
const off = correlationCap({ symbol: "ETH", sizeUsd: 5000, open, series: map, equity: 10000, limitPct: 0, threshold: 0.7 });
assert(off.ok === true && off.skipped === true, "a cap of 0 is off, never a block");
const blind = correlationCap({ symbol: "ETH", sizeUsd: 5000, open, series: new Map(), equity: 10000, limitPct: 30, threshold: 0.7 });
assert(blind.ok === true, "a chart that cannot be measured never blocks a trade");
const noFunds = correlationCap({ symbol: "ETH", sizeUsd: 5000, open, series: map, equity: 0, limitPct: 30, threshold: 0.7 });
assert(noFunds.ok === true, "and neither does a book with no funds to divide");
const alone = correlationCap({ symbol: "NEW", sizeUsd: 500, open: [], series: map, equity: 10000, limitPct: 30, threshold: 0.7 });
assert(alone.ok === true, "the first position of a cluster is never refused");

// ---- wiring: the cycle reads the cap from the book's own rules, and it is a
// refusal only, with no path that closes a position
const cycle = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(/correlationCap\(\{/.test(cycle), "the cycle applies the correlation cap");
assert(/correlation_cap_pct/.test(cycle), "and reads its share from the book's own rules");
assert(/correlation_threshold/.test(cycle), "and the correlation it needs");
const books = Deno.readTextFileSync(new URL("../base44/shared/bookRules.ts", import.meta.url));
assert(/"correlation_cap_pct"/.test(books) && /"correlation_threshold"/.test(books), "each book keeps its own cap");
const live = Deno.readTextFileSync(new URL("../base44/shared/deskRules.ts", import.meta.url));
assert(/correlation_cap_pct: 40/.test(live), "and the live desk has a default of its own");
// the cap is not a setting a reader can change: the panels no longer offer it, and
// they cannot save a value for it. It still runs at the share and threshold that
// were measured, so a book that never set it keeps the protection, and a value
// already saved in a book's rules is still honoured by the cycle.
const panelKeys = Deno.readTextFileSync(new URL("../src/lib/bookRules.js", import.meta.url));
assert(
  !/'correlation_cap_pct'/.test(panelKeys) && !/'correlation_threshold'/.test(panelKeys),
  "the panels save neither value, so neither can look set and be dropped",
);
for (const panel of ["PaperRules", "LiveRules"]) {
  const src = Deno.readTextFileSync(new URL(`../src/components/bot/${panel}.jsx`, import.meta.url));
  assert(!/correlation_cap_pct/.test(src), `the ${panel} panel carries no cap setting`);
}
assert(/"correlation_cap_pct"/.test(books), "while the book's own rule set still holds it");
assert(/correlation_cap_pct: 40/.test(live), "so a book with none saved keeps the measured 40%");

console.log(`\ncorrelation selftest passed: ${checks} checks`);
