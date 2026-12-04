// Efficiency, pullback pressure and the trend-break exit, on V3's candidates.
//   deno run --allow-read vps/pressure_study.ts
//
// From "Trend Under Pressure V2" (Volatryx, TradingView), which marks a trend
// whose pullback looks abnormal for that market. Three parts are measurable:
//
//   EFFICIENCY  net distance over 20 bars divided by the path walked. The script
//               calls under 0.25 sideways. Tested as a bucket, a hard filter and
//               a queue priority.
//   PRESSURE    the pullback before the breakout, as a share of the impulse it
//               retraced, ranked against the coin's own past pullbacks, with its
//               speed in ATR per bar. The hypothesis is the script's inverse:
//               a shallow, slow pullback should carry further than a deep, fast
//               one.
//   BREAK EXIT  a close under the last completed swing low (the script's trend
//               break line), against the 30-bar hold.
//
// The benchmark is the queue the desk actually runs now: V3 setups ordered by
// where their move sits in the coin's own leg distribution (vps/LEG_RESULTS.md).
import { evaluateV3, v3Plan, V3, atrSeries } from "../base44/shared/v3algo.ts";
import { legPosition } from "../base44/shared/legs.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Leg = { fromIdx: number; toIdx: number; from: number; to: number; dir: 1 | -1; sizeAtr: number; bars: number };

const BASE = "/root/candlestick-research/data/raw/kraken";
const EXT = "/root/candlestick-research/data/raw/kraken_ext";
const START = 10_000;
const COST = 0.68;
const CUTOFF = 1790726400 * 1000;
const ZIGZAG_ATR = 4;
const MIN_PULLBACKS = 8;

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

function zigzag(bars: Bar[], atr: number[]): Leg[] {
  const legs: Leg[] = [];
  let dir: 0 | 1 | -1 = 0;
  let hi = bars[0].h;
  let lo = bars[0].l;
  let hiIdx = 0;
  let loIdx = 0;
  for (let i = 1; i < bars.length; i += 1) {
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
      if (hi > lo && hiIdx > loIdx) {
        legs.push({ fromIdx: loIdx, toIdx: hiIdx, from: lo, to: hi, dir: 1, sizeAtr: (hi - lo) / Math.max(1e-12, atr[loIdx] || 0), bars: hiIdx - loIdx });
      }
      dir = -1;
      lo = b.l;
      loIdx = i;
    } else if (dir <= 0 && b.h - lo >= thr) {
      if (hi > lo && loIdx > hiIdx) {
        legs.push({ fromIdx: hiIdx, toIdx: loIdx, from: hi, to: lo, dir: -1, sizeAtr: (hi - lo) / Math.max(1e-12, atr[hiIdx] || 0), bars: loIdx - hiIdx });
      }
      dir = 1;
      hi = b.h;
      hiIdx = i;
    }
  }
  return legs;
}

/** Net move over the window divided by the path walked: 1 is a straight line. */
function efficiency(bars: Bar[], i: number, n = 20): number {
  if (i < n) return 0;
  let path = 0;
  for (let j = i - n + 1; j <= i; j += 1) path += Math.abs(bars[j].c - bars[j - 1].c);
  if (!(path > 0)) return 0;
  return Math.abs(bars[i].c - bars[i - n].c) / path;
}

const pctOf = (sample: number[], value: number) => {
  if (sample.length < MIN_PULLBACKS) return null;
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
  er: number;
  /** percentile of the pullback's depth among this coin's past pullbacks */
  depthPct: number | null;
  /** percentile of its speed, ATR per bar */
  speedPct: number | null;
  depth: number;
  /** the last completed swing low at the signal bar: the trend break line */
  lastLow: number;
  legPct: number | null;
};

