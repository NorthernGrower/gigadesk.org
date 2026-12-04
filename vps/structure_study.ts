// Does a swing-based trading range separate V3's outcomes? Run with
//   deno run --allow-read vps/structure_study.ts
//
// The Wyckoff idea rebuilt the way the TradingView "Wyckoff Distribution
// Schematic" describes it, and the way our own reader never did: a confirmed
// swing map, a real automatic reaction, a range that lives for weeks, internal
// tests counted, and an invalidation when the range resolves. The reader is in
// vps/structure_core.ts; this file only prices it.
//
// The question is narrow: at the bar a V3 candidate is taken, does the range it
// sits in say anything about the trade that follows? Priced two ways - the
// trade's own net return per bucket and split, and a $10,000 portfolio that
// risks 1% a trade across five slots, one position per symbol.
import { evaluateV3, v3Plan, V3, atrSeries } from "../base44/shared/v3algo.ts";
import { structure, type Bar, type Snap } from "./structure_core.ts";

const DIR = "/root/candlestick-research/data/raw/kraken";
const START_BALANCE = 10_000;
const RISK_PCT = 1; // percent of equity risked a trade
const MAX_SLOTS = 5;
const MAX_POSITION_FRAC = 0.25; // of equity, one position
const MAX_DEPLOYED_FRAC = 0.75; // of equity, all positions
const ROUND_TRIP_PCT = 0.68; // 34 bps a side, the cost model every V3 study uses
const HORIZON = V3.horizon_bars;

function load(symbol: string): Bar[] {
  const text = Deno.readTextFileSync(`${DIR}/${symbol}_1440.csv`);
  return text
    .trim()
    .split("\n")
    .map((line) => line.split(","))
    .map((p) => ({ t: Number(p[0]) * 1000, o: Number(p[1]), h: Number(p[2]), l: Number(p[3]), c: Number(p[4]), v: Number(p[5]) || 0 }))
    .filter((b) => b.c > 0 && b.h >= b.l && b.t > 0)
    .sort((x, y) => x.t - y.t);
}

const files = [...Deno.readDirSync(DIR)]
  .filter((e) => e.isFile && e.name.endsWith("_1440.csv"))
  .map((e) => e.name.replace("_1440.csv", ""))
  .filter((s) => (s.endsWith("USD") || s.endsWith("USDT")) && !s.includes("XBT"))
  .sort();

const btcBars = (() => {
  for (const name of ["XBTUSD", "XBTUSDT"]) {
    try {
      return load(name);
    } catch {
      /* the next one */
    }
  }
  return [] as Bar[];
})();

/** BTC above its 200-day average, read at the bar the entry follows. */
function btcRegimeAt(btc: Bar[], t: number): boolean {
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

type Cand = {
  symbol: string;
  idx: number;
  t: number;
  entry: number;
  stop: number;
  rUnit: number;
  snap: Snap | null;
  /** within ten bars of a distribution range resolving upward */
  postBreakout: boolean;
};

const series: { symbol: string; bars: Bar[]; cands: Cand[] }[] = [];
let rangeCount = 0;
let barCount = 0;

for (const symbol of files) {
  let bars: Bar[];
  try {
    bars = load(symbol);
  } catch {
    continue;
  }
  if (bars.length < V3.min_bars + 40) continue;
  const atr = atrSeries(bars, 14) as number[];
  const { snaps, ranges } = structure(bars, atr);
  rangeCount += ranges.length;
  barCount += bars.length;

  // a distribution that fails upward is itself information: the crowd that was
  // distributing has been overrun, which is a different tape from a quiet range
  const brokeUp = new Set<number>();
  for (const r of ranges) {
    if (r.resolution !== "up" || r.endIdx == null) continue;
    for (let k = r.endIdx; k <= Math.min(bars.length - 1, r.endIdx + 10); k += 1) brokeUp.add(k);
  }

  const cands: Cand[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i += 1) {
    const btc = btcRegimeAt(btcBars, bars[i].t);
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: btc, profile: "loose", atrBand: [0, 100] });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    const rUnit = Math.abs(bars[i].c - plan.stop);
    if (!(entry > 0) || !(rUnit > 0)) continue;
    cands.push({ symbol, idx: i + 1, t: bars[i + 1].t, entry, stop: entry - rUnit, rUnit, snap: snaps[i], postBreakout: brokeUp.has(i) });
  }
  series.push({ symbol, bars, cands });
}

const candidateCount = series.reduce((a, s) => a + s.cands.length, 0);
console.log(
  `symbols ${series.length} · bars ${barCount} · ranges ${rangeCount} (${(1000 * rangeCount / Math.max(1, barCount)).toFixed(1)} per 1000 bars)`,
);
console.log(`candidates ${candidateCount} · costs ${ROUND_TRIP_PCT}% round trip · $${START_BALANCE} start\n`);

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const tstat = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return m / Math.sqrt(v / xs.length);
};

