// vps/round_trip_study.ts — what would the round trip have to be?
//
// Every study in this folder charges 68 bps a round trip: 34 bps a side, taker
// on both legs plus slippage. The wide-tape boards find the tables carry
// direction — 52-55% hit against a 50% base — and none clears that cost. This
// pass asks the other side of the question: the same votes gross of cost, on
// the fitted part and on the holdout quarter, in basis points a trade. That
// gross is the break-even round trip — the most a maker-only fill (no spread
// crossed) could pay and still leave the trade flat — and the ladder counts
// how many clear it on both parts at the same hold.
//
//   deno run --allow-read --allow-write vps/round_trip_study.ts --timeframes 4h,1h
//
// Read-only: reads the cache the significance pass built; no keys, no orders.
import { INDICATORS, type Indicator } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";

const FIT_END = 0.75; // train + validation; the holdout quarter is the rest
const HOLDS = [3, 5, 10]; // the same three the boards and the holdout read
const LADDER = [0, 10, 20, 32, 52, 68]; // round trips to test, in bps
const COST_BPS = 68; // 34 bps a side, the model every study charges

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const timeframes = hasFlag("--timeframes")
  ? argValue("--timeframes", "").split(",").map((s) => s.trim()).filter(Boolean)
  : ["4h", "1h"];

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number; }

/** Mean return a trade over one window, gross: one position at a time, entered
 *  on the vote's bar and held H bars. Basis points. */
function grossBps(
  tapes: { closes: number[]; votes: Int8Array }[],
  H: number,
  fromFrac: number,
  toFrac: number,
): { bps: number; trades: number } {
  let trades = 0, sum = 0;
  for (const { closes, votes } of tapes) {
    const n = closes.length;
    const lo = Math.floor(n * fromFrac), hi = Math.floor(n * toFrac);
    let next = lo;
    for (let i = lo; i < hi; i++) {
      if (i < next) continue;
      const v = votes[i];
      if (v === 0 || i + H >= n) continue;
      next = i + H;
      trades++;
      sum += v * (closes[i + H] / closes[i] - 1);
    }
  }
  return { bps: trades ? (sum / trades) * 10000 : 0, trades };
}

function engineIndicator(tf: string): Indicator {
  const table = WEIGHTS_BY_TF[tf];
  const members = table.map(([name, w]) => ({ w, votes: INDICATORS.find((i) => i.name === name)!.votes }));
  return {
    name: `v3_engine_${tf}`,
    family: "engine",
    votes: (cs) => {
      const series = members.map((m) => m.votes(cs));
      const out = new Int8Array(cs.length);
      for (let i = 0; i < cs.length; i++) {
        let s = 0;
        for (let k = 0; k < members.length; k++) s += members[k].w * series[k][i];
        out[i] = s >= 20 ? 1 : s <= -20 ? -1 : 0;
      }
      return out;
    },
  };
}

