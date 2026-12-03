// Does money-flow timing help us? Run with
//   deno run --allow-read vps/moneyflow_study.ts
//
// The question comes from a published TradingView indicator (Money Flow Slope,
// ChSlope): gap-aware accumulation/distribution, a Chaikin oscillator, and the
// oscillator's own change — with the signal being a TROUGH in that change while
// the oscillator is still on the opposite side of zero, and the wave it closes
// at least 0.7 RMS deep on that coin's own flow.
//
// Every claim below is tested the way this project tests everything: the desk's
// own exit (a 2xATR stop, a 20-bar horizon), entry at the next bar's open, the
// 0.68% round trip charged, and the result split 50/25/25 into train,
// validation and out-of-sample. A label is only worth adopting if the edge is
// positive on train AND validation, with enough signals on each.
//
// The series are computed once per symbol (the live module recomputes per call,
// which a study cannot afford); the per-bar classification mirrors
// shared/moneyflow.ts exactly, and moneyflow_selftest.ts pins the two together.

import { chaikinSeries, slopeSeries, rmsScale, profileFor } from "../base44/shared/moneyflow.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Series = { name: string; tf: string; bars: Bar[] };

const CACHE = new URL("./output/cache/", import.meta.url);
const KR = "/root/candlestick-research/data/raw/kraken/";
const COST = 0.0068;
const HORIZON = 20;
const KR_DAILY = ["ADAUSD", "ALGOUSD", "ATOMUSD", "BCHUSD", "DOTUSD", "ETHUSD", "LINKUSD", "LTCUSD", "SOLUSD", "XRPUSD", "XTZUSD"];

function loadJson(sym: string, tf: string): Bar[] | null {
  try {
    const rows = JSON.parse(Deno.readTextFileSync(new URL(`${sym}_${tf}.json`, CACHE))) as Bar[];
    return clean(rows);
  } catch {
    return null;
  }
}

function loadKraken(name: string, suffix: string, tf: string): Series | null {
  try {
    const text = Deno.readTextFileSync(`${KR}${name}_${suffix}.csv`);
    const rows = text.trim().split("\n").slice(1).map((line) => {
      const [t, o, h, l, c, v] = line.split(",").map(Number);
      return { t: t * 1000, o, h, l, c, v };
    });
    const bars = clean(rows);
    return bars.length > 300 ? { name, tf, bars } : null;
  } catch {
    return null;
  }
}

function clean(rows: Bar[]): Bar[] {
  return (rows || [])
    .filter((b) => b && Number(b.c) > 0 && Number(b.o) > 0 && Number(b.h) >= Number(b.l) && Number.isFinite(Number(b.t)))
    .map((b) => ({ t: Number(b.t), o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: Number(b.v) || 0 }))
    .sort((a, b) => a.t - b.t);
}

// ---- the data, all three series the other studies use
const series: Series[] = [];
for (const name of KR_DAILY) {
  const d = loadKraken(name, "1440", "1d");
  if (d) series.push(d);
  const h4 = loadKraken(name, "240", "4h");
  if (h4) series.push(h4);
}
const cacheNames = [...new Set([...Deno.readDirSync(CACHE)].filter((e) => e.isFile && e.name.endsWith("_1h.json")).map((e) => e.name.replace("_1h.json", "")))].sort();
for (const sym of cacheNames.slice(0, 12)) {
  const rows = loadJson(sym, "1h");
  if (rows && rows.length > 500) series.push({ name: sym, tf: "1h", bars: rows });
}

/** Mean true range over `period` bars, ending at `i`: only past data. */
function atrAt(bars: Bar[], i: number, period = 14) {
  if (i < period) return null;
  let sum = 0;
  for (let j = i - period + 1; j <= i; j++) {
    const prev = bars[j - 1].c;
    sum += Math.max(bars[j].h - bars[j].l, Math.abs(bars[j].h - prev), Math.abs(bars[j].l - prev));
  }
  const atr = sum / period;
  return atr > 0 ? atr : null;
}

/** The desk's own outcome: 2xATR stop, 20-bar horizon, next-open entry. */
function outcome(bars: Bar[], i: number): number | null {
  if (i + 1 + HORIZON >= bars.length) return null;
  const atr = atrAt(bars, i);
  if (!atr) return null;
  const entry = bars[i + 1].o;
  const risk = 2 * atr;
  if (!(entry > 0) || !(risk > 0)) return null;
  const stop = entry - risk;
  let exit = null as number | null;
  for (let j = i + 1; j <= i + HORIZON; j++) {
    if (bars[j].l <= stop) {
      exit = stop;
      break;
    }
  }
  if (exit == null) exit = bars[i + HORIZON].c;
  return (exit - entry) / risk - (COST * entry) / risk;
}

// ---- labels, per bar, from the module's own series
type Row = { label: string; r: number; seg: number };
const rows: Row[] = [];

