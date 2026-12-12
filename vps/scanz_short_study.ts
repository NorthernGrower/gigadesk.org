// The Scanz short scans, measured on Hyperliquid's tape.
//
// Scanz (scanz.com/3-ways-to-scan-for-short-opportunities-with-scanz/) gives three
// stock scans for short candidates. Each pairs a trend or location filter with a
// momentum or price filter, and the article says volume should confirm them. It is
// a scanner, not a strategy: it names no stop, no exit and no horizon, and its
// "AND More" clauses are not given. So each scan is measured exactly as written,
// with the same 2xATR stop, the same horizons and the same costs as every other
// short study, against the always-short control.
//
//   death_cross_rsi        SMA50 under SMA200 and SMA60 over SMA200 (a fresh
//                          cross, since the 60 lags the 50), with RSI14 under 50
//   rejection_50           the 5-bar high reached the SMA50, and the close is 3%
//                          under the SMA50 and 5% under that 5-bar high
//   stumble_overbought     RSI14 over 70, SMA10 over SMA50, the close over the
//                          SMA10, and the close 3% under the 5-bar high
//
// Each scan has a _vol variant with volume over 1.5x its 20-bar average, which is
// the article's own caveat made into a test. vol_break_short is the perp short
// rule already in perp.ts, the incumbent every new rule has to beat.
//
// Development is the 12 largest perps by open interest, the set the earlier perp
// rules were chosen on. Confirmation is the next 18, never used to choose anything.
// A rule clears only if it beats the always-short control on development, stays
// positive on development's held-out half, beats the control on confirmation, and
// is positive there with at least 20 confirmation trades.
//
//   deno run --allow-net --allow-write --allow-read vps/scanz_short_study.ts --bars 800
//
// It writes vps/SCANZ_SHORT_RESULTS.md. Nothing here changes the desk.

type Bar = { t: number; h: number; l: number; c: number; v: number };
type Trade = { net: number; stopped: boolean };

const HOST = "https://api.hyperliquid.xyz";
const DAY_MS = 86400000;
const TAKER = 0.00045;
const STOP_ATR = 2;
const HORIZONS = [10, 30];
const WARM = 200;
const DEV_COUNT = 12;
const CONFIRM_COUNT = 18;
const MIN_CONFIRM_TRADES = 20;
const VOLUME_MULTIPLE = 1.5;

const args = new Map<string, string>();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), String(Deno.args[i + 1] ?? ""));
}
const BAR_COUNT = Math.max(400, Math.min(2000, Number(args.get("bars")) || 800));

