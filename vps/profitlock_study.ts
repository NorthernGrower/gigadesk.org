// Does a profit lock beat the stop-and-horizon exit, and at what setting?
//   deno run --allow-read vps/profitlock_study.ts
//
// The desk's exit today: a 2xATR stop, a cut that arms at +2R and books a 1R
// pullback, and a 15-bar horizon. A profit lock is the desk's own idea stated in
// percent: once a trade is up by its arm, the stop moves up to keep a share of
// the gain, so "lock 6%" beats "hold 30 bars and keep 3%".
//
// Pretend trades: every entry the V3 rule takes is opened at the next bar's
// open, and the bar series is then walked with intrabar fills — the stop is
// checked against the bar's low, the peak against its high, and the lock can
// only ever raise the stop. One slot per symbol: a trade that closes lets the
// next setup in, so a lock that closes early is credited with the trades it
// buys, not just the bars it saves.
import { evaluateV3, v3Plan, V3 } from "../base44/shared/v3algo.ts";
import { pivots } from "../base44/shared/indicators.ts";
import { elliottRead } from "../base44/shared/confluence.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Entry = { i: number; entry: number; stop: number; rUnit: number };

const DIR = "/root/candlestick-research/data/raw/kraken";
const ROUND_TRIP_PCT = 0.68;
const HORIZON = 15;
const ARM_R = 2;
const GIVE_R = 1;
const SYMBOLS = ["ADAUSD", "ALGOUSD", "ATOMUSD", "BCHUSD", "DOTUSD", "ETHUSD", "LINKUSD", "LTCUSD", "SOLUSD", "XRPUSD", "XTZUSD"];

type Lock = { name: string; armPct?: number; giveback?: number; off?: boolean };

const LOCKS: Lock[] = [
  { name: "no lock (today)", off: true },
  { name: "arm 1.5%, keep all", armPct: 1.5, giveback: 0 },
  { name: "arm 2%, keep all", armPct: 2, giveback: 0 },
  // the desk's own choice: keep 80% of the run, leaving 20% for a wick
  { name: "arm 1.5%, keep 80%", armPct: 1.5, giveback: 20 },
  { name: "arm 2%, keep 80%", armPct: 2, giveback: 20 },
  { name: "arm 3%, keep 80%", armPct: 3, giveback: 20 },
  { name: "arm 2%, give 25%", armPct: 2, giveback: 25 },
  { name: "arm 3%, keep all", armPct: 3, giveback: 0 },
  { name: "arm 3%, give 25%", armPct: 3, giveback: 25 },
  { name: "arm 3%, give 50%", armPct: 3, giveback: 50 },
  { name: "arm 6%, keep all", armPct: 6, giveback: 0 },
  { name: "arm 6%, give 25%", armPct: 6, giveback: 25 },
  { name: "arm 6%, give 50%", armPct: 6, giveback: 50 },
  { name: "arm 8%, keep all", armPct: 8, giveback: 0 },
  { name: "arm 8%, give 25%", armPct: 8, giveback: 25 },
  { name: "arm 8%, give 50%", armPct: 8, giveback: 50 },
  { name: "arm 10%, give 25%", armPct: 10, giveback: 25 },
  { name: "arm 12%, give 25%", armPct: 12, giveback: 25 },
];

function load(symbol: string): Bar[] {
  return Deno.readTextFileSync(`${DIR}/${symbol}_1440.csv`)
    .trim()
    .split("\n")
    .map((line) => line.split(","))
    .map((p) => ({ t: Number(p[0]) * 1000, o: Number(p[1]), h: Number(p[2]), l: Number(p[3]), c: Number(p[4]), v: Number(p[5]) || 0 }))
    .filter((b) => b.c > 0 && b.h >= b.l && b.t > 0)
    .sort((a, b) => a.t - b.t);
}

function candidates(bars: Bar[]): Entry[] {
  const out: Entry[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i++) {
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: true, profile: "loose", atrBand: [0, 100] });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    const rUnit = Math.abs(bars[i].c - plan.stop);
    if (!(entry > 0) || !(rUnit > 0)) continue;
    out.push({ i: i + 1, entry, stop: entry - rUnit, rUnit });
  }
  return out;
}

