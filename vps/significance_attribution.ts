// vps/significance_attribution.ts — is the payoff the read, or is it the drift?
//
// vps/significance_study.ts answers "does it beat chance, and does it pay". Its
// return ruler is a bare hold paying 68 bps, and a net figure alone cannot say
// where the money came from. Over eight years this tape rose, so a vote long more
// often than it is short is paid partly for being long — and the daily board is the
// one that pays, which is where that confound bites hardest.
//
// The split used here is per trade and exact. For every position taken, with vote v
// (+1 long, −1 short) and forward return r:
//
//   mean(v·r) = cov(v, r) + mean(v)·mean(r) = alpha + tilt · drift
//
// `drift` is what the positions' own long/short tilt earned from the market's
// average move on the same bars. `alpha` is what is left once that is taken out and
// the 68 bps are paid — the read's own contribution, and the only part a different
// tape has to reproduce.
//
//   deno run --allow-read vps/significance_attribution.ts
//
// Read-only research: it reads the cache the other studies built, places no orders
// and holds no keys. Nothing here changes the desk.

import { INDICATORS } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";

const COST = 0.0068; // 68 bps round trip, as everywhere in this folder
const HORIZONS = [3, 5, 10, 20, 30, 50, 100];
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const FIT_END = 0.75; // the boards' 50/25/25 cut: train + validation, then the last quarter

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number; }

async function load(symbol: string, tf: string): Promise<Candle[] | null> {
  try {
    return JSON.parse(await Deno.readTextFile(`vps/output/cache/${symbol}_${tf}.json`));
  } catch {
    return null;
  }
}

/** The composed engine's votes for one tape, exactly as the replay builds them. */
function composedVotes(candles: Candle[], tf: string): Int8Array {
  const members = WEIGHTS_BY_TF[tf].map(([name, w]) => ({
    w, votes: INDICATORS.find((i) => i.name === name)!.votes,
  }));
  const series = members.map((m) => m.votes(candles));
  const n = candles.length;
  const out = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < members.length; k++) s += members[k].w * series[k][i];
    out[i] = s >= 20 ? 1 : s <= -20 ? -1 : 0;
  }
  return out;
}

interface Cell {
  /** positions taken */
  trades: number;
  /** net mean return a trade, after cost — what a desk would collect */
  net: number;
  /** the part of it the positions' tilt earned from the market's average move */
  drift: number;
  /** net of cost: the read's own contribution, what another tape must reproduce */
  alpha: number;
  /** average vote across the positions taken: +1 all long, −1 all short */
  tilt: number;
}

/** One position at a time inside the window. The forward return `r` is the one an
 *  always-long position would have collected on the same bar, so the two are paired
 *  and the decomposition above holds exactly. */
function run(
  tapes: { closes: number[]; votes: Int8Array }[],
  H: number,
  fromFrac: number,
  toFrac: number,
): Cell {
  let trades = 0, sumVRet = 0, sumRet = 0, sumV = 0;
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
      const r = closes[i + H] / closes[i] - 1;
      trades++;
      sumVRet += v * r;
      sumRet += r;
      sumV += v;
    }
  }
  if (!trades) return { trades: 0, net: 0, drift: 0, alpha: 0, tilt: 0 };
  const meanRet = sumRet / trades;
  const tilt = sumV / trades;
  const gross = sumVRet / trades;
  const drift = tilt * meanRet;
  return {
    trades, tilt,
    net: gross - COST,
    drift,
    // cost comes off the read: a flat market still pays it
    alpha: gross - drift - COST,
  };
}

const pct = (x: number) => (x * 100).toFixed(3);
const lines: string[] = [
  "# Is the payoff the read, or the drift it sat on?",
  "",
  `Generated: ${new Date().toISOString()} · ${SYMBOLS.join(", ")} · Binance public klines from the ` +
    `shared cache, no keys, no orders · cost ${pct(COST)}% a round trip`,
  "",
  "`vps/significance_study.ts` prices every vote and finds the daily board is the one",
  "that pays. A net figure alone cannot say whether that is the read or the market's",
  "own rise under a long-biased vote, so this pass splits every trade in two:",
  "",
  "    mean(v·r) = cov(v, r) + mean(v)·mean(r) = alpha + tilt · drift",
  "",
  "`Drift` is what the positions' own long/short tilt earned from the market's average",
  "move on the same bars. `Alpha` is what is left once that is taken out and the 68 bps",
  "are paid — the read's own contribution, and the only part another tape must",
  "reproduce. A hold that pays 5% while the drift paid 6% has a negative alpha.",
  "",
  "The fitted part is the boards' first three quarters; `OOS` is the untouched last",
  "quarter, the only part that speaks for the next tape.",
  "",
];
const json: Record<string, unknown> = {
  generated_at: new Date().toISOString(), cost: COST, timeframes: {},
};

for (const tf of ["1d", "4h", "1h"]) {
  if (!WEIGHTS_BY_TF[tf]) continue;
  const tapes: { closes: number[]; votes: Int8Array }[] = [];
  for (const symbol of SYMBOLS) {
    const candles = await load(symbol, tf);
    if (!candles || candles.length < 400) continue;
    tapes.push({ closes: candles.map((c) => c.c), votes: composedVotes(candles, tf) });
  }
  if (!tapes.length) continue;

  lines.push(`## ${tf}`, "");
  lines.push("| Hold | Trades | Net / trade | Drift | Alpha | OOS trades | OOS net | OOS drift | OOS alpha |");
  lines.push("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const rows: Record<string, unknown>[] = [];
  for (const H of HORIZONS) {
    const fit = run(tapes, H, 0, FIT_END);
    const out = run(tapes, H, FIT_END, 1);
    if (!fit.trades) continue;
    lines.push(
      `| ${H} bars | ${fit.trades} | ${pct(fit.net)}% | ${pct(fit.drift)}% | ${pct(fit.alpha)}% | ` +
        `${out.trades} | ${pct(out.net)}% | ${pct(out.drift)}% | ${pct(out.alpha)}% |`,
    );
    rows.push({ horizon: H, fit, oos: out });
  }
  lines.push("");

  const fitTilt = (rows[0]?.fit as Cell | undefined)?.tilt ?? 0;
  lines.push(
    `On the fitted part the engine's positions average a tilt of ${fitTilt.toFixed(3)} ` +
      `(${fitTilt > 0 ? "net long" : "net short"}), so the drift column is ` +
      `${Math.abs(fitTilt).toFixed(2)} of the market's average move on the same bars.`,
    "",
  );
  (json.timeframes as Record<string, unknown>)[tf] = { rows };
}

lines.push(
  "## How to read this",
  "",
  "- `Net` is what a desk collects: the composed engine's own votes, one position at a",
  "  time, held the number of bars in the first column, after 68 bps.",
  "- `Drift` is the market's average move over the identical bars, multiplied by the",
  "  positions' average tilt. It is not a return the read produced.",
  "- `Alpha` is `Net − Drift`. Positive means the read beat the market at its own",
  "  exposure; negative means the market did the work and the read gave some back.",
  "- `OOS` columns are the untouched last quarter. Any weight in `WEIGHTS_BY_TF` was",
  "  fitted on the part before it, so this is the only column that is out of sample.",
  "",
  "This is measurement, not a signal. It places no orders and holds no keys.",
);

await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/output/significance_attribution.json", JSON.stringify(json, null, 2));
await Deno.writeTextFile("vps/SIGNIFICANCE_ATTRIBUTION.md", lines.join("\n"));
console.log(lines.join("\n"));
