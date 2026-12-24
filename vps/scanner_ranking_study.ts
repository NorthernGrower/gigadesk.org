// vps/scanner_ranking_study.ts — does the scanner's SCORE order the payoff?
//
// Every earlier test asked whether the scanner picks the right side. The board
// the owner actually reads is a RANKING: rows sorted by score, top picks taken
// from the top. A score can be a poor side-picker and still be a fine ranking,
// and the reverse. This asks only the ranking question, cross-sectionally:
//
//   at each moment, across the 50 coins, does a higher score mean a better
//   forward trade than a lower one?
//
// The trade is the row's own side, so "signed return" is what the desk would
// have collected: side long takes the move, side short takes its mirror.
//
// Three readings per board:
//   1. the rank correlation (Spearman IC) between score and signed forward
//      return, averaged over moments — the standard measure of a ranking;
//   2. the payoff of the top 5 rows against the bottom 5, and against the
//      universe mean, at each moment;
//   3. the same IC against the RAW forward return, which asks whether the score
//      is really ranking momentum and the side is getting in its way.
//
//   deno run --allow-read vps/scanner_ranking_study.ts --symbols <list> \
//     --timeframes 1h,4h --step 48 --holds 12,24
//
// Read-only: it reads the cache the other studies built. No keys, no orders.
import { analyzeCoin } from "../base44/shared/strategy.ts";

const COST = 0.0068;
const BARS_PER_DAY: Record<string, number> = { "1h": 24, "4h": 6, "1d": 1 };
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
  : ["1h"];
const step = Number(argValue("--step", "48")) || 48;
const holds = argValue("--holds", "12,24").split(",").map((s) => Number(s.trim())).filter((n) => n > 0);
const WARM = 400;
const MAX_WINDOW = 800;

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

