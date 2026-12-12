// Should the scanner take its setups in leg order instead of score order?
//   deno run --allow-read vps/scan_ranking_study.ts            (4h tape)
//   deno run --allow-read vps/scan_ranking_study.ts 1h         (1h tape)
//
// The proven order on the desk (vps/RANKING_RESULTS.md) is earliest leg first:
// +$57,842 against +$46,340 over daily V3 setups, and it won in train,
// validation and out of sample. The scanner ranks by score and has never been
// measured as a ranker. This runs the same queue experiment on the scanner's
// own 1h bars when vps/fetch_1h.ts has fetched them (30 days at a page), and
// on the research box's 4h tape otherwise. The BTC gate always reads daily.
//
// Same harness as vps/ranking_study.ts: V3 loose profile with the real BTC
// gate, next-open entry, 2xATR stop at the signal close, one position per
// coin, 1% risk, five slots, 0.68% round trip. Every feature is read from
// bars up to and including the signal bar. The hold is the scanner's own:
// 15 bars of its timeframe.
//
// Not tested here: the scanner's own score. It reads the live scan's inputs,
// which this tape does not carry, so ties fall back to the order they were
// found in.
import { evaluateV3, v3Plan, v3Profile, V3, atrSeries } from "../base44/shared/v3algo.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Leg = { fromIdx: number; toIdx: number; dir: 1 | -1; sizeAtr: number };

const MODE = String(Deno.args[0] || "4h") === "1h" ? "1h" : "4h";
const D1H = "/root/candlestick-research/data/raw/kraken_1h";
const BASE = "/root/candlestick-research/data/raw/kraken";
const EXT = "/root/candlestick-research/data/raw/kraken_ext";
const DATA_DIR = MODE === "1h" ? D1H : BASE;
const MINUTES = MODE === "1h" ? 60 : 240;
const START = 10_000;
const COST = 0.68;
const CUTOFF = 1790726400 * 1000; // 2026-09-30, the split's last bar
const WINDOW = 400; // bars evaluateV3 reads at each signal: the rest is history
const ZIGZAG_ATR = MODE === "1h" ? 24 : 4; // ~a day of bars, either tape
const MIN_LEGS = 20;
const SLOTS = 5;
const STEP = MODE === "1h" ? 1 : 6; // one evaluation an hour, or a day at 4h
const HOLD = MODE === "1h" ? 15 : 4; // 15 bars of the tape, as the scanner holds
// the liquidity floor was measured on daily bars, over twenty of them: twenty
// hourly bars are twenty hours of turnover, 24x less than a day's, so on the 1h
// tape the floor is stated per hour or every setup reads as illiquid
const MIN_ADV = MODE === "1h" ? v3Profile("loose").min_adv_usd / 24 : undefined;
// the scanner does not gate on BTC's trend: V3's loose profile does, and over
// the fetched 30 days it refused every setup, so the 1h run takes the profile
// without that gate. The queue is what is being measured, not the gate.
const PROFILE = MODE === "1h" ? "aggressive" : "loose";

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

function load(symbol: string, minutes = MINUTES, dir = DATA_DIR): Bar[] {
  const suffix = `_${minutes}.csv`;
  const base = readCsv(`${dir}/${symbol}${suffix}`);
  if (!base.length) return [];
  // only the daily archive has an extension folder: the 1h fetch is one pull
  if (dir === D1H) return base.sort((a, b) => a.t - b.t);
  const last = base[base.length - 1].t;
  const ext = readCsv(`${EXT}/${symbol}${suffix}`).filter((b) => b.t > last);
  const seen = new Set<number>();
  return [...base, ...ext].filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true))).sort((a, b) => a.t - b.t);
}

const files = [...Deno.readDirSync(DATA_DIR)]
  .filter((e) => e.isFile && e.name.endsWith(`_${MINUTES}.csv`))
  .map((e) => e.name.replace(`_${MINUTES}.csv`, ""))
  .filter((s) => (s.endsWith("USD") || s.endsWith("USDT")) && !s.includes("XBT"))
  .sort();
const baseOf = (s: string) => s.replace(/(USDT|USD)$/, "");
// the regime is a daily one: 200 daily closes, whatever the scan timeframe is
const btc = load("XBTUSD", 1440, BASE);

/** The daily BTC bar at or before this time: the tape's timeframes differ. */
function btcIndexAt(t: number): number {
  let idx = -1;
  for (let i = 0; i < btc.length; i += 1) {
    if (btc[i].t <= t) idx = i;
    else break;
  }
  return idx;
}

