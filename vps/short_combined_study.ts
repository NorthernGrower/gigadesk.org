// The combined short engine, measured on Hyperliquid's tape.
//
// Every short setup that earned in an earlier study is one component. A component
// fires on a bar. The combined engine opens a short when enough components fire on
// the same bar: "any" needs one, "two" needs two. Nothing here is tuned: the
// components, the two modes, the horizons and the verdict are fixed before the run.
//
// Components, each reading only closed bars up to and including the signal bar:
//   vol_break      close under the prior 20-bar low, 50-EMA under 200-EMA, volume over 1.5x (perp.ts)
//   keltner_down   close 2xATR under the 20-EMA on above-average volume (V3's thrust, mirrored)
//   breakdown_55   close under the prior 55-bar low (V3's breakout, mirrored)
//   v2_structure   ADX 15+, -DI over +DI, price no more than 5% under its 20-EMA (V2's checks)
//   rejection_50   the 5-bar high reached the 50-day average; close 3% under it and 5% under that high (Scanz)
//   death_cross    50-day under the 200-day, 60-day over the 200-day, RSI14 under 50 (Scanz)
//
// Left out, because each lost in its own study: stumble_overbought (Scanz) and
// breakdown_20 (V3's loose breakout). The funding-crowded variants are left out
// too: their samples were too small to trust.
//
// Two sets of coins. The discovery set is ranks 1-30 by open interest: every
// component was chosen on it, so its figures are in-sample and show nothing about
// edge. The fresh set is ranks 31-60, never used to choose anything. The verdict
// comes from the fresh set alone.
//
// Controls: always_short (every bar) and trend_short (every bar under the 50-EMA
// under the 200-EMA). trend_short is the regime-matched control: a combined engine
// that cannot beat it has only learned that the market was falling.
//
// The verdict, per mode and horizon, on the fresh set: at least 40 trades across at
// least 10 coins; a positive mean; a mean above both controls; and positive in the
// first and in the second half of the fresh history.
//
//   deno run --allow-net --allow-write --allow-read vps/short_combined_study.ts --bars 800
//
// It writes vps/SHORT_COMBINED_RESULTS.md. Nothing here changes the desk.

type Bar = { t: number; h: number; l: number; c: number; v: number };
type Trade = { net: number; stopped: boolean; coin: string; first: boolean };

const HOST = "https://api.hyperliquid.xyz";
const DAY_MS = 86400000;
const TAKER = 0.00045;
const STOP_ATR = 2;
const HORIZONS = [10, 30];
const WARM = 200;
const SET_COUNT = 30;
const MIN_FRESH_TRADES = 40;
const MIN_FRESH_COINS = 10;

const args = new Map<string, string>();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), String(Deno.args[i + 1] ?? ""));
}
const BAR_COUNT = Math.max(400, Math.min(2000, Number(args.get("bars")) || 800));
// where the untouched coins start. The default is the second block (ranks 31-60);
// --fresh-from 60 makes ranks 61-90 the test set, which is the fourth-set test.
const FRESH_FROM = Math.max(SET_COUNT, Number(args.get("fresh-from")) || SET_COUNT);

const COMPONENTS = ["vol_break", "keltner_down", "breakdown_55", "v2_structure", "rejection_50", "death_cross"];
const CONTROLS = ["always_short", "trend_short"];
const MODES: Record<string, number> = { any: 1, two: 2 };
const SCREENER = ["trend_down", "macd_bear", "rsi_bear", "stoch_bear", "vol_confirm", "bb_lower_break", "obv_down"];
const LABELS = [...COMPONENTS, "any", "two", ...SCREENER, "screener4", ...CONTROLS];

