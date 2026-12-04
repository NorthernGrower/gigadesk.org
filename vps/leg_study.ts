// Swing-leg statistics, priced on V3's own candidates.
//   deno run --allow-read vps/leg_study.ts
//
// The idea from "Swing Leg Statistics" (QuantAlgo, TradingView): split price
// into alternating legs with a zigzag confirmed on closed bars, then rank the
// leg in progress against the coin's own completed legs. Two questions follow:
//
//   1. CHASING. V3 buys breakouts, so it joins legs already underway. Does a
//      candidate at the top of its own leg distribution do worse than one early
//      in a leg? Compared with the desk's static 5% stretch gate.
//   2. HORIZON. The desk holds 30 daily bars for every coin. If this coin's
//      typical leg lasts 12 bars, that is the wrong hold; if 60, it is too short.
//      Tested as a per-coin horizon instead of one constant.
//
// Zigzag: a reversal is confirmed once price retraces 1.5 ATR from the leg's
// extreme, read on closed bars. Leg size is in ATR at its starting pivot.
// Percentiles use the completed legs of the same direction only, and only those
// confirmed before the signal bar, so nothing looks ahead.
import { evaluateV3, v3Plan, V3, atrSeries, emaSeries } from "../base44/shared/v3algo.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Leg = { fromIdx: number; toIdx: number; from: number; to: number; dir: 1 | -1; sizeAtr: number; bars: number };

const BASE = "/root/candlestick-research/data/raw/kraken";
const EXT = "/root/candlestick-research/data/raw/kraken_ext";
const START = 10_000;
const COST = 0.68;
const CUTOFF = 1790726400 * 1000; // 2026-09-30, last bar in the archive
// Zigzag threshold in ATR, passed on the command line: 1.5 is too tight on
// daily bars (a leg every few days), 4-5 is what "swing" means there.
const ZIGZAG_ATR = Math.max(1, Number(Deno.args[0]) || 4);
const MIN_LEGS = 20;

function readCsv(path: string): Bar[] {
  try {
    return Deno.readTextFileSync(path)
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(","))
      .map((p) => ({ t: Number(p[0]) * 1000, o: Number(p[1]), h: Number(p[2]), l: Number(p[3]), c: Number(p[4]), v: Number(p[5]) || 0 }))
      .filter((b) => b.c > 0 && b.h >= b.l && b.t > 0);
  } catch {
    return [];
  }
}

function load(symbol: string): Bar[] {
  const base = readCsv(`${BASE}/${symbol}_1440.csv`);
  if (!base.length) return [];
  const last = base[base.length - 1].t;
  const ext = readCsv(`${EXT}/${symbol}_1440.csv`).filter((b) => b.t > last);
  const seen = new Set<number>();
  return [...base, ...ext].filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true))).sort((a, b) => a.t - b.t);
}

const files = [...Deno.readDirSync(BASE)]
  .filter((e) => e.isFile && e.name.endsWith("_1440.csv"))
  .map((e) => e.name.replace("_1440.csv", ""))
  .filter((s) => (s.endsWith("USD") || s.endsWith("USDT")) && !s.includes("XBT"))
  .sort();
const baseOf = (s: string) => s.replace(/(USDT|USD)$/, "");
const btc = load("XBTUSD");

function btcRegimeAt(t: number): boolean {
  let idx = -1;
  for (let i = 0; i < btc.length; i += 1) {
    if (btc[i].t <= t) idx = i;
    else break;
  }
  if (idx < V3.sma_regime) return false;
  let sum = 0;
  for (let i = idx - V3.sma_regime + 1; i <= idx; i += 1) sum += btc[i].c;
  return btc[idx].c > sum / V3.sma_regime;
}

