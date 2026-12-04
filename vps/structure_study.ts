// Does a swing-based trading range separate V3's outcomes? Run with
//   deno run --allow-read vps/structure_study.ts
//
// This is the Wyckoff idea rebuilt the way the TradingView "Wyckoff Distribution
// Schematic" describes it, and the way our own reader never did: a confirmed
// swing map (k bars each side, alternation enforced), a real automatic
// reaction, a range that lives for weeks, internal tests counted, and an
// invalidation when the range resolves. shared/wyckoff.ts resolves its range one
// bar after the climax, so every "range" there is two bars wide and the events
// fire once every three bars - which is why that study read as noise.
//
// Nothing here is wired into a desk. The question is narrow: at the bar a V3
// candidate is taken, does the range it sits in tell us anything about the trade
// that follows? Priced three ways - the trade's own net return, per bucket and
// per split, and a $10,000 portfolio that risks 1% a trade across five slots.
import { evaluateV3, v3Plan, V3, atrSeries } from "../base44/shared/v3algo.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

const DIR = "/root/candlestick-research/data/raw/kraken";
const START_BALANCE = 10_000;
const RISK_PCT = 1; // percent of equity risked a trade
const MAX_SLOTS = 5;
const MAX_POSITION_FRAC = 0.25; // of equity, one position
const MAX_DEPLOYED_FRAC = 0.75; // of equity, all positions
const ROUND_TRIP_PCT = 0.68; // 34 bps a side, the cost model every V3 study uses
const HORIZON = V3.horizon_bars;

// ---- the structure reader -------------------------------------------------
// Every number is a rule the schematic states, in ATR so it means the same on
// every coin and timeframe. `scale` is the swing confirmation (bars each side).
export const STRUCT = {
  scale: 5,
  climax_lookback: 30,
  climax_range_atr: 1.5,
  climax_vol: 1.5,
  ar_bars: 20,
  ar_atr: 2,
  min_height_atr: 2,
  max_age_bars: 120,
  fail_atr: 0.5,
  tol_atr: 0.5,
  min_tests: 2,
  event_bars: 5,
  vol_avg: 20,
  score_vol: 1.5,
  test_light_vol: 0.8,
};

type Cfg = typeof STRUCT;
type Swing = { idx: number; price: number; kind: "H" | "L"; confirm: number };

type Snap = {
  kind: "accumulation" | "distribution";
  top: number;
  floor: number;
  tests: number;
  mature: boolean;
  /** where the close sits in the range: 0 at the floor, 1 at the top */
  pos: number;
  /** distance to each edge in ATR */
  distTop: number;
  distFloor: number;
  /** 0-3: climactic climax bar, light test, strong break */
  volScore: number;
  event: { kind: "spring" | "upthrust"; age: number; mature: boolean } | null;
  /** bars since a range resolved upward (a failed distribution), or null */
  sinceUpResolve: number | null;
};

type RangeRec = {
  kind: "accumulation" | "distribution";
  climaxIdx: number;
  confirmIdx: number;
  top: number;
  floor: number;
  tests: number;
  volScore: number;
  eventIdx: number | null;
  eventKind: "spring" | "upthrust" | null;
  eventTests: number;
  endIdx: number | null;
  resolution: "up" | "down" | "aged" | null;
};

const avgVol = (bars: Bar[], end: number, count: number) => {
  let sum = 0;
  let n = 0;
  for (let i = Math.max(0, end - count); i < end; i += 1) {
    sum += bars[i].v || 0;
    n += 1;
  }
  return n ? sum / n : 0;
};

/** Confirmed swings, k bars each side, alternation enforced. */
export function confirmedSwings(bars: Bar[], scale: number): Swing[] {
  const raw: Swing[] = [];
  const n = bars.length;
  for (let i = scale; i < n - scale; i += 1) {
    let isH = true;
    let isL = true;
    for (let j = i - scale; j <= i + scale; j += 1) {
      if (j === i) continue;
      if (bars[j].h >= bars[i].h) isH = false;
      if (bars[j].l <= bars[i].l) isL = false;
    }
    if (isH) raw.push({ idx: i, price: bars[i].h, kind: "H", confirm: i + scale });
    else if (isL) raw.push({ idx: i, price: bars[i].l, kind: "L", confirm: i + scale });
  }
  raw.sort((a, b) => a.confirm - b.confirm || a.idx - b.idx);
  const out: Swing[] = [];
  for (const s of raw) {
    const last = out[out.length - 1];
    if (!last || last.kind !== s.kind) {
      out.push(s);
      continue;
    }
    // two of a kind in a row: the more extreme one replaces the weaker
    if (s.kind === "H" ? s.price > last.price : s.price < last.price) out[out.length - 1] = s;
  }
  return out;
}

