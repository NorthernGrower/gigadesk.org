// The downtrend regime, mirrored from the uptrend tools, tested as a short gate.
//
// The desk already knows how to read "we are in an uptrend": V3's regime gate is a
// daily SMA200 on BTC (`btcTrendUp`), and the research specs add an SMA50 variant
// and a BTC-confirmed one. This builds the mirror of exactly those, and adds the
// state the owner asked about — *entering* a downtrend, not merely being in one.
//
// Regime states, all read on daily bars and only from closed bars:
//   under200          close under its own daily SMA200 (the mirror of btcTrendUp)
//   sma50_under_200   the daily SMA50 under the SMA200
//   entered_200       the close crossed under the SMA200 within the last 10 bars
//   entered_cross     the SMA50 crossed under the SMA200 within the last 10 bars
//   btc_gated         under200 and BTC itself under its own daily SMA200
//                     (the mirror of the regime_daily_sma50_btcgate spec)
//
// The two setups that survived both untouched coin sets are kept as they are: the
// Scanz rejection at the 50-day average, and the death cross with RSI under 50.
// The question is whether a regime gate makes them better, or whether it only
// restates "short while the market falls" — so the decisive control is
// `short_under200`: short every bar of that regime, with nothing else asked for.
//
//   deno run --allow-net --allow-write --allow-read vps/short_regime_study.ts --from 90 --coins 30
//
// It writes vps/SHORT_REGIME_RESULTS.md. Nothing here changes the desk.

type Bar = { t: number; h: number; l: number; c: number; v: number };
type Trade = { net: number; stopped: boolean; coin: string; first: boolean };

const HOST = "https://api.hyperliquid.xyz";
const DAY_MS = 86400000;
const TAKER = 0.00045;
const STOP_ATR = 2;
const HORIZON = 30;
const WARM = 200;
const ENTERED_BARS = 10;

const args = new Map<string, string>();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), String(Deno.args[i + 1] ?? ""));
}
const BAR_COUNT = Math.max(400, Math.min(2000, Number(args.get("bars")) || 800));
const FROM = Math.max(30, Number(args.get("from")) || 90);
const COUNT = Math.max(5, Math.min(40, Number(args.get("coins")) || 30));
const MIN_TRADES = 40;
const MIN_COINS = 10;

const REGIMES = ["under200", "sma50_under_200", "entered_200", "entered_cross", "btc_gated"];

const NOTES: Record<string, string> = {
  pair_entered_btc: "the pair, in the 10 bars after the close crosses under the SMA200, with BTC under its own SMA200",
  rejection_50: "the 5-bar high reached the 50-day average; close 3% under it and 5% under that high (Scanz)",
  death_cross: "50-day under the 200-day, 60-day over it, RSI14 under 50 (Scanz)",
  pair: "either of the two above, ungated",
  pair_gated: "the pair, only while the coin is under its daily SMA200",
  pair_gated_btc: "the pair, only while the coin and BTC are both under their daily SMA200",
  pair_entered: "the pair, only in the 10 bars after the close crosses under the daily SMA200",
  pair_entered_cross: "the pair, only in the 10 bars after the SMA50 crosses under the SMA200",
  short_under200: "short every bar while the close is under its daily SMA200 (the regime control)",
  always_short: "short every bar (the control)",
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  throw new Error(`${body.type} still rate-limited`);
}

async function dailyBars(coin: string, count: number): Promise<Bar[]> {
  const endTime = Date.now();
  const rows = await info({
    type: "candleSnapshot",
    req: { coin, interval: "1d", startTime: endTime - count * 1.5 * DAY_MS, endTime },
  });
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r: any) => ({ t: Number(r.t), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) }))
    .filter((b: Bar) => Number.isFinite(b.t) && b.c > 0 && b.t + DAY_MS <= endTime)
    .sort((a: Bar, b: Bar) => a.t - b.t)
    .slice(-count);
}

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
      daily.set(Math.floor(t / DAY_MS) * DAY_MS, (daily.get(Math.floor(t / DAY_MS) * DAY_MS) || 0) + rate);
      if (t > last) last = t;
    }
    if (last >= toMs || last <= cursor) break;
    cursor = last + 1;
    await pause(150);
  }
  return daily;
}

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