/** Completed legs, and the leg in progress at every bar. */
function legsOf(bars: Bar[], atr: number[]) {
  const legs: Leg[] = [];
  let dir: 0 | 1 | -1 = 0;
  let hi = bars[0].h;
  let lo = bars[0].l;
  let hiIdx = 0;
  let loIdx = 0;
  // what a reader knows at bar i: the leg in progress, not yet completed
  const progress: { dir: 1 | -1; fromIdx: number; from: number }[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const thr = Math.max(ZIGZAG_ATR * (atr[i] || 0), 1e-12);
    if (dir >= 0 && b.h > hi) {
      hi = b.h;
      hiIdx = i;
    }
    if (dir <= 0 && b.l < lo) {
      lo = b.l;
      loIdx = i;
    }
    if (dir >= 0 && hi - b.l >= thr) {
      // the up leg that ran to hi is complete
      if (dir === 1 || dir === 0) {
        const from = lo;
        const fromIdx = loIdx;
        if (hi > from && hiIdx > fromIdx) {
          legs.push({ fromIdx, toIdx: hiIdx, from, to: hi, dir: 1, sizeAtr: (hi - from) / Math.max(1e-12, atr[fromIdx] || 0), bars: hiIdx - fromIdx });
        }
      }
      dir = -1;
      lo = b.l;
      loIdx = i;
      progress[i] = { dir: -1, fromIdx: hiIdx, from: hi };
      continue;
    }
    if (dir <= 0 && b.h - lo >= thr) {
      if (dir === -1 || dir === 0) {
        const from = hi;
        const fromIdx = hiIdx;
        if (from > lo && loIdx > fromIdx) {
          legs.push({ fromIdx, toIdx: loIdx, from, to: lo, dir: -1, sizeAtr: (from - lo) / Math.max(1e-12, atr[fromIdx] || 0), bars: loIdx - fromIdx });
        }
      }
      dir = 1;
      hi = b.h;
      hiIdx = i;
      progress[i] = { dir: 1, fromIdx: loIdx, from: lo };
      continue;
    }
    progress[i] = { dir: dir === -1 ? -1 : 1, fromIdx: dir === -1 ? hiIdx : loIdx, from: dir === -1 ? hi : lo };
  }
  return { legs, progress };
}

const pct = (sample: number[], value: number) => {
  if (sample.length < MIN_LEGS) return null;
  let below = 0;
  for (const x of sample) if (x <= value) below += 1;
  return below / sample.length;
};

type Cand = {
  symbol: string;
  base: string;
  idx: number;
  t: number;
  entry: number;
  atr: number;
  stop: number;
  /** percentile of the leg in progress against completed up legs; null if thin */
  legPct: number | null;
  /** percentile of the bars elapsed since the pivot */
  durPct: number | null;
  stretch: number;
  typicalDur: number | null;
};

const series: { symbol: string; bars: Bar[]; cands: Cand[] }[] = [];
let legCount = 0;
for (const symbol of files) {
  const bars = load(symbol);
  if (bars.length < V3.min_bars + 40) continue;
  const atr = atrSeries(bars, 14) as number[];
  const ema = emaSeries(bars.map((b) => b.c), 20);
  const { legs, progress } = legsOf(bars, atr);
  legCount += legs.length;

  const cands: Cand[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i += 1) {
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: btcRegimeAt(bars[i].t), profile: "loose", atrBand: [0, 100] });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    if (!(entry > 0) || !(ev.atr > 0)) continue;

    const p = progress[i];
    // completed legs of the same direction, confirmed before this bar
    const same = legs.filter((l) => l.toIdx < i && (p && p.dir === 1 ? l.dir === 1 : l.dir === -1));
    const sizeNow = p ? ((p.dir === 1 ? bars[i].h : p.from) - (p.dir === 1 ? p.from : bars[i].l)) / Math.max(1e-12, atr[p.fromIdx] || 0) : 0;
    const barsNow = p ? i - p.fromIdx : 0;
    const durations = same.map((l) => l.bars).sort((a, b) => a - b);
    const median = durations.length ? durations[Math.floor(durations.length / 2)] : null;
    const emaNow = ema[i];
    cands.push({
      symbol,
      base: baseOf(symbol),
      idx: i + 1,
      t: bars[i + 1].t,
      entry,
      atr: ev.atr,
      stop: plan.stop,
      legPct: p ? pct(same.map((l) => l.sizeAtr), sizeNow) : null,
      durPct: p ? pct(durations, barsNow) : null,
      stretch: emaNow ? ((bars[i].c / emaNow) - 1) * 100 : 0,
      typicalDur: median,
    });
  }
  series.push({ symbol, bars, cands });
}