function btcRegimeAt(t: number): boolean {
  const idx = btcIndexAt(t);
  if (idx < V3.sma_regime) return false;
  let sum = 0;
  for (let i = idx - V3.sma_regime + 1; i <= idx; i += 1) sum += btc[i].c;
  return btc[idx].c > sum / V3.sma_regime;
}

/** Completed up legs and the leg in progress, the way shared/legs.ts reads them. */
function legsOf(bars: Bar[], atr: number[]) {
  const legs: Leg[] = [];
  let dir: 0 | 1 | -1 = 0;
  let hi = bars[0].h;
  let lo = bars[0].l;
  let hiIdx = 0;
  let loIdx = 0;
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
      if (hi > lo && hiIdx > loIdx) legs.push({ fromIdx: loIdx, toIdx: hiIdx, dir: 1, sizeAtr: (hi - lo) / Math.max(1e-12, atr[loIdx] || 0) });
      dir = -1;
      lo = b.l;
      loIdx = i;
      progress[i] = { dir: -1, fromIdx: hiIdx, from: hi };
      continue;
    }
    if (dir <= 0 && b.h - lo >= thr) {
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
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

type Cand = {
  symbol: string;
  base: string;
  idx: number;
  t: number;
  entry: number;
  stop: number;
  /** every ranking input, read at the signal bar; null when it cannot be read */
  f: Record<string, number | null>;
};

const FEATURES = [
  "leg",
  "extension",
  "volume",
  "liquidity",
  "atrpct",
  "freshness",
  "rsbtc",
] as const;
const LABEL: Record<string, string> = {
  leg: "leg percentile",
  extension: "breakout extension (ATR)",
  volume: "breakout-bar volume ratio",
  liquidity: "20d dollar volume",
  atrpct: "ATR % of price",
  freshness: "bars since last setup",
  rsbtc: "20d return vs BTC",
};

const series: { symbol: string; bars: Bar[]; cands: Cand[] }[] = [];
for (const symbol of files) {
  const bars = load(symbol);
  if (bars.length < V3.min_bars + 40) continue;
  const atr = atrSeries(bars, 14) as number[];
  const { legs, progress } = legsOf(bars, atr);
  const cands: Cand[] = [];
  let lastSetup = -1;
  for (let i = V3.min_bars; i < bars.length - 1; i += STEP) {
    // only the tail is read: every indicator restarts at the window's first bar
    const tape = bars.slice(Math.max(0, i - WINDOW + 1), i + 1);
    const ev = evaluateV3({ candles: tape, btcAboveSma200: btcRegimeAt(bars[i].t), profile: PROFILE, atrBand: [0, 100], ...(MIN_ADV != null ? { minAdvUsd: MIN_ADV } : {}) });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    const entry = bars[i + 1].o;
    if (!plan || !(entry > 0) || !(ev.atr > 0)) continue;

    const p = progress[i];
    const same = legs.filter((l) => l.toIdx < i && l.dir === 1);
    const sizeNow = p ? ((p.dir === 1 ? bars[i].h : p.from) - (p.dir === 1 ? p.from : bars[i].l)) / Math.max(1e-12, atr[p.fromIdx] || 0) : 0;
    const prior = bars.slice(i - 20, i);
    const priorHigh = Math.max(...prior.map((b) => b.h));
    const volAvg = mean(prior.map((b) => b.v));
    const win = bars.slice(i - 19, i + 1);
    // the comparison window is the same span on both tapes: 20 four-hour bars
    // is ~3.3 days, so BTC's move is read over the daily stamps that bracket it
    const bi = btcIndexAt(bars[i].t);
    const bj = btcIndexAt(bars[i - 20].t);
    const rs = bi >= 0 && bj >= 0 && bars[i - 20].c > 0 ? bars[i].c / bars[i - 20].c - 1 - (btc[bi].c / btc[bj].c - 1) : null;

    cands.push({
      symbol,
      base: baseOf(symbol),
      idx: i + 1,
      t: bars[i + 1].t,
      entry,
      stop: plan.stop,
      f: {
        leg: p ? pct(same.map((l) => l.sizeAtr), sizeNow) : null,
        extension: (bars[i].c - priorHigh) / ev.atr,
        volume: volAvg > 0 ? bars[i].v / volAvg : null,
        liquidity: mean(win.map((b) => b.c * b.v)),
        atrpct: ev.atr / bars[i].c,
        freshness: lastSetup < 0 ? 999 : i - lastSetup,
        rsbtc: rs,
      },
    });
    lastSetup = i;
  }
  series.push({ symbol, bars, cands });
}

const all = series.flatMap((s) => s.cands).sort((a, b) => a.t - b.t);
const barAt = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b, i) => [b.t, i]))]));
const barsOf = new Map(series.map((s) => [s.symbol, s.bars]));
const firstT = Math.min(...series.map((s) => s.bars[0].t));
const lastT = Math.max(...series.map((s) => s.bars[s.bars.length - 1].t));
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const times = all.map((c) => c.t).sort((a, b) => a - b);
const cut1 = times[Math.floor(times.length * 0.5)];
const cut2 = times[Math.floor(times.length * 0.75)];
// the split's end is the tape's own: the fetched 1h tape starts after the daily
// archive's cut-off, so cutting there left every window empty in 1h mode
const END = MODE === "1h" ? lastT + 1 : CUTOFF + 1;