/**
 * The range state machine. One range open at a time, as the schematic runs it:
 * a climactic swing, a real automatic reaction, then a range that lives until
 * it resolves or ages out. Every bar gets a snapshot of what a reader would
 * know at that bar - nothing here looks forward.
 */
export function structure(bars: Bar[], atr: number[], cfg: Cfg = STRUCT) {
  const n = bars.length;
  const swings = confirmedSwings(bars, cfg.scale);
  const byConfirm = new Map<number, Swing[]>();
  for (const s of swings) {
    if (!byConfirm.has(s.confirm)) byConfirm.set(s.confirm, []);
    byConfirm.get(s.confirm)!.push(s);
  }

  const snaps: (Snap | null)[] = new Array(n).fill(null);
  const ranges: RangeRec[] = [];
  let open: RangeRec | null = null;
  let pending: { kind: "accumulation" | "distribution"; climaxIdx: number; edge: number; volRatio: number } | null = null;
  let lastUp = -Infinity;

  for (let i = 0; i < n; i += 1) {
    const a = atr[i] || 0;
    const here = byConfirm.get(i) || [];

    // 1. a range that is open moves on: tests, drifting edges, events, failure
    if (open && a > 0) {
      for (const s of here) {
        if (s.idx <= open.confirmIdx) continue;
        const inside = s.price <= open.top && s.price >= open.floor;
        if (inside) open.tests += 1;
        else if (s.kind === "H" && s.price > open.top && s.price - open.top <= cfg.tol_atr * a) {
          open.top = s.price; // the ceiling drifts up inside the band
          open.tests += 1;
        } else if (s.kind === "L" && s.price < open.floor && open.floor - s.price <= cfg.tol_atr * a) {
          open.floor = s.price;
          open.tests += 1;
        }
      }

      const bar = bars[i];
      if (bar.c > open.top + cfg.fail_atr * a) {
        open.resolution = "up";
        open.endIdx = i;
        lastUp = i;
        ranges.push(open);
        open = null;
      } else if (bar.c < open.floor - cfg.fail_atr * a) {
        open.resolution = "down";
        open.endIdx = i;
        ranges.push(open);
        open = null;
      } else if (i - open.confirmIdx > cfg.max_age_bars) {
        open.resolution = "aged";
        open.endIdx = i;
        ranges.push(open);
        open = null;
      } else {
        // the classic single-bar test: trades beyond an edge, closes back inside
        const vr = avgVol(bars, i, cfg.vol_avg);
        const ratio = vr > 0 ? (bar.v || 0) / vr : 0;
        if (open.kind === "distribution" && bar.h > open.top && bar.c <= open.top) {
          open.eventIdx = i;
          open.eventKind = "upthrust";
          open.eventTests = open.tests;
          if (ratio <= cfg.test_light_vol) open.volScore += 1;
        } else if (open.kind === "accumulation" && bar.l < open.floor && bar.c >= open.floor) {
          open.eventIdx = i;
          open.eventKind = "spring";
          open.eventTests = open.tests;
          if (ratio <= cfg.test_light_vol) open.volScore += 1;
        }
        // a break with volume is the third point of the volume story
        const broke = bar.c > open.top + 0.25 * a || bar.c < open.floor - 0.25 * a;
        if (broke && ratio >= cfg.score_vol) open.volScore = Math.min(3, open.volScore + 1);

        const height = open.top - open.floor;
        const r = {
          kind: open.kind,
          top: open.top,
          floor: open.floor,
          tests: open.tests,
          mature: open.tests >= cfg.min_tests,
          pos: height > 0 ? Math.min(1, Math.max(0, (bar.c - open.floor) / height)) : 0,
          distTop: a > 0 ? (open.top - bar.c) / a : 0,
          distFloor: a > 0 ? (bar.c - open.floor) / a : 0,
          volScore: open.volScore,
          event: open.eventIdx != null && i - open.eventIdx <= cfg.event_bars
            ? { kind: open.eventKind as "spring" | "upthrust", age: i - open.eventIdx, mature: open.eventTests >= cfg.min_tests }
            : null,
          sinceUpResolve: Number.isFinite(lastUp) && i - lastUp <= 20 ? i - lastUp : null,
        } as Snap;
        snaps[i] = r;
        continue;
      }
    }

    // 2. a pending climax is waiting for its automatic reaction
    if (pending) {
      if (i - pending.climaxIdx > cfg.ar_bars) {
        pending = null;
      } else {
        for (const s of here) {
          if (s.idx <= pending.climaxIdx) continue;
          const edge = pending.edge;
          if (pending.kind === "distribution" && s.kind === "L" && s.price <= edge - cfg.ar_atr * a) {
            if (edge - s.price >= cfg.min_height_atr * a) {
              open = {
                kind: "distribution", climaxIdx: pending.climaxIdx, confirmIdx: i,
                top: edge, floor: s.price, tests: 0,
                volScore: pending.volRatio >= cfg.score_vol ? 1 : 0,
                eventIdx: null, eventKind: null, eventTests: 0, endIdx: null, resolution: null,
              };
            }
            pending = null;
            break;
          }
          if (pending.kind === "accumulation" && s.kind === "H" && s.price >= edge + cfg.ar_atr * a) {
            if (s.price - edge >= cfg.min_height_atr * a) {
              open = {
                kind: "accumulation", climaxIdx: pending.climaxIdx, confirmIdx: i,
                top: s.price, floor: edge, tests: 0,
                volScore: pending.volRatio >= cfg.score_vol ? 1 : 0,
                eventIdx: null, eventKind: null, eventTests: 0, endIdx: null, resolution: null,
              };
            }
            pending = null;
            break;
          }
        }
      }
    }

    // 3. no range and nothing pending: is a climactic swing a new candidate?
    if (!open && !pending && a > 0 && i >= cfg.climax_lookback) {
      for (const s of here) {
        const from = Math.max(0, s.idx - cfg.climax_lookback + 1);
        let high = -Infinity;
        let low = Infinity;
        for (let j = from; j <= s.idx; j += 1) {
          high = Math.max(high, bars[j].h);
          low = Math.min(low, bars[j].l);
        }
        const b = bars[s.idx];
        const ai = atr[s.idx] || 0;
        if (!(ai > 0)) continue;
        const vr = avgVol(bars, s.idx, cfg.vol_avg);
        const climactic = b.h - b.l >= cfg.climax_range_atr * ai || (vr > 0 && (b.v || 0) >= cfg.climax_vol * vr);
        if (!climactic) continue;
        if (s.kind === "H" && s.price >= high) {
          pending = { kind: "distribution", climaxIdx: s.idx, edge: s.price, volRatio: vr > 0 ? (b.v || 0) / vr : 0 };
          break;
        }
        if (s.kind === "L" && s.price <= low) {
          pending = { kind: "accumulation", climaxIdx: s.idx, edge: s.price, volRatio: vr > 0 ? (b.v || 0) / vr : 0 };
          break;
        }
      }
    }
  }

  return { snaps, ranges, swings };
}

