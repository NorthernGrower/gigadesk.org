// vps/market_timing_study.ts — is the edge a direction edge rather than a selection edge?
//
// Twenty batches of work measured votes two ways: a 52-55% time-series hit rate
// (they are right more often than not on each coin) and a cross-sectional IC of
// ~0 (they do not order the coins against each other). Both are true at once
// because crypto's coins are highly correlated: a vote can call the market's
// direction correctly on nearly every coin and still say nothing about which coin
// to hold.
//
// That changes what the edge is good for. Ranking coins is a selection problem and
// the reads cannot do it. But a direction edge pays when you are not selecting —
// when the whole basket goes in or out and the average move being captured is the
// basket's, not a single coin's.
//
// This asks one question: does the composed read, averaged across the coins at a
// moment, predict the basket's own forward return?
//
//   deno run --allow-read vps/market_timing_study.ts --symbols <list> --timeframe 4h --hold 18
//
// Read-only research: reads the cache, no keys, no orders, nothing wired.
import { directionSeries } from "../base44/shared/direction.ts";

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
const HOLD = Number(argValue("--hold", "18")) || 18;
const STEP = Number(argValue("--step", "6")) || 6;
const MIN_BARS = 3000;

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

const closes: number[][] = [];
const reads: number[][] = [];
const loaded: string[] = [];
for (const s of symbols) {
  let cs: Candle[] = [];
  try { cs = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`)); } catch { continue; }
  if (cs.length <= MIN_BARS) continue;
  loaded.push(s);
  closes.push(cs.map((c) => c.c));
  // the live composed read, at every bar from 220 on. directionSeries reports a
  // `bar` stamp rather than an index, so map each row back to its bar.
  const series = directionSeries(cs, { timeframe: tf });
  const arr = new Array(cs.length).fill(0);
  const indexOfBar = new Map<number, number>();
  for (let i = 0; i < cs.length; i++) indexOfBar.set(cs[i].t ?? i, i);
  for (const row of series) {
    const i = indexOfBar.get(row.bar);
    if (i != null) arr[i] = row.score;
  }
  reads.push(arr);
}
if (loaded.length < 8) { console.error(`only ${loaded.length} coins cached`); Deno.exit(1); }

const n = Math.min(...closes.map((c) => c.length));
// the tapes start in different years: align them at the END, so index t is the
// same calendar bar for every coin (they all end on the latest closed bar)
for (let ci = 0; ci < closes.length; ci++) {
  const off = closes[ci].length - n;
  if (off > 0) { closes[ci] = closes[ci].slice(off); reads[ci] = reads[ci].slice(off); }
}
const cut = Math.floor(n * 0.75);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

function spearman(xs: number[], ys: number[]): number | null {
  const m = xs.length;
  if (m < 8) return null;
  const rank = (vals: number[]) => {
    const idx = vals.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
    const r = new Array(m).fill(0);
    let i = 0;
    while (i < m) {
      let j = i;
      while (j + 1 < m && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(xs), ry = rank(ys), mn = (m + 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < m; i++) {
    const a = rx[i] - mn, b = ry[i] - mn;
    num += a * b; dx += a * a; dy += b * b;
  }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : null;
}

const rows: { t: number; signal: number; fwd: number }[] = [];
for (let t = 300; t + HOLD < n; t += STEP) {
  const sig: number[] = [], fwd: number[] = [];
  for (let ci = 0; ci < closes.length; ci++) {
    sig.push(reads[ci][t] || 0);
    fwd.push(closes[ci][t + HOLD] / closes[ci][t] - 1);
  }
  rows.push({ t, signal: mean(sig), fwd: mean(fwd) });
}

const seg = (from: number, to: number) => rows.filter((r) => r.t >= Math.floor(n * from) && r.t < Math.floor(n * to));
const describe = (rs: typeof rows) => {
  const ic = spearman(rs.map((r) => r.signal), rs.map((r) => r.fwd));
  const up = rs.filter((r) => r.signal > 0), dn = rs.filter((r) => r.signal < 0);
  const upMean = mean(up.map((r) => r.fwd));
  const dnMean = mean(dn.map((r) => r.fwd));
  // the strategy: hold the basket while the read is positive, stand aside otherwise
  const longOnly = upMean - COST;
  const longShort = upMean - dnMean - 2 * COST;
  const buyHold = mean(rs.map((r) => r.fwd));
  const hitUp = up.length ? up.filter((r) => r.fwd > 0).length / up.length : NaN;
  return { ic, nUp: up.length, nDn: dn.length, upMean, dnMean, longOnly, longShort, buyHold, hitUp };
};

const f = describe(seg(0, 0.75)), h = describe(seg(0.75, 1));
const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(3)}%` : "—");
const icf = (x: number | null) => (x == null ? "—" : x.toFixed(3));

const lines = [
  `# Is the read a market-timing signal? (${tf}, ${HOLD}-bar hold)`,
  "",
  `Generated: ${new Date().toISOString()} · ${loaded.length} coins · ${rows.length} moments · ` +
    `cost ${COST * 10000} bps · fitted 0-75%, holdout the rest`,
  "",
  "The composed read averaged across every coin at a moment — market breadth, in",
  "the read's own units — against the basket's own forward return. This is the test",
  "a direction edge can pass and a selection edge cannot.",
  "",
  "| Segment | moments | IC (signal vs basket) | basket when read > 0 | basket when read < 0 | long-only net | long-short net | buy & hold |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  `| fitted | ${f.nUp + f.nDn} | ${icf(f.ic)} | ${pct(f.upMean)} (${f.nUp}) | ${pct(f.dnMean)} (${f.nDn}) | ${pct(f.longOnly)} | ${pct(f.longShort)} | ${pct(f.buyHold)} |`,
  `| holdout | ${h.nUp + h.nDn} | ${icf(h.ic)} | ${pct(h.upMean)} (${h.nUp}) | ${pct(h.dnMean)} (${h.nDn}) | ${pct(h.longOnly)} | ${pct(h.longShort)} | ${pct(h.buyHold)} |`,
  "",
  `Share of moments the read was positive: fitted ${(f.nUp / (f.nUp + f.nDn) * 100).toFixed(0)}%, ` +
    `holdout ${(h.nUp / (h.nUp + h.nDn) * 100).toFixed(0)}%. Share of those the basket rose over the next ` +
    `${HOLD} bars: fitted ${(f.hitUp * 100).toFixed(1)}%, holdout ${(h.hitUp * 100).toFixed(1)}%.`,
  "",
  "long-only: hold the whole basket while the read is positive, stand aside otherwise,",
  "one round trip per entry. long-short: long while positive, short while negative,",
  "both legs paid. buy & hold: the basket every moment.",
  "",
  "Read-only research; nothing here is wired into the app.",
  "",
];
await Deno.writeTextFile("vps/MARKET_TIMING_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
