// Two questions the structure study left open, priced on the same tape:
//   deno run --allow-read vps/compression_study.ts
//
// 1. COMPRESSION. 84% of V3's candidates had no range open, and that bucket
//    carried the whole edge. So the useful variable may not be a Wyckoff label
//    at all, but how quiet the tape was before the breakout: a 55-bar high taken
//    out of a contracted range is a different trade from one taken out of an
//    already-expanded one. Measured as the percentile of ATR% and of the
//    Bollinger width against the coin's own last 100 bars, and as ATR14/ATR50.
//
// 2. THE STOP. The desk risks a 2xATR stop. If a range is open, its floor is a
//    level the market has already defended, so it may be a better place to be
//    wrong - and with risk held at 1% of equity it is priced on equal risk, not
//    on a wider or narrower position. Controls at 1.5xATR and 1xATR separate
//    "the range level helps" from "a tighter stop helps".
//
// Nothing here is wired into a desk. $10,000, 1% risk a trade, five slots.
import { evaluateV3, v3Plan, V3, atrSeries } from "../base44/shared/v3algo.ts";
import { structure, type Bar, type Snap } from "./structure_core.ts";

const DIR = "/root/candlestick-research/data/raw/kraken";
const START_BALANCE = 10_000;
const RISK_PCT = 1;
const MAX_SLOTS = 5;
const MAX_POSITION_FRAC = 0.25;
const MAX_DEPLOYED_FRAC = 0.75;
const ROUND_TRIP_PCT = 0.68;
const HORIZON = V3.horizon_bars;
const LOOKBACK = 100;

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

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const tstat = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return m / Math.sqrt(v / xs.length);
};

/** Share of the last `lookback` values this one is at or above. */
function percentileRank(series: number[], i: number, lookback: number): number {
  const v = series[i];
  if (!(v > 0)) return 0.5;
  let below = 0;
  let n = 0;
  for (let j = Math.max(0, i - lookback); j < i; j += 1) {
    const x = series[j];
    if (!(x > 0)) continue;
    n += 1;
    if (x <= v) below += 1;
  }
  return n >= 40 ? below / n : 0.5;
}

type Cand = {
  symbol: string;
  idx: number;
  t: number;
  entry: number;
  atr: number;
  snap: Snap | null;
  /** percentile of ATR% against the coin's own last 100 bars */
  compPct: number;
  /** percentile of the Bollinger width */
  bbwPct: number;
  /** ATR14 / ATR50 */
  atrRatio: number;
};

const series: { symbol: string; bars: Bar[]; cands: Cand[] }[] = [];
for (const symbol of files) {
  let bars: Bar[];
  try {
    bars = load(symbol);
  } catch {
    continue;
  }
  if (bars.length < V3.min_bars + 40) continue;

  const atr = atrSeries(bars, 14) as number[];
  const atrLong = atrSeries(bars, 50) as number[];
  const closes = bars.map((b) => b.c);
  const atrPct = bars.map((b, i) => ((atr[i] || 0) > 0 && b.c > 0 ? atr[i] / b.c : 0));
  const bbw = bars.map((_b, i) => {
    if (i < 19) return 0;
    const w = closes.slice(i - 19, i + 1);
    const m = mean(w);
    if (!(m > 0)) return 0;
    const sd = Math.sqrt(mean(w.map((x) => (x - m) ** 2)));
    return (2 * sd) / m;
  });

  const { snaps } = structure(bars, atr);
  const cands: Cand[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i += 1) {
    const btc = btcRegimeAt(btcBars, bars[i].t);
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: btc, profile: "loose", atrBand: [0, 100] });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    if (!(entry > 0) || !(ev.atr > 0)) continue;
    cands.push({
      symbol,
      idx: i + 1,
      t: bars[i + 1].t,
      entry,
      atr: ev.atr,
      snap: snaps[i],
      compPct: percentileRank(atrPct, i, LOOKBACK),
      bbwPct: percentileRank(bbw, i, LOOKBACK),
      atrRatio: (atrLong[i] || 0) > 0 ? atr[i] / atrLong[i] : 1,
    });
  }
  series.push({ symbol, bars, cands });
}