for (const s of series) {
  const bars = s.bars;
  const n = bars.length;
  const cho = chaikinSeries(bars, s.tf);
  const smooth = profileFor(s.tf).smooth;
  const slope = slopeSeries(cho, smooth);
  const cut1 = Math.floor(n * 0.5);
  const cut2 = Math.floor(n * 0.75);

  const push = (label: string, r: number | null, i: number) => {
    if (r == null) return;
    rows.push({ label: `${s.tf} ${label}`, r, seg: i < cut1 ? 0 : i < cut2 ? 1 : 2 });
  };

  // regular and hidden divergence pairs, enumerated once per series with the
  // same rules the live reader applies (zero-side filter, line of sight)
  const look = 3;
  const tolerance = 0.1;
  const troughs: number[] = [];
  for (let i = look; i <= n - 1 - look; i++) {
    if (!Number.isFinite(cho[i] as number)) continue;
    let isLow = true;
    for (let j = i - look; j <= i + look; j++) {
      if (j === i || !Number.isFinite(cho[j] as number)) continue;
      if (Number(cho[j]) < Number(cho[i])) isLow = false;
    }
    if (isLow) troughs.push(i);
  }
  const bullPairs: { kind: "regular" | "hidden"; at: number }[] = [];
  for (let k = 1; k < troughs.length; k++) {
    const b = troughs[k];
    const a = troughs[k - 1];
    if (b - a > 60) continue;
    if (Number(cho[a]) >= 0 || Number(cho[b]) >= 0) continue;
    const scale = rmsScale(cho, b) || 0;
    let clear = true;
    const va = Number(cho[a]);
    const vb = Number(cho[b]);
    for (let j = a + 1; j < b; j++) {
      const line = va + ((vb - va) * (j - a)) / (b - a);
      if (Number(cho[j]) > line + tolerance * scale) clear = false;
    }
    if (!clear) continue;
    if (bars[b].l < bars[a].l && vb > va) bullPairs.push({ kind: "regular", at: b + look });
    else if (bars[b].l > bars[a].l && vb < va) bullPairs.push({ kind: "hidden", at: b + look });
  }
  const regularAt = new Set(bullPairs.filter((p) => p.kind === "regular").map((p) => p.at));
  const hiddenAt = new Set(bullPairs.filter((p) => p.kind === "hidden").map((p) => p.at));

  for (let i = 120; i < n; i++) {
    const cur = Number(cho[i]);
    const s0 = slope[i];
    const s1 = slope[i - 1];
    if (!Number.isFinite(cur) || s0 == null || s1 == null) continue;
    const r = outcome(bars, i);
    push("all bars (baseline)", r, i);

    const trough = s1 <= 0 && (s0 as number) > 0;
    const scale = rmsScale(cho, i);
    let depth = 0;
    for (let j = i - 1; j >= 0 && Number.isFinite(cho[j] as number); j--) {
      const v = Number(cho[j]);
      if (v > 0) break;
      depth = Math.max(depth, -v);
    }
    const depthRms = scale ? depth / scale : null;
    const phase = (s0 as number) > 0
      ? cur > 0 ? "inflow_accelerating" : "outflow_decelerating"
      : cur > 0 ? "inflow_decelerating" : "outflow_accelerating";
    push(`phase: ${phase}`, r, i);
    if (trough) push("trough, no filter", r, i);
    if (trough && cur < 0) push("trough + opposite side", r, i);
    if (trough && cur < 0 && depthRms != null && depthRms >= 0.7) push("trough + side + 0.7 RMS", r, i);
    if (trough && cur < 0 && depthRms != null && depthRms >= 1.2) push("trough + side + 1.2 RMS", r, i);
    if (cur > 0 && cur > Number(cho[i - 1]) && (s0 as number) < 0) push("reversal up (jade)", r, i);
    if (regularAt.has(i)) push("regular bull divergence", r, i);
    if (hiddenAt.has(i)) push("hidden bull divergence", r, i);
  }
}

// ---- the table
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const labels = [...new Set(rows.map((r) => r.label))].sort();
console.log(`series ${series.length} (${series.map((s) => `${s.name}:${s.tf}`).join(", ")})\n`);
console.log("label".padEnd(46), "n".padStart(6), "trainR".padStart(8), "valR".padStart(7), "oosR".padStart(7), "win%".padStart(6));
let promoted = 0;
for (const label of labels) {
  const rs = rows.filter((r) => r.label === label);
  const seg = [0, 1, 2].map((k) => rs.filter((r) => r.seg === k).map((r) => r.r));
  const wins = rs.filter((r) => r.r > 0).length;
  console.log(
    label.padEnd(46),
    String(rs.length).padStart(6),
    mean(seg[0]).toFixed(2).padStart(8),
    mean(seg[1]).toFixed(2).padStart(7),
    mean(seg[2]).toFixed(2).padStart(7),
    ((100 * wins) / Math.max(1, rs.length)).toFixed(1).padStart(6),
  );
  const holds = seg[0].length >= 30 && seg[1].length >= 30 && mean(seg[0]) > 0 && mean(seg[1]) > 0;
  if (holds && !label.includes("baseline")) promoted++;
}
console.log(`\nlabels positive on train AND validation with n>=30 each: ${promoted}`);
console.log("baseline is every bar traded on the same exit, so a label has to beat it, not zero.");