function atr(bars: Bar[], len = 14): number[] {
  const out: number[] = new Array(bars.length).fill(NaN);
  let sum = 0;
  let prev = NaN;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c),
    );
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

function extreme(bars: Bar[], from: number, to: number, key: "h" | "l") {
  let best = key === "h" ? -Infinity : Infinity;
  for (let j = Math.max(0, from); j < to; j++) {
    const v = bars[j][key];
    if (key === "h" ? v > best : v < best) best = v;
  }
  return best;
}

/**
 * The regime states on every bar. `crossIndex` remembers the bar a line crossed a
 * slower one, so "entering" is a fact about the last ENTERED_BARS bars rather than
 * a second, differently-seeded rule.
 */
function regimesFor(bars: Bar[], btcUnder200: (t: number) => boolean) {
  const closes = bars.map((b) => b.c);
  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);
  const out: Record<string, boolean[]> = {};
  for (const name of REGIMES) out[name] = new Array(bars.length).fill(false);
  let lastUnder200 = -Infinity;
  let lastCross = -Infinity;
  for (let i = WARM; i < bars.length; i++) {
    const under200 = Number.isFinite(sma200[i]) && closes[i] < sma200[i];
    // the bar the close first went under the SMA200
    if (under200 && Number.isFinite(sma200[i - 1]) && closes[i - 1] >= sma200[i - 1]) lastUnder200 = i;
    const cross = Number.isFinite(sma50[i]) && Number.isFinite(sma200[i]) && sma50[i] < sma200[i];
    const wasCross = Number.isFinite(sma50[i - 1]) && Number.isFinite(sma200[i - 1]) && sma50[i - 1] < sma200[i - 1];
    if (cross && !wasCross) lastCross = i;
    out.under200[i] = under200;
    out.sma50_under_200[i] = cross;
    out.entered_200[i] = i - lastUnder200 <= ENTERED_BARS;
    out.entered_cross[i] = i - lastCross <= ENTERED_BARS;
    out.btc_gated[i] = under200 && btcUnder200(bars[i].t);
  }
  return out;
}

/** The two keeper setups, and the pair. */
function setupsFor(bars: Bar[]) {
  const closes = bars.map((b) => b.c);
  const sma50 = sma(closes, 50);
  const sma60 = sma(closes, 60);
  const sma200 = sma(closes, 200);
  const rsi14 = rsi(closes, 14);
  const rejection: boolean[] = new Array(bars.length).fill(false);
  const death: boolean[] = new Array(bars.length).fill(false);
  for (let i = WARM; i < bars.length; i++) {
    const c = bars[i].c;
    const high5 = extreme(bars, i - 4, i + 1, "h");
    if (Number.isFinite(sma50[i]) && high5 >= sma50[i] && c < sma50[i] * 0.97 && c < high5 * 0.95) rejection[i] = true;
    if (
      Number.isFinite(sma200[i]) && Number.isFinite(sma60[i]) &&
      sma50[i] < sma200[i] && sma60[i] > sma200[i] && rsi14[i] < 50
    ) death[i] = true;
  }
  return { rejection, death };
}

function simulate(
  bars: Bar[],
  daily: Map<number, number>,
  fires: boolean[],
  a14: number[],
  coin: string,
): Trade[] {
  const trades: Trade[] = [];
  const last = bars.length - 1;
  const half = Math.floor(bars.length / 2);
  let openUntil = -1;
  for (let i = WARM; i < last; i++) {
    if (i <= openUntil || !fires[i] || !(a14[i] > 0)) continue;
    const entry = bars[i].c;
    const stop = entry + STOP_ATR * a14[i];
    const end = Math.min(last, i + HORIZON);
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
    let received = 0;
    for (let k = 1; k <= held; k++) received += daily.get(bars[i + k].t) || 0;
    trades.push({
      net: (entry - exit) / entry - TAKER * 2 + received,
      stopped,
      coin,
      first: i < half,
    });
    openUntil = i + held;
  }
  return trades;
}

