// Five ways to get more and better trades, priced on one $10,000 account:
//   deno run --allow-read vps/portfolio_study.ts
//
// 1. STAGED ENTRY. Half at the next open, half on a limit 0.5 ATR below the
//    signal close, valid for the entry bar and the one after. Same signal, same
//    stop; only the fill differs. Unfilled second halves are reported, not
//    hidden.
// 2. CAPACITY. Five slots at 1% risk against eight at 0.625% and eight at 0.5%:
//    the same or less total open risk spread over more positions, with one
//    position per coin and an optional 0.8 correlation cap.
// 3. FAILED BREAKOUT. After two bars, if the trade never reached +0.5R and has
//    closed back under the breakout level, close it and free the slot. Winners
//    are exempt by construction.
// 4. LIQUIDITY TIERS. $20m+ ADV at full risk, $1-20m at half risk, rather than
//    one floor for everything.
// 5. COST. Every headline variant is re-run at 1.8x the round trip.
//
// Everything is reported in dollars from $10,000, over the tape's own dates, so
// the number is "what the account did", not only a per-trade average.
import { evaluateV3, v3Plan, V3, atrSeries } from "../base44/shared/v3algo.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

const DIR = "/root/candlestick-research/data/raw/kraken";
const START = 10_000;
const HORIZON = V3.horizon_bars;
const BASE_COST = 0.68;
const DAY = 86_400_000;

function load(symbol: string): Bar[] {
  return Deno.readTextFileSync(`${DIR}/${symbol}_1440.csv`)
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

const baseOf = (s: string) => s.replace(/(USDT|USD)$/, "");

const btcBars = (() => {
  for (const name of ["XBTUSD", "XBTUSDT"]) {
    try {
      return load(name);
    } catch {
      /* next */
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

type Cand = {
  symbol: string;
  base: string;
  idx: number;
  t: number;
  signalClose: number;
  entry: number;
  atr: number;
  stop: number;
  adv: number;
  returns: Map<number, number>;
};

const series: { symbol: string; base: string; bars: Bar[]; cands: Cand[] }[] = [];
for (const symbol of files) {
  let bars: Bar[];
  try {
    bars = load(symbol);
  } catch {
    continue;
  }
  if (bars.length < V3.min_bars + 40) continue;
  const atr = atrSeries(bars, 14) as number[];
  const returns = new Map<number, number>();
  for (let i = 1; i < bars.length; i += 1) returns.set(bars[i].t, bars[i].c / bars[i - 1].c - 1);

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
      base: baseOf(symbol),
      idx: i + 1,
      t: bars[i + 1].t,
      signalClose: bars[i].c,
      entry,
      atr: ev.atr,
      stop: bars[i].c - 2 * ev.atr,
      adv: ev.adv_usd || 0,
      returns,
    });
  }
  series.push({ symbol, base: baseOf(symbol), bars, cands });
}

const allCands = series.flatMap((s) => s.cands).sort((a, b) => a.t - b.t);
const barAt = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b) => [b.t, b]))]));
const idxAt = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b, i) => [b.t, i]))]));
const barsOf = new Map(series.map((s) => [s.symbol, s.bars]));
const firstT = Math.min(...series.map((s) => s.bars[0].t));
const lastT = Math.max(...series.map((s) => s.bars[s.bars.length - 1].t));
const spanYears = (lastT - firstT) / (365.25 * DAY);

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const until = (t: number) => new Date(t).toISOString().slice(0, 10);
console.log(`tape ${until(firstT)} to ${until(lastT)} · ${spanYears.toFixed(1)} years · ${series.length} pairs · ${allCands.length} V3 candidates`);
console.log(`$${START} start · 2xATR stop · ${HORIZON}-bar horizon · round trip ${BASE_COST}%\n`);