const NOTES: Record<string, string> = {
  vol_break: "close under the prior 20-bar low, 50-EMA under 200-EMA, volume over 1.5x (perp.ts)",
  keltner_down: "close 2xATR under the 20-EMA on above-average volume (V3's thrust, mirrored)",
  breakdown_55: "close under the prior 55-bar low (V3's breakout, mirrored)",
  v2_structure: "ADX 15+, -DI over +DI, price no more than 5% under its 20-EMA (V2's checks)",
  rejection_50: "the 5-bar high reached the 50-day average; close 3% under it and 5% under that high (Scanz)",
  death_cross: "50-day under the 200-day, 60-day over the 200-day, RSI14 under 50 (Scanz)",
  any: "the combined engine: a short when at least 1 component fires on the bar",
  two: "the combined engine: a short when at least 2 components fire on the same bar",
  trend_down: "close under the 200-EMA and the 50-EMA under it (the screener's trend category)",
  macd_bear: "MACD histogram negative and falling (the screener's momentum category)",
  rsi_bear: "RSI14 under 50 and lower than three bars ago (momentum)",
  stoch_bear: "stochastic %K under its %D and under 50 (momentum)",
  vol_confirm: "volume over 1.3x its 20-bar average (the screener's volume category)",
  bb_lower_break: "close under the lower Bollinger band (the screener's location and stretch read)",
  obv_down: "on-balance volume lower than ten bars ago (volume)",
  screener4: "the screener-like composite: at least 4 of its 7 bearish ingredients on one bar",
  always_short: "every bar (the control)",
  trend_short: "every bar under the 50-EMA under the 200-EMA (the regime-matched control)",
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The venue rate-limits by request weight, and a funding history page is heavy.
// A 429 is waited out and retried with a growing pause, never read as "no data".
async function info(body: any): Promise<any> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${HOST}/info`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 429) {
      await pause(3000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`${body.type} answered ${res.status}`);
    return await res.json();
  }
  throw new Error(`${body.type} still rate-limited after retries`);
}

async function dailyBars(coin: string, count: number): Promise<Bar[]> {
  const endTime = Date.now();
  const startTime = endTime - count * 1.5 * DAY_MS;
  const rows = await info({ type: "candleSnapshot", req: { coin, interval: "1d", startTime, endTime } });
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r: any) => ({ t: Number(r.t), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) }))
    .filter((b: Bar) => Number.isFinite(b.t) && b.c > 0 && b.t + DAY_MS <= endTime) // drop the bar still forming
    .sort((a: Bar, b: Bar) => a.t - b.t)
    .slice(-count);
}

/** Summed hourly funding per UTC day, paged from the venue's funding history. */
async function fundingDaily(coin: string, fromMs: number, toMs: number): Promise<Map<number, number>> {
  const daily = new Map<number, number>();
  let cursor = fromMs;
  for (let page = 0; page < 500 && cursor < toMs; page++) {
    const rows = await info({ type: "fundingHistory", coin, startTime: cursor, endTime: toMs });
    if (!Array.isArray(rows) || rows.length === 0) break;
    let last = cursor;
    for (const r of rows) {
      const t = Number(r.time);
      const rate = Number(r.fundingRate);
      if (!Number.isFinite(t) || !Number.isFinite(rate)) continue;
      const day = Math.floor(t / DAY_MS) * DAY_MS;
      daily.set(day, (daily.get(day) || 0) + rate);
      if (t > last) last = t;
    }
    if (last >= toMs || last <= cursor) break;
    cursor = last + 1;
    await pause(150);
  }
  return daily;
}

// ---------------------------------------------------------------- indicators

/** A simple moving average, NaN until its first full window. */
function sma(values: number[], len: number): number[] {
  const out: number[] = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= len) sum -= values[i - len];
    if (i >= len - 1) out[i] = sum / len;
  }
  return out;
}

/** An EMA seeded with the average of its first `len` closes. */
function ema(values: number[], len: number): number[] {
  const out: number[] = new Array(values.length).fill(NaN);
  if (values.length < len) return out;
  let prev = values.slice(0, len).reduce((a, b) => a + b, 0) / len;
  out[len - 1] = prev;
  const k = 2 / (len + 1);
  for (let i = len; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI, seeded with the average gain and loss of the first `len` changes. */
function rsi(closes: number[], len = 14): number[] {
  const out: number[] = new Array(closes.length).fill(NaN);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const up = Math.max(0, diff);
    const down = Math.max(0, -diff);
    if (i <= len) {
      gain += up / len;
      loss += down / len;
      if (i === len) out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      continue;
    }
    gain = (gain * (len - 1) + up) / len;
    loss = (loss * (len - 1) + down) / len;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

function trueRange(bars: Bar[], i: number) {
  const b = bars[i];
  return Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
}

/** Wilder's ATR, seeded with the average true range of the first `len` bars. */
function atr(bars: Bar[], len = 14): number[] {
  const out: number[] = new Array(bars.length).fill(NaN);
  let sum = 0;
  let prev = NaN;
  for (let i = 1; i < bars.length; i++) {
    const tr = trueRange(bars, i);
    if (i <= len) {
      sum += tr;
      if (i === len) {
        prev = sum / len;
        out[i] = prev;
      }
      continue;
    }
    prev = (prev * (len - 1) + tr) / len;
    out[i] = prev;
  }
  return out;
}

/** Wilder's +DI, -DI and ADX: the directional figures V2 reads. */
function directional(bars: Bar[], len = 14) {
  const n = bars.length;
  const plus: number[] = new Array(n).fill(NaN);
  const minus: number[] = new Array(n).fill(NaN);
  const dx: number[] = new Array(n).fill(NaN);
  const adx: number[] = new Array(n).fill(NaN);
  let tr14 = 0;
  let p14 = 0;
  let m14 = 0;
  for (let i = 1; i < n; i++) {
    const up = bars[i].h - bars[i - 1].h;
    const down = bars[i - 1].l - bars[i].l;
    const pdm = up > down && up > 0 ? up : 0;
    const mdm = down > up && down > 0 ? down : 0;
    const tr = trueRange(bars, i);
    if (i <= len) {
      tr14 += tr;
      p14 += pdm;
      m14 += mdm;
    } else {
      tr14 = tr14 - tr14 / len + tr;
      p14 = p14 - p14 / len + pdm;
      m14 = m14 - m14 / len + mdm;
    }
    if (i >= len && tr14 > 0) {
      plus[i] = (100 * p14) / tr14;
      minus[i] = (100 * m14) / tr14;
      const sum = plus[i] + minus[i];
      dx[i] = sum > 0 ? (100 * Math.abs(plus[i] - minus[i])) / sum : 0;
    }
  }
  for (let i = 2 * len - 1; i < n; i++) {
    if (i === 2 * len - 1) {
      let s = 0;
      for (let j = len; j <= i; j++) s += dx[j];
      adx[i] = s / len;
    } else {
      adx[i] = (adx[i - 1] * (len - 1) + dx[i]) / len;
    }
  }
  return { plus, minus, adx };
}

/** The lowest low or highest high over bars [from, to). */
function extreme(bars: Bar[], from: number, to: number, key: "h" | "l") {
  let best = key === "h" ? -Infinity : Infinity;
  for (let j = from; j < to; j++) {
    const v = bars[j][key];
    if (key === "h" ? v > best : v < best) best = v;
  }
  return best;
}

/** MACD: the 12/26 EMA difference, its 9-bar EMA signal and the histogram. */
function macdSeries(closes: number[]) {
  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const line = closes.map((_, i) => (Number.isFinite(fast[i]) && Number.isFinite(slow[i]) ? fast[i] - slow[i] : NaN));
  const valid = line.filter((v) => Number.isFinite(v));
  const signalValid = ema(valid, 9);
  const signal: number[] = new Array(closes.length).fill(NaN);
  let k = 0;
  for (let i = 0; i < closes.length; i++) {
    if (Number.isFinite(line[i])) signal[i] = signalValid[k++];
  }
  return {
    line,
    signal,
    hist: line.map((v, i) => (Number.isFinite(v) && Number.isFinite(signal[i]) ? v - signal[i] : NaN)),
  };
}

/** Stochastic %K and its 3-bar %D. */
function stochastic(bars: Bar[], len = 14) {
  const k: number[] = new Array(bars.length).fill(NaN);
  for (let i = len - 1; i < bars.length; i++) {
    const hi = extreme(bars, i - len + 1, i + 1, "h");
    const lo = extreme(bars, i - len + 1, i + 1, "l");
    k[i] = hi > lo ? ((bars[i].c - lo) / (hi - lo)) * 100 : 50;
  }
  const d: number[] = new Array(bars.length).fill(NaN);
  for (let i = len + 1; i < bars.length; i++) d[i] = (k[i] + k[i - 1] + k[i - 2]) / 3;
  return { k, d };
}

/** The lower Bollinger band: a 20-bar mean less two standard deviations. */
function lowerBand(closes: number[], len = 20) {
  const mid = sma(closes, len);
  const out: number[] = new Array(closes.length).fill(NaN);
  for (let i = len - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - len + 1; j <= i; j++) sum += (closes[j] - mid[i]) ** 2;
    out[i] = mid[i] - 2 * Math.sqrt(sum / len);
  }
  return out;
}

/** On-balance volume: cumulative volume signed by the close's direction. */
function obvSeries(bars: Bar[]) {
  const out: number[] = new Array(bars.length).fill(0);
  for (let i = 1; i < bars.length; i++) {
    const dir = bars[i].c > bars[i - 1].c ? 1 : bars[i].c < bars[i - 1].c ? -1 : 0;
    out[i] = out[i - 1] + dir * bars[i].v;
  }
  return out;
}

/** The mean volume over bars [from, to). */
function meanVolume(bars: Bar[], from: number, to: number) {
  let sum = 0;
  for (let j = from; j < to; j++) sum += bars[j].v;
  return sum / (to - from);
}

// ---------------------------------------------------------------- rules

/** Every label's flag on every bar. Components are counted, not weighted. */
function signalsFor(bars: Bar[]) {
  const closes = bars.map((b) => b.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const sma50 = sma(closes, 50);
  const sma60 = sma(closes, 60);
  const sma200 = sma(closes, 200);
  const rsi14 = rsi(closes, 14);
  const a14 = atr(bars, 14);
  const dir = directional(bars, 14);
  const macd = macdSeries(closes);
  const stoch = stochastic(bars, 14);
  const bbLower = lowerBand(closes, 20);
  const obv = obvSeries(bars);
  const flags: Record<string, boolean[]> = {};
  for (const label of LABELS) flags[label] = new Array(bars.length).fill(false);

  for (let i = WARM; i < bars.length; i++) {
    const b = bars[i];
    const c = b.c;
    if (!(a14[i] > 0)) continue;
    const down = e50[i] < e200[i];
    const low20 = extreme(bars, i - 20, i, "l");
    const low55 = extreme(bars, i - 55, i, "l");
    const high5 = extreme(bars, i - 4, i + 1, "h");
    const priorVol = meanVolume(bars, i - 20, i);
    const avgVolIncl = meanVolume(bars, i - 19, i + 1);
    const hits: Record<string, boolean> = {
      vol_break: c < low20 && down && priorVol > 0 && b.v > priorVol * 1.5,
      keltner_down: c < e20[i] - 2 * a14[i] && b.v > avgVolIncl,
      breakdown_55: c < low55,
      v2_structure: dir.adx[i] >= 15 && dir.minus[i] > dir.plus[i] && c >= 0.95 * e20[i],
      rejection_50: high5 >= sma50[i] && c < sma50[i] * 0.97 && c < high5 * 0.95,
      death_cross: sma50[i] < sma200[i] && sma60[i] > sma200[i] && rsi14[i] < 50,
    };
    let count = 0;
    for (const name of COMPONENTS) {
      flags[name][i] = hits[name];
      if (hits[name]) count++;
    }
    const bearish: Record<string, boolean> = {
      trend_down: c < e200[i] && e50[i] < e200[i],
      macd_bear: Number.isFinite(macd.hist[i]) && macd.hist[i] < 0 && macd.hist[i] < macd.hist[i - 1],
      rsi_bear: rsi14[i] < 50 && rsi14[i] < rsi14[i - 3],
      stoch_bear: stoch.k[i] < stoch.d[i] && stoch.k[i] < 50,
      vol_confirm: priorVol > 0 && b.v > priorVol * 1.3,
      bb_lower_break: Number.isFinite(bbLower[i]) && c < bbLower[i],
      obv_down: obv[i] < obv[i - 10],
    };
    let bearishCount = 0;
    for (const name of SCREENER) {
      flags[name][i] = bearish[name];
      if (bearish[name]) bearishCount++;
    }
    flags.screener4[i] = bearishCount >= 4;
    flags.any[i] = count >= MODES.any;
    flags.two[i] = count >= MODES.two;
    flags.always_short[i] = true;
    flags.trend_short[i] = down;
  }
  return { flags, a14 };
}

/** One short at a time: stopped at 2xATR above the entry or closed at the horizon, net of cost and of the funding received. */
function simulate(bars: Bar[], daily: Map<number, number>, fires: boolean[], a14: number[], horizon: number, coin: string): Trade[] {
  const trades: Trade[] = [];
  const last = bars.length - 1;
  const half = Math.floor(bars.length / 2);
  let openUntil = -1;
  for (let i = WARM; i < last; i++) {
    if (i <= openUntil || !fires[i] || !(a14[i] > 0)) continue;
    const entry = bars[i].c;
    const stop = entry + STOP_ATR * a14[i];
    const end = Math.min(last, i + horizon);
    let exit = bars[end].c;
    let held = end - i;
    let stopped = false;
    for (let j = i + 1; j <= end; j++) {
      if (bars[j].h >= stop) {
        exit = stop;
        held = j - i;
        stopped = true;
        break;
      }
    }
    // a short receives funding when it is positive, and pays it when it is negative
    let received = 0;
    for (let k = 1; k <= held; k++) received += daily.get(bars[i + k].t) || 0;
    const gross = (entry - exit) / entry;
    trades.push({ net: gross - TAKER * 2 + received, stopped, coin, first: i < half });
    openUntil = i + held;
  }
  return trades;
}

function stats(trades: Trade[]) {
  const n = trades.length;
  const mean = n ? trades.reduce((s, t) => s + t.net, 0) / n : 0;
  const win = n ? (trades.filter((t) => t.net > 0).length / n) * 100 : 0;
  const stop = n ? (trades.filter((t) => t.stopped).length / n) * 100 : 0;
  const coins = new Set(trades.map((t) => t.coin)).size;
  return { n, mean: mean * 100, win, stop, coins };
}

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;

// ---------------------------------------------------------------- run

async function main() {
  const [meta, ctxs] = await info({ type: "metaAndAssetCtxs" });
  const universe: any[] = (meta && meta.universe) || [];
  const ranked = universe
    .map((c: any, i: number) => {
      const ctx = (ctxs && ctxs[i]) || {};
      const mark = Number(ctx.markPx) || 0;
      return {
        symbol: String(c.name || ""),
        delisted: c.isDelisted === true,
        mark,
        oi: (Number(ctx.openInterest) || 0) * mark,
      };
    })
    .filter((c: any) => c.symbol && !c.delisted && c.mark > 0 && c.oi > 0)
    .sort((a: any, b: any) => b.oi - a.oi);
  const discovery = ranked.slice(0, SET_COUNT);
  const fresh = ranked.slice(FRESH_FROM, FRESH_FROM + SET_COUNT);
  console.log(`combined short study: ${discovery.length} discovery + ${fresh.length} fresh perps, ` +
    `${BAR_COUNT} daily bars, ${LABELS.length} rules at ${HORIZONS.join(" and ")} bars\n`);

  const buckets = new Map<string, Trade[]>();
  const add = (key: string, trades: Trade[]) => buckets.set(key, [...(buckets.get(key) || []), ...trades]);
  const groups: [string, any[]][] = [["discovery", discovery], ["fresh", fresh]];
  let fundingCoins = 0;

  for (const [set, coins] of groups) {
    for (const coin of coins) {
      let bars: Bar[] = [];
      try {
        bars = await dailyBars(coin.symbol, BAR_COUNT);
      } catch (err) {
        console.log(`${coin.symbol}: candles failed — ${(err as Error).message}`);
        await pause(1500);
        continue;
      }
      await pause(1500);
      if (bars.length < WARM + 60) {
        console.log(`${coin.symbol}: ${bars.length} bars, too few`);
        continue;
      }
      let daily = new Map<number, number>();
      try {
        daily = await fundingDaily(coin.symbol, bars[0].t - 2 * DAY_MS, Date.now());
      } catch (err) {
        console.log(`${coin.symbol}: funding failed — ${(err as Error).message}`);
      }
      if (daily.size > 0) fundingCoins++;
      const { flags, a14 } = signalsFor(bars);
      for (const label of LABELS) {
        for (const h of HORIZONS) {
          add(`${set}|${label}|${h}`, simulate(bars, daily, flags[label], a14, h, coin.symbol));
        }
      }
      console.log(`${set.padEnd(9)} ${coin.symbol.padEnd(8)} ${bars.length} bars, ${daily.size} funding days`);
    }
  }

  const get = (set: string, label: string, h: number) => buckets.get(`${set}|${label}|${h}`) || [];

  const lines: string[] = [];
  lines.push(`# Combined short engine — Hyperliquid\n`);
  lines.push(`Read ${new Date().toISOString()} · discovery ${discovery.length} perps (ranks 1-${SET_COUNT} by open interest; every component was chosen on these) · ` +
    `fresh ${fresh.length} perps (ranks ${FRESH_FROM + 1}-${FRESH_FROM + fresh.length}; never used to choose anything) · ${BAR_COUNT} daily bars · ${STOP_ATR}xATR stop · ` +
    `${fundingCoins} coins with funding history · cost ${(TAKER * 10000).toFixed(1)} bps a side plus the funding received over each hold\n`);
  lines.push(`Discovery coins: ${discovery.map((c) => c.symbol).join(", ")}\n`);
  lines.push(`Fresh coins: ${fresh.map((c) => c.symbol).join(", ")}\n`);

  const passers: string[] = [];
  for (const h of HORIZONS) {
    lines.push(`## Fresh set, ${h}-bar horizon\n`);
    lines.push(`| Rule | What it is | Trades | Net a trade | Win% | Stopped% | Coins | First half | Second half | Clears |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    const trend = stats(get("fresh", "trend_short", h));
    const always = stats(get("fresh", "always_short", h));
    for (const label of LABELS) {
      const trades = get("fresh", label, h);
      const s = stats(trades);
      const first = stats(trades.filter((t) => t.first));
      const second = stats(trades.filter((t) => !t.first));
      let clears = "—";
      if (label in MODES || label === "screener4") {
        const ok = s.n >= MIN_FRESH_TRADES && s.coins >= MIN_FRESH_COINS && s.mean > 0 &&
          s.mean > trend.mean && s.mean > always.mean &&
          first.n > 0 && first.mean > 0 && second.n > 0 && second.mean > 0;
        clears = ok ? "yes" : "no";
        if (ok) passers.push(`\`${label}\` at ${h} bars`);
      }
      lines.push(`| ${label} | ${NOTES[label]} | ${s.n} | ${pct(s.mean)} | ${s.win.toFixed(0)}% | ${s.stop.toFixed(0)}% | ${s.coins} | ` +
        `${pct(first.mean)} (n=${first.n}) | ${pct(second.mean)} (n=${second.n}) | ${clears} |`);
    }
    lines.push(``);

    lines.push(`## Discovery set, ${h}-bar horizon (in-sample, for context only)\n`);
    lines.push(`| Rule | Trades | Net a trade | Win% | Stopped% | Coins |`);
    lines.push(`| --- | --- | --- | --- | --- | --- |`);
    for (const label of LABELS) {
      const s = stats(get("discovery", label, h));
      lines.push(`| ${label} | ${s.n} | ${pct(s.mean)} | ${s.win.toFixed(0)}% | ${s.stop.toFixed(0)}% | ${s.coins} |`);
    }
    lines.push(``);
  }

  lines.push(`## The test\n`);
  lines.push(`A combined engine clears the bar only on the fresh set: at least ${MIN_FRESH_TRADES} trades across at least ${MIN_FRESH_COINS} coins, ` +
    `a positive mean, a mean above both trend_short and always_short, and a positive mean in both the first and second half of the fresh history. ` +
    `The discovery figures are in-sample and are not evidence.\n`);
  lines.push(passers.length
    ? `**Verdict.** Clears on the fresh set: ${passers.join(", ")}.`
    : `**Verdict.** No combined engine clears the bar on the fresh set.`);
  lines.push(``);
  lines.push(`## What it does not say\n`);
  lines.push(`- Components are counted, not weighted. Two components firing on one bar are often the same move seen twice, so "two" works more like an overlap filter than an independent confirmation.`);
  lines.push(`- One position per coin at a time: a signal that arrives while a short is open is skipped, so the engine trades less often than the components would separately.`);
  lines.push(`- The components were chosen on the discovery coins. The fresh set is 30 coins, which is still a modest sample, and a result there is a candidate rather than a proof.`);
  lines.push(`- Stops fill at their own price even across a gap, and nothing is net of slippage.`);
  lines.push(`- Funding is the venue's daily rate received over each hold. Days with no record count as zero.`);
  lines.push(`- Two horizons and two modes make four looks at the fresh set. Only the fresh set guards against picking the lucky one, and it is one sample.`);

  const text = lines.join("\n") + "\n";
  await Deno.writeTextFile(new URL("./SHORT_COMBINED_RESULTS.md", import.meta.url), text);
  console.log(`\nwritten vps/SHORT_COMBINED_RESULTS.md\n`);
  console.log(text);
}

await main();
