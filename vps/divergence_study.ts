// Does the scored RSI divergence tell a useful divergence from a useless one on
// our tape? Run with
//   deno run --allow-read vps/divergence_study.ts
//
// The question comes from a published TradingView indicator (Scored RSI
// Divergence, hasanaksoy199264): a divergence's magnitude is the price distance
// in ATR times the RSI points, ranked as a percentile against the same kind of
// divergence earlier on the chart. This project already reads divergence as a
// boolean in the structure engine; what is measured here is whether the score
// separates them.
//
// Measured the way this project measures everything: entry at the next bar's open
// after the divergence's confirmation bar (the pivot plus the right lookback),
// the desk's exit (2xATR stop, 20-bar horizon), 0.68% round trip, split 50/25/25.
// Nothing is wired in: a label is only worth adopting if the strong band beats
// the rest on train AND validation with enough cases on each.

import { atr } from "../base44/shared/indicators.ts";
import { SCORED_DIVERGENCE, scoredDivergences } from "../base44/shared/divergence.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Series = { name: string; tf: string; bars: Bar[] };

const CACHE = new URL("./output/cache/", import.meta.url);
const KR = "/root/candlestick-research/data/raw/kraken/";
const KR_DAILY = ["ADAUSD", "ALGOUSD", "ATOMUSD", "BCHUSD", "DOTUSD", "ETHUSD", "LINKUSD", "LTCUSD", "SOLUSD", "XRPUSD", "XTZUSD"];
const COST = 0.0068;
const HORIZON = 20;

function clean(rows: Bar[]): Bar[] {
  return (rows || [])
    .filter((b) => b && Number(b.c) > 0 && Number(b.o) > 0 && Number(b.h) >= Number(b.l) && Number.isFinite(Number(b.t)))
    .map((b) => ({ t: Number(b.t), o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: Number(b.v) || 0 }))
    .sort((a, b) => a.t - b.t);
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

function loadJson(sym: string, tf: string): Bar[] | null {
  try {
    return clean(JSON.parse(Deno.readTextFileSync(new URL(`${sym}_${tf}.json`, CACHE))) as Bar[]);
  } catch {
    return null;
  }
}

function toFourHour(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i + 3 < bars.length; i += 4) {
    const q = bars.slice(i, i + 4);
    out.push({
      t: q[0].t,
      o: q[0].o,
      h: Math.max(...q.map((b) => b.h)),
      l: Math.min(...q.map((b) => b.l)),
      c: q[3].c,
      v: q.reduce((a, b) => a + b.v, 0),
    });
  }
  return out;
}

// ---- the data
const series: Series[] = [];
for (const name of KR_DAILY) {
  const d = loadKraken(name, "1440", "1d");
  if (d) series.push(d);
  const h4 = loadKraken(name, "240", "4h");
  if (h4) series.push(h4);
}
const cacheNames = [...new Set(
  [...Deno.readDirSync(CACHE)].filter((e) => e.isFile && e.name.endsWith("_1h.json")).map((e) => e.name.replace("_1h.json", "")),
)].sort();
for (const sym of cacheNames.slice(0, 10)) {
  const rows = loadJson(sym, "1h");
  if (!rows || rows.length < 500) continue;
  const h4 = toFourHour(rows);
  series.push({ name: sym, tf: "4h", bars: h4.length > 500 ? h4 : rows });
}

/** The desk's own outcome from the bar after `idx`: 2xATR stop, 20-bar horizon. */
function outcome(bars: Bar[], atrs: (number | null)[], idx: number): number | null {
  const i = idx;
  if (i + 1 + HORIZON >= bars.length) return null;
  const a = Number(atrs[i]) || 0;
  if (!(a > 0)) return null;
  const entry = bars[i + 1].o;
  const risk = 2 * a;
  if (!(entry > 0) || !(risk > 0)) return null;
  const stop = entry - risk;
  let exit = null as number | null;
  for (let j = i + 1; j <= i + HORIZON; j += 1) {
    if (bars[j].l <= stop) {
      exit = stop;
      break;
    }
  }
  if (exit == null) exit = bars[i + HORIZON].c;
  return (exit - entry) / risk - (COST * entry) / risk;
}

