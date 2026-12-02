// Does the V3 exit give profits back? Run with
//   deno run --allow-read vps/v3exit_study.ts
//
// V3 exits on a 2xATR stop and a 30-bar horizon and nothing else, so a trade
// that runs to +3R by day ten and round-trips by day thirty is booked at
// whatever the close happens to be. This measures how much of the peak the exit
// hands back, and prices every give-back guard against the same entries.
//
// One trade set, many exits: the entries are the ones the live rule takes (the
// 2xATR stop ending them), so every policy below is the same trades with a
// different way out. Stops are filled intrabar (the bar's low against the
// running stop), the peak is the bar's high, and the stop is checked before the
// peak on the same bar — the conservative order, so a guard is never credited
// with a high that the same bar did not survive.
import { evaluateV3, v3Plan, V3 } from "../base44/shared/v3algo.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Entry = { i: number; entry: number; stop: number; rUnit: number };
type Policy = { name: string; armR?: number; giveR?: number; targetR?: number; horizon?: number; scaleR?: number; scaleFrac?: number };

const DIR = "/root/candlestick-research/data/raw/kraken";
const ROUND_TRIP_PCT = 0.68; // 34 bps a side, the cost model every V3 study uses
const SYMBOLS = ["ADAUSD", "ALGOUSD", "ATOMUSD", "BCHUSD", "DOTUSD", "ETHUSD", "LINKUSD", "LTCUSD", "SOLUSD", "XRPUSD", "XTZUSD"];

const POLICIES: Policy[] = [
  // let it run: only the stop (and the loss cap) ends a trade
  { name: "no time exit at all", horizon: 1e9 },
  // the slot is freed from a trade that has gone nowhere; a winner is never
  // cut by the clock, so it can run as hard as it can
  { name: "15 bars, 0.5R exempt", horizon: 15, keepRunningR: 0.5 },
  { name: "15 bars, 1R exempt", horizon: 15, keepRunningR: 1 },
  { name: "30 bars, 0.5R exempt", horizon: 30, keepRunningR: 0.5 },
  { name: "15 bars, every trade", horizon: 15 },
  // booking the profit: a cut at a multiple, a target, and a scale-out
  { name: "cut 1R, give 0.75R", armR: 1, giveR: 0.75 },
  { name: "target 1R", targetR: 1 },
  { name: "target 2R", targetR: 2 },
];

function load(symbol: string): Bar[] {
  const text = Deno.readTextFileSync(`${DIR}/${symbol}_1440.csv`);
  return text
    .trim()
    .split("\n")
    .map((line) => line.split(","))
    .map((p) => ({ t: Number(p[0]) * 1000, o: Number(p[1]), h: Number(p[2]), l: Number(p[3]), c: Number(p[4]), v: Number(p[5]) || 0 }))
    .filter((b) => b.c > 0 && b.h >= b.l && b.t > 0)
    .sort((a, b) => a.t - b.t);
}

/** The entries the live rule takes: the 2xATR stop and the 30-bar horizon. */
function entriesIn(bars: Bar[]): Entry[] {
  const out: Entry[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i++) {
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: true, profile: "loose", atrBand: [0, 100] });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    const rUnit = Math.abs(bars[i].c - plan.stop);
    if (!(entry > 0) || !(rUnit > 0)) continue;
    // one position at a time, exactly as the cycle runs: the baseline's exit
    // ends the trade and the next entry is only looked for after it
    const taken = out[out.length - 1];
    if (taken) {
      const lastExit = exitIndex(bars, taken, POLICIES[0]);
      if (lastExit >= i) continue;
    }
    out.push({ i: i + 1, entry, stop: entry - rUnit, rUnit });
  }
  return out;
}