function stats(trades: Trade[]) {
  const n = trades.length;
  const mean = n ? trades.reduce((s, t) => s + t.net, 0) / n : 0;
  return {
    n,
    mean: mean * 100,
    win: n ? (trades.filter((t) => t.net > 0).length / n) * 100 : 0,
    stop: n ? (trades.filter((t) => t.stopped).length / n) * 100 : 0,
    coins: new Set(trades.map((t) => t.coin)).size,
  };
}

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
const and = (a: boolean[], b: boolean[]) => a.map((v, i) => v && b[i]);
const or = (a: boolean[], b: boolean[]) => a.map((v, i) => v || b[i]);

const LABELS = [
  "rejection_50", "death_cross", "pair", "pair_gated", "pair_gated_btc",
  "pair_entered", "pair_entered_cross", "pair_entered_btc", "short_under200", "always_short",
];

async function main() {
  const [meta, ctxs] = await info({ type: "metaAndAssetCtxs" });
  const ranked = ((meta && meta.universe) || [])
    .map((c: any, i: number) => {
      const ctx = (ctxs && ctxs[i]) || {};
      const mark = Number(ctx.markPx) || 0;
      return { symbol: String(c.name || ""), delisted: c.isDelisted === true, mark, oi: (Number(ctx.openInterest) || 0) * mark };
    })
    .filter((c: any) => c.symbol && !c.delisted && c.mark > 0 && c.oi > 0)
    .sort((a: any, b: any) => b.oi - a.oi);
  const coins = ranked.slice(FROM, FROM + COUNT);
  console.log(`regime study: ranks ${FROM + 1}-${FROM + coins.length}, ${BAR_COUNT} daily bars, ${HORIZON}-bar horizon\n`);

  // BTC's own regime, read once: the mirror of the BTC-confirmed research spec.
  let btcBars: Bar[] = [];
  try {
    btcBars = await dailyBars("BTC", BAR_COUNT);
  } catch (err) {
    console.log(`BTC regime unavailable: ${(err as Error).message}`);
  }
  const btcCloses = btcBars.map((b) => b.c);
  const btcSma200 = sma(btcCloses, 200);
  const btcUnder = (t: number) => {
    const i = btcBars.findIndex((b) => b.t === t);
    if (i < 0 || !Number.isFinite(btcSma200[i])) return false;
    return btcCloses[i] < btcSma200[i];
  };
  const btcUnderFor = (t: number) => {
    // the bar at or before t: a coin's calendar and BTC's need not align exactly
    let best = -1;
    for (let i = 0; i < btcBars.length; i++) {
      if (btcBars[i].t <= t) best = i;
      else break;
    }
    if (best < 0 || !Number.isFinite(btcSma200[best])) return false;
    return btcCloses[best] < btcSma200[best];
  };
  void btcUnder;

  const buckets = new Map<string, Trade[]>();
  const add = (key: string, trades: Trade[]) => buckets.set(key, [...(buckets.get(key) || []), ...trades]);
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
    const regime = regimesFor(bars, btcUnderFor);
    const { rejection, death } = setupsFor(bars);
    const a14 = atr(bars, 14);
    const pair = or(rejection, death);
    const fires: Record<string, boolean[]> = {
      rejection_50: rejection,
      death_cross: death,
      pair,
      pair_gated: and(pair, regime.under200),
      pair_gated_btc: and(pair, regime.btc_gated),
      pair_entered: and(pair, regime.entered_200),
      pair_entered_cross: and(pair, regime.entered_cross),
      pair_entered_btc: and(and(pair, regime.entered_200), regime.btc_gated),
      short_under200: regime.under200,
      always_short: new Array(bars.length).fill(true),
    };
    for (const label of LABELS) add(label, simulate(bars, daily, fires[label], a14, coin.symbol));
    const share = regime.under200.slice(WARM).filter(Boolean).length / Math.max(1, bars.length - WARM);
    console.log(`${coin.symbol.padEnd(8)} ${bars.length} bars, under SMA200 ${(share * 100).toFixed(0)}% of the tape`);
  }

  const rows = LABELS.map((label) => {
    const trades = buckets.get(label) || [];
    return {
      label,
      all: stats(trades),
      first: stats(trades.filter((t) => t.first)),
      second: stats(trades.filter((t) => !t.first)),
    };
  });
  const ungated = rows.find((r) => r.label === "pair");
  const regimeControl = rows.find((r) => r.label === "short_under200");

  const lines: string[] = [];
  lines.push(`# Downtrend regime as a short gate — Hyperliquid\n`);
  lines.push(`Read ${new Date().toISOString()} · ranks ${FROM + 1}-${FROM + coins.length} by open interest (never used to choose anything) · ` +
    `${coins.length} coins read · ${BAR_COUNT} daily bars · ${STOP_ATR}xATR stop · ${HORIZON}-bar horizon · cost ${(TAKER * 10000).toFixed(1)} bps a side plus funding\n`);
  lines.push(`| Rule | What it is | Trades | Net a trade | Win% | Stopped% | Coins | First half | Second half |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
  for (const row of rows) {
    lines.push(`| ${row.label} | ${NOTES[row.label]} | ${row.all.n} | ${pct(row.all.mean)} | ${row.all.win.toFixed(0)}% | ` +
      `${row.all.stop.toFixed(0)}% | ${row.all.coins} | ${pct(row.first.mean)} (n=${row.first.n}) | ${pct(row.second.mean)} (n=${row.second.n}) |`);
  }
  lines.push(``);

  const gated = rows.filter((r) => r.label.startsWith("pair_"));
  const beatsPair = (r: any) => r.all.mean > ungated.all.mean && r.second.mean > 0 && r.first.mean > 0 &&
    r.all.n >= MIN_TRADES && r.all.coins >= MIN_COINS && r.all.mean > regimeControl.all.mean;
  const winners = gated.filter(beatsPair);
  lines.push(`## The test\n`);
  lines.push(`A gate earns its place only if it beats the same setups ungated (${pct(ungated.all.mean)} a trade on ${ungated.all.n} trades), ` +
    `beats shorting every bar of that regime (${pct(regimeControl.all.mean)} on ${regimeControl.all.n}), keeps ${MIN_TRADES}+ trades over ${MIN_COINS}+ coins, ` +
    `and stays positive in both halves of the tape.\n`);
  lines.push(winners.length
    ? `**Verdict.** The gate earns its place: ${winners.map((w) => `\`${w.label}\` (${pct(w.all.mean)}, ${w.all.n} trades)`).join(", ")}.`
    : `**Verdict.** No regime gate earns its place over the ungated pair.`);
  lines.push(``);
  lines.push(`## What it does not say\n`);
  lines.push(`- One coin set, one tape. The regime share printed per coin is the context: a gate that only fires in a falling market and a set that fell hard will flatter it.`);
  lines.push(`- \`entered_*\` holds only the ${ENTERED_BARS} bars after a cross, so its trade counts are small and its mean is the noisiest number here.`);
  lines.push(`- Stops fill at their own price; a short's stop is a buy-stop. Nothing is net of slippage.`);
  lines.push(`- The regime is read on the coin's own daily bars, not on an intraday read; \`direction.ts\` scores both directions but was not used here.`);

  await Deno.writeTextFile(new URL("./SHORT_REGIME_RESULTS.md", import.meta.url), lines.join("\n") + "\n");
  console.log(`\nwritten vps/SHORT_REGIME_RESULTS.md\n`);
  console.log(lines.join("\n"));
}

await main();