// ---- data -----------------------------------------------------------------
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

/** BTC above its 200-day average, read on the bar before the entry bar. */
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
  btc: boolean;
  snap: Snap | null;
};

const series: { symbol: string; bars: Bar[]; atr: number[]; snaps: (Snap | null)[]; cands: Cand[]; ranges: RangeRec[] }[] = [];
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
    cands.push({ symbol, idx: i + 1, t: bars[i + 1].t, entry, stop: entry - rUnit, rUnit, btc, snap: snaps[i] });
  }
  series.push({ symbol, bars, atr, snaps, cands, ranges });
}

console.log(`symbols ${series.length} · bars ${barCount} · ranges ${rangeCount} (${(1000 * rangeCount / Math.max(1, barCount)).toFixed(1)} per 1000 bars)`);
console.log(`candidates ${series.reduce((a, s) => a + s.cands.length, 0)} · costs ${ROUND_TRIP_PCT}% round trip · $${START_BALANCE} start\n`);

// ---- how the candidates split by the range they sit in ---------------------
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const tstat = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return m / Math.sqrt(v / xs.length);
};

/** The V3 exit, on the candidate's own bars: stop at its level, else horizon. */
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

type Row = { net: number; seg: number; snap: Snap | null };
const rows: Row[] = [];
for (const s of series) {
  for (const c of s.cands) {
    const r = walk(s.bars, c);
    if (!r) continue;
    rows.push({ net: r.net, seg: segOf(c.t), snap: c.snap });
  }
}