type Result = { net: number; r: number; mfe: number; bars: number; exitIdx: number } | null;

/** Walk one pretend trade under the desk's exit plus an optional profit lock. */
function walk(bars: Bar[], e: Entry, lock: Lock): Result {
  const step = (e.rUnit / e.entry) * 100; // 1R as a percent of price
  let stop = e.stop;
  let peak = e.entry;
  let armed = false;
  for (let j = e.i; j < bars.length; j++) {
    const bar = bars[j];
    if (bar.l <= stop) {
      const net = ((stop - e.entry) / e.entry) * 100 - ROUND_TRIP_PCT;
      return { net, r: (stop - e.entry) / e.rUnit, mfe: ((peak - e.entry) / e.entry) * 100, bars: j - e.i + 1, exitIdx: j };
    }
    peak = Math.max(peak, bar.h);
    // the cut the desk already runs
    const peakR = (peak - e.entry) / e.rUnit;
    if (peakR >= ARM_R) stop = Math.max(stop, peak - GIVE_R * e.rUnit);
    // the profit lock: in percent of price, and only ever raising the stop
    if (!lock.off && lock.armPct) {
      const peakPct = ((peak - e.entry) / e.entry) * 100;
      if (peakPct >= lock.armPct) {
        armed = true;
        const keepPct = peakPct * (1 - (lock.giveback || 0) / 100);
        stop = Math.max(stop, e.entry * (1 + keepPct / 100));
      }
    }
    // once armed, the lock owns the exit; the horizon only ends a trade it never
    // locked, which is the point: a locked run is chased, not timed out
    const horizonDue = j - e.i + 1 >= HORIZON && !(armed && !lock.off);
    if (horizonDue) {
      const net = ((bar.c - e.entry) / e.entry) * 100 - ROUND_TRIP_PCT;
      return { net, r: (bar.c - e.entry) / e.rUnit, mfe: ((peak - e.entry) / e.entry) * 100, bars: j - e.i + 1, exitIdx: j };
    }
  }
  return null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const series: { bars: Bar[]; cands: Entry[] }[] = [];
for (const symbol of SYMBOLS) {
  try {
    const bars = load(symbol);
    if (bars.length < V3.min_bars + 40) continue;
    series.push({ bars, cands: candidates(bars) });
  } catch {
    /* a missing file is not a measurement */
  }
}

console.log(`symbols ${series.length}, costs ${ROUND_TRIP_PCT}% round trip, one slot per symbol\n`);
console.log("profit lock              n    win%   mean%   bars   %/day  window%  give-back%");
for (const lock of LOCKS) {
  let trades = 0, wins = 0, netSum = 0, barsSum = 0, mfeSum = 0;
  const windows: number[] = [];
  for (const s of series) {
    let flatAt = 0, symSum = 0, symTrades = 0;
    for (const c of s.cands) {
      if (c.i < flatAt) continue;
      const r = walk(s.bars, c, lock);
      if (!r) break;
      trades += 1;
      if (r.net > 0) wins += 1;
      netSum += r.net;
      barsSum += r.bars;
      mfeSum += r.mfe;
      symSum += r.net;
      symTrades += 1;
      flatAt = r.exitIdx + 1;
    }
    if (symTrades) windows.push(symSum);
  }
  const meanNet = netSum / Math.max(1, trades);
  const meanBars = barsSum / Math.max(1, trades);
  console.log(
    lock.name.padEnd(24),
    String(trades).padStart(3),
    (100 * wins / Math.max(1, trades)).toFixed(1).padStart(6),
    meanNet.toFixed(2).padStart(7),
    meanBars.toFixed(0).padStart(5),
    (meanNet / Math.max(1, meanBars)).toFixed(3).padStart(7),
    mean(windows).toFixed(0).padStart(7),
    (mfeSum / Math.max(1, trades) - meanNet).toFixed(1).padStart(9),
  );
}