/** Pearson correlation of daily returns over the last 60 common bars. */
function correlation(a: Cand, b: Cand, t: number): number {
  const xs: number[] = [];
  const ys: number[] = [];
  const bars = barsOf.get(a.symbol)!;
  const i = idxAt.get(a.symbol)!.get(t);
  if (i == null) return 0;
  for (let k = 0; k < 60 && i - k > 0; k += 1) {
    const bar = bars[i - k];
    const ra = a.returns.get(bar.t);
    const rb = b.returns.get(bar.t);
    if (ra == null || rb == null) continue;
    xs.push(ra);
    ys.push(rb);
  }
  if (xs.length < 20) return 0;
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
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

type Variant = {
  name: string;
  slots: number;
  risk: (c: Cand) => number; // percent of equity risked
  twoStage: boolean;
  stagnation: 0 | 0.5 | 1; // exit a non-runner once it is this far from +R, 0 = off
  onePerBase: boolean;
  corrCap: number | null;
  cost: number;
};

const V = (over: Partial<Variant> & { name: string }): Variant => ({
  slots: 5,
  risk: () => 1,
  twoStage: false,
  stagnation: 0,
  onePerBase: true,
  corrCap: null,
  cost: BASE_COST,
  ...over,
});

const VARIANTS: Variant[] = [
  V({ name: "control (as measured before)", onePerBase: false }),
  V({ name: "one position per coin", onePerBase: true }),
  V({ name: "staged entry", twoStage: true }),
  V({ name: "failed-breakout exit (0.5R)", stagnation: 0.5 }),
  V({ name: "failed-breakout exit (1R)", stagnation: 1 }),
  V({ name: "8 slots @ 0.625% risk", slots: 8, risk: () => 0.625 }),
  V({ name: "8 slots @ 0.5% risk", slots: 8, risk: () => 0.5 }),
  V({ name: "8 slots + 0.8 correlation cap", slots: 8, risk: () => 0.625, corrCap: 0.8 }),
  V({ name: "liquidity tiers", risk: (c) => (c.adv >= 20_000_000 ? 1 : 0.5) }),
  V({
    name: "staged + 8 slots + tiers + exit",
    slots: 8,
    risk: (c) => (c.adv >= 20_000_000 ? 0.75 : 0.4),
    twoStage: true,
    stagnation: 0.5,
    corrCap: 0.8,
  }),
  V({ name: "one per coin at 1.8x cost", cost: BASE_COST * 1.8 }),
  V({ name: "failed exit at 1.8x cost", stagnation: 0.5, cost: BASE_COST * 1.8 }),
  V({ name: "best combo at 1.8x cost", slots: 8, risk: (c) => (c.adv >= 20_000_000 ? 0.75 : 0.4), twoStage: true, stagnation: 0.5, corrCap: 0.8, cost: BASE_COST * 1.8 }),
];

type Lot = { qty: number; notional: number };
type Pos = {
  c: Cand;
  lots: Lot[];
  qty: number;
  notionalIn: number;
  stop: number;
  bars: number;
  peak: number;
  pending: { limit: number; qty: number; expires: number } | null;
};

type Trade = { t: number; net: number; symbol: string };

function simulate(v: Variant, fromT = -Infinity, toT = Infinity) {
  const mark = new Map<string, number>();
  const stamps = new Set<number>();
  for (const s of series) for (const b of s.bars) if (b.t >= fromT && b.t <= toT) stamps.add(b.t);
  const entries = new Map<number, Cand[]>();
  for (const c of allCands) {
    if (c.t < fromT || c.t > toT) continue;
    if (!entries.has(c.t)) entries.set(c.t, []);
    entries.get(c.t)!.push(c);
  }

  let cash = START;
  let peakEq = START;
  let maxDD = 0;
  const open = new Map<string, Pos>();
  const trades: Trade[] = [];
  let attempts2 = 0;
  let fills2 = 0;
  const entryGap: number[] = []; // signed % from the signal close to the average fill

  const equityOf = () => cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);

  const closeAt = (p: Pos, px: number, t: number) => {
    cash += p.qty * px;
    open.delete(p.c.symbol);
    const net = ((p.qty * px - p.notionalIn) / p.notionalIn) * 100;
    trades.push({ t, net, symbol: p.c.symbol });
    const rawAvg = p.lots.reduce((a, l) => a + l.notional, 0) / p.qty;
    entryGap.push(((rawAvg / p.c.signalClose) - 1) * 100);
  };

  for (const t of [...stamps].sort((a, b) => a - b)) {
    for (const s of series) {
      const b = barAt.get(s.symbol)!.get(t);
      if (b) mark.set(s.symbol, b.c);
    }

    // a pending second half fills on its bar, or expires
    for (const p of [...open.values()]) {
      if (!p.pending) continue;
      const b = barAt.get(p.c.symbol)!.get(t);
      if (b && b.l <= p.pending.limit) {
        const px = Math.min(b.o, p.pending.limit);
        const notional = p.pending.qty * px;
        cash -= notional * (1 + v.cost / 100);
        p.lots.push({ qty: p.pending.qty, notional });
        p.qty += p.pending.qty;
        p.notionalIn += notional * (1 + v.cost / 100);
        fills2 += 1;
        p.pending = null;
      } else if (t >= p.pending.expires) {
        p.pending = null;
      }
    }

    for (const p of [...open.values()]) {
      const b = barAt.get(p.c.symbol)!.get(t);
      if (!b) continue;
      p.bars += 1;
      p.peak = Math.max(p.peak, b.h);
      const avg = p.notionalIn / p.qty;
      const r = (p.peak - avg) / (avg - p.stop);
      if (b.l <= p.stop) closeAt(p, p.stop, t);
      else if (v.stagnation > 0 && p.bars >= 2 && r < v.stagnation && b.c < p.c.signalClose) closeAt(p, b.c, t);
      else if (p.bars >= HORIZON) closeAt(p, b.c, t);
    }

    const eq = equityOf();
    peakEq = Math.max(peakEq, eq);
    maxDD = Math.max(maxDD, ((peakEq - eq) / peakEq) * 100);

    for (const c of entries.get(t) || []) {
      if (open.size >= v.slots) break;
      if (open.has(c.symbol)) continue;
      if (v.onePerBase && [...open.values()].some((p) => p.c.base === c.base)) continue;
      if (v.corrCap != null && [...open.values()].some((p) => correlation(c, p.c, t) >= v.corrCap!)) continue;

      const equity = equityOf();
      const deployed = [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);
      const stopFrac = (c.entry - c.stop) / c.entry;
      if (!(stopFrac > 0)) continue;
      let notional = (((equity * v.risk(c)) / 100) * c.entry) / (c.entry - c.stop);
      notional = Math.min(notional, equity * 0.25, Math.max(0, equity * 0.75 - deployed), cash * 0.98 / (1 + v.cost / 100));
      if (notional < 50) continue;

      const half = v.twoStage ? notional / 2 : notional;
      const qty1 = half / c.entry;
      cash -= half * (1 + v.cost / 100);
      const p: Pos = {
        c,
        lots: [{ qty: qty1, notional: half }],
        qty: qty1,
        notionalIn: half * (1 + v.cost / 100),
        stop: c.stop,
        bars: 0,
        peak: c.entry,
        pending: null,
      };
      if (v.twoStage) {
        attempts2 += 1;
        const limit = c.signalClose - 0.5 * c.atr;
        const bar = barAt.get(c.symbol)!.get(t);
        if (bar && bar.l <= limit && half >= 50) {
          const px = Math.min(bar.o, limit);
          const notional2 = (half / c.entry) * px;
          cash -= notional2 * (1 + v.cost / 100);
          p.lots.push({ qty: half / c.entry, notional: notional2 });
          p.qty += half / c.entry;
          p.notionalIn += notional2 * (1 + v.cost / 100);
          fills2 += 1;
        } else {
          const next = barsOf.get(c.symbol)!.find((b) => b.t > t);
          p.pending = { limit, qty: half / c.entry, expires: next ? next.t : t };
        }
      }
      open.set(c.symbol, p);
      const entryBar = barAt.get(c.symbol)!.get(t);
      if (entryBar && entryBar.l <= c.stop) closeAt(p, c.stop, t);
    }
  }

  const finalEq = cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);
  const wins = trades.filter((x) => x.net > 0);
  const losses = trades.filter((x) => x.net <= 0);
  const gross = wins.reduce((a, x) => a + x.net, 0);
  const bad = Math.abs(losses.reduce((a, x) => a + x.net, 0));
  return {
    trades,
    finalEq,
    maxDD,
    winRate: trades.length ? wins.length / trades.length : 0,
    meanNet: mean(trades.map((x) => x.net)),
    pf: bad > 0 ? gross / bad : Infinity,
    attempts2,
    fills2,
    entryGap: mean(entryGap),
  };
}

