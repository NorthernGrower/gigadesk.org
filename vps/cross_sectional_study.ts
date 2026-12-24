// vps/cross_sectional_study.ts — price every vote on the ruler the board uses.
//
// Every board in this folder ranks a vote by its TIME-SERIES hit rate: on one
// coin, how often its vote was right a few bars later. The scanner's board is a
// RANKING — rows sorted by score, the top taken — and that asks a different
// question: at one moment, across coins, does the coin this vote likes do better
// than the coin it dislikes? A vote can be right 54% of the time on every coin
// and still order the coins in a way with no payoff difference.
//
// So this prices each vote on the cross-sectional ruler:
//
//   at each moment, mean forward return of the coins voting +1 minus the coins
//   voting -1, over the same horizon. That is the spread a ranking built on this
//   vote would have earned per trade. Then its mean over the fitted part and over
//   the untouched quarter, with a t-statistic across moments.
//
// A vote is kept when its spread is positive on the fitted part AND on the
// holdout AND clears FDR on its t. That is the filter the tables have never been
// through.
//
//   deno run --allow-read vps/cross_sectional_study.ts --symbols <list> \
//     --timeframes 4h,1h --hold 6 --step 6
//
// Read-only: reads the cache the other studies built. No keys, no orders.
import { INDICATORS, type Indicator } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";
import { benjaminiHochberg, mean, stdev } from "./significance.ts";

const COST = 0.0068;
const INTERVAL_MS: Record<string, number> = { "1h": 3600000, "4h": 14400000, "1d": 86400000 };

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const timeframes = hasFlag("--timeframes")
  ? argValue("--timeframes", "").split(",").map((s) => s.trim())
  : ["4h"];
const step = Number(argValue("--step", "6")) || 6;
const HORIZONS = argValue("--hold", "6").split(",").map((s) => Number(s.trim())).filter((n) => n > 0);
const MIN_SIDE = 3;
const MIN_COINS = 20;
const MIN_BARS = 3000;
const FDR_Q = 0.1;

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

/** Every row of every board, so the tables can be rebuilt from one file. */
const dump: { tf: string; hold: number; step: number; coins: number; rows: any[] }[] = [];

/** The composed read as a candidate, so the engine is priced on the same ruler. */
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