function exitIndex(bars: Bar[], e: Entry, p: Policy): number {
  let stop = e.stop;
  let peak = e.entry;
  const horizon = p.horizon ?? V3.horizon_bars;
  for (let k = e.i; k < bars.length; k++) {
    if (bars[k].l <= stop) return k;
    peak = Math.max(peak, bars[k].h);
    if (p.targetR && bars[k].h >= e.entry + p.targetR * e.rUnit) return k;
    if (p.armR && peak >= e.entry + p.armR * e.rUnit) stop = Math.max(stop, peak - (p.giveR || 0) * e.rUnit);
    if (k - e.i + 1 >= horizon) return k;
  }
  return bars.length - 1;
}

type Row = { net: number; r: number; mfeR: number; bars: number; exitIdx: number };

function smaAt(bars: Bar[], j: number, n: number): number {
  if (j + 1 < n) return 0;
  let sum = 0;
  for (let k = j - n + 1; k <= j; k++) sum += bars[k].c;
  return sum / n;
}

function run(bars: Bar[], e: Entry, p: Policy, maxIdx = Infinity): Row | null {
  // the walk returns its own exit, because a scale-out moves the stop and the
  // trade then ends where the exitIndex of the plain rule would not
  let stop = e.stop;
  let peak = e.entry;
  let booked: number | null = null;
  const horizon = p.name === "ma20 exit" ? Infinity : p.horizon ?? V3.horizon_bars;
  for (let j = e.i; j < bars.length && j <= maxIdx; j++) {
    let px: number | null = null;
    if (bars[j].l <= stop) {
      px = stop;
    } else {
      peak = Math.max(peak, bars[j].h);
      if (p.targetR && bars[j].h >= e.entry + p.targetR * e.rUnit) {
        px = e.entry + p.targetR * e.rUnit;
      } else {
        // the bank: a share at the multiple, the stop then to the entry, so
        // the share still open cannot lose. The rest keeps running to the
        // horizon, which is the part every other rule here throws away
        if (p.scaleR && booked == null && peak >= e.entry + p.scaleR * e.rUnit) {
          booked = p.scaleR;
          if (p.name.includes("+ be")) stop = Math.max(stop, e.entry);
        }
        if (p.armR && peak >= e.entry + p.armR * e.rUnit) stop = Math.max(stop, peak - (p.giveR || 0) * e.rUnit);
        // the structural exit: a close under the 20-bar average, from the bar
        // that closed there. A policy with no horizon holds until it breaks
        if (p.name.startsWith("ma20")) {
          const sma = smaAt(bars, j, 20);
          if (sma > 0 && bars[j].c < sma) px = bars[j].c;
        }
        if (px == null && j - e.i + 1 >= horizon) {
          // a winner is never cut by the clock: the horizon frees the slot from
          // a trade that has gone nowhere, and one that is up keeps running to
          // its stop. `keepRunningR` is how far up it must be to be let alone
          const rNow = (bars[j].c - e.entry) / e.rUnit;
          if (p.keepRunningR == null || rNow < p.keepRunningR) px = bars[j].c;
        }
      }
    }
    if (px == null) continue;
    const finalR = (px - e.entry) / e.rUnit;
    const frac = p.scaleFrac || 0;
    const r = booked == null ? finalR : frac * booked + (1 - frac) * finalR;
    return {
      net: r * ((e.rUnit / e.entry) * 100) - ROUND_TRIP_PCT,
      r,
      mfeR: (peak - e.entry) / e.rUnit,
      bars: j - e.i + 1,
      exitIdx: j,
    };
  }
  return null; // still open at the end of the data is not a closed trade
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const tstat = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1);
  return m / Math.sqrt(v / xs.length);
};

/** Every bar the V3 rule would enter on: one slot per symbol takes the first
 *  setup after its own exit, so a faster exit is what lets the next one in. */
