// The short squeeze study: what does the funding rate say about who is crowded,
// and does it mark a squeeze before the squeeze happens?
//
// A short seller's main risk, as Investopedia sets it out
// (investopedia.com/articles/stocks/08/short-selling-analysis.asp), is the
// squeeze: a rising price forces the shorts to buy back, which pushes the price
// up further. On a stock, crowding is read from short interest, days to cover
// and the borrow fee. Hyperliquid has none of those: there is no borrow market
// and no debt data on its public API. The venue's own crowding measure is the
// funding rate. Every hour one side pays the other. When shorts dominate, funding
// turns negative and the shorts pay the longs. When longs dominate, it runs
// positive and the longs pay. Open interest is only a snapshot on this API, so it
// is not used as a trend.
//
// Crowding at a bar is the average daily funding over the 7 closed days BEFORE
// it, as an annual percent. Nothing reads a day that has not closed yet.
//
// Thresholds are fixed before the run: longs are crowded above +20% a year, shorts
// are crowded below 0%. Development is the 12 largest perps by open interest,
// the set the earlier perp rules were chosen on. Confirmation is the next 18,
// never used to choose anything.
//
//   deno run --allow-net --allow-write --allow-read vps/short_squeeze_study.ts --bars 800
//
// It writes vps/SHORT_SQUEEZE_RESULTS.md. Nothing here changes the desk.

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Trade = { net: number; stopped: boolean; crowd: number };

const HOST = "https://api.hyperliquid.xyz";
const DAY_MS = 86400000;
const TAKER = 0.00045;
const STOP_ATR = 2;
const HORIZONS = [10, 30];
const BUCKET_HORIZON = 10;
const WARM = 200;
const WINDOW = 7;
const CROWD_LONG_APR = 20;
const DEV_COUNT = 12;
const CONFIRM_COUNT = 18;
const MIN_CONFIRM_TRADES = 20;

const args = new Map<string, string>();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), String(Deno.args[i + 1] ?? ""));
}
const BAR_COUNT = Math.max(400, Math.min(2000, Number(args.get("bars")) || 800));

// each rule, the side it trades, and where it comes from
const RULES: Record<string, { side: "long" | "short"; note: string }> = {
  always_long: { side: "long", note: "every bar (the long control)" },
  breakout_long: { side: "long", note: "a close above the prior 20-bar high" },
  squeeze_long: { side: "long", note: "the breakout, only while 7-day funding is negative (shorts paying longs)" },
  crowded_short_long: { side: "long", note: "every bar with 7-day funding negative, no breakout required" },
  always_short: { side: "short", note: "every bar (the short control)" },
  vol_break_short: { side: "short", note: "the perp short rule: close under the 20-bar low, 50-EMA under the 200, volume over 1.5x (perp.ts)" },
  vol_break_crowded_longs: { side: "short", note: "the perp short rule, only while 7-day funding is over +20% a year (longs crowded)" },
  vol_break_crowded_shorts: { side: "short", note: "the perp short rule, only while 7-day funding is negative (shorts crowded, the squeeze risk)" },
};
const RULE_NAMES = Object.keys(RULES);
const CONTROL = { long: "always_long", short: "always_short" } as const;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The venue rate-limits by request weight, and a funding history page is heavy.
// A 429 is waited out and retried with a growing pause, never read as "no data":
// a coin that cannot be read is skipped, so no result is built on a missing day.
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
    .map((r: any) => ({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) }))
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

/** The average daily funding over the WINDOW closed days before a bar, as an annual percent. NaN when a day is missing. */
function crowdApr(daily: Map<number, number>, barT: number) {
  let sum = 0;
  for (let k = 1; k <= WINDOW; k++) {
    const day = daily.get(barT - k * DAY_MS);
    if (day === undefined) return NaN;
    sum += day;
  }
  return (sum / WINDOW) * 365 * 100;
}

// ---------------------------------------------------------------- indicators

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

function meanVolume(bars: Bar[], from: number, to: number) {
  let sum = 0;
  for (let j = from; j < to; j++) sum += bars[j].v;
  return sum / (to - from);
}

// ---------------------------------------------------------------- rules

/** Each rule's signal on every bar, from the bars up to and including that bar's open. */
function signalsFor(bars: Bar[], daily: Map<number, number>) {
  const closes = bars.map((b) => b.c);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const a14 = atr(bars, 14);
  const fires: Record<string, boolean[]> = {};
  for (const rule of RULE_NAMES) fires[rule] = new Array(bars.length).fill(false);

  for (let i = WARM; i < bars.length; i++) {
    const bar = bars[i];
    const c = bar.c;
    if (!(a14[i] > 0)) continue;
    const crowd = crowdApr(daily, bar.t);
    const shortsCrowded = crowd < 0;
    const longsCrowded = crowd > CROWD_LONG_APR;
    const high20 = extreme(bars, i - 20, i, "h");
    const low20 = extreme(bars, i - 20, i, "l");
    const priorVol = meanVolume(bars, i - 20, i);
    const down = e50[i] < e200[i];
    const breakout = c > high20;
    const volBreak = c < low20 && down && priorVol > 0 && bar.v > priorVol * 1.5;

    fires.always_long[i] = true;
    fires.breakout_long[i] = breakout;
    fires.squeeze_long[i] = breakout && shortsCrowded;
    fires.crowded_short_long[i] = shortsCrowded;
    fires.always_short[i] = true;
    fires.vol_break_short[i] = volBreak;
    fires.vol_break_crowded_longs[i] = volBreak && longsCrowded;
    fires.vol_break_crowded_shorts[i] = volBreak && shortsCrowded;
  }
  return { fires, a14 };
}