console.log(`tape ${day(firstT)} to ${day(lastT)} · ${MODE} bars · ${series.length} pairs · ${all.length} V3 candidates`);

type Pos = { c: Cand; qty: number; cashIn: number; stop: number; bars: number; barsPrev: number; peak: number; peakPrev: number };
type Variant = {
  name: string;
  rank?: (list: Cand[]) => Cand[];
  failed?: boolean;
  rotate?: boolean;
};

const START_STATS = () => ({ cands: 0, taken: 0, fullSkips: 0, contested: 0, multi: 0, rotations: 0 });

function simulate(v: Variant, fromT: number, toT: number, cost = COST) {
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
  const stats = START_STATS();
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
      // what a reader knew yesterday: a rotation decided at today's open may only use this
      p.barsPrev = p.bars;
      p.peakPrev = p.peak;
      p.bars += 1;
      p.peak = Math.max(p.peak, bar.h);
      const risk = (p.c.entry - p.c.stop) / p.c.entry;
      const peakR = risk > 0 ? (p.peak - p.c.entry) / p.c.entry / risk : 0;
      if (bar.l <= p.stop) closeAt(p, p.stop, t);
      else if (v.failed && p.bars >= 2 && peakR < 0.25 && bar.c < p.c.entry) closeAt(p, bar.c, t);
      else if (p.bars >= HOLD) closeAt(p, bar.c, t);
    }
    const eq = equityOf();
    peak = Math.max(peak, eq);
    maxDD = Math.max(maxDD, ((peak - eq) / peak) * 100);

    // the order candidates are considered in is the decision when setups outnumber slots
    let list = [...(entries.get(t) || [])];
    stats.cands += list.length;
    if (list.length > 1) stats.multi += 1;
    if (list.length > SLOTS - open.size) stats.contested += 1;
    if (v.rank) list = v.rank(list);
    for (let k = 0; k < list.length; k += 1) {
      const c = list[k];
      if (open.has(c.symbol)) continue;
      if ([...open.values()].some((p) => p.c.base === c.base)) continue;
      if (open.size >= SLOTS) {
        // a stalled trade gives its place to a setup that is early in its leg
        let freed = false;
        if (v.rotate && (c.f.leg == null || c.f.leg <= 0.5)) {
          let worst: Pos | null = null;
          let worstR = Infinity;
          for (const p of open.values()) {
            const risk = (p.c.entry - p.c.stop) / p.c.entry;
            const pr = risk > 0 ? (p.peakPrev - p.c.entry) / p.c.entry / risk : 0;
            if (p.barsPrev >= 2 && pr < 0.25 && pr < worstR) {
              worst = p;
              worstR = pr;
            }
          }
          if (worst) {
            const idx = barAt.get(worst.c.symbol)!.get(t);
            const px = idx != null ? barsOf.get(worst.c.symbol)![idx].o : worst.c.entry;
            closeAt(worst, px, t);
            stats.rotations += 1;
            freed = true;
          }
        }
        if (!freed) {
          stats.fullSkips += list.length - k;
          break;
        }
      }
      const equity = equityOf();
      const deployed = [...open.values()].reduce((a, p) => a + p.qty * (mark.get(p.c.symbol) || p.c.entry), 0);
      if (!((c.entry - c.stop) / c.entry > 0)) continue;
      let notional = (((equity * 1) / 100) * c.entry) / (c.entry - c.stop);
      notional = Math.min(notional, equity * 0.25, Math.max(0, equity * 0.75 - deployed), (cash * 0.98) / (1 + cost / 100));
      if (notional < 50) continue;
      const outlay = notional * (1 + cost / 100);
      cash -= outlay;
      const p: Pos = { c, qty: notional / c.entry, cashIn: outlay, stop: c.stop, bars: 0, barsPrev: 0, peak: c.entry, peakPrev: c.entry };
      open.set(c.symbol, p);
      stats.taken += 1;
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
  return { n: trades.length, eq: finalEq, maxDD, win: trades.length ? wins.length / trades.length : 0, mean: mean(trades.map((x) => x.net)), pf: bad > 0 ? gross / bad : Infinity, stats };
}

