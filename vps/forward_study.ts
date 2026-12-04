// The failed-breakout exit, on data it has never seen.
//   deno run --allow-read vps/forward_study.ts
//
// The archive ends 2026-09-30. vps/fetch_recent.py pulled the 65 daily bars since
// then into data/raw/kraken_ext, so every number below is measured twice:
//
//   historical  the tape every earlier study used, entries up to 2026-09-30
//   forward     entries after it, which no study has read before
//
// The rule: after N bars, if a V3 position never reached +R and has closed back
// under the breakout level (the signal bar's close), close it at the close and
// free the slot. Everything else stays as shipped: one position per coin, 2xATR
// stop at the signal close, 30-bar horizon, 1% risk, five slots, 0.68% round trip.
import { evaluateV3, v3Plan, V3, atrSeries } from "../base44/shared/v3algo.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

const BASE = "/root/candlestick-research/data/raw/kraken";
const EXT = "/root/candlestick-research/data/raw/kraken_ext";
const START = 10_000;
const HORIZON = V3.horizon_bars;
const COST = 0.68;
const CUTOFF = 1790726400 * 1000; // 2026-09-30, the last bar in the archive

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

/** The archive plus whatever arrived after it, one series. */
function load(symbol: string): Bar[] {
  const base = readCsv(`${BASE}/${symbol}_1440.csv`);
  if (!base.length) return [];
  const last = base[base.length - 1].t;
  const ext = readCsv(`${EXT}/${symbol}_1440.csv`).filter((b) => b.t > last);
  const seen = new Set<number>();
  return [...base, ...ext]
    .filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true)))
    .sort((a, b) => a.t - b.t);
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

type Cand = {
  symbol: string;
  base: string;
  idx: number;
  t: number;
  entry: number;
  atr: number;
  stop: number;
  /** the signal bar's close: the breakout level the failed exit is read against */
  breakout: number;
  forward: boolean;
};

const series: { symbol: string; bars: Bar[]; cands: Cand[] }[] = [];
for (const symbol of files) {
  const bars = load(symbol);
  if (bars.length < V3.min_bars + 40) continue;
  const atr = atrSeries(bars, 14) as number[];
  const cands: Cand[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i += 1) {
    const regime = btcRegimeAt(bars[i].t);
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: regime, profile: "loose", atrBand: [0, 100] });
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
      entry,
      atr: ev.atr,
      stop: plan.stop,
      breakout: bars[i].c,
      forward: bars[i + 1].t > CUTOFF,
    });
  }
  series.push({ symbol, bars, cands });
}

const all = series.flatMap((s) => s.cands).sort((a, b) => a.t - b.t);
const byTime = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b, i) => [b.t, i]))]));
const barsOf = new Map(series.map((s) => [s.symbol, s.bars]));
const firstT = Math.min(...series.map((s) => s.bars[0].t));
const lastT = Math.max(...series.map((s) => s.bars[s.bars.length - 1].t));
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

console.log(`tape ${day(firstT)} to ${day(lastT)} · ${series.length} pairs · ${all.length} candidates`);
console.log(`forward window from ${day(CUTOFF)}: ${all.filter((c) => c.forward).length} candidates on ${series.filter((s) => s.cands.some((c) => c.forward)).length} pairs\n`);

type Variant = { name: string; r: number; bars: number };
const VARIANTS: Variant[] = [
  { name: "control (no failed exit)", r: 0, bars: 0 },
  { name: "0.25R after 2 bars", r: 0.25, bars: 2 },
  { name: "0.25R after 3 bars", r: 0.25, bars: 3 },
  { name: "0.5R after 2 bars", r: 0.5, bars: 2 },
  { name: "0.5R after 3 bars", r: 0.5, bars: 3 },
  { name: "0.75R after 2 bars", r: 0.75, bars: 2 },
  { name: "1R after 2 bars", r: 1, bars: 2 },
  { name: "1R after 3 bars", r: 1, bars: 3 },
];