type Row = { tf: string; kind: string; band: string; seg: number; r: number };
const rows: Row[] = [];
const bandOf = (d: { score: number | null; thin: boolean; strong: boolean }) =>
  d.thin ? "thin (unreliable)" : d.strong ? "strong (80+)" : "weak (<80)";

for (const s of series) {
  const bars = s.bars.slice(0, -1); // only closed bars
  const n = bars.length;
  const atrs = atr(bars, SCORED_DIVERGENCE.atr_period) as (number | null)[];
  const found = scoredDivergences(bars);
  const cut1 = Math.floor(n * 0.5);
  const cut2 = Math.floor(n * 0.75);
  for (const d of found) {
    const r = outcome(bars, atrs, d.idx);
    if (r == null) continue;
    const seg = d.idx < cut1 ? 0 : d.idx < cut2 ? 1 : 2;
    rows.push({ tf: s.tf, kind: d.kind, band: "all", seg, r });
    rows.push({ tf: s.tf, kind: d.kind, band: bandOf(d), seg, r });
  }
}

// ---- the table
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const fmt = (x: number) => x.toFixed(2).padStart(6);
const bands: [string, string][] = [["all", "all"], ["strong (80+)", "strong (80+)"], ["weak (<80)", "weak (<80)"], ["thin (unreliable)", "thin (unreliable)"]];
console.log(`series ${series.length} · divergence score · outcome: 2xATR stop, ${HORIZON}-bar horizon, next open, 0.68% round trip`);
console.log(`floor ${SCORED_DIVERGENCE.min_past} earlier ones for a reliable score · 50/25/25\n`);
console.log("timeframe  kind          band".padEnd(40), "train".padStart(13), "validate".padStart(15), "out of sample".padStart(17));
for (const tf of [...new Set(rows.map((r) => r.tf))]) {
  for (const kind of ["regular_bull", "regular_bear", "hidden_bull", "hidden_bear"]) {
    for (const [label, key] of bands) {
      const at = (seg: number) => rows.filter((r) => r.tf === tf && r.kind === kind && r.band === key && r.seg === seg);
      const segs = [0, 1, 2].map((seg) => {
        const rs = at(seg);
        return `${fmt(mean(rs.map((r) => r.r)))}/${String(rs.length).padStart(4)}`;
      });
      const n = at(0).length + at(1).length + at(2).length;
      if (!n) continue;
      console.log(`${tf.padEnd(10)} ${kind.padEnd(13)} ${label}`.padEnd(40), segs[0].padStart(13), segs[1].padStart(15), segs[2].padStart(17));
    }
  }
}

// ---- the read: does a strong divergence beat the rest on train AND validation?
let holds = 0;
let attempted = 0;
for (const tf of [...new Set(rows.map((r) => r.tf))]) {
  for (const kind of ["regular_bull", "regular_bear", "hidden_bull", "hidden_bear"]) {
    const pick = (band: string, seg: number) => rows.filter((r) => r.tf === tf && r.kind === kind && r.band === band && r.seg === seg);
    const strongTrain = pick("strong (80+)", 0);
    const strongVal = pick("strong (80+)", 1);
    const weakTrain = pick("weak (<80)", 0);
    const weakVal = pick("weak (<80)", 1);
    if (!strongTrain.length || !strongVal.length || !weakTrain.length || !weakVal.length) continue;
    attempted += 1;
    if (mean(strongTrain.map((r) => r.r)) > mean(weakTrain.map((r) => r.r)) && mean(strongVal.map((r) => r.r)) > mean(weakVal.map((r) => r.r))) {
      holds += 1;
    }
  }
}
console.log(`\nstrong over weak on train AND validation: ${holds} of ${attempted} (timeframe, kind) pairs.`);
console.log("Nothing is wired in. The divergence stays a boolean in the structure engine; the score is a study.");
