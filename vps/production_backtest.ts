// vps/production_backtest.ts — replay the CURRENT production strategies against
// the cached 8-year daily Binance klines. Read-only: no keys, no orders.
//
//   deno run --allow-read vps/production_backtest.ts
//
// The harness follows the owner-locked research bar (HARNESS_GUARD.md):
//   50% train / 25% validation / 25% OOS, time-ordered, OOS read once.
//   Signals are read on bar i's CLOSE, filled at bar i+1's OPEN.
//   Exits use each bar's CLOSE only (no optimistic intrabar stop fill).
//   Costs: 68 bps round trip base, 130 bps high-cost pass.
//   One position at a time per symbol, 25% notional, no leverage.
//
// Strategies tested from the live code:
//   V3       evaluateV3 gates + v3Plan stop + 30-bar horizon (all profiles)
//   scored   analyzeCoin + entryRulesFor + gateReason, 2R target / stop
//   harmonic detectHarmonic + harmonicPlan, confirmation on
//   held     30-bar buy-and-hold benchmark for the same windows

import { analyzeCoin } from "../base44/shared/strategy.ts";
import { entryRulesFor, gateReason } from "../base44/shared/entryRules.ts";
import { evaluateV3, v3Plan, btcTrendUp, V3 } from "../base44/shared/v3algo.ts";
import { detectHarmonic } from "../base44/shared/harmonics.ts";
import { harmonicPlan } from "../base44/shared/harmonicAlgo.ts";

const CACHE = new URL("./output/cache/", import.meta.url);
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const COST = 0.0068;
const HIGH_COST = 0.0130;
const NOTIONAL = 0.25;

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Trade = { entry: number; exit: number; side: "long" | "short"; held: number };

const load = (sym: string): Bar[] =>
  JSON.parse(Deno.readTextFileSync(new URL(`${sym}_1d.json`, CACHE)));

function splits<T>(arr: T[]) {
  const a = Math.floor(arr.length * 0.5), b = Math.floor(arr.length * 0.75);
  return { train: arr.slice(0, a), val: arr.slice(a, b), oos: arr.slice(b) };
}

function stats(trades: Trade[], cost: number) {
  if (!trades.length) return { n: 0, win: 0, mean: 0, pnl: 0 };
  let wins = 0, sum = 0, pnl = 0;
  for (const t of trades) {
    const dir = t.side === "long" ? 1 : -1;
    const gross = ((t.exit - t.entry) / t.entry) * dir;
    const r = gross - cost;
    if (r > 0) wins++;
    sum += r;
    pnl += r * NOTIONAL * 100; // % of a $10k account with 25% notional
  }
  return { n: trades.length, win: (wins / trades.length) * 100, mean: (sum / trades.length) * 100, pnl };
}

function fmt(s: ReturnType<typeof stats>) {
  return `n=${String(s.n).padStart(4)} win=${s.win.toFixed(1).padStart(5)}% mean=${s.mean.toFixed(2).padStart(6)}% $10k=${s.pnl.toFixed(2).padStart(8)}%`;
}

// -- V3: the live gates, the live 2xATR stop, the 30-bar horizon. Closed on the
// close that touches the stop (conservative: no gap-through assumption) or at
// the 30-bar close. No target, as in production.
function replayV3(bars: Bar[], btcAllBars: Bar[], profile: string): Trade[] {
  const out: Trade[] = [];
  let openIdx = -1, stop = 0, entry = 0;
  // the regime is read at EACH signal bar, as in production — not once from the
  // segment's final bar. A single end-of-window verdict vetoed every trade in a
  // segment that started bullish and ended bearish.
  const regimeAt = (time: number) => {
    const upto = btcAllBars.filter((b) => b.t <= time);
    return upto.length >= V3.sma_regime + 1 ? btcTrendUp(upto.slice(-260)) : false;
  };
  for (let i = V3.min_bars; i < bars.length - 1; i++) {
    const candles = bars.slice(0, i + 1);
    const ev = evaluateV3({ candles, btcAboveSma200: regimeAt(bars[i].t), profile });
    if (openIdx >= 0) {
      const held = i - openIdx;
      const hit = bars[i].c <= stop;
      if (hit || held >= V3.horizon_bars) {
        out.push({ entry, exit: hit ? stop : bars[i].c, side: "long", held });
        openIdx = -1;
        continue;
      }
      // the protective stop may only be raised — trail like the live cycle
      if (ev.atr > 0) {
        const trail = bars[i].c - 1.5 * ev.atr;
        if (trail > stop) stop = trail;
      }
      continue;
    }
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    entry = bars[i + 1].o;
    stop = plan.stop;
    openIdx = i + 1;
  }
  return out;
}