const all = series.flatMap((s) => s.cands).sort((a, b) => a.t - b.t);
const barAt = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b, i) => [b.t, i]))]));
const barsOf = new Map(series.map((s) => [s.symbol, s.bars]));
const firstT = Math.min(...series.map((s) => s.bars[0].t));
const lastT = Math.max(...series.map((s) => s.bars[s.bars.length - 1].t));
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const tstat = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return m / Math.sqrt(v / xs.length);
};

const times = all.map((c) => c.t).sort((a, b) => a - b);
const cut1 = times[Math.floor(times.length * 0.5)];
const cut2 = times[Math.floor(times.length * 0.75)];
const segOf = (t: number) => (t < cut1 ? 0 : t < cut2 ? 1 : 2);
const forward = (c: Cand) => c.t > CUTOFF;

console.log(`tape ${day(firstT)} to ${day(lastT)} · ${series.length} pairs · ${legCount} completed legs · ${all.length} candidates`);
console.log(`forward after ${day(CUTOFF)}: ${all.filter(forward).length} candidates\n`);

/** The V3 exit: stop at its level, else the horizon. */
function walk(bars: Bar[], c: Cand, horizon = 30): number | null {
  for (let j = c.idx; j < bars.length; j += 1) {
    const b = bars[j];
    if (b.l <= c.stop) return ((c.stop - c.entry) / c.entry) * 100 - COST;
    if (j - c.idx + 1 >= horizon) return ((b.c - c.entry) / c.entry) * 100 - COST;
  }
  return null;
}

// ---- 1. does leg position separate the outcomes?
type Row = { net: number; seg: number; fwd: boolean; c: Cand };
const rows: Row[] = [];
for (const s of series) {
  for (const c of s.cands) {
    const net = walk(s.bars, c);
    if (net == null) continue;
    rows.push({ net, seg: segOf(c.t), fwd: forward(c), c });
  }
}

console.log("by where the breakout sits in the coin's own leg distribution");
console.log("leg percentile        n   mean%      t   train  valid    oos   fwd");
for (const [lo, hi, label] of [
  [0, 0.25, "first quarter"],
  [0.25, 0.5, "second quarter"],
  [0.5, 0.75, "third quarter"],
  [0.75, 1.01, "last quarter"],
] as [number, number, string][]) {
  const all2 = rows.filter((r) => r.c.legPct != null && r.c.legPct! >= lo && r.c.legPct! < hi && !r.fwd);
  if (!all2.length) continue;
  const seg = (k: number) => {
    const xs = all2.filter((r) => r.seg === k).map((r) => r.net);
    return xs.length ? `${mean(xs).toFixed(1).padStart(6)}` : "     -";
  };
  const f = rows.filter((r) => r.c.legPct != null && r.c.legPct! >= lo && r.c.legPct! < hi && r.fwd).map((r) => r.net);
  console.log(
    label.padEnd(20),
    String(all2.length).padStart(4),
    mean(all2.map((r) => r.net)).toFixed(2).padStart(7),
    tstat(all2.map((r) => r.net)).toFixed(2).padStart(6),
    seg(0), seg(1), seg(2),
    (f.length ? mean(f).toFixed(1) : "-").padStart(6),
  );
}