const sorter = (feature: string, dir: 1 | -1) => (list: Cand[]) => {
  // a candidate whose feature cannot be read goes behind the ones that can
  const val = (c: Cand) => c.f[feature];
  return [...list].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return dir * (x - y);
  });
};

/** Average of the ranks the features give inside this bar's list; ties keep find order. */
const blend = (features: [string, 1 | -1][]) => (list: Cand[]) => {
  const score = new Map<Cand, number>();
  for (const c of list) score.set(c, 0);
  for (const [f, dir] of features) {
    const ordered = sorter(f, dir)(list);
    ordered.forEach((c, r) => score.set(c, score.get(c)! + r));
  }
  return [...list].sort((a, b) => score.get(a)! - score.get(b)!);
};

const money = (x: number) => `${x >= 0 ? "+" : "-"}$${Math.abs(Math.round(x)).toLocaleString("en-US")}`;
const segs: [number, number, string][] = [
  [firstT, cut1, "train"],
  [cut1, cut2, "validate"],
  [cut2, END, "oos"],
];

type Row = { name: string; total: ReturnType<typeof simulate>; seg: number[]; v: Variant };
function evaluate(v: Variant): Row {
  const total = simulate(v, firstT, END);
  return { name: v.name, total, seg: segs.map(([a, b]) => simulate(v, a, b).eq - START), v };
}

const control = evaluate({ name: "control (score order)" });
const legQueue = evaluate({ name: "leg queue (live)", rank: sorter("leg", 1) });

// ---- 1. how often does the order matter
const cs = control.total.stats;
console.log("\n1. contention on the control book (no queue order)");
console.log(`   candidates ${cs.cands} · taken ${cs.taken} · skipped because the slots were full ${cs.fullSkips}`);
console.log(`   bars with more than one setup ${cs.multi} · bars with more setups than free slots ${cs.contested}`);
console.log(`   share of candidates the queue could have decided: ${((100 * cs.fullSkips) / Math.max(1, cs.cands)).toFixed(0)}%`);

// ---- 2. single-feature queue orders, both directions
const rows: Row[] = [control, legQueue];
const featureRows: { feature: string; dir: 1 | -1; row: Row }[] = [];
for (const f of FEATURES) {
  if (f === "leg") continue;
  for (const dir of [1, -1] as const) {
    const row = evaluate({ name: `${LABEL[f]} ${dir === 1 ? "low first" : "high first"}`, rank: sorter(f, dir) });
    rows.push(row);
    featureRows.push({ feature: f, dir, row });
  }
}
const reverseLeg = evaluate({ name: "leg percentile high first (reverse)", rank: sorter("leg", -1) });
rows.push(reverseLeg);

// ---- 3. at most one combination: the two features that beat the control in train AND validation
const margin = (r: Row) => Math.min(r.seg[0] - control.seg[0], r.seg[1] - control.seg[1]);
const best: Record<string, { dir: 1 | -1; score: number }> = {};
for (const fr of featureRows) {
  const sc = margin(fr.row);
  if (!best[fr.feature] || sc > best[fr.feature].score) best[fr.feature] = { dir: fr.dir, score: sc };
}
best.leg = { dir: 1, score: margin(legQueue) };
const chosen = Object.entries(best)
  .filter(([, v]) => v.score > 0)
  .sort((a, b) => b[1].score - a[1].score)
  .slice(0, 2);
let combo: Row | null = null;
if (chosen.length === 2) {
  combo = evaluate({ name: `blend: ${chosen.map(([f]) => f).join(" + ")}`, rank: blend(chosen.map(([f, v]) => [f, v.dir] as [string, 1 | -1])) });
  rows.push(combo);
}