const fmt = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;
const lines: string[] = [
  "# What would the round trip have to be?",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · Binance public klines from the shared cache,`,
  `no keys, no orders · fitted part 0–${(FIT_END * 100).toFixed(0)}% of bars, holdout the rest ·`,
  "every figure gross of cost, in basis points a trade (100 bps = 1%)",
  "",
  `The cost model everywhere in this folder is ${COST_BPS} bps a round trip — 34 bps a side, taker on`,
  "both legs plus slippage. The wide-tape boards find the tables carry direction and",
  "none clears it. This pass asks the bound: what is the most a round trip could cost",
  "— a maker-only fill pays the venue's maker fee and crosses no spread — and still",
  "leave the trade flat? That number is the gross edge itself.",
  "",
  "A vote clears a cost when its gross beats it on the fitted part AND on the holdout",
  "quarter at the same hold: one green half is a fitted edge, not an edge.",
  "",
];
const json: Record<string, unknown> = {
  generated_at: new Date().toISOString(),
  fit_end: FIT_END, holds: HOLDS, ladder_bps: LADDER, cost_model_bps: COST_BPS,
  timeframes: {},
};

for (const tf of timeframes) {
  const table = WEIGHTS_BY_TF[tf];
  if (!table) continue;
  const cands: Indicator[] = [
    ...table.map(([name]) => INDICATORS.find((i) => i.name === name)!),
    engineIndicator(tf),
  ];

  const tapesOf = new Map<string, { closes: number[]; votes: Int8Array }[]>();
  for (const ind of cands) tapesOf.set(ind.name, []);
  let coinCount = 0, barsTotal = 0;
  for (const symbol of symbols) {
    let candles: Candle[] = [];
    try { candles = JSON.parse(await Deno.readTextFile(`vps/output/cache/${symbol}_${tf}.json`)); }
    catch { continue; }
    if (candles.length < 400) continue;
    coinCount++;
    barsTotal += candles.length;
    const closes = candles.map((c) => c.c);
    for (const ind of cands) tapesOf.get(ind.name)!.push({ closes, votes: ind.votes(candles) });
  }
  if (!coinCount) continue;

  const rows = cands.map((ind) => {
    const tapes = tapesOf.get(ind.name)!;
    const cells: number[] = [];
    let trades = 0;
    for (const h of HOLDS) {
      const fit = grossBps(tapes, h, 0, FIT_END);
      const hold = grossBps(tapes, h, FIT_END, 1);
      if (h === HOLDS[0]) trades = fit.trades;
      cells.push(fit.bps, hold.bps);
    }
    return { name: ind.name, family: ind.family, cells, trades };
  });

  // the ladder: how many of the table's votes clear each round trip on both
  // parts at the same hold (the engine is its own row and is not counted)
  const ladder: number[][] = LADDER.map((cost) =>
    HOLDS.map((_, k) =>
      rows.filter((r) =>
        r.family !== "engine" && r.cells[2 * k] > cost && r.cells[2 * k + 1] > cost
      ).length
    )
  );

  // the table is read best fitted gross at the shortest hold first
  const tableRows = rows.filter((r) => r.family !== "engine")
    .sort((a, b) => b.cells[0] - a.cells[0]);
  const engine = rows.find((r) => r.family === "engine")!;

  lines.push(`## ${tf} — ${coinCount} coins, ${barsTotal} bars, ${table.length} votes`, "");
  lines.push(
    "| Vote | Fit 3 | Hold 3 | Fit 5 | Hold 5 | Fit 10 | Hold 10 |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  const cellRow = (r: { name: string; cells: number[] }) =>
    `| ${r.name} | ${r.cells.map(fmt).join(" | ")} |`;
  lines.push(cellRow(engine));
  for (const r of tableRows) lines.push(cellRow(r));
  lines.push("");

  lines.push(
    "| Round trip | 3 bars | 5 bars | 10 bars |",
    "| --- | ---: | ---: | ---: |",
  );
  for (let i = 0; i < LADDER.length; i++) {
    lines.push(`| ${LADDER[i]} bps | ${ladder[i].map((n) => `${n} of ${table.length}`).join(" | ")} |`);
  }
  lines.push("");

  lines.push(
    `${engine.name} gross: fit ${fmt(engine.cells[0])} / hold ${fmt(engine.cells[1])} bps at 3 bars` +
      ` (fit ${fmt(engine.cells[4])} / hold ${fmt(engine.cells[5])} at 10). ` +
      `${tableRows.filter((r) => r.cells[0] > 0 && r.cells[1] > 0).length} of ${table.length} votes ` +
      `have a positive gross on both parts at 3 bars, ` +
      `${tableRows.filter((r) => r.cells[0] > 20 && r.cells[1] > 20).length} clear 20 bps on both.`,
    "",
  );

  (json.timeframes as Record<string, unknown>)[tf] = {
    coins: coinCount, bars: barsTotal, holds: HOLDS, ladder_bps: LADDER, ladder, rows,
  };
}

lines.push(
  "## How to read this",
  "",
  "- Every figure is gross of cost, basis points a trade. It is the round trip the",
  "  trade could pay and still be flat — its break-even cost.",
  "- `Fit` is the first 75% of the bars (the part every board is chosen on); `Hold`",
  "  is the untouched last quarter.",
  "- A maker-only fill crosses no spread, so its round trip is the venue's maker",
  "  fee on both legs — around 20–30 bps at standard spot rates, not the 68 bps",
  "  the taker model charges. 0 bps is the absolute bound: no fee at all.",
  "- The tables the scanner reads are the votes the significance boards kept; the",
  "  composed engine row is shown beside them and is not counted in the ladder.",
  "",
  "This is measurement, not a signal. It places no orders and holds no keys.",
);

await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/output/round_trip.json", JSON.stringify(json, null, 2));
await Deno.writeTextFile("vps/ROUND_TRIP_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