// the desk's static gate, for comparison
for (const [label, pick] of [
  ["stretch over 5%", (r: Row) => r.c.stretch > 5],
  ["stretch 5% or less", (r: Row) => r.c.stretch <= 5],
  ["leg above 90th pct", (r: Row) => (r.c.legPct ?? 0) > 0.9],
  ["leg below median", (r: Row) => (r.c.legPct ?? 1) < 0.5],
] as [string, (r: Row) => boolean][]) {
  const xs = rows.filter((r) => !r.fwd && pick(r)).map((r) => r.net);
  if (xs.length) console.log(`  ${label.padEnd(20)} n=${String(xs.length).padStart(4)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}
const paired = rows.filter((r) => !r.fwd && r.c.legPct != null && Number.isFinite(r.c.stretch));
if (paired.length > 20) {
  const xs = paired.map((r) => r.c.legPct!);
  const ys = paired.map((r) => r.net);
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let k = 0; k < xs.length; k += 1) {
    sxy += (xs[k] - mx) * (ys[k] - my);
    sxx += (xs[k] - mx) ** 2;
    syy += (ys[k] - my) ** 2;
  }
  console.log(`\ncorrelation of leg percentile with the trade's net: ${(sxy / Math.sqrt(sxx * syy)).toFixed(3)} (n=${xs.length})`);
}

// ---- 2. the $10,000 portfolio
type Pos = { c: Cand; qty: number; cashIn: number; stop: number; bars: number; horizon: number; peak: number };
type Variant = { name: string; horizon?: (c: Cand) => number; skip?: (c: Cand) => boolean; failed?: boolean; rank?: (a: Cand, b: Cand) => number };

function simulate(v: Variant, fromT: number, toT: number) {
  const stamps = new Set<number>();
  for (const s of series) for (const b of s.bars) if (b.t >= fromT && b.t <= toT) stamps.add(b.t);
  const entries = new Map<number, Cand[]>();
  for (const c of all) {
    if (c.t < fromT || c.t > toT) continue;
    if (!entries.has(c.t)) entries.set(c.t, []);
    entries.get(c.t)!.push(c);
  }
  let cash = START;
  let peak = START;
  let maxDD = 0;
  const open = new Map<string, Pos>();
  const trades: { t: number; net: number }[] = [];
  const mark = new Map<string, number>();
  const equityOf = () => cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);
  const closeAt = (p: Pos, px: number, t: number) => {
    cash += p.qty * px;
    open.delete(p.c.symbol);
    trades.push({ t, net: ((p.qty * px - p.cashIn) / p.cashIn) * 100 });
  };

  for (const t of [...stamps].sort((a, b) => a - b)) {
    for (const s of series) {
      const idx = barAt.get(s.symbol)!.get(t);
      if (idx != null) mark.set(s.symbol, s.bars[idx].c);
    }
    for (const p of [...open.values()]) {
      const idx = barAt.get(p.c.symbol)!.get(t);
      if (idx == null) continue;
      const bar = barsOf.get(p.c.symbol)![idx];
      p.bars += 1;
      p.peak = Math.max(p.peak, bar.h);
      const risk = (p.c.entry - p.c.stop) / p.c.entry;
      const peakR = risk > 0 ? (((p.peak - p.c.entry) / p.c.entry)) / risk : 0;
      if (bar.l <= p.stop) closeAt(p, p.stop, t);
      else if (v.failed && p.bars >= 2 && peakR < 0.25 && bar.c < p.c.entry) closeAt(p, bar.c, t);
      else if (p.bars >= p.horizon) closeAt(p, bar.c, t);
    }
    const eq = equityOf();
    peak = Math.max(peak, eq);
    maxDD = Math.max(maxDD, ((peak - eq) / peak) * 100);

    // the order candidates are considered in matters when more than one fires
    // on the same bar and the book has fewer slots than setups
    const list = [...(entries.get(t) || [])];
    if (v.rank) list.sort(v.rank);
    for (const c of list) {
      if (open.size >= 5) break;
      if (open.has(c.symbol)) continue;
      if ([...open.values()].some((p) => p.c.base === c.base)) continue;
      if (v.skip && v.skip(c)) continue;
      const equity = equityOf();
      const deployed = [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);
      const stopFrac = (c.entry - c.stop) / c.entry;
      if (!(stopFrac > 0)) continue;
      let notional = (((equity * 1) / 100) * c.entry) / (c.entry - c.stop);
      notional = Math.min(notional, equity * 0.25, Math.max(0, equity * 0.75 - deployed), cash * 0.98 / (1 + COST / 100));
      if (notional < 50) continue;
      const outlay = notional * (1 + COST / 100);
      cash -= outlay;
      const p: Pos = { c, qty: notional / c.entry, cashIn: outlay, stop: c.stop, bars: 0, horizon: v.horizon ? v.horizon(c) : 30, peak: c.entry };
      open.set(c.symbol, p);
      const idx = barAt.get(c.symbol)!.get(t);
      const bar = idx != null ? barsOf.get(c.symbol)![idx] : null;
      if (bar && bar.l <= c.stop) closeAt(p, c.stop, t);
    }
  }
  const finalEq = equityOf();
  const wins = trades.filter((x) => x.net > 0);
  const losses = trades.filter((x) => x.net <= 0);
  const gross = wins.reduce((a, x) => a + x.net, 0);
  const bad = Math.abs(losses.reduce((a, x) => a + x.net, 0));
  return { n: trades.length, eq: finalEq, maxDD, win: trades.length ? wins.length / trades.length : 0, mean: mean(trades.map((x) => x.net)), pf: bad > 0 ? gross / bad : Infinity };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const VARIANTS: Variant[] = [
  { name: "control (30-bar hold)" },
  { name: "skip leg above 75th pct", skip: (c) => c.legPct != null && c.legPct > 0.75 },
  { name: "skip leg above 90th pct", skip: (c) => c.legPct != null && c.legPct > 0.9 },
  { name: "skip stretch over 5%", skip: (c) => c.stretch > 5 },
  { name: "skip leg 75 + stretch 5", skip: (c) => (c.legPct != null && c.legPct > 0.75) || c.stretch > 5 },
  { name: "horizon = typical leg", horizon: (c) => clamp(c.typicalDur ?? 30, 10, 60) },
  { name: "horizon = 1.5x typical leg", horizon: (c) => clamp(Math.round((c.typicalDur ?? 30) * 1.5), 10, 90) },
  { name: "queue: earliest leg first", rank: (a, b) => (a.legPct ?? 0.5) - (b.legPct ?? 0.5) },
  { name: "queue: latest leg first", rank: (a, b) => (b.legPct ?? 0.5) - (a.legPct ?? 0.5) },
  { name: "failed exit 0.25R (reference)", failed: true },
];

console.log("\nhistorical, $10,000, entries to 2026-09-30");
console.log("variant                          n  win%   profit$    maxDD     PF");
for (const v of VARIANTS) {
  const r = simulate(v, firstT, CUTOFF + 1);
  console.log(
    v.name.padEnd(30),
    String(r.n).padStart(3),
    (100 * r.win).toFixed(1).padStart(5),
    `${r.eq - START >= 0 ? "+" : ""}${(r.eq - START).toFixed(0)}`.padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(8),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(5),
  );
}

console.log("\nforward, $10,000, entries after 2026-09-30");
console.log("variant                          n  win%   profit$    maxDD     PF");
for (const v of VARIANTS) {
  const r = simulate(v, CUTOFF + 1, lastT + 1);
  console.log(
    v.name.padEnd(30),
    String(r.n).padStart(3),
    (100 * r.win).toFixed(1).padStart(5),
    `${r.eq - START >= 0 ? "+" : ""}${(r.eq - START).toFixed(0)}`.padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(8),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(5),
  );
}

console.log(`\ntypical leg duration per coin, in daily bars: median ${mean(series.map((s) => s.cands.find((c) => c.typicalDur != null)?.typicalDur ?? 0).filter(Boolean)).toFixed(0)}`);

// the queue result has to hold inside each window, not only in the total
const findV = (name: string) => VARIANTS.find((v) => v.name === name)!;
const segs: [number, number, string][] = [
  [firstT, cut1, "train"],
  [cut1, cut2, "validate"],
  [cut2, CUTOFF + 1, "out of sample"],
];
console.log("\nby segment, $10,000 each");
console.log("variant                   train$   valid$     oos$");
for (const name of ["control (30-bar hold)", "queue: earliest leg first", "queue: latest leg first"]) {
  const parts = segs.map(([a, b]) => simulate(findV(name), a, b));
  console.log(
    name.padEnd(24),
    parts.map((r) => `${r.eq - START >= 0 ? "+" : ""}${(r.eq - START).toFixed(0)}`.padStart(8)).join(" "),
  );
}

console.log("\nper calendar year, $10,000 each");
console.log("year    control$  earliest$");
for (let y = 2017; y <= 2026; y += 1) {
  const a = simulate(findV("control (30-bar hold)"), Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
  const b = simulate(findV("queue: earliest leg first"), Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
  if (!a.n && !b.n) continue;
  console.log(
    String(y).padEnd(7),
    `${a.eq - START >= 0 ? "+" : ""}${(a.eq - START).toFixed(0)}`.padStart(8),
    `${b.eq - START >= 0 ? "+" : ""}${(b.eq - START).toFixed(0)}`.padStart(9),
  );
}

console.log("Nothing is wired in. The archive is untouched; the extension is a separate folder.");
