// vps/table_size_study.ts — how many votes should the composed read hold?
//
// The cross-sectional rebuild (vps/CROSS_SECTIONAL_REBUILD.md) left one question
// open. The new tables order the coins correctly on the fitted part (IC 0.033
// against the old table's -42 bps spread) but the out-of-sample IC is still ~0,
// and a 34-vote blend of signals each worth a few hundredths is a near-zero with
// less variance, not a signal.
//
// This asks the question directly: for a table built from the N strongest votes
// (ranked by the WEAKER of their two halves, so nothing is in on one good
// segment), does the composed read rank the coins better? It tests N = 4, 6, 8,
// 12, 20 and all, on the same tape and the same moments, and reports the rank
// correlation of the composed score against the forward return, plus what a
// long-short read built on it would have made.
//
// It reads vps/output/cross_sectional.json (the spreads) and the cache. It does
// not touch direction.ts: the winning size is applied only if one wins.
//
//   deno run --allow-read vps/table_size_study.ts --symbols <list> --timeframe 4h --hold 6 --step 6
//
// Read-only: no keys, no orders.
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";

const COST = 0.0068;

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const tf = argValue("--timeframe", "4h");
const HOLD = Number(argValue("--hold", "6")) || 6;
const STEP = Number(argValue("--step", "6")) || 6;
const MIN_BARS = 3000;
const SIZES = [4, 6, 8, 12, 20, 999];

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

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
  const rx = rank(xs), ry = rank(ys), mean = (n + 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mean, b = ry[i] - mean;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (!(dx > 0) || !(dy > 0)) return null;
  return num / Math.sqrt(dx * dy);
}

const cross = JSON.parse(await Deno.readTextFile("vps/output/cross_sectional.json"));
const board = cross.find((b: any) => b.tf === tf);
if (!board) { console.error(`no cross-sectional board for ${tf}`); Deno.exit(1); }
const scored = board.rows
  .filter((r: any) => r.family !== "engine" && r.name !== "chassis_location")
  .filter((r: any) => Number.isFinite(r.fit) && Number.isFinite(r.hold) && r.fit > 0 && r.hold > 0 && r.q <= 0.1)
  .sort((a: any, b: any) => Math.min(b.fit, b.hold) - Math.min(a.fit, a.hold));

const tapes: { candles: Candle[]; closes: number[] }[] = [];
for (const s of symbols) {
  try {
    const cs: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
    if (cs.length > MIN_BARS) tapes.push({ candles: cs, closes: cs.map((c) => c.c) });
  } catch { /* not cached */ }
}
if (tapes.length < 8) { console.error(`only ${tapes.length} coins cached`); Deno.exit(1); }

// the tapes start in different years: align them at the END, so index t is the
// same calendar bar for every coin (they all end on the latest closed bar)
const n = Math.min(...tapes.map((t) => t.closes.length));
for (const t of tapes) {
  const off = t.closes.length - n;
  if (off > 0) { t.closes = t.closes.slice(off); t.candles = t.candles.slice(off); }
}

const series = new Map<string, Int8Array[]>();
for (const r of scored) {
  const ind = INDICATORS.find((i) => i.name === r.name);
  if (!ind) continue;
  series.set(r.name, tapes.map((t) => ind.votes(t.candles)));
}

const cut = Math.floor(n * 0.75);
const lines: string[] = [
  `# How many votes should the ${tf} table hold?`,
  "",
  `Generated: ${new Date().toISOString()} · ${tapes.length} coins · hold ${HOLD} bars · step ${STEP} · cost ${COST * 10000} bps · fitted 0-75%, holdout the rest`,
  "",
  "Tables are built from the N strongest votes, ranked by the weaker of their two",
  "halves, weighted by their mean spread. IC is the rank correlation between the",
  "composed read and the forward return; the spread is the long-short pair's payoff.",
  "",
  "| Votes | Segment | IC | spread / trade | moments |",
  "| ---: | --- | ---: | ---: | ---: |",
];

for (const N of SIZES) {
  const names = scored.slice(0, Math.min(N, scored.length)).map((r: any) => r.name);
  const weights = names.map((nm: string) => {
    const r = scored.find((x: any) => x.name === nm);
    return (r.fit + r.hold) / 2;
  });
  const tot = weights.reduce((a: number, b: number) => a + b, 0);
  const w = weights.map((x: number) => (x / tot) * 100);

  const stat = { fit: { ic: [] as number[], sp: [] as number[] }, hold: { ic: [] as number[], sp: [] as number[] } };
  for (let t = 500; t + HOLD < n; t += STEP) {
    const scores: number[] = [], fwds: number[] = [];
    for (let ci = 0; ci < tapes.length; ci++) {
      let s = 0;
      for (let k = 0; k < names.length; k++) {
        const arr = series.get(names[k]);
        if (!arr) continue;
        s += (w[k] / 100) * arr[ci][t];
      }
      scores.push(s);
      fwds.push(tapes[ci].closes[t + HOLD] / tapes[ci].closes[t] - 1);
    }
    const ic = spearman(scores, fwds);
    const longs = fwds.filter((_, i) => scores[i] > 0);
    const shorts = fwds.filter((_, i) => scores[i] < 0);
    if (longs.length < 3 || shorts.length < 3) continue;
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const sp = mean(longs) - mean(shorts) - 2 * COST;
    const seg = t < cut ? stat.fit : stat.hold;
    if (ic != null) seg.ic.push(ic);
    seg.sp.push(sp);
  }
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  const pct = (x: number) => (Number.isFinite(x) ? `${(x * 10000).toFixed(1)} bps` : "—");
  const icf = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "—");
  lines.push(
    `| ${Math.min(N, scored.length)} | fitted | ${icf(avg(stat.fit.ic))} | ${pct(avg(stat.fit.sp))} | ${stat.fit.sp.length} |`,
    `| | holdout | ${icf(avg(stat.hold.ic))} | ${pct(avg(stat.hold.sp))} | ${stat.hold.sp.length} |`,
  );
}

lines.push(
  "",
  "Read the holdout rows: a table size that improves the fitted IC and the holdout IC",
  "is smaller and better; one that improves only the fitted IC is a tighter fit.",
  "The spread is charged two round trips because a long-short read pays both legs.",
  "",
);
await Deno.writeTextFile("vps/TABLE_SIZE_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
