// vps/significance_holdout.ts — do the fitted winners survive the untouched tape?
//
// The significance pass judges a vote on the fitted part of the tape (train +
// validation, the boards' first three quarters). Every board in this folder has
// always been read that way, and the last re-run of the daily board found ten
// candidates that pay after cost there — more than the three-year tape ever showed.
// Before any of them is taken seriously the obvious question has to be answered:
// do they still pay on the quarter no weight ever saw?
//
// This pass prices every candidate on both halves at a few holds and prints them
// side by side. A row whose fit column is green and whose holdout column is red was
// fitted, and the pattern in how many of them do that is the actual finding.
//
//   deno run --allow-read vps/significance_holdout.ts --timeframes 1d --holds 10,20,30
//
// Read-only research: it reads the cache the other studies built, places no orders
// and holds no keys. Nothing here changes the desk.

import { INDICATORS } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";

const COST = 0.0068; // 68 bps round trip, as everywhere in this folder
const FIT_END = 0.75; // train + validation, then the untouched quarter

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
// the tape the boards were measured on: the five majors by default, or the
// widened list a study named (the same flag the significance pass takes)
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const timeframes = hasFlag("--timeframes")
  ? argValue("--timeframes", "").split(",").map((s) => s.trim()).filter(Boolean)
  : ["1d"];
const holds = argValue("--holds", "10,20,30").split(",").map((s) => Number(s.trim())).filter((n) => n > 0);
const topN = Number(argValue("--top", "20")) || 20;

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number; }

async function load(symbol: string, tf: string): Promise<Candle[] | null> {
  try {
    return JSON.parse(await Deno.readTextFile(`vps/output/cache/${symbol}_${tf}.json`));
  } catch {
    return null;
  }
}

/** Net mean return a trade over one window: one position at a time, entered on the
 *  vote's bar, held H bars, paying the round trip once. */
function price(
  tapes: { closes: number[]; votes: Int8Array }[],
  H: number,
  fromFrac: number,
  toFrac: number,
): { net: number; trades: number } {
  let trades = 0, gross = 0;
  for (const { closes, votes } of tapes) {
    const n = closes.length;
    const lo = Math.floor(n * fromFrac);
    const hi = Math.floor(n * toFrac);
    let next = lo;
    for (let i = lo; i < hi; i++) {
      if (i < next) continue;
      const v = votes[i];
      if (v === 0 || i + H >= n) continue;
      next = i + H;
      trades++;
      gross += v * (closes[i + H] / closes[i] - 1);
    }
  }
  return { net: trades ? gross / trades - COST : 0, trades };
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(3)}%`;
const lines: string[] = [
  "# Do the fitted winners hold up on the untouched tape?",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.join(", ")} · Binance public klines from the`,
  `shared cache, no keys, no orders · cost ${(COST * 10000).toFixed(0)} bps a round trip · ` +
    `fitted part 0–${(FIT_END * 100).toFixed(0)}% of bars, holdout the rest`,
  "",
  "Every board in this folder keeps what is positive on train AND validation. This pass",
  "prices the same candidates on the quarter after that, at the holds the daily board",
  "was found to pay at. A candidate whose fitted column is positive and whose holdout",
  "column is not was fitted to the part it was chosen on.",
  "",
];
const json: Record<string, unknown> = { generated_at: new Date().toISOString(), cost: COST, timeframes: {} };

for (const tf of timeframes) {
  const cands = [...INDICATORS];
  // the composed engine goes on the board beside the pool, as everywhere
  const table = WEIGHTS_BY_TF[tf];
  if (table) {
    const members = table.map(([name, w]) => ({ w, votes: INDICATORS.find((i) => i.name === name)!.votes }));
    cands.push({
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
    });
  }

  const tapesOf = new Map<string, { closes: number[]; votes: Int8Array }[]>();
  for (const symbol of symbols) {
    const candles = await load(symbol, tf);
    if (!candles || candles.length < 400) continue;
    const closes = candles.map((c) => c.c);
    for (const ind of cands) {
      const arr = tapesOf.get(ind.name) || [];
      arr.push({ closes, votes: ind.votes(candles) });
      tapesOf.set(ind.name, arr);
    }
  }
  if (!tapesOf.size) continue;

  lines.push(`## ${tf}`, "");
  const H = holds[0];
  const header = ["Candidate", "Family"];
  for (const h of holds) header.push(`Fit ${h}`, `Hold ${h}`, `Δ ${h}`);
  lines.push(`| ${header.join(" | ")} |`);
  lines.push(`| --- | --- |${holds.map(() => " ---: | ---: | ---: |").join("")}`);

  const rows: Record<string, unknown>[] = [];
  for (const ind of cands) {
    const tapes = tapesOf.get(ind.name) || [];
    const cells: number[] = [];
    let fitMain = 0, mainTrades = 0;
    for (const h of holds) {
      const fit = price(tapes, h, 0, FIT_END);
      const out = price(tapes, h, FIT_END, 1);
      if (h === H) { fitMain = fit.net; mainTrades = fit.trades; }
      cells.push(fit.net * 100, out.net * 100, (out.net - fit.net) * 100);
    }
    rows.push({ name: ind.name, family: ind.family, cells, fitMain, trades: mainTrades });
  }
  // a vote that never fired has no P&L, not a P&L of zero: it cannot pay and must
  // not sit at the top of a board sorted by fitted return
  const live = rows.filter((r) => (r.trades as number) > 0);
  const silent = rows.length - live.length;
  // the board is read in the order the question is asked: the best fitted result
  // first, so its holdout column is right beside it
  live.sort((a, b) => (b.fitMain as number) - (a.fitMain as number));
  for (const r of live.slice(0, topN)) {
    const cells = (r.cells as number[]).map((x) => pct(x / 100));
    lines.push(`| ${r.name} | ${r.family} | ${cells.join(" | ")} |`);
  }
  lines.push("");

  // how many of the fitted positives keep their sign out of sample, at the first hold
  const fitted = live.filter((r) => (r.fitMain as number) > 0);
  const kept = fitted.filter((r) => ((r.cells as number[])[1] ?? 0) > 0);
  lines.push(
    `${fitted.length} of ${live.length} candidates that fired pay after cost on the fitted part at ${H} bars; ` +
      `${kept.length} of those ${fitted.length} still pay on the untouched quarter, and ` +
      `${fitted.filter((r) => ((r.cells as number[])[1] ?? 0) > (r.cells as number[])[0]).length} beat their own fitted figure there` +
      (silent ? ` (${silent} candidate${silent === 1 ? "" : "s"} never fired at this hold and are not counted)` : "") +
      ".",
    "",
  );
  (json.timeframes as Record<string, unknown>)[tf] = { holds, fitted: fitted.length, kept: kept.length, silent, rows: live };
}

lines.push(
  "## How to read this",
  "",
  "- `Fit` is net per trade on train + validation, after 68 bps: the part every board",
  "  in this folder is chosen on.",
  "- `Hold` is the same vote on the last quarter, which no weight saw.",
  "- `Δ` is `Hold − Fit`. A large negative Δ on a candidate that looked strong is the",
  "  signature of a fitted edge, and the count of them is the honest answer to",
  "  \"does this board generalise\".",
  "",
  "This is measurement, not a signal. It places no orders and holds no keys.",
);

await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/output/significance_holdout.json", JSON.stringify(json, null, 2));
await Deno.writeTextFile("vps/SIGNIFICANCE_HOLDOUT.md", lines.join("\n"));
console.log(lines.join("\n"));