/** Spearman rank correlation, average ranks for ties. */
function spearman(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 8) return null;
  const rank = (vals: number[]) => {
    const idx = vals.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
    const r = new Array(n).fill(0);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(xs), ry = rank(ys);
  const mean = (n + 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mean, b = ry[i] - mean;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (!(dx > 0) || !(dy > 0)) return null;
  return num / Math.sqrt(dx * dy);
}

const lines: string[] = [
  "# Does the scanner's score order the payoff?",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · step ${step} bars · ` +
    `holds ${holds.join("/")} · cost ${COST * 10000} bps · fitted part 0-75% of bars, holdout the rest`,
  "",
  "The board is sorted by score and the top rows are taken. This asks whether that",
  "order means anything: the rank correlation between score and the signed forward",
  "return of the row's own side, averaged across moments, then the payoff of the top",
  "five rows against the bottom five and against the whole universe.",
  "",
];

for (const tf of timeframes) {
  const tapes: { symbol: string; candles: Candle[] }[] = [];
  for (const s of symbols) {
    try {
      const cs = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
      if (cs.length >= WARM + 200) tapes.push({ symbol: s, candles: cs });
    } catch { /* not cached */ }
  }
  if (tapes.length < 8) { lines.push(`## ${tf}`, "", `only ${tapes.length} coins cached — skipped`, ""); continue; }

  // a cross-section is coins AT THE SAME MOMENT. The tapes do not start
  // together (BTC at 2018-12, BONK at 2023-12), so indexing them by position
  // would put bars from different years in the same cross-section. Everything
  // below is indexed by the bar's own timestamp, on the union timeline.
  const at = tapes.map((t) => {
    const m = new Map<number, number>();
    t.candles.forEach((c, i) => m.set(c.t, i));
    return m;
  });
  const timeline = [...new Set(tapes.flatMap((t) => t.candles.map((c) => c.t)))].sort((a, b) => a - b);
  const cutT = timeline[Math.floor(timeline.length * 0.75)];
  lines.push(`## ${tf}`, "", `${tapes.length} coins · ${timeline.length} bars on the union timeline · ` +
    `fitted up to ${new Date(cutT).toISOString().slice(0, 10)}`, "");

  for (const H of holds) {
    // one row per (moment, coin): the scanner's score and side at that bar, and
    // what that side would have collected over the next H bars
    const moments: { t: number; score: number[]; signed: number[]; raw: number[]; syms: string[] }[] = [];
    for (let k = WARM; k < timeline.length; k += step) {
      const t = timeline[k];
      const score: number[] = [], signed: number[] = [], raw: number[] = [], syms: string[] = [];
      for (let ci = 0; ci < tapes.length; ci++) {
        const tape = tapes[ci];
        const i0 = at[ci].get(t);
        if (i0 === undefined || i0 < WARM) continue;
        if (i0 + H >= tape.candles.length) continue;
        // analyzeCoin reads the array it is given; 800 bars is more than the
        // longest lookback in the scanner and keeps a 70k-bar 1h tape from being
        // re-read on every moment
        const window = tape.candles.slice(Math.max(0, i0 + 1 - MAX_WINDOW), i0 + 1);
        const coin = { symbol: tape.symbol.replace("USDT", ""), name: tape.symbol, market_cap: 0, change24h: 0, change7d: 0, volume24h: 0 };
        let row: any = null;
        try {
          row = analyzeCoin(coin, window, { barsPerDay: BARS_PER_DAY[tf] || 24, timeframe: tf });
        } catch { row = null; }
        if (!row || !Number.isFinite(row.score) || !row.side) continue;
        const fwd = tape.candles[i0 + H].c / tape.candles[i0].c - 1;
        score.push(Number(row.score));
        raw.push(fwd);
        signed.push(row.side === "long" ? fwd : -fwd);
        syms.push(tape.symbol);
      }
      if (score.length >= 8) moments.push({ t, score, signed, raw, syms });
    }
    if (!moments.length) { lines.push(`hold ${H}: no moments`, ""); continue; }

    const bucket = (from: number, to: number) => {
      const ics: number[] = [], rawIcs: number[] = [];
      let top = 0, topN = 0, bot = 0, botN = 0, all = 0, allN = 0, topWins = 0;
      for (const m of moments) {
        const inBucket = to <= 0.75 ? m.t < cutT : m.t >= cutT;
        if (!inBucket) continue;
        const ic = spearman(m.score, m.signed);
        if (ic != null) ics.push(ic);
        const icRaw = spearman(m.score, m.raw);
        if (icRaw != null) rawIcs.push(icRaw);
        const order = m.score.map((s, i) => [s, i] as [number, number]).sort((a, b) => b[0] - a[0]);
        const k = Math.min(5, Math.floor(order.length / 5));
        for (let i = 0; i < k; i++) { top += m.signed[order[i][1]] - COST; topN++; if (m.signed[order[i][1]] > COST) topWins++; }
        for (let i = 0; i < k; i++) { bot += m.signed[order[order.length - 1 - i][1]] - COST; botN++; }
        for (let i = 0; i < order.length; i++) { all += m.signed[order[i][1]] - COST; allN++; }
      }
      const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
      return {
        n: ics.length,
        ic: avg(ics),
        icRaw: avg(rawIcs),
        topPct: topN ? (top / topN) * 100 : NaN,
        botPct: botN ? (bot / botN) * 100 : NaN,
        allPct: allN ? (all / allN) * 100 : NaN,
        topHit: topN ? (topWins / topN) * 100 : NaN,
        topN, botN, allN,
      };
    };

    const f = bucket(0, 0.75), h = bucket(0.75, 1);
    const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(3)}%` : "—");
    const ic = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "—");
    lines.push(
      `### hold ${H} bars`,
      "",
      "| Segment | moments | IC (score vs signed) | IC (score vs raw) | top 5 / trade | bottom 5 / trade | universe / trade | top-5 hit |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
      `| fitted (0-75%) | ${f.n} | ${ic(f.ic)} | ${ic(f.icRaw)} | ${pct(f.topPct)} | ${pct(f.botPct)} | ${pct(f.allPct)} | ${f.topHit.toFixed(1)}% |`,
      `| holdout (75-100%) | ${h.n} | ${ic(h.ic)} | ${ic(h.icRaw)} | ${pct(h.topPct)} | ${pct(h.botPct)} | ${pct(h.allPct)} | ${h.topHit.toFixed(1)}% |`,
      "",
      `top 5 ${f.topN} picks fitted / ${h.topN} holdout · bottom 5 ${f.botN} / ${h.botN} · universe ${f.allN} / ${h.allN}`,
      "",
    );
  }
}

lines.push(
  "## How to read this",
  "",
  "- IC is the Spearman rank correlation between the score and the trade it implies,",
  "  averaged across moments. 0 means the ranking is noise. A ranking worth",
  "  sorting a board by needs a positive IC that stays positive on the holdout;",
  "  +0.05 is weak but real, +0.10 is useful, and a negative IC means the board is",
  "  sorted the wrong way up.",
  "- The top-5 column is what a desk taking the highest-scoring rows would have",
  "  made a trade, after the round trip; the universe column is the same desk",
  "  taking every coin. A ranking pays when top 5 beats the universe.",
  "- Nothing here places an order. Read-only measurement.",
  "",
);
await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/SCANNER_RANKING_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