const candidateCount = series.reduce((a, s) => a + s.cands.length, 0);
console.log(`symbols ${series.length} · candidates ${candidateCount} · costs ${ROUND_TRIP_PCT}% · $${START_BALANCE}\n`);

/** Walk one candidate to its exit, with the stop the caller chose. */
function walk(bars: Bar[], c: Cand, stop: number): { net: number; exitIdx: number } | null {
  for (let j = c.idx; j < bars.length; j += 1) {
    const b = bars[j];
    let px: number | null = null;
    if (b.l <= stop) px = stop;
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

type Row = { net: number; seg: number; c: Cand };
const rows: Row[] = [];
for (const s of series) {
  for (const c of s.cands) {
    const r = walk(s.bars, c, c.entry - 2 * c.atr);
    if (!r) continue;
    rows.push({ net: r.net, seg: segOf(c.t), c });
  }
}

// ---- 1. compression --------------------------------------------------------
console.log("compression (percentile of ATR% against the last 100 bars)");
console.log("bucket                      n   meant%      t   train  valid    oos");
for (const [lo, hi, label] of [
  [0, 0.25, "quietest quarter"],
  [0.25, 0.5, "second quarter"],
  [0.5, 0.75, "third quarter"],
  [0.75, 1.01, "loudest quarter"],
] as [number, number, string][]) {
  const all = rows.filter((r) => r.c.compPct >= lo && r.c.compPct < hi);
  if (!all.length) continue;
  const seg = (k: number) => {
    const xs = all.filter((r) => r.seg === k).map((r) => r.net);
    return xs.length ? `${mean(xs).toFixed(1).padStart(6)}` : "     -";
  };
  console.log(
    label.padEnd(27),
    String(all.length).padStart(4),
    mean(all.map((r) => r.net)).toFixed(2).padStart(7),
    tstat(all.map((r) => r.net)).toFixed(2).padStart(6),
    seg(0), seg(1), seg(2),
  );
}

console.log("\nby ATR14 / ATR50 (below 1 is contracting)");
for (const [lo, hi, label] of [[0, 0.85, "contracting"], [0.85, 1.15, "flat"], [1.15, 99, "expanding"]] as [number, number, string][]) {
  const xs = rows.filter((r) => r.c.atrRatio >= lo && r.c.atrRatio < hi).map((r) => r.net);
  if (!xs.length) continue;
  console.log(`  ${label.padEnd(12)} n=${String(xs.length).padStart(4)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}

console.log("\nby Bollinger width percentile");
for (const [lo, hi, label] of [[0, 0.25, "quietest"], [0.25, 0.5, "next"], [0.5, 0.75, "next"], [0.75, 1.01, "widest"]] as [number, number, string][]) {
  const xs = rows.filter((r) => r.c.bbwPct >= lo && r.c.bbwPct < hi).map((r) => r.net);
  if (!xs.length) continue;
  console.log(`  ${label.padEnd(12)} n=${String(xs.length).padStart(4)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}

// ---- 2. the stop -----------------------------------------------------------
const rangeStop = (c: Cand): number | null => {
  const s = c.snap;
  if (!s) return null;
  const stop = s.floor - 0.5 * c.atr;
  if (!(stop > 0) || stop >= c.entry) return null;
  if (c.entry - stop > 4 * c.atr) return null; // too far to be the same trade
  return stop;
};

console.log("\nthe stop, on the same candidates (risk held at 1% of equity)");
console.log("stop                        n   win%   mean%   meanR");
for (const [label, choose] of [
  ["2xATR (today)", (c: Cand) => c.entry - 2 * c.atr],
  ["1.5xATR", (c: Cand) => c.entry - 1.5 * c.atr],
  ["1xATR", (c: Cand) => c.entry - 1 * c.atr],
  ["range floor + 0.5ATR", (c: Cand) => rangeStop(c) ?? c.entry - 2 * c.atr],
] as [string, (c: Cand) => number][]) {
  const nets: number[] = [];
  const rs: number[] = [];
  let wins = 0;
  for (const s of series) {
    for (const c of s.cands) {
      const stop = choose(c);
      if (!(stop > 0) || stop >= c.entry) continue;
      const r = walk(s.bars, c, stop);
      if (!r) continue;
      nets.push(r.net);
      rs.push(((stop - c.entry) / c.entry) * 100);
      if (r.net > 0) wins += 1;
    }
  }
  // an R here is the risk taken, so meanR says whether the stop was the reason
  const meanR = mean(nets.map((n, k) => (rs[k] !== 0 ? n / Math.abs(rs[k]) : 0)));
  console.log(
    label.padEnd(24),
    String(nets.length).padStart(4),
    (100 * wins / Math.max(1, nets.length)).toFixed(1).padStart(6),
    mean(nets).toFixed(2).padStart(7),
    meanR.toFixed(2).padStart(7),
  );
}

// ---- 3. the $10,000 portfolio ---------------------------------------------
type Pos = { symbol: string; qty: number; entry: number; stop: number; bars: number };
type Choice = { w: number; stop: number } | null;

const barAt = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b) => [b.t, b]))]));