const lines: string[] = [
  "# The pool on the cross-sectional ruler",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · step ${step} bars · ` +
    `horizons ${HORIZONS.join("/")} · cost ${COST * 10000} bps · fitted 0-75% of bars, holdout the rest`,
  "",
  "The scanner's board is a ranking. This prices each vote by what a ranking built",
  "on it would have earned: the mean forward return of the coins it votes long",
  "minus the coins it votes short, at the same moment. A vote that is right on",
  "every coin but orders them badly shows nothing here — which is the point.",
  "",
];

for (const tf of timeframes) {
  const tapes: { symbol: string; candles: Candle[]; closes: number[] }[] = [];
  for (const s of symbols) {
    try {
      const cs: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
      // a coin listed last month has no fitted part to be priced on: one short
      // tape would otherwise clip every other coin's window to its own length
      if (cs.length > MIN_BARS) tapes.push({ symbol: s, candles: cs, closes: cs.map((c) => c.c) });
    } catch { /* not cached */ }
  }
  if (tapes.length < 8) { lines.push(`## ${tf}`, "", `only ${tapes.length} coins cached — skipped`, ""); continue; }

  // A cross-section is coins AT THE SAME MOMENT. The tapes do not start together
  // (BTC at 2018-12, BONK at 2023-12), so indexing them by position would compare
  // bars from different years. Everything below is indexed by the bar's own
  // timestamp, and the timeline is the union of every coin's bars.
  const stepMs = INTERVAL_MS[tf];
  const at = tapes.map((t) => {
    const m = new Map<number, number>();
    t.candles.forEach((c, i) => m.set(c.t, i));
    return m;
  });
  const timeline = [...new Set(tapes.flatMap((t) => t.candles.map((c) => c.t)))].sort((a, b) => a - b);
  const cutT = timeline[Math.floor(timeline.length * 0.75)];

  const cands: Indicator[] = [...INDICATORS];
  if (WEIGHTS_BY_TF[tf]) cands.push(engineIndicator(tf));
  lines.push(`## ${tf}`, "", `${tapes.length} coins · ${cands.length} candidates`, "");

  for (const H of HORIZONS) {
    // every candidate's vote series, per coin, computed once
    const votes = new Map<string, Int8Array[]>();
    for (const ind of cands) votes.set(ind.name, tapes.map((t) => ind.votes(t.candles)));

    interface Row { name: string; family: string; fit: number; hold: number; pFit: number; pHold: number; nFit: number; nHold: number; }
    const rows: Row[] = [];

    for (const ind of cands) {
      const series = votes.get(ind.name)!;
      const spreads = { fit: [] as number[], hold: [] as number[] };
      const WARMUP = 500;
      for (let k = WARMUP; k < timeline.length; k += step) {
        const t = timeline[k];
        const tFwd = t + H * stepMs;
        const longs: number[] = [], shorts: number[] = [];
        let avail = 0;
        for (let ci = 0; ci < tapes.length; ci++) {
          const i0 = at[ci].get(t);
          if (i0 === undefined || i0 < 220) continue;
          const i1 = at[ci].get(tFwd);
          if (i1 === undefined) continue;
          avail++;
          const v = series[ci][i0];
          if (v === 0) continue;
          const r = tapes[ci].closes[i1] / tapes[ci].closes[i0] - 1;
          if (v === 1) longs.push(r); else shorts.push(r);
        }
        // a cross-section of six coins in 2019 is not the board we rank: the
        // screen only counts moments with at least twenty coins in the panel
        if (avail < MIN_COINS) continue;
        if (longs.length < MIN_SIDE || shorts.length < MIN_SIDE) continue;
        // a ranking built on this vote goes long the +1s and short the -1s. The
        // spread is kept GROSS, because that is the information in the ordering;
        // the cost table below charges it one round trip (the desk trades one
        // leg) and two (a dollar-neutral pair needs both).
        (t < cutT ? spreads.fit : spreads.hold).push(mean(longs) - mean(shorts));
      }
      const stat = (xs: number[]) => {
        if (xs.length < 8) return { m: NaN, p: 1, n: xs.length };
        const m = mean(xs);
        const sd = stdev(xs);
        const se = sd / Math.sqrt(xs.length);
        const tStat = se > 0 ? m / se : 0;
        // one-sided: is the spread above zero
        const p = 0.5 * (1 - erf(tStat / Math.SQRT2));
        return { m, p, n: xs.length };
      };
      const f = stat(spreads.fit), h = stat(spreads.hold);
      rows.push({ name: ind.name, family: ind.family, fit: f.m, hold: h.m, pFit: f.p, pHold: h.p, nFit: f.n, nHold: h.n });
    }

    const bh = benjaminiHochberg(rows.map((r) => (Number.isFinite(r.pFit) ? r.pFit : 1)), FDR_Q);
    rows.forEach((r, i) => { r.pFit = r.pFit; (r as any).q = bh.qvalue[i]; });

    const bps = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 10000).toFixed(1)}` : "—");
    rows.sort((a, b) => (b.hold - a.hold) || (b.fit - a.fit));
    // the tables are built from this file, so every row is kept, not just the
    // thirty the report prints
    dump.push({
      tf, hold: H, step, coins: tapes.length,
      rows: rows.map((r) => ({ name: r.name, family: r.family, fit: r.fit, hold: r.hold, q: (r as any).q, nFit: r.nFit, nHold: r.nHold })),
    });
    lines.push(
      `### hold ${H} bars`,
      "",
      `kept on this ruler (spread positive fitted AND holdout, q ≤ ${FDR_Q} fitted): ` +
        `**${rows.filter((r) => r.fit > 0 && r.hold > 0 && (r as any).q <= FDR_Q).length} of ${rows.length}**`,
      "",
      `A spread of +X bps means the coins this vote liked beat the ones it disliked by`,
      `X bps a trade, before any cost. One round trip is ${COST * 10000} bps; a`,
      `dollar-neutral pair pays two.`,
      "",
      "| Vote | Family | Spread fit (bps) | Spread hold (bps) | Net 1× fit | q (fit) | moments |",
      "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const r of rows.slice(0, 30)) {
      lines.push(`| ${r.name} | ${r.family} | ${bps(r.fit)} | ${bps(r.hold)} | ${bps(r.fit - COST)} | ${(r as any).q.toFixed(3)} | ${r.nFit}/${r.nHold} |`);
    }
    lines.push(
      "",
      `The composed read: ${bps(rows.find((r) => r.family === "engine")?.fit ?? NaN)} bps fitted, ` +
        `${bps(rows.find((r) => r.family === "engine")?.hold ?? NaN)} bps on the holdout.`,
      "",
    );
  }
}

function erf(x: number): number {
  const s = Math.sign(x);
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

lines.push(
  "## How to read this",
  "",
  "- The spread is per trade, in basis points, after two round trips (both legs of",
  "  the pair): what a long-short ranking built on that one vote would have made.",
  "  It is not the same number as that vote's own edge, and a vote can be positive",
  "  on one ruler and zero on the other.",
  "- q is Benjamini-Hochberg across every candidate on the board, so the width of",
  "  the search is paid for.",
  "- These moments overlap in time, so the t-statistic overstates its own precision;",
  "  read q as a screen, not a proof. The holdout column is the real check.",
  "- Nothing here places an order.",
  "",
);
await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/output/cross_sectional.json", JSON.stringify(dump, null, 2));
await Deno.writeTextFile("vps/CROSS_SECTIONAL_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
