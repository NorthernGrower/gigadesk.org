// vps/score_study.ts — does the screener's score rank forward returns?
//
//   deno run --allow-read vps/score_study.ts [--symbol BTCUSDT]
//
// Replays the CURRENT analyzeCoin score on 1h klines, sampled every 6 bars, and
// asks whether higher scores earn better forward returns, split 50/25/25 by time.
// Forward returns are side-adjusted, measured from the sampled close, and net of
// 68 bps round trip. Windows overlap (step 6, horizon 12 and 24), so n overstates
// the independent sample; read the means and hit rates, not the counts alone.
//
// Two candidate rescorings are declared BEFORE the run, borrowed from
// tradermonty/claude-trading-skills (VCP extended-state cap; distinct-evidence
// agreement from the signal aggregator):
//   cap_stretch — a row more than 2.5 ATR above its 20 EMA, toward its side, is capped at 69
//   agreement   — a row with fewer than 3 of trend/momentum/volume/location at 60+ loses 10
// A rule is kept for a forward test only if, on the score>=70 tier at 12 bars, its
// out-of-sample mean beats the baseline's, its validation mean is positive, and it
// has 30+ out-of-sample trades.
//
// Study only: nothing here is imported by the live bot.

import { analyzeCoin } from "../base44/shared/strategy.ts";

const CACHE = new URL("./output/cache/", import.meta.url);
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const STEP = 6, WARM = 80, COST = 0.0068, TIER = 70, MIN_OOS = 30;
const HORIZONS = [12, 24];
const ONLY = Deno.args.includes("--symbol") ? Deno.args[Deno.args.indexOf("--symbol") + 1].toUpperCase() : null;
const RUN = ONLY ? SYMBOLS.filter((s) => s === ONLY) : SYMBOLS;
const BUCKETS: [number, number][] = [[0, 50], [50, 60], [60, 70], [70, 80], [80, 101]];
const SPLITS = ["train", "val", "oos"] as const;

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Split = (typeof SPLITS)[number];
type Row = {
  split: Split;
  score: number;
  cats: Record<string, number>;
  stretch: number;
  fwd: Record<number, number>;
};

function sample(symbol: string, bars: Bar[]): Row[] {
  const out: Row[] = [];
  const maxH = Math.max(...HORIZONS);
  const coin = { symbol: symbol.replace("USDT", ""), name: symbol, market_cap: 1e10, volume24h: 1e8, change24h: 0, change7d: 0 };
  for (let i = WARM; i < bars.length - maxH; i += STEP) {
    const row = analyzeCoin(coin, bars.slice(0, i + 1), { minBars: WARM, confluenceV2: true, barsPerDay: 24 });
    if (!row) continue;
    const side = row.side === "short" ? -1 : 1;
    const fwd: Record<number, number> = {};
    for (const h of HORIZONS) fwd[h] = side * (bars[i + h].c / bars[i].c - 1);
    const atr = Number(row.indicators.atr) || 0;
    const stretch = atr > 0 ? (side * (row.price - row.indicators.ema20)) / atr : 0;
    const frac = i / bars.length;
    const split: Split = frac < 0.5 ? "train" : frac < 0.75 ? "val" : "oos";
    out.push({ split, score: row.score, cats: row.categories, stretch, fwd });
  }
  return out;
}

function stats(rows: Row[], h: number) {
  if (!rows.length) return { n: 0, mean: 0, hit: 0 };
  let sum = 0, wins = 0;
  for (const r of rows) {
    const net = r.fwd[h] - COST;
    sum += net;
    if (net > 0) wins++;
  }
  return { n: rows.length, mean: (sum / rows.length) * 100, hit: (wins / rows.length) * 100 };
}

function ranks(xs: number[]): number[] {
  const order = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  order.forEach(([, i], k) => (r[i] = k));
  return r;
}

function spearman(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  const rx = ranks(xs), ry = ranks(ys), m = (n - 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - m, b = ry[i] - m;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return dx && dy ? num / Math.sqrt(dx * dy) : 0;
}

const agreeCount = (r: Row) =>
  ["trend", "momentum", "volume", "location"].filter((k) => (r.cats[k] ?? 0) >= 60).length;

const VARIANTS: { name: string; score: (r: Row) => number }[] = [
  { name: "baseline", score: (r) => r.score },
  { name: "cap_stretch", score: (r) => (r.stretch > 2.5 ? Math.min(r.score, 69) : r.score) },
  { name: "agreement", score: (r) => (agreeCount(r) < 3 ? r.score - 10 : r.score) },
];

const pool: Row[] = [];
for (const sym of RUN) {
  const bars: Bar[] = JSON.parse(Deno.readTextFileSync(new URL(`${sym}_1h.json`, CACHE)));
  const rows = sample(sym, bars);
  pool.push(...rows);
  console.log(`${sym.padEnd(8)} rows=${rows.length}`);
}

const fmt = (s: { n: number; mean: number; hit: number }) =>
  `n=${String(s.n).padStart(5)} mean=${s.mean.toFixed(3).padStart(7)}% hit=${s.hit.toFixed(1).padStart(5)}%`;

console.log(`\nSCORE STUDY — 1h, every ${STEP} bars, 50/25/25 split, ${COST * 1e4} bps round trip`);
console.log(`rows: ${SPLITS.map((s) => `${s}=${pool.filter((r) => r.split === s).length}`).join("  ")}`);

console.log("\n== Score buckets, forward 12 bars, net ==");
for (const [lo, hi] of BUCKETS) {
  const tier = pool.filter((r) => r.score >= lo && r.score < hi);
  console.log(`score ${String(lo).padStart(3)}-${String(hi - 1).padEnd(3)} ${fmt(stats(tier, 12))}`);
}

console.log("\nSpearman score vs forward-12 return, by split:");
for (const s of SPLITS) {
  const rs = pool.filter((r) => r.split === s);
  console.log(`  ${s.padEnd(5)} ${spearman(rs.map((r) => r.score), rs.map((r) => r.fwd[12])).toFixed(4)}`);
}

console.log(`\n== Rows at score >= ${TIER} under each rule ==`);
const result: Record<string, { valMean: number; oosMean: number; oosN: number }> = {};
for (const v of VARIANTS) {
  console.log(`\n${v.name}`);
  const tierOf = (s: Split) => pool.filter((r) => r.split === s && v.score(r) >= TIER);
  for (const s of SPLITS) {
    const tier = tierOf(s);
    console.log(`  ${s.padEnd(5)} h12 ${fmt(stats(tier, 12))}  h24 ${fmt(stats(tier, 24))}`);
  }
  result[v.name] = { valMean: stats(tierOf("val"), 12).mean, oosMean: stats(tierOf("oos"), 12).mean, oosN: stats(tierOf("oos"), 12).n };
}

console.log("\nVerdicts vs baseline (score>=70, h12):");
const base = result["baseline"];
for (const [name, r] of Object.entries(result)) {
  if (name === "baseline") continue;
  const keep = r.oosMean > base.oosMean && r.valMean > 0 && r.oosN >= MIN_OOS;
  console.log(
    `  ${name}: oos ${r.oosMean.toFixed(3)}% vs ${base.oosMean.toFixed(3)}%, val ${r.valMean.toFixed(3)}%, oos n=${r.oosN} -> ${keep ? "KEEP FOR FORWARD TEST" : "REJECT"}`,
  );
}