// -- Scored engine: analyzeCoin + the exact live gate. Exit at the row's target
// or stop, whichever the close reaches first, and a 30-bar time exit.
function replayScored(bars: Bar[], symbol: string): Trade[] {
  const out: Trade[] = [];
  const rules = entryRulesFor({ combo_engine: true, engine_v2: true, champion_engine: true, score_bar: 70 }, "paper", null);
  let openIdx = -1, entry = 0, stop = 0, target = 0;
  let side: "long" | "short" = "long";
  for (let i = 80; i < bars.length - 1; i++) {
    if (openIdx >= 0) {
      const held = i - openIdx;
      const up = side === "long";
      const hitT = up ? bars[i].c >= target : bars[i].c <= target;
      const hitS = up ? bars[i].c <= stop : bars[i].c >= stop;
      if (hitS || hitT || held >= 30) {
        out.push({ entry, exit: hitS ? stop : hitT ? target : bars[i].c, side, held });
        openIdx = -1;
        continue;
      }
      continue;
    }
    const coin = { symbol: symbol.replace("USDT", ""), name: symbol, market_cap: 1e10, volume24h: 1e8, change24h: 0, change7d: 0 };
    const row = analyzeCoin(coin, bars.slice(0, i + 1), { minBars: 80, confluenceV2: true, barsPerDay: 24 });
    if (!row || gateReason(row, "paper", rules)) continue;
    entry = bars[i + 1].o;
    stop = row.stop;
    target = row.target;
    side = row.side === "short" ? "short" : "long";
    openIdx = i + 1;
  }
  return out;
}

// -- Harmonic tool: detect + plan on daily bars, confirmation on. The pattern's
// own target, the D-based/ATR stop, and a 30-bar horizon.
function replayHarmonic(bars: Bar[]): Trade[] {
  const out: Trade[] = [];
  let openIdx = -1, entry = 0, stop = 0, target = 0;
  let side: "long" | "short" = "long";
  for (let i = 90; i < bars.length - 1; i++) {
    const candles = bars.slice(0, i + 1);
    const ev = evaluateV3({ candles, btcAboveSma200: true, profile: "loose" });
    if (openIdx >= 0) {
      const held = i - openIdx;
      const hitS = side === "long" ? bars[i].c <= stop : bars[i].c >= stop;
      const hitT = side === "long" ? bars[i].c >= target : bars[i].c <= target;
      if (hitS || hitT || held >= 30) {
        out.push({ entry, exit: hitS ? stop : hitT ? target : bars[i].c, side, held });
        openIdx = -1;
      }
      continue;
    }
    const hit = detectHarmonic({ candles, atr: ev.atr });
    if (!hit) continue;
    const plan = harmonicPlan({ hit, price: bars[i].c });
    if (!plan) continue;
    entry = bars[i + 1].o;
    stop = plan.stop;
    target = plan.target;
    side = plan.side;
    openIdx = i + 1;
  }
  return out;
}

function replayHold(bars: Bar[]): Trade[] {
  const out: Trade[] = [];
  for (let i = 30; i < bars.length - 30; i += 30)
    out.push({ entry: bars[i].o, exit: bars[i + 30].c, side: "long", held: 30 });
  return out;
}

// ---------------------------------------------------------------- run
console.log("PRODUCTION STRATEGY REPLAY — cached daily klines, 50/25/25 split");
console.log("Costs: 68 bps round-trip base, 130 bps high. Exits on daily CLOSE only.\n");

const btcAll = load("BTCUSDT");
const timeframes = ["train", "val", "oos"] as const;

// V3, pooled across the five symbols for statistical power
for (const profile of ["strict", "loose", "aggressive"]) {
  const pooled: Record<string, Trade[]> = { train: [], val: [], oos: [] };
  for (const sym of SYMBOLS) {
    const sp = splits(load(sym));
    for (const tf of timeframes) {
      const seg = sp[tf];
      const end = seg[seg.length - 1].t;
      // btcTrendUp needs 200 bars of history. Give it every BTC bar UP TO the
      // segment's end, not just the segment: slicing to the start starved the
      // 200-day average and silently vetoed every strict/loose entry.
      const btc = btcAll.filter((b) => b.t <= end);
      pooled[tf].push(...replayV3(seg, btc, profile));
    }
  }
  console.log(`V3 ${profile}`);
  for (const tf of timeframes) console.log(`  ${tf.padEnd(5)} ${fmt(stats(pooled[tf], COST))}  hi=${stats(pooled[tf], HIGH_COST).mean.toFixed(2)}%`);
}

// Scored engine, pooled
{
  const pooled: Record<string, Trade[]> = { train: [], val: [], oos: [] };
  for (const sym of SYMBOLS) {
    const sp = splits(load(sym));
    for (const tf of timeframes) pooled[tf].push(...replayScored(sp[tf], sym));
  }
  console.log("Scored engine (current 70-bar gates, 2R target)");
  for (const tf of timeframes) console.log(`  ${tf.padEnd(5)} ${fmt(stats(pooled[tf], COST))}  hi=${stats(pooled[tf], HIGH_COST).mean.toFixed(2)}%`);
}

// Harmonic tool, pooled
{
  const pooled: Record<string, Trade[]> = { train: [], val: [], oos: [] };
  for (const sym of SYMBOLS) {
    const sp = splits(load(sym));
    for (const tf of timeframes) pooled[tf].push(...replayHarmonic(sp[tf]));
  }
  console.log("Harmonic tool (confirmed, D stop, own target)");
  for (const tf of timeframes) console.log(`  ${tf.padEnd(5)} ${fmt(stats(pooled[tf], COST))}  hi=${stats(pooled[tf], HIGH_COST).mean.toFixed(2)}%`);
}

// Buy-and-hold benchmark on the OOS segment
{
  const pooled: Trade[] = [];
  for (const sym of SYMBOLS) pooled.push(...replayHold(splits(load(sym)).oos));
  console.log("Buy & hold 30-day blocks (OOS benchmark)");
  console.log(`  oos   ${fmt(stats(pooled, COST))}`);
}

console.log("\nRead: only the OOS row decides. A strategy must be positive at both cost tiers.");