/** One position at a time, stopped at 2xATR or closed at the horizon, net of cost and of the funding actually paid. */
function simulate(
  bars: Bar[],
  daily: Map<number, number>,
  fires: boolean[],
  a14: number[],
  side: "long" | "short",
  horizon: number,
  from: number,
): Trade[] {
  const trades: Trade[] = [];
  const last = bars.length - 1;
  const long = side === "long";
  let openUntil = -1;
  for (let i = Math.max(from, WARM); i < last; i++) {
    if (i <= openUntil || !fires[i] || !(a14[i] > 0)) continue;
    const entry = bars[i].c;
    const stop = long ? entry - STOP_ATR * a14[i] : entry + STOP_ATR * a14[i];
    const end = Math.min(last, i + horizon);
    let exit = bars[end].c;
    let held = end - i;
    let stopped = false;
    for (let j = i + 1; j <= end; j++) {
      const hit = long ? bars[j].l <= stop : bars[j].h >= stop;
      if (hit) {
        exit = stop;
        held = j - i;
        stopped = true;
        break;
      }
    }
    // funding is paid by the longs when it is positive and received by them when negative; a short is the reverse
    let paid = 0;
    for (let k = 1; k <= held; k++) paid += daily.get(bars[i + k].t) || 0;
    const gross = long ? (exit - entry) / entry : (entry - exit) / entry;
    const net = gross - TAKER * 2 - (long ? paid : -paid);
    trades.push({ net, stopped, crowd: crowdApr(daily, bars[i].t) });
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

/** The funding regime a trade opened in, named for the table. */
function regimeOf(apr: number) {
  if (!Number.isFinite(apr)) return "no funding data";
  if (apr < -20) return "under -20% (shorts crowded)";
  if (apr < 0) return "-20% to 0% (shorts crowded)";
  if (apr < CROWD_LONG_APR) return "0% to +20%";
  return `over +${CROWD_LONG_APR}% (longs crowded)`;
}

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
  console.log(`short squeeze study: ${devCoins.length} development + ${confirmCoins.length} confirmation perps, ` +
    `${BAR_COUNT} daily bars, ${RULE_NAMES.length} rules at ${HORIZONS.join(" and ")} bars\n`);

  const buckets = new Map<string, Trade[]>();
  const add = (key: string, trades: Trade[]) => buckets.set(key, [...(buckets.get(key) || []), ...trades]);
  const regimes = new Map<string, Trade[]>();
  const groups: [string, any[]][] = [["dev", devCoins], ["confirm", confirmCoins]];
  let fundingCoins = 0;

  for (const [set, coins] of groups) {
    for (const coin of coins) {
      let bars: Bar[] = [];
      try {
        bars = await dailyBars(coin.symbol, BAR_COUNT);
      } catch (err) {
        console.log(`${coin.symbol}: candles failed — ${(err as Error).message}`);
        await pause(250);
        continue;
      }
      await pause(250);
      if (bars.length < WARM + 60) {
        console.log(`${coin.symbol}: ${bars.length} bars, too few`);
        continue;
      }
      let daily = new Map<number, number>();
      try {
        daily = await fundingDaily(coin.symbol, bars[0].t - (WINDOW + 1) * DAY_MS, Date.now());
      } catch (err) {
        console.log(`${coin.symbol}: funding failed — ${(err as Error).message}`);
      }
      if (daily.size > 0) fundingCoins++;
      const { fires, a14 } = signalsFor(bars, daily);
      const half = Math.floor(bars.length / 2);
      for (const rule of RULE_NAMES) {
        const side = RULES[rule].side;
        for (const h of HORIZONS) {
          const all = simulate(bars, daily, fires[rule], a14, side, h, WARM);
          add(`${set}|${rule}|${h}|all`, all);
          if (set === "dev") add(`dev|${rule}|${h}|held`, simulate(bars, daily, fires[rule], a14, side, h, half));
          if (h === BUCKET_HORIZON) {
            for (const t of all) {
              const key = `${rule}|${regimeOf(t.crowd)}`;
              regimes.set(key, [...(regimes.get(key) || []), t]);
            }
          }
        }
      }
      console.log(`${set.padEnd(8)} ${coin.symbol.padEnd(8)} ${bars.length} bars, ${daily.size} funding days`);
    }
  }

  const get = (set: string, rule: string, h: number, span = "all") => buckets.get(`${set}|${rule}|${h}|${span}`) || [];

  const lines: string[] = [];
  lines.push(`# Short squeeze study — Hyperliquid\n`);
  lines.push(`Read ${new Date().toISOString()} · development ${devCoins.length} perps (the set the earlier perp rules were chosen on) · ` +
    `confirmation ${confirmCoins.length} perps (never used to choose) · ${BAR_COUNT} daily bars · ${STOP_ATR}xATR stop · ` +
    `${fundingCoins} coins with funding history · cost ${(TAKER * 10000).toFixed(1)} bps a side plus the funding actually paid or received over each hold\n`);
  lines.push(`Crowding is the average daily funding over the 7 closed days before the signal, as an annual percent. ` +
    `Longs are crowded above +${CROWD_LONG_APR}%; shorts are crowded below 0%.\n`);

  const passers: string[] = [];
  for (const h of HORIZONS) {
    lines.push(`## ${h}-bar horizon\n`);
    lines.push(`| Rule | Side | Dev trades | Dev net a trade | Dev held-out net | Confirm trades | Confirm net a trade | Confirm win% | Confirm stopped% | Clears all four |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    for (const rule of RULE_NAMES) {
      const side = RULES[rule].side;
      const ctrl = CONTROL[side];
      const dev = stats(get("dev", rule, h));
      const held = stats(get("dev", rule, h, "held"));
      const conf = stats(get("confirm", rule, h));
      const devCtrl = stats(get("dev", ctrl, h));
      const confCtrl = stats(get("confirm", ctrl, h));
      if (rule === ctrl) {
        lines.push(`| ${rule} (control) | ${side} | ${dev.n} | ${pct(dev.mean)} | ${pct(held.mean)} | ${conf.n} | ${pct(conf.mean)} | ${conf.winRate.toFixed(0)}% | ${conf.stopRate.toFixed(0)}% | — |`);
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
      lines.push(`| ${rule} | ${side} | ${dev.n} | ${pct(dev.mean)} | ${pct(held.mean)} | ${conf.n} | ${pct(conf.mean)} | ` +
        `${conf.winRate.toFixed(0)}% | ${conf.stopRate.toFixed(0)}% | ${clears ? "yes" : "no"} |`);
    }
    lines.push(``);
  }

  lines.push(`## Funding at entry, ${BUCKET_HORIZON}-bar horizon, both sets\n`);
  lines.push(`Each trade bucketed by the 7-day funding it opened in. The stopped column is the squeeze column: the share of trades that ` +
    `ran through their 2xATR stop.\n`);
  lines.push(`| Rule | Funding regime at entry | Trades | Net a trade | Stopped% |`);
  lines.push(`| --- | --- | --- | --- | --- |`);
  const regimeOrder = ["under -20% (shorts crowded)", "-20% to 0% (shorts crowded)", "0% to +20%", `over +${CROWD_LONG_APR}% (longs crowded)`, "no funding data"];
  for (const rule of RULE_NAMES) {
    for (const label of regimeOrder) {
      const trades = regimes.get(`${rule}|${label}`) || [];
      if (!trades.length) continue;
      const s = stats(trades);
      lines.push(`| ${rule} | ${label} | ${s.n} | ${pct(s.mean)} | ${s.stopRate.toFixed(0)}% |`);
    }
  }
  lines.push(``);

  lines.push(`## The test\n`);
  lines.push(`A rule clears the bar only if it (1) beats its side's always-on control on development, (2) stays positive on ` +
    `development's held-out half, (3) beats the control on the confirmation coins, and (4) has at least ${MIN_CONFIRM_TRADES} ` +
    `confirmation trades and is positive there. The short side's control is always-short, the long side's always-long.\n`);
  lines.push(passers.length
    ? `**Verdict.** Clears all four: ${passers.join(", ")}.`
    : `**Verdict.** No squeeze or funding rule clears all four tests on both sets.`);
  lines.push(``);
  lines.push(`## What it does not say\n`);
  lines.push(`- Hyperliquid has no borrow market and no debt data on its public API, so the stock tests of short interest, days to cover and the borrow fee cannot be run here. Funding is the only crowding measure this study has.`);
  lines.push(`- Open interest is a snapshot on this API, with no history, so it is not used as a trend.`);
  lines.push(`- The 7-day window and the +${CROWD_LONG_APR}% and 0% thresholds were fixed before the run and not tuned. One parameter set is one test, and the confirmation coins are the guard against picking the lucky one.`);
  lines.push(`- A stop fills at its own price even when a day gaps through it, and nothing is net of slippage.`);
  lines.push(`- Trade counts per cell are small, and a regime bucket with a few dozen trades is a direction, not a figure.`);

  const text = lines.join("\n") + "\n";
  await Deno.writeTextFile(new URL("./SHORT_SQUEEZE_RESULTS.md", import.meta.url), text);
  console.log(`\nwritten vps/SHORT_SQUEEZE_RESULTS.md\n`);
  console.log(text);
}

await main();