const bucket = (r: Row) => {
  const s = r.snap;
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
  const all = rows.filter((r) => bucket(r) === name);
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

const volRows = (lo: number, hi: number) => rows.filter((r) => r.snap && r.snap.volScore >= lo && r.snap.volScore <= hi);
console.log("\nvolume score (0 is not textbook, 3 is):");
for (const [lo, hi, label] of [[0, 1, "0-1"], [2, 2, "2"], [3, 3, "3"]] as [number, number, string][]) {
  const xs = volRows(lo, hi).map((r) => r.net);
  if (!xs.length) continue;
  console.log(`  score ${label.padEnd(4)} n=${String(xs.length).padStart(3)}  mean ${mean(xs).toFixed(2).padStart(6)}%  t ${tstat(xs).toFixed(2)}`);
}

// ---- the $10,000 portfolio ------------------------------------------------
type Pos = { symbol: string; qty: number; entry: number; stop: number; t: number; bars: number };
type Trade = { symbol: string; t: number; net: number; bars: number };

function simulate(decide: (c: Cand) => number | null) {
  const byTime = new Map<number, { symbol: string; idx: number }[]>();
  const mark = new Map<string, number>();
  for (const s of series) {
    s.bars.forEach((b, idx) => {
      if (!byTime.has(b.t)) byTime.set(b.t, []);
      byTime.get(b.t)!.push({ symbol: s.symbol, idx });
      mark.set(s.symbol, b.c);
    });
  }
  const barsOf = new Map(series.map((s) => [s.symbol, s.bars]));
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

  const closeAt = (p: Pos, px: number, barTime: number, barsHeld: number) => {
    cash += p.qty * px;
    open.delete(p.symbol);
    trades.push({ symbol: p.symbol, t: barTime, net: ((px - p.entry) / p.entry) * 100 - ROUND_TRIP_PCT, bars: barsHeld });
  };

  const stamps = [...byTime.keys()].sort((a, b) => a - b);
  for (const t of stamps) {
    // marks first, so sizing uses the equity the desk would see
    for (const { symbol, idx } of byTime.get(t)!) mark.set(symbol, (barsOf.get(symbol) as Bar[])[idx].c);

    // exits
    for (const p of [...open.values()]) {
      const bars = barsOf.get(p.symbol) as Bar[];
      const bar = bars.find((b) => b.t === t);
      if (!bar) continue;
      p.bars += 1;
      if (bar.l <= p.stop) closeAt(p, p.stop, t, p.bars);
      else if (p.bars >= HORIZON) closeAt(p, bar.c, t, p.bars);
    }

    const equity = cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);
    peak = Math.max(peak, equity);
    maxDD = Math.max(maxDD, ((peak - equity) / peak) * 100);

    // entries
    for (const c of entries.get(t) || []) {
      if (open.size >= MAX_SLOTS) break;
      if (open.has(c.symbol)) continue;
      const weight = decide(c);
      if (weight == null || weight <= 0) continue;
      const eq = cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);
      const deployed = [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);
      const riskAmt = (eq * RISK_PCT) / 100 * weight;
      const stopFrac = (c.entry - c.stop) / c.entry;
      if (!(stopFrac > 0)) continue;
      let notional = riskAmt / stopFrac;
      notional = Math.min(notional, eq * MAX_POSITION_FRAC, Math.max(0, eq * MAX_DEPLOYED_FRAC - deployed), cash * 0.98);
      if (notional < 50) continue;
      const qty = notional / c.entry;
      cash -= notional * (ROUND_TRIP_PCT / 100);
      const p: Pos = { symbol: c.symbol, qty, entry: c.entry, stop: c.stop, t, bars: 0 };
      open.set(c.symbol, p);
      // an entry at the open can be stopped by the same bar's low
      const bar = (barsOf.get(c.symbol) as Bar[]).find((b) => b.t === t);
      if (bar && bar.l <= c.stop) closeAt(p, c.stop, t, 1);
    }
  }

  const finalEquity = cash + [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.symbol) || p.entry), 0);
  const wins = trades.filter((x) => x.net > 0);
  const losses = trades.filter((x) => x.net <= 0);
  const gross = wins.reduce((a, x) => a + x.net, 0);
  const bad = Math.abs(losses.reduce((a, x) => a + x.net, 0));
  return {
    trades: trades.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    meanNet: mean(trades.map((x) => x.net)),
    equity: finalEquity,
    maxDD,
    pf: bad > 0 ? gross / bad : gross > 0 ? Infinity : 0,
    all: trades,
  };
}

const VARIANTS: [string, (c: Cand) => number | null][] = [
  ["V3 only (baseline)", () => 1],
  [
    "no distribution ranges",
    (c) => (c.snap && c.snap.kind === "distribution" && c.snap.pos < 0.5 ? null : 1),
  ],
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
    String(r.trades).padStart(3),
    (100 * r.winRate).toFixed(1).padStart(6),
    r.meanNet.toFixed(2).padStart(7),
    r.equity.toFixed(0).padStart(9),
    `${r.maxDD.toFixed(1)}%`.padStart(7),
    (Number.isFinite(r.pf) ? r.pf.toFixed(2) : "inf").padStart(6),
  );
}

// the baseline's trades by segment, so the $10k number is not read as one block
const base = simulate(() => 1);
const segs = [0, 1, 2];
console.log("\nbaseline trades by segment:");
for (const k of segs) {
  const xs = base.all.filter((x) => segOf(x.t) === k).map((x) => x.net);
  if (!xs.length) continue;
  console.log(`  ${["train", "validate", "out of sample"][k].padEnd(14)} n=${String(xs.length).padStart(3)}  mean ${mean(xs).toFixed(2).padStart(6)}%  win ${(100 * xs.filter((x) => x > 0).length / xs.length).toFixed(0)}%`);
}

console.log("\nNothing is wired into a desk. The $10k is a simulation on Kraken daily bars, not a promise.");