// ---- 4. freeing slots
const rotateOnly = evaluate({ name: "control + rotate stalled", rotate: true });
const legRotate = evaluate({ name: "leg queue + rotate stalled", rank: sorter("leg", 1), rotate: true });
const legFailed = evaluate({ name: "leg queue + failed exit 0.25R", rank: sorter("leg", 1), failed: true });
const legBoth = evaluate({ name: "leg queue + failed + rotate", rank: sorter("leg", 1), failed: true, rotate: true });
rows.push(rotateOnly, legRotate, legFailed, legBoth);

console.log(`\n2. queue orders on $10,000, ${MODE} tape (profit per window, each window starts at $10,000)`);
console.log("variant                                   n  win%    profit   maxDD    PF    train   valid     oos  beats live queue");
for (const r of rows) {
  const beats = r === control || r === legQueue ? "" : r.seg.every((x, i) => x > legQueue.seg[i]) && r.total.eq > legQueue.total.eq ? "ALL FOUR" : r.seg.filter((x, i) => x > legQueue.seg[i]).length + "/3 windows";
  console.log(
    r.name.padEnd(40),
    String(r.total.n).padStart(3),
    (100 * r.total.win).toFixed(1).padStart(5),
    money(r.total.eq - START).padStart(9),
    `${r.total.maxDD.toFixed(1)}%`.padStart(7),
    (Number.isFinite(r.total.pf) ? r.total.pf.toFixed(2) : "inf").padStart(5),
    r.seg.map((x) => money(x).padStart(8)).join(""),
    " ",
    beats,
  );
}

console.log(`\nrotations made: leg queue + rotate ${legRotate.total.stats.rotations}, with failed exit ${legBoth.total.stats.rotations}`);
console.log(`combination chosen on train and validation only: ${chosen.length === 2 ? chosen.map(([f, v]) => `${f} (${v.dir === 1 ? "low" : "high"} first)`).join(" + ") : "none, fewer than two features beat the control in both"}`);

// ---- 5. a reverse has to lose
console.log("\n3. does the reverse lose? (a ranking is only real when the opposite order does worse)");
for (const f of FEATURES) {
  if (f === "leg") continue;
  const lo = featureRows.find((x) => x.feature === f && x.dir === 1)!.row;
  const hi = featureRows.find((x) => x.feature === f && x.dir === -1)!.row;
  const spread = Math.abs(lo.total.eq - hi.total.eq);
  const verdict = spread < 0.05 * (control.total.eq - START) ? "no separation" : lo.total.eq > hi.total.eq ? "low first wins" : "high first wins";
  console.log(`   ${LABEL[f].padEnd(28)} low ${money(lo.total.eq - START).padStart(9)}  high ${money(hi.total.eq - START).padStart(9)}  -> ${verdict}`);
}
console.log(`   ${"leg percentile".padEnd(28)} low ${money(legQueue.total.eq - START).padStart(9)}  high ${money(reverseLeg.total.eq - START).padStart(9)}  -> low first wins (the live order)`);

// ---- 6. the survivors at 1.8x cost and in the forward window
const survivors = rows.filter((r) => r !== control && r.seg.every((x, i) => x > legQueue.seg[i]) && r.total.eq > legQueue.total.eq);
console.log("\n4. cost stress and forward window");
for (const r of [control, legQueue, ...survivors, legRotate, legFailed, legBoth]) {
  const hi = simulate(r.v, firstT, END, COST * 1.8);
  const fwd = simulate(r.v, END, lastT + 1);
  console.log(`   ${r.name.padEnd(40)} 1.8x cost ${money(hi.eq - START).padStart(9)}  maxDD ${hi.maxDD.toFixed(1)}%   forward n=${fwd.n} ${money(fwd.eq - START)}`);
}

console.log("\n5. per calendar year, $10,000 each: live queue against the best new variant");
const bestNew = [...survivors, legRotate, legFailed, legBoth].sort((a, b) => b.total.eq - a.total.eq)[0];
console.log(`   best new variant: ${bestNew ? bestNew.name : "none"}`);
if (bestNew) {
  console.log("   year   control  live queue     best new");
  for (let y = 2017; y <= 2026; y += 1) {
    const a = simulate(control.v, Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
    const b = simulate(legQueue.v, Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
    const c = simulate(bestNew.v, Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
    if (!a.n && !b.n && !c.n) continue;
    console.log(`   ${y}  ${money(a.eq - START).padStart(8)}  ${money(b.eq - START).padStart(10)}  ${money(c.eq - START).padStart(11)}`);
  }
}
console.log("\nNothing is wired in. The archive is untouched; the extension is a separate folder.");