function candidatesIn(bars: Bar[]): Entry[] {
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

const scored = new Map<string, Cand[]>();
const series: { symbol: string; bars: Bar[]; entries: Entry[]; candidates: Entry[] }[] = [];
for (const symbol of SYMBOLS) {
  try {
    const bars = load(symbol);
    if (bars.length < V3.min_bars + 40) continue;
    scored.set(symbol, candidatesScored(bars));
    series.push({ symbol, bars, entries: entriesIn(bars), candidates: candidatesIn(bars) });
  } catch (err) {
    console.log(`${symbol}: skipped (${err && err.message})`);
  }
}

const totalEntries = series.reduce((a, s) => a + s.entries.length, 0);
console.log(`symbols ${series.length}, entries ${totalEntries}, costs ${ROUND_TRIP_PCT}% round trip\n`);
console.log("policy                  n    win%   mean%   med%      t   bars  %/day   sum%");
for (const p of POLICIES) {
  const rows: Row[] = [];
  const sums: number[] = [];
  for (const s of series) {
    let sum = 0;
    let taken = 0;
    for (const e of s.entries) {
      const r = run(s.bars, e, p);
      if (!r) continue;
      rows.push(r);
      sum += r.net;
      taken += 1;
    }
    // the window's own return with the same size on every trade: minus costs
    if (taken) sums.push(sum);
  }
  const nets = rows.map((r) => r.net);
  const wins = rows.filter((r) => r.net > 0).length;
  const bars = mean(rows.map((r) => r.bars));
  console.log(
    p.name.padEnd(23),
    String(rows.length).padStart(3),
    (100 * wins / Math.max(1, rows.length)).toFixed(1).padStart(6),
    mean(nets).toFixed(2).padStart(7),
    median(nets).toFixed(2).padStart(7),
    tstat(nets).toFixed(2).padStart(6),
    bars.toFixed(0).padStart(5),
    (mean(nets) / Math.max(1, bars)).toFixed(3).padStart(7),
    mean(sums).toFixed(0).padStart(6),
  );
}

// ---- the slot swap: does a stronger setup earned the slot pay for what it
// costs to leave the trade that holds it? The strength of a setup is how many
// of the rule's own signals fired (a 55-bar breakout counting double), so
// "better" is the setup the rule itself reads as stronger.
type Cand = Entry & { strength: number };

function strengthAt(ev: any): number {
  const signals = (ev && ev.entry_signal) || [];
  return signals.length + (signals.includes("breakout_55") ? 1 : 0);
}

function candidatesScored(bars: Bar[]): Cand[] {
  const out: Cand[] = [];
  for (let i = V3.min_bars; i < bars.length - 1; i++) {
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: true, profile: "loose", atrBand: [0, 100] });
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    const rUnit = Math.abs(bars[i].c - plan.stop);
    if (!(entry > 0) || !(rUnit > 0)) continue;
    out.push({ i: i + 1, entry, stop: entry - rUnit, rUnit, strength: strengthAt(ev) });
  }
  return out;
}

function simulate(bars: Bar[], cands: Cand[], p: Policy, swap: boolean, margin: number) {
  let open: Cand | null = null;
  let trades = 0, wins = 0, net = 0, barsSum = 0;
  for (let j = V3.min_bars; j < bars.length; j++) {
    if (open) {
      const r = run(bars, open, p, j);
      if (r && r.exitIdx <= j) {
        trades += 1;
        if (r.net > 0) wins += 1;
        net += r.net;
        barsSum += r.bars;
        open = null;
      }
    }
    const cand = cands.find((c) => c.i === j);
    if (!cand) continue;
    if (!open) {
      open = cand;
      continue;
    }
    // a strictly stronger setup takes the slot: the open trade is closed at
    // this bar's close, its cost paid, and the new one entered next bar
    if (swap && cand.strength > open.strength + margin) {
      const px = bars[j].c;
      const netPct = ((px - open.entry) / open.entry) * 100 - ROUND_TRIP_PCT;
      trades += 1;
      if (netPct > 0) wins += 1;
      net += netPct;
      barsSum += j - open.i + 1;
      open = cand;
    }
  }
  return { trades, wins, net, barsSum };
}