function simulate(decide: (c: Cand) => Choice) {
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
  const trades: { t: number; net: number }[] = [];

  const equityOf = () => cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);
  const closeAt = (p: Pos, px: number, t: number) => {
    cash += p.qty * px;
    open.delete(p.symbol);
    trades.push({ t, net: ((px - p.entry) / p.entry) * 100 - ROUND_TRIP_PCT });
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
      const choice = decide(c);
      if (!choice) continue;
      const equity = equityOf();
      const deployed = [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);
      const stopFrac = (c.entry - choice.stop) / c.entry;
      if (!(stopFrac > 0)) continue;
      let notional = (((equity * RISK_PCT) / 100) * choice.w) / stopFrac;
      notional = Math.min(notional, equity * MAX_POSITION_FRAC, Math.max(0, equity * MAX_DEPLOYED_FRAC - deployed), cash * 0.98);
      if (notional < 50) continue;
      cash -= notional * (1 + ROUND_TRIP_PCT / 100);
      const p: Pos = { symbol: c.symbol, qty: notional / c.entry, entry: c.entry, stop: choice.stop, bars: 0 };
      open.set(c.symbol, p);
      const entryBar = barAt.get(c.symbol)!.get(t);
      if (entryBar && entryBar.l <= choice.stop) closeAt(p, choice.stop, t);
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

const base = (c: Cand): Choice => ({ w: 1, stop: c.entry - 2 * c.atr });
const VARIANTS: [string, (c: Cand) => Choice][] = [
  ["V3 only (baseline)", base],
  ["quietest third only", (c) => (c.compPct <= 0.33 ? base(c) : null)],
  ["quietest fifth only", (c) => (c.compPct <= 0.2 ? base(c) : null)],
  ["loudest third only", (c) => (c.compPct > 0.67 ? base(c) : null)],
  ["range stop", (c) => ({ w: 1, stop: rangeStop(c) ?? c.entry - 2 * c.atr })],
  ["quietest third + range stop", (c) => (c.compPct <= 0.33 ? { w: 1, stop: rangeStop(c) ?? c.entry - 2 * c.atr } : null)],
  ["1.5xATR stop (control)", (c) => ({ w: 1, stop: c.entry - 1.5 * c.atr })],
  ["1xATR stop (control)", (c) => ({ w: 1, stop: c.entry - 1 * c.atr })],
];

console.log(`\n$${START_BALANCE} portfolio · ${RISK_PCT}% risk a trade · ${MAX_SLOTS} slots\n`);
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

const b = simulate(base);
console.log("\nbaseline trades by segment:");
for (const k of [0, 1, 2]) {
  const xs = b.trades.filter((x) => segOf(x.t) === k).map((x) => x.net);
  if (!xs.length) continue;
  console.log(
    `  ${["train", "validate", "out of sample"][k].padEnd(14)} n=${String(xs.length).padStart(3)}` +
      `  mean ${mean(xs).toFixed(2).padStart(6)}%  win ${(100 * xs.filter((x) => x > 0).length / xs.length).toFixed(0)}%`,
  );
}

console.log("\nNothing is wired into a desk. A simulation on Kraken daily bars, not a promise.");