/** The V3 exit on the candidate's own bars: the stop at its level, else the horizon. */
function walk(bars: Bar[], c: Cand): { net: number; exitIdx: number } | null {
  for (let j = c.idx; j < bars.length; j += 1) {
    const b = bars[j];
    let px: number | null = null;
    if (b.l <= c.stop) px = c.stop;
    else if (j - c.idx + 1 >= HORIZON) px = b.c;
    if (px == null) continue;
    return { net: ((px - c.entry) / c.entry) * 100 - ROUND_TRIP_PCT, exitIdx: j };
  }
  return null;
}

const times = series.map((s) => s.bars.map((b) => b.t)).flat().sort((a, b) => a - b);
const cut1 = times[Math.floor(times.length * 0.5)];
const cut2 = times[Math.floor(times.length * 0.75)];
const segOf = (t: number) => (t < cut1 ? 0 : t < cut2 ? 1 : 2);

type Row = { net: number; seg: number; snap: Snap | null; after: boolean };
const rows: Row[] = [];
for (const s of series) {
  for (const c of s.cands) {
    const r = walk(s.bars, c);
    if (!r) continue;
    rows.push({ net: r.net, seg: segOf(c.t), snap: c.snap, after: c.postBreakout });
  }
}

const bucket = (s: Snap | null) => {
  if (!s) return "no range";
  if (s.kind === "distribution") return s.pos < 0.5 ? "distribution, lower half" : "distribution, upper half";
  if (!s.mature) return "accumulation, young";
  return s.pos < 0.5 ? "accumulation, mature, at support" : "accumulation, mature, at resistance";
};

console.log("bucket                            n   meant%      t   train  valid    oos");
for (const name of [
  "no range",
  "distribution, lower half",
  "distribution, upper half",
  "accumulation, young",
  "accumulation, mature, at support",
  "accumulation, mature, at resistance",
]) {
  const all = rows.filter((r) => bucket(r.snap) === name);
  if (!all.length) continue;
  const seg = (k: number) => {
    const xs = all.filter((r) => r.seg === k).map((r) => r.net);
    return xs.length ? `${mean(xs).toFixed(1).padStart(6)}` : "     -";
  };
  console.log(
    name.padEnd(33),
    String(all.length).padStart(4),
    mean(all.map((r) => r.net)).toFixed(2).padStart(7),
    tstat(all.map((r) => r.net)).toFixed(2).padStart(6),
    seg(0), seg(1), seg(2),
  );
}

console.log("\nvolume score (0 is not textbook, 3 is):");
for (const [lo, hi, label] of [[0, 1, "0-1"], [2, 2, "2"], [3, 3, "3"]] as [number, number, string][]) {
  const xs = rows.filter((r) => r.snap && r.snap.volScore >= lo && r.snap.volScore <= hi).map((r) => r.net);
  if (!xs.length) continue;
  console.log(`  score ${label.padEnd(4)} n=${String(xs.length).padStart(3)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}

console.log("\nafter a distribution failed upward (within ten bars):");
{
  const xs = rows.filter((r) => r.after).map((r) => r.net);
  const rest = rows.filter((r) => !r.after).map((r) => r.net);
  if (xs.length) {
    console.log(`  n=${String(xs.length).padStart(3)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}   (all others ${mean(rest).toFixed(2)}%)`);
  } else {
    console.log("  no candidate followed a failed distribution in this tape");
  }
}

console.log("\nthe event inside the range:");
for (const [label, pick] of [
  ["upthrust, mature", (s: Snap) => s.kind === "distribution" && s.event?.kind === "upthrust" && s.event.mature],
  ["upthrust, young", (s: Snap) => s.kind === "distribution" && s.event?.kind === "upthrust" && !s.event!.mature],
  ["spring, mature", (s: Snap) => s.kind === "accumulation" && s.event?.kind === "spring" && s.event.mature],
] as [string, (s: Snap) => boolean][]) {
  const xs = rows.filter((r) => r.snap && pick(r.snap)).map((r) => r.net);
  if (!xs.length) continue;
  console.log(`  ${label.padEnd(16)} n=${String(xs.length).padStart(3)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}

// ---- the $10,000 portfolio ------------------------------------------------
type Pos = { symbol: string; qty: number; entry: number; stop: number; bars: number };
type Trade = { symbol: string; t: number; net: number };

const barAt = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b) => [b.t, b]))]));