const series: { symbol: string; bars: Bar[]; cands: Cand[] }[] = [];
let legCount = 0;
for (const symbol of files) {
  const bars = load(symbol);
  if (bars.length < V3.min_bars + 40) continue;
  const atr = atrSeries(bars, 14) as number[];
  const legs = zigzag(bars, atr);
  legCount += legs.length;

  // pullbacks: a down leg that followed an up leg, with its depth share and speed
  const pullbacks: { depth: number; speed: number; toIdx: number }[] = [];
  for (let k = 1; k < legs.length; k += 1) {
    const prev = legs[k - 1];
    const leg = legs[k];
    if (leg.dir === -1 && prev.dir === 1 && prev.sizeAtr > 0) {
      pullbacks.push({ depth: leg.sizeAtr / prev.sizeAtr, speed: leg.sizeAtr / Math.max(1, leg.bars), toIdx: leg.toIdx });
    }
  }

  const cands: Cand[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i += 1) {
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: btcRegimeAt(bars[i].t), profile: "loose", atrBand: [0, 100] });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    if (!(entry > 0) || !(ev.atr > 0)) continue;

    // the pullback immediately before the impulse that carried price to this bar
    const done = legs.filter((l) => l.toIdx < i);
    let lastUp = null;
    for (let k = done.length - 1; k >= 0; k -= 1) {
      if (done[k].dir === 1) {
        lastUp = done[k];
        break;
      }
    }
    const cut = lastUp ? lastUp.fromIdx : i;
    const prior = pullbacks.filter((p) => p.toIdx < cut);
    let prevPull = null;
    for (let k = pullbacks.length - 1; k >= 0; k -= 1) {
      if (pullbacks[k].toIdx < cut) {
        prevPull = pullbacks[k];
        break;
      }
    }
    let lastLow = 0;
    for (let k = done.length - 1; k >= 0; k -= 1) {
      if (done[k].dir === -1) {
        lastLow = done[k].to;
        break;
      }
    }

    cands.push({
      symbol,
      base: baseOf(symbol),
      idx: i + 1,
      t: bars[i + 1].t,
      entry,
      atr: ev.atr,
      stop: plan.stop,
      er: efficiency(bars, i, 20),
      depthPct: prevPull ? pctOf(prior.map((p) => p.depth), prevPull.depth) : null,
      speedPct: prevPull ? pctOf(prior.map((p) => p.speed), prevPull.speed) : null,
      depth: prevPull ? prevPull.depth : 0,
      lastLow,
      legPct: legPosition(bars.slice(0, i + 1)).pct,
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

console.log(`tape ${day(firstT)} to ${day(lastT)} · ${series.length} pairs · ${legCount} legs · ${all.length} candidates`);
console.log(`forward after ${day(CUTOFF)}: ${all.filter(forward).length} candidates`);
console.log(`efficiency < 0.25 (the script's sideways call): ${all.filter((c) => c.er < 0.25).length} of ${all.length}\n`);

function walk(bars: Bar[], c: Cand, breakExit = false): number | null {
  for (let j = c.idx; j < bars.length; j += 1) {
    const b = bars[j];
    if (b.l <= c.stop) return ((c.stop - c.entry) / c.entry) * 100 - COST;
    if (breakExit && c.lastLow > 0 && j > c.idx && b.c < c.lastLow) return ((b.c - c.entry) / c.entry) * 100 - COST;
    if (j - c.idx + 1 >= 30) return ((b.c - c.entry) / c.entry) * 100 - COST;
  }
  return null;
}

type Row = { net: number; seg: number; fwd: boolean; c: Cand };
const rows: Row[] = [];
for (const s of series) {
  for (const c of s.cands) {
    const net = walk(s.bars, c);
    if (net == null) continue;
    rows.push({ net, seg: segOf(c.t), fwd: forward(c), c });
  }
}

console.log("by price efficiency over 20 bars");
console.log("efficiency            n   mean%      t   train  valid    oos   fwd");
for (const [lo, hi, label] of [
  [0, 0.15, "under 0.15"],
  [0.15, 0.25, "0.15-0.25"],
  [0.25, 0.4, "0.25-0.40"],
  [0.4, 1.01, "over 0.40"],
] as [number, number, string][]) {
  const all2 = rows.filter((r) => !r.fwd && r.c.er >= lo && r.c.er < hi);
  if (!all2.length) continue;
  const seg = (k: number) => {
    const xs = all2.filter((r) => r.seg === k).map((r) => r.net);
    return xs.length ? `${mean(xs).toFixed(1).padStart(6)}` : "     -";
  };
  const f = rows.filter((r) => r.fwd && r.c.er >= lo && r.c.er < hi).map((r) => r.net);
  console.log(label.padEnd(21), String(all2.length).padStart(4), mean(all2.map((r) => r.net)).toFixed(2).padStart(7), tstat(all2.map((r) => r.net)).toFixed(2).padStart(6), seg(0), seg(1), seg(2), (f.length ? mean(f).toFixed(1) : "-").padStart(6));
}

console.log("\nby the pullback's depth against this coin's own pullbacks");
for (const [lo, hi, label] of [
  [0, 0.33, "shallow third"],
  [0.33, 0.67, "middle third"],
  [0.67, 1.01, "deep third"],
] as [number, number, string][]) {
  const xs = rows.filter((r) => !r.fwd && r.c.depthPct != null && r.c.depthPct! >= lo && r.c.depthPct! < hi).map((r) => r.net);
  if (xs.length) console.log(`  ${label.padEnd(16)} n=${String(xs.length).padStart(4)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}
console.log("by the pullback's speed against this coin's own pullbacks");
for (const [lo, hi, label] of [
  [0, 0.33, "slow third"],
  [0.33, 0.67, "middle third"],
  [0.67, 1.01, "fast third"],
] as [number, number, string][]) {
  const xs = rows.filter((r) => !r.fwd && r.c.speedPct != null && r.c.speedPct! >= lo && r.c.speedPct! < hi).map((r) => r.net);
  if (xs.length) console.log(`  ${label.padEnd(16)} n=${String(xs.length).padStart(4)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}

// ---- the $10,000 portfolio
type Pos = { c: Cand; qty: number; cashIn: number; stop: number; bars: number; peak: number };
type Variant = {
  name: string;
  rank?: (a: Cand, b: Cand) => number;
  skip?: (c: Cand) => boolean;
  breakExit?: boolean;
};
const legRank = (c: Cand) => (c.legPct == null ? 0.5 : c.legPct);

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
      if (bar.l <= p.stop) closeAt(p, p.stop, t);
      else if (v.breakExit && p.c.lastLow > 0 && p.bars > 1 && bar.c < p.c.lastLow) closeAt(p, bar.c, t);
      else if (p.bars >= 30) closeAt(p, bar.c, t);
    }
    const eq = equityOf();
    peak = Math.max(peak, eq);
    maxDD = Math.max(maxDD, ((peak - eq) / peak) * 100);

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
      const p: Pos = { c, qty: notional / c.entry, cashIn: outlay, stop: c.stop, bars: 0, peak: c.entry };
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

const VARIANTS: Variant[] = [
  { name: "leg queue (live now)", rank: (a, b) => legRank(a) - legRank(b) },
  { name: "leg queue + shallow pullback", rank: (a, b) => (legRank(a) - legRank(b)) || ((a.depthPct ?? 0.5) - (b.depthPct ?? 0.5)) },
  { name: "shallow pullback first", rank: (a, b) => (a.depthPct ?? 0.5) - (b.depthPct ?? 0.5) },
  { name: "leg queue + efficiency", rank: (a, b) => (legRank(a) - legRank(b)) || (b.er - a.er) },
  { name: "efficiency first", rank: (a, b) => b.er - a.er },
  { name: "skip efficiency under 0.25", rank: (a, b) => legRank(a) - legRank(b), skip: (c) => c.er < 0.25 },
  { name: "trend-break exit (last swing low)", rank: (a, b) => legRank(a) - legRank(b), breakExit: true },
  { name: "no ranking (series order)", rank: undefined },
];

console.log("\nhistorical, $10,000, entries to 2026-09-30");
console.log("variant                              n  win%   profit$    maxDD     PF");
for (const v of VARIANTS) {
  const r = simulate(v, firstT, CUTOFF + 1);
  console.log(
    v.name.padEnd(34),
    String(r.n).padStart(3),
    (100 * r.win).toFixed(1).padStart(5),
    `${r.eq - START >= 0 ? "+" : ""}${(r.eq - START).toFixed(0)}`.padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(8),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(5),
  );
}

console.log("\nforward, $10,000, entries after 2026-09-30");
console.log("variant                              n  win%   profit$    maxDD     PF");
for (const v of VARIANTS) {
  const r = simulate(v, CUTOFF + 1, lastT + 1);
  console.log(
    v.name.padEnd(34),
    String(r.n).padStart(3),
    (100 * r.win).toFixed(1).padStart(5),
    `${r.eq - START >= 0 ? "+" : ""}${(r.eq - START).toFixed(0)}`.padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(8),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(5),
  );
}

console.log("\nby segment, $10,000 each");
console.log("variant                            train$   valid$     oos$");
for (const name of ["leg queue (live now)", "leg queue + efficiency", "trend-break exit (last swing low)"]) {
  const v = VARIANTS.find((x) => x.name === name)!;
  const parts = [[firstT, cut1], [cut1, cut2], [cut2, CUTOFF + 1]].map(([a, b]) => simulate(v, a, b));
  console.log(name.padEnd(34), parts.map((r) => `${r.eq - START >= 0 ? "+" : ""}${(r.eq - START).toFixed(0)}`.padStart(8)).join(" "));
}

console.log("\nNothing is wired in. The archive is untouched; the extension is a separate folder.");