const RULE: Policy = { name: "the rule", horizon: 15 };
console.log("\nthe slot: swapped for a stronger setup, or taken after the exit\n");
console.log("policy                     n    win%   mean%   bars  %/day  window%");
for (const [label, swap, margin] of [["next setup (now)", false, 0], ["swap for any stronger", true, 0], ["swap for +1 stronger", true, 1]] as const) {
  let trades = 0, wins = 0, net = 0, barsSum = 0;
  const windows: number[] = [];
  for (const s of series) {
    const cands = scored.get(s.symbol) || [];
    const r = simulate(s.bars, cands, RULE, swap, margin);
    trades += r.trades; wins += r.wins; net += r.net; barsSum += r.barsSum;
    if (r.trades) windows.push(r.net);
  }
  const meanNet = net / Math.max(1, trades);
  const meanBars = barsSum / Math.max(1, trades);
  console.log(
    label.padEnd(26),
    String(trades).padStart(3),
    (100 * wins / Math.max(1, trades)).toFixed(1).padStart(6),
    meanNet.toFixed(2).padStart(7),
    meanBars.toFixed(0).padStart(5),
    (meanNet / Math.max(1, meanBars)).toFixed(3).padStart(7),
    mean(windows).toFixed(0).padStart(7),
  );
}

// what the current exit does to the trades that had the most to give
// one slot per symbol: an exit frees it for the next setup, so a faster exit
// takes more trades in the same window. A fixed entry list cannot see that, and
// it is the case the desk is asking about.
console.log("\none slot per symbol, each policy taking its own next entry:\n");
console.log("policy                  n    win%   mean%   bars  %/day  window%");
for (const p of POLICIES) {
  let trades = 0, wins = 0, barsSum = 0, netSum = 0;
  const windowSums: number[] = [];
  for (const s of series) {
    let flatAt = 0, symSum = 0, symTrades = 0;
    for (const c of s.candidates) {
      if (c.i < flatAt) continue;
      const r = run(s.bars, c, p);
      if (!r) break;
      trades += 1;
      if (r.net > 0) wins += 1;
      barsSum += r.bars;
      netSum += r.net;
      symSum += r.net;
      symTrades += 1;
      flatAt = r.exitIdx + 1;
    }
    if (symTrades) windowSums.push(symSum);
  }
  const meanNet = netSum / Math.max(1, trades);
  const meanBars = barsSum / Math.max(1, trades);
  console.log(
    p.name.padEnd(23),
    String(trades).padStart(3),
    (100 * wins / Math.max(1, trades)).toFixed(1).padStart(6),
    meanNet.toFixed(2).padStart(7),
    meanBars.toFixed(0).padStart(5),
    (meanNet / Math.max(1, meanBars)).toFixed(3).padStart(7),
    mean(windowSums).toFixed(0).padStart(7),
  );
}
const base = series.flatMap((s) => s.entries.map((e) => ({ e, r: run(s.bars, e, POLICIES[0]) }))).filter((x) => x.r && x.r.mfeR >= 2);
const buckets = [
  ["MFE 2-3R", (m: number) => m >= 2 && m < 3],
  ["MFE 3-5R", (m: number) => m >= 3 && m < 5],
  ["MFE 5R+", (m: number) => m >= 5],
] as const;
console.log("\nthe current exit, by how far the trade ran (MFE in R):");
for (const [label, inBucket] of buckets) {
  const rows = base.filter((x) => inBucket(x.r!.mfeR)).map((x) => x.r!);
  if (!rows.length) continue;
  console.log(
    `  ${label.padEnd(10)} n=${String(rows.length).padStart(2)}  mean exit ${mean(rows.map((r) => r.r)).toFixed(2)}R` +
      `  mean net ${mean(rows.map((r) => r.net)).toFixed(2)}%  handed back ${mean(rows.map((r) => r.mfeR - r.r)).toFixed(2)}R`,
  );
}