const RULES: Record<string, string> = {
  always_short: "every bar (the control)",
  death_cross_rsi: "Scanz scan 1: a fresh death cross (SMA50 under SMA200, SMA60 over it) with RSI14 under 50",
  rejection_50: "Scanz scan 2: the 5-bar high reached the SMA50, and the close is 3% under it and 5% under the 5-bar high",
  rejection_50_vol: "Scanz scan 2 with the article's volume filter: volume over 1.5x its 20-bar average",
  stumble_overbought: "Scanz scan 3: RSI14 over 70, SMA10 over SMA50, close over SMA10, and 3% under the 5-bar high",
  stumble_overbought_vol: "Scanz scan 3 with the article's volume filter",
  vol_break_short: "the perp short rule in perp.ts: a close under the 20-bar low, EMA50 under EMA200, volume over 1.5x (incumbent)",
};
const RULE_NAMES = Object.keys(RULES);
const CONTROL = "always_short";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The venue rate-limits by request weight, and a funding history page is heavy.
// A 429 is waited out and retried with a growing pause, never read as "no data".
async function info(body: any) {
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

/** Wilder's ATR, seeded with the average true range of the first `len` bars. */
function atr(bars: Bar[], len = 14): number[] {
  const out: number[] = new Array(bars.length).fill(NaN);
  let sum = 0;
  let prev = NaN;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    const tr = Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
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

/** The lowest low or highest high over bars [from, to). */
function extreme(bars: Bar[], from: number, to: number, key: "h" | "l") {
  let best = key === "h" ? -Infinity : Infinity;
  for (let j = from; j < to; j++) {
    const v = bars[j][key];
    if (key === "h" ? v > best : v < best) best = v;
  }
  return best;
}

/** The mean volume over bars [from, to). */
function meanVolume(bars: Bar[], from: number, to: number) {
  let sum = 0;
  for (let j = from; j < to; j++) sum += bars[j].v;
  return sum / (to - from);
}

// ---------------------------------------------------------------- rules

/** Each rule's signal on every bar, from the bars up to and including that bar. */
function signalsFor(bars: Bar[]) {
  const closes = bars.map((b) => b.c);
  const sma10 = sma(closes, 10);
  const sma50 = sma(closes, 50);
  const sma60 = sma(closes, 60);
  const sma200 = sma(closes, 200);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const a14 = atr(bars, 14);
  const fires: Record<string, boolean[]> = {};
  for (const rule of RULE_NAMES) fires[rule] = new Array(bars.length).fill(false);

  for (let i = WARM; i < bars.length; i++) {
    const b = bars[i];
    const c = b.c;
    if (!(a14[i] > 0)) continue;
    const high5 = extreme(bars, i - 4, i + 1, "h");
    const low20 = extreme(bars, i - 20, i, "l");
    const priorVol = meanVolume(bars, i - 20, i);
    const volOk = priorVol > 0 && b.v > priorVol * VOLUME_MULTIPLE;

    const death = sma50[i] < sma200[i] && sma60[i] > sma200[i] && rsi14[i] < 50;
    const rejection = high5 >= sma50[i] && c < sma50[i] * 0.97 && c < high5 * 0.95;
    const stumble = rsi14[i] > 70 && sma10[i] > sma50[i] && c > sma10[i] && c < high5 * 0.97;

    fires.always_short[i] = true;
    fires.death_cross_rsi[i] = death;
    fires.rejection_50[i] = rejection;
    fires.rejection_50_vol[i] = rejection && volOk;
    fires.stumble_overbought[i] = stumble;
    fires.stumble_overbought_vol[i] = stumble && volOk;
    fires.vol_break_short[i] = c < low20 && e50[i] < e200[i] && volOk;
  }
  return { fires, a14 };
}

/** One short at a time: stopped at 2xATR above the entry or closed at the horizon, net of cost and of the funding received. */
function simulate(bars: Bar[], daily: Map<number, number>, fires: boolean[], a14: number[], horizon: number, from: number): Trade[] {
  const trades: Trade[] = [];
  const last = bars.length - 1;
  let openUntil = -1;
  for (let i = Math.max(from, WARM); i < last; i++) {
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
    trades.push({ net: gross - TAKER * 2 + received, stopped });
    openUntil = i + held;
  }
  return trades;
}

function stats(trades: Trade[]) {
  const n = trades.length;
  const wins = trades.filter((t) => t.net > 0).length;
  const stops = trades.filter((t) => t.stopped).length;
  const mean = n ? trades.reduce((s, t) => s + t.net, 0) / n : 0;
  return { n, winRate: n ? (wins / n) * 100 : 0, stopRate: n ? (stops / n) * 100 : 0, mean: mean * 100 };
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
  const devCoins = ranked.slice(0, DEV_COUNT);
  const confirmCoins = ranked.slice(DEV_COUNT, DEV_COUNT + CONFIRM_COUNT);
  console.log(`scanz short study: ${devCoins.length} development + ${confirmCoins.length} confirmation perps, ` +
    `${BAR_COUNT} daily bars, ${RULE_NAMES.length} rules at ${HORIZONS.join(" and ")} bars\n`);

  const buckets = new Map<string, Trade[]>();
  const add = (key: string, trades: Trade[]) => buckets.set(key, [...(buckets.get(key) || []), ...trades]);
  const groups: [string, any[]][] = [["dev", devCoins], ["confirm", confirmCoins]];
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
      const { fires, a14 } = signalsFor(bars);
      const half = Math.floor(bars.length / 2);
      for (const rule of RULE_NAMES) {
        for (const h of HORIZONS) {
          add(`${set}|${rule}|${h}|all`, simulate(bars, daily, fires[rule], a14, h, WARM));
          if (set === "dev") add(`dev|${rule}|${h}|held`, simulate(bars, daily, fires[rule], a14, h, half));
        }
      }
      console.log(`${set.padEnd(8)} ${coin.symbol.padEnd(8)} ${bars.length} bars, ${daily.size} funding days`);
    }
  }

  const get = (set: string, rule: string, h: number, span = "all") => buckets.get(`${set}|${rule}|${h}|${span}`) || [];

  const lines: string[] = [];
  lines.push(`# Scanz short scans — Hyperliquid\n`);
  lines.push(`Read ${new Date().toISOString()} · development ${devCoins.length} perps (the set the earlier perp rules were chosen on) · ` +
    `confirmation ${confirmCoins.length} perps (never used to choose) · ${BAR_COUNT} daily bars · ${STOP_ATR}xATR stop · ` +
    `${fundingCoins} coins with funding history · cost ${(TAKER * 10000).toFixed(1)} bps a side plus the funding received over each hold\n`);
  lines.push(`The article gives no stop, exit or horizon, so every scan here takes the desk's 2xATR stop and the same horizons as the other short studies.\n`);

  const passers: string[] = [];
  for (const h of HORIZONS) {
    lines.push(`## ${h}-bar horizon\n`);
    lines.push(`| Rule | Dev trades | Dev net a trade | Dev held-out net | Confirm trades | Confirm net a trade | Confirm win% | Confirm stopped% | Clears all four |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    const devCtrl = stats(get("dev", CONTROL, h));
    const confCtrl = stats(get("confirm", CONTROL, h));
    for (const rule of RULE_NAMES) {
      const dev = stats(get("dev", rule, h));
      const held = stats(get("dev", rule, h, "held"));
      const conf = stats(get("confirm", rule, h));
      if (rule === CONTROL) {
        lines.push(`| ${rule} (control) | ${dev.n} | ${pct(dev.mean)} | ${pct(held.mean)} | ${conf.n} | ${pct(conf.mean)} | ${conf.winRate.toFixed(0)}% | ${conf.stopRate.toFixed(0)}% | — |`);
        continue;
      }
      const tests = [
        dev.n > 0 && dev.mean > devCtrl.mean,
        held.n > 0 && held.mean > 0,
        conf.n > 0 && conf.mean > confCtrl.mean,
        conf.n >= MIN_CONFIRM_TRADES && conf.mean > 0,
      ];
      const clears = tests.every(Boolean);
      if (clears) passers.push(`\`${rule}\` at ${h} bars`);
      lines.push(`| ${rule} | ${dev.n} | ${pct(dev.mean)} | ${pct(held.mean)} | ${conf.n} | ${pct(conf.mean)} | ` +
        `${conf.winRate.toFixed(0)}% | ${conf.stopRate.toFixed(0)}% | ${clears ? "yes" : "no"} |`);
    }
    lines.push(``);
  }

  lines.push(`## The rules\n`);
  for (const rule of RULE_NAMES) lines.push(`- \`${rule}\` — ${RULES[rule]}`);
  lines.push(``);
  lines.push(`## The test\n`);
  lines.push(`A rule clears the bar only if it (1) beats the always-short control on development, (2) stays positive on ` +
    `development's held-out half, (3) beats the control on the confirmation coins, and (4) has at least ${MIN_CONFIRM_TRADES} ` +
    `confirmation trades and is positive there.\n`);
  lines.push(passers.length
    ? `**Verdict.** Clears all four: ${passers.join(", ")}.`
    : `**Verdict.** No Scanz scan clears all four tests on both sets.`);
  lines.push(``);
  lines.push(`## What it does not say\n`);
  lines.push(`- The article is for stocks and names no stop, exit or horizon. The "AND More" clauses are not given, so the scans are measured as written and no more.`);
  lines.push(`- The "by 3%" and "by 5%" wording is read as a percentage below the level named. The article does not say whether the 5-bar high includes the current bar; here it does.`);
  lines.push(`- A stop fills at its own price even when a day gaps through it, and nothing is net of slippage.`);
  lines.push(`- Days with no funding record are counted as zero, which slightly overstates what a short received.`);
  lines.push(`- Each scan is one parameter set, and the confirmation coins are the guard against picking the lucky one.`);

  const text = lines.join("\n") + "\n";
  await Deno.writeTextFile(new URL("./SCANZ_SHORT_RESULTS.md", import.meta.url), text);
  console.log(`\nwritten vps/SCANZ_SHORT_RESULTS.md\n`);
  console.log(text);
}

await main();