function simulate(decide: (c: Cand) => number | null) {
  const mark = new Map<string, number>();
  const stamps = new Set<number>();
  for (const s of series) for (const b of s.bars) stamps.add(b.t);
  const entries = new Map<number, Cand[]>();
  for (const s of series) for (const c of s.cands) {
    if (!entries.has(c.t)) entries.set(c.t, []);
    entries.get(c.t)!.push(c);
  }

  let cash = START_BALANCE;
  let peak = START_BALANCE;
  let maxDD = 0;
  const open = new Map<string, Pos>();
  const trades: Trade[] = [];

  const equityOf = () => cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);

  const closeAt = (p: Pos, px: number, t: number) => {
    cash += p.qty * px;
    open.delete(p.symbol);
    trades.push({ symbol: p.symbol, t, net: ((px - p.entry) / p.entry) * 100 - ROUND_TRIP_PCT });
  };

  for (const t of [...stamps].sort((a, b) => a - b)) {
    for (const s of series) {
      const b = barAt.get(s.symbol)!.get(t);
      if (b) mark.set(s.symbol, b.c);
    }

    for (const p of [...open.values()]) {
      const b = barAt.get(p.symbol)!.get(t);
      if (!b) continue;
      p.bars += 1;
      if (b.l <= p.stop) closeAt(p, p.stop, t);
      else if (p.bars >= HORIZON) closeAt(p, b.c, t);
    }

    const eq = equityOf();
    peak = Math.max(peak, eq);
    maxDD = Math.max(maxDD, ((peak - eq) / peak) * 100);

    for (const c of entries.get(t) || []) {
      if (open.size >= MAX_SLOTS) break;
      if (open.has(c.symbol)) continue;
      const weight = decide(c);
      if (weight == null || weight <= 0) continue;
      const equity = equityOf();
      const deployed = [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);
      const stopFrac = (c.entry - c.stop) / c.entry;
      if (!(stopFrac > 0)) continue;
      let notional = (((equity * RISK_PCT) / 100) * weight) / stopFrac;
      notional = Math.min(notional, equity * MAX_POSITION_FRAC, Math.max(0, equity * MAX_DEPLOYED_FRAC - deployed), cash * 0.98);
      if (notional < 50) continue;
      cash -= notional * (1 + ROUND_TRIP_PCT / 100);
      const p: Pos = { symbol: c.symbol, qty: notional / c.entry, entry: c.entry, stop: c.stop, bars: 0 };
      open.set(c.symbol, p);
      const entryBar = barAt.get(c.symbol)!.get(t);
      if (entryBar && entryBar.l <= c.stop) closeAt(p, c.stop, t);
    }
  }

  const wins = trades.filter((x) => x.net > 0);
  const losses = trades.filter((x) => x.net <= 0);
  const gross = wins.reduce((a, x) => a + x.net, 0);
  const bad = Math.abs(losses.reduce((a, x) => a + x.net, 0));
  return {
    trades,
    winRate: trades.length ? wins.length / trades.length : 0,
    meanNet: mean(trades.map((x) => x.net)),
    equity: equityOf(),
    maxDD,
    pf: bad > 0 ? gross / bad : Infinity,
  };
}

const VARIANTS: [string, (c: Cand) => number | null][] = [
  ["V3 only (baseline)", () => 1],
  ["no distribution ranges", (c) => (c.snap && c.snap.kind === "distribution" && c.snap.pos < 0.5 ? null : 1)],
  [
    "mature accumulation only",
    (c) => {
      const s = c.snap;
      if (!s) return 1;
      if (s.kind === "distribution") return null;
      return s.mature && s.pos < 0.5 ? 1 : null;
    },
  ],
  [
    "structure sized, same trades",
    (c) => {
      const s = c.snap;
      if (!s) return 1;
      if (s.kind === "accumulation") return s.mature && s.pos < 0.5 ? 1.5 : 1;
      return s.pos < 0.5 ? 0.5 : 1;
    },
  ],
  [
    "after a failed distribution",
    (c) => (c.postBreakout ? 1.5 : 1),
  ],
  [
    "volume score sized",
    (c) => {
      const s = c.snap;
      if (!s) return 1;
      if (s.volScore >= 3) return 1.5;
      if (s.volScore <= 1) return 0.75;
      return 1;
    },
  ],
];

console.log(`\n$${START_BALANCE} portfolio · ${RISK_PCT}% risk a trade · ${MAX_SLOTS} slots · one position per symbol\n`);
console.log("variant                          n   win%   mean%    equity    maxDD     PF");
for (const [name, decide] of VARIANTS) {
  const r = simulate(decide);
  console.log(
    name.padEnd(30),
    String(r.trades.length).padStart(3),
    (100 * r.winRate).toFixed(1).padStart(6),
    r.meanNet.toFixed(2).padStart(7),
    r.equity.toFixed(0).padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(7),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(6),
  );
}

const base = simulate(() => 1);
console.log("\nbaseline trades by segment:");
for (const k of [0, 1, 2]) {
  const xs = base.trades.filter((x) => segOf(x.t) === k).map((x) => x.net);
  if (!xs.length) continue;
  console.log(
    `  ${["train", "validate", "out of sample"][k].padEnd(14)} n=${String(xs.length).padStart(3)}` +
      `  mean ${mean(xs).toFixed(2).padStart(6)}%  win ${(100 * xs.filter((x) => x > 0).length / xs.length).toFixed(0)}%`,
  );
}

console.log("\nNothing is wired into a desk. The $10k is a simulation on Kraken daily bars, not a promise.");