type Pos = {
  c: Cand;
  qty: number;
  notional: number;
  cashIn: number;
  stop: number;
  bars: number;
  peak: number;
};
type Trade = { t: number; symbol: string; net: number; reason: string };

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
  let peakEq = START;
  let maxDD = 0;
  const open = new Map<string, Pos>();
  const trades: Trade[] = [];
  const mark = new Map<string, number>();

  const equityOf = () => cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);
  const closeAt = (p: Pos, px: number, t: number, reason: string) => {
    cash += p.qty * px;
    open.delete(p.c.symbol);
    trades.push({ t, symbol: p.c.symbol, net: ((p.qty * px - p.cashIn) / p.cashIn) * 100, reason });
  };

  for (const t of [...stamps].sort((a, b) => a - b)) {
    for (const s of series) {
      const idx = byTime.get(s.symbol)!.get(t);
      if (idx != null) mark.set(s.symbol, s.bars[idx].c);
    }

    for (const p of [...open.values()]) {
      const idx = byTime.get(p.c.symbol)!.get(t);
      if (idx == null) continue;
      const bar = barsOf.get(p.c.symbol)![idx];
      p.bars += 1;
      p.peak = Math.max(p.peak, bar.h);
      const risk = (p.c.entry - p.c.stop) / p.c.entry;
      const gainPct = ((p.peak - p.c.entry) / p.c.entry) * 100;
      const peakR = risk > 0 ? gainPct / (risk * 100) : 0;
      if (bar.l <= p.stop) closeAt(p, p.stop, t, "stop");
      else if (v.r > 0 && p.bars >= v.bars && peakR < v.r && bar.c < p.c.breakout) closeAt(p, bar.c, t, "failed breakout");
      else if (p.bars >= HORIZON) closeAt(p, bar.c, t, "time");
    }

    const eq = equityOf();
    peakEq = Math.max(peakEq, eq);
    maxDD = Math.max(maxDD, ((peakEq - eq) / peakEq) * 100);

    for (const c of entries.get(t) || []) {
      if (open.size >= 5) break;
      if (open.has(c.symbol)) continue;
      if ([...open.values()].some((p) => p.c.base === c.base)) continue;
      const equity = equityOf();
      const deployed = [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);
      const stopFrac = (c.entry - c.stop) / c.entry;
      if (!(stopFrac > 0)) continue;
      let notional = (((equity * 1) / 100) * c.entry) / (c.entry - c.stop);
      notional = Math.min(notional, equity * 0.25, Math.max(0, equity * 0.75 - deployed), cash * 0.98 / (1 + COST / 100));
      if (notional < 50) continue;
      const outlay = notional * (1 + COST / 100);
      cash -= outlay;
      const p: Pos = { c, qty: notional / c.entry, notional, cashIn: outlay, stop: c.stop, bars: 0, peak: c.entry };
      open.set(c.symbol, p);
      const idx = byTime.get(c.symbol)!.get(t);
      const bar = idx != null ? barsOf.get(c.symbol)![idx] : null;
      if (bar && bar.l <= c.stop) closeAt(p, c.stop, t, "stop");
    }
  }

  const finalEq = equityOf();
  const wins = trades.filter((x) => x.net > 0);
  const losses = trades.filter((x) => x.net <= 0);
  const gross = wins.reduce((a, x) => a + x.net, 0);
  const bad = Math.abs(losses.reduce((a, x) => a + x.net, 0));
  return { trades, finalEq, maxDD, winRate: trades.length ? wins.length / trades.length : 0, pf: bad > 0 ? gross / bad : Infinity };
}

function row(v: Variant, fromT: number, toT: number) {
  const r = simulate(v, fromT, toT);
  const profit = r.finalEq - START;
  const exits = r.trades.reduce((a, t) => ((a[t.reason] = (a[t.reason] || 0) + 1), a), {} as Record<string, number>);
  return { r, profit, exits };
}

console.log("historical, $10,000, entries to 2026-09-30");
console.log("variant                        n  win%   profit$    maxDD     PF   failed exits");
for (const v of VARIANTS) {
  const { r, profit, exits } = row(v, firstT, CUTOFF + 1);
  console.log(
    v.name.padEnd(30),
    String(r.trades.length).padStart(3),
    (100 * r.winRate).toFixed(1).padStart(5),
    `${profit >= 0 ? "+" : ""}${profit.toFixed(0)}`.padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(8),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(5),
    String(exits["failed breakout"] || 0).padStart(8),
  );
}

console.log("\nforward, $10,000, entries after 2026-09-30 — data no study has read");
console.log("variant                        n  win%   profit$    maxDD     PF   failed exits");
for (const v of VARIANTS) {
  const { r, profit, exits } = row(v, CUTOFF + 1, lastT + 1);
  console.log(
    v.name.padEnd(30),
    String(r.trades.length).padStart(3),
    (100 * r.winRate).toFixed(1).padStart(5),
    `${profit >= 0 ? "+" : ""}${profit.toFixed(0)}`.padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(8),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(5),
    String(exits["failed breakout"] || 0).padStart(8),
  );
}

// the forward trades themselves, so a two-month sample cannot hide in an average
const chosen = VARIANTS[1];
const fwdControl = simulate(VARIANTS[0], CUTOFF + 1, lastT + 1);
const fwdChosen = simulate(chosen, CUTOFF + 1, lastT + 1);
console.log(`\nforward trades, control ${fwdControl.trades.length}, with the ${chosen.name} ${fwdChosen.trades.length}`);
for (const t of fwdControl.trades) console.log(`  ${day(t.t)}  ${t.symbol.padEnd(9)} ${t.net >= 0 ? "+" : ""}${t.net.toFixed(2)}%  ${t.reason}`);
if (chosen.r > 0) {
  const changed = fwdChosen.trades.filter((t) => t.reason === "failed breakout");
  if (changed.length) {
    console.log("  — closed early by the rule:");
    for (const t of changed) console.log(`  ${day(t.t)}  ${t.symbol.padEnd(9)} ${t.net >= 0 ? "+" : ""}${t.net.toFixed(2)}%`);
  }
}

// does the historical surface agree with itself, or is 0.25R a single lucky cell?
console.log("\nsurface: profit$ historical / forward");
console.log("bars  0.25R          0.5R           0.75R          1R");
for (const bars of [2, 3, 4]) {
  const cells = [0.25, 0.5, 0.75, 1].map((r) => {
    const h = simulate({ name: "", r, bars }, firstT, CUTOFF + 1).finalEq - START;
    const f = simulate({ name: "", r, bars }, CUTOFF + 1, lastT + 1).finalEq - START;
    return `${h >= 0 ? "+" : ""}${h.toFixed(0)}/${f >= 0 ? "+" : ""}${f.toFixed(0)}`;
  });
  console.log(`${bars}     ${cells.map((c) => c.padEnd(14)).join("")}`);
}

console.log("\nNothing is wired in. The archive is untouched; the extension is a separate folder.");