console.log("variant                           n  win%  mean%    profit$   return%   maxDD    PF");
for (const v of VARIANTS) {
  const r = simulate(v);
  const profit = r.finalEq - START;
  console.log(
    v.name.padEnd(31),
    String(r.trades.length).padStart(3),
    (100 * r.winRate).toFixed(1).padStart(5),
    r.meanNet.toFixed(2).padStart(6),
    `${profit >= 0 ? "+" : ""}${profit.toFixed(0)}`.padStart(10),
    `${((profit / START) * 100).toFixed(0)}%`.padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(7),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(6),
  );
}

// staged entry diagnostics, so an improvement cannot hide a miss
const staged = simulate(VARIANTS[2]);
const plain = simulate(VARIANTS[1]);
console.log(`\nstaged entry: ${staged.fills2} second halves filled of ${staged.attempts2} attempts` +
  ` (${((100 * staged.fills2) / Math.max(1, staged.attempts2)).toFixed(0)}%),` +
  ` average fill ${staged.entryGap.toFixed(2)}% from the signal close against ${plain.entryGap.toFixed(2)}% for one entry`);
console.log(`trades: staged ${staged.trades.length} against ${plain.trades.length}, on the same ${allCands.length} signals`);

// segments, each with its own $10,000, so the reader sees where the money came from
const cuts = [0, 0.5, 0.75, 1].map((f) => {
  const idx = Math.floor((allCands.length - 1) * f);
  return allCands[idx].t;
});
console.log("\nthe same variants by segment, each starting from $10,000");
console.log("variant                           train$   valid$     oos$");
for (const v of [VARIANTS[1], VARIANTS[2], VARIANTS[3], VARIANTS[7], VARIANTS[9]]) {
  const parts = [0, 1, 2].map((k) => {
    const r = simulate(v, cuts[k], cuts[k + 1]);
    return r.trades.length ? `${(r.finalEq - START >= 0 ? "+" : "") + (r.finalEq - START).toFixed(0)}` : "n/a";
  });
  console.log(v.name.padEnd(31), parts.map((p) => p.padStart(8)).join(" "));
}

console.log(`\nNothing is wired into a desk. $10,000, one account, ${until(firstT)} to ${until(lastT)}.`);
