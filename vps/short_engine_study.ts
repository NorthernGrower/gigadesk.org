// The short engine study: do the desk's existing algorithms, or rules taken
// straight from them, find short setups on Hyperliquid's tape?
//
// Every rule below is fixed before the run, and none is tuned on its results.
// The coins are split in two. The 12 largest perps by open interest are the set
// the perp short rule was chosen on, so their figures are development, not
// proof. The next 18 were never used to choose anything: they are the
// confirmation, and a rule has to win there too.
//
// Each rule is measured with the same 2xATR stop at a 10-bar and a 30-bar
// horizon (30 is V3's own), net of 4.5 bps a side and the venue's funding carried
// as today's rate, against the always-short control. Indicators are computed on
// the whole history, so the held-out half is traded on warm averages rather than
// on a series that starts again at its midpoint.
//
//   deno run --allow-net --allow-write --allow-read vps/short_engine_study.ts
//   ... --bars 800
//
// It writes vps/SHORT_ENGINE_RESULTS.md. Nothing here changes the desk.

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Trade = { net: number; t: number };

const HOST = "https://api.hyperliquid.xyz";
const DAY_MS = 86400000;
const TAKER = 0.00045;
const STOP_ATR = 2;
const HORIZONS = [10, 30];
const WARM = 200;
const DEV_COUNT = 12;
const CONFIRM_COUNT = 18;
const MIN_CONFIRM_TRADES = 20;

const args = new Map<string, string>();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), String(Deno.args[i + 1] ?? ""));
}
const BAR_COUNT = Math.max(400, Math.min(2000, Number(args.get("bars")) || 800));

// the rules, each with the algorithm it comes from
const RULES: Record<string, string> = {
  always: "every bar (the control)",
  vol_break: "the perp short rule: close under the 20-bar low, 50-EMA under the 200, volume over 1.5x (perp.ts)",
  v3_keltner_down: "V3's Keltner thrust mirrored: a close 2xATR under the 20-EMA on above-average volume",
  v3_breakdown_55: "V3's 55-bar breakout mirrored: a close under the prior 55-bar low",
  v3_breakdown_20: "V3's loose-profile 20-bar breakout mirrored: a close under the prior 20-bar low",
  v2_structure: "V2's short checks as a filter: ADX 15+, -DI over +DI, price no more than 5% under its 20-EMA",
  btc_regime_vol_break: "the perp short rule, only while BTC closes under its 200-day average (V3's regime gate, mirrored)",
  v2_vol_break: "the perp short rule, only where V2's short checks also hold",
};
const RULE_NAMES = Object.keys(RULES);

async function info(body: any) {
  const res = await fetch(`${HOST}/info`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`${body.type} answered ${res.status}`);
  return await res.json();
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

// ---------------------------------------------------------------- indicators

/** EMA seeded with the average of its first `len` closes. */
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

/** The mean volume over bars [from, to). */
function meanVolume(bars: Bar[], from: number, to: number) {
  let sum = 0;
  for (let j = from; j < to; j++) sum += bars[j].v;
  return sum / (to - from);
}

/** Whether BTC closed under its 200-day average, keyed by each day's open time. */
function btcUnderSma(btc: Bar[]) {
  const out = new Map<number, boolean>();
  for (let i = WARM - 1; i < btc.length; i++) {
    let sum = 0;
    for (let j = i - WARM + 1; j <= i; j++) sum += btc[j].c;
    out.set(btc[i].t, btc[i].c < sum / WARM);
  }
  return out;
}

// ---------------------------------------------------------------- rules

/** Every rule's entry on every bar. Each reads only the bars up to its own bar. */
function signalsFor(bars: Bar[], btcUnder: Map<number, boolean>) {
  const closes = bars.map((b) => b.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const a14 = atr(bars, 14);
  const dir = directional(bars, 14);
  const fires: Record<string, boolean[]> = {};
  for (const rule of RULE_NAMES) fires[rule] = new Array(bars.length).fill(false);

  for (let i = WARM; i < bars.length; i++) {
    const bar = bars[i];
    const c = bar.c;
    if (!(a14[i] > 0)) continue;
    const down = e50[i] < e200[i];
    const low20 = extreme(bars, i - 20, i, "l");
    const low55 = extreme(bars, i - 55, i, "l");
    const priorVol = meanVolume(bars, i - 20, i);
    // V3's own volume average includes the bar it tests
    const avgVolIncl = meanVolume(bars, i - 19, i + 1);
    const v2 = dir.adx[i] >= 15 && dir.minus[i] > dir.plus[i] && c >= 0.95 * e20[i];

    fires.always[i] = true;
    fires.vol_break[i] = down && c < low20 && priorVol > 0 && bar.v > priorVol * 1.5;
    fires.v3_keltner_down[i] = c < e20[i] - 2 * a14[i] && bar.v > avgVolIncl;
    fires.v3_breakdown_55[i] = c < low55;
    fires.v3_breakdown_20[i] = c < low20;
    fires.v2_structure[i] = v2;
    fires.btc_regime_vol_break[i] = fires.vol_break[i] && btcUnder.get(bar.t) === true;
    fires.v2_vol_break[i] = fires.vol_break[i] && v2;
  }
  return { fires, a14 };
}

/** One position at a time, stopped at 2xATR or closed at the horizon, net of cost. */
function simulate(bars: Bar[], fires: boolean[], a14: number[], horizon: number, fundingApr: number, from: number): Trade[] {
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
    for (let j = i + 1; j <= end; j++) {
      if (bars[j].h >= stop) {
        exit = stop;
        held = j - i;
        break;
      }
    }
    const gross = (entry - exit) / entry;
    // a short is paid a positive rate, so its carry is negative when funding is positive
    const carry = -((fundingApr / 100) * (held / 365));
    trades.push({ net: gross - TAKER * 2 - carry, t: bars[i].t });
    openUntil = i + held;
  }
  return trades;
}

function stats(trades: Trade[]) {
  const n = trades.length;
  const wins = trades.filter((t) => t.net > 0).length;
  const mean = n ? trades.reduce((s, t) => s + t.net, 0) / n : 0;
  return { n, winRate: n ? (wins / n) * 100 : 0, mean: mean * 100 };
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
        funding: Number(ctx.funding) || 0,
        oi: (Number(ctx.openInterest) || 0) * mark,
      };
    })
    .filter((c: any) => c.symbol && !c.delisted && c.mark > 0 && c.oi > 0)
    .sort((a: any, b: any) => b.oi - a.oi);
  const devCoins = ranked.slice(0, DEV_COUNT);
  const confirmCoins = ranked.slice(DEV_COUNT, DEV_COUNT + CONFIRM_COUNT);
  console.log(`short engine study: ${devCoins.length} development + ${confirmCoins.length} confirmation perps, ` +
    `${BAR_COUNT} daily bars, ${RULE_NAMES.length} rules at ${HORIZONS.join(" and ")} bars\n`);

  const btc = await dailyBars("BTC", BAR_COUNT);
  await pause(250);
  const btcUnder = btcUnderSma(btc);

  const buckets = new Map<string, Trade[]>();
  const add = (key: string, trades: Trade[]) => buckets.set(key, [...(buckets.get(key) || []), ...trades]);
  const groups: [string, any[]][] = [["dev", devCoins], ["confirm", confirmCoins]];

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
      const { fires, a14 } = signalsFor(bars, btcUnder);
      const half = Math.floor(bars.length / 2);
      const fundingApr = coin.funding * 24 * 365 * 100;
      for (const rule of RULE_NAMES) {
        for (const h of HORIZONS) {
          add(`${set}|${rule}|${h}|all`, simulate(bars, fires[rule], a14, h, fundingApr, WARM));
          if (set === "dev") add(`dev|${rule}|${h}|held`, simulate(bars, fires[rule], a14, h, fundingApr, half));
        }
      }
      console.log(`${set.padEnd(8)} ${coin.symbol.padEnd(8)} ${bars.length} bars`);
    }
  }

  const get = (set: string, rule: string, h: number, span = "all") => buckets.get(`${set}|${rule}|${h}|${span}`) || [];

  const lines: string[] = [];
  lines.push(`# Short engine study — Hyperliquid\n`);
  lines.push(`Read ${new Date().toISOString()} · development ${devCoins.length} perps (the set the perp short rule was ` +
    `chosen on) · confirmation ${confirmCoins.length} perps (never used to choose) · ${BAR_COUNT} daily bars · ` +
    `${STOP_ATR}xATR stop · cost ${(TAKER * 10000).toFixed(1)} bps a side plus today's funding carried\n`);
  lines.push(`| Rule | Horizon | Dev trades | Dev net a trade | Dev held-out net | Confirm trades | Confirm net a trade | Confirm win% | Clears all four |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`);

  const passers: string[] = [];
  for (const h of HORIZONS) {
    const ctrlDev = stats(get("dev", "always", h));
    const ctrlConf = stats(get("confirm", "always", h));
    lines.push(`| always short (control) | ${h} | ${ctrlDev.n} | ${pct(ctrlDev.mean)} | ${pct(stats(get("dev", "always", h, "held")).mean)} | ` +
      `${ctrlConf.n} | ${pct(ctrlConf.mean)} | ${ctrlConf.winRate.toFixed(0)}% | — |`);
    for (const rule of RULE_NAMES) {
      if (rule === "always") continue;
      const dev = stats(get("dev", rule, h));
      const held = stats(get("dev", rule, h, "held"));
      const conf = stats(get("confirm", rule, h));
      const tests = [
        dev.n > 0 && dev.mean > ctrlDev.mean, // 1: beats the control on development
        held.n > 0 && held.mean > 0, // 2: positive on development's held-out half
        conf.n > 0 && conf.mean > ctrlConf.mean, // 3: beats the control on confirmation
        conf.n >= MIN_CONFIRM_TRADES && conf.mean > 0, // 4: enough trades there, and positive
      ];
      const clears = tests.every(Boolean);
      if (clears) passers.push(`\`${rule}\` at ${h} bars`);
      lines.push(`| ${rule} | ${h} | ${dev.n} | ${pct(dev.mean)} | ${pct(held.mean)} | ${conf.n} | ${pct(conf.mean)} | ` +
        `${conf.winRate.toFixed(0)}% | ${clears ? "yes" : "no"} |`);
    }
  }
  lines.push(``);
  lines.push(`## The rules and where they come from\n`);
  for (const rule of RULE_NAMES) lines.push(`- \`${rule}\` — ${RULES[rule]}`);
  lines.push(``);
  lines.push(`## The test\n`);
  lines.push(`A rule clears the bar only if it (1) beats the always-short control on development, (2) stays positive on ` +
    `development's held-out half, (3) beats the control on the confirmation coins, and (4) has at least ${MIN_CONFIRM_TRADES} ` +
    `confirmation trades and is positive there. Development's held-out half is not clean: the perp short rule was chosen ` +
    `on it, so the confirmation column carries the weight.\n`);
  lines.push(passers.length
    ? `**Verdict.** Clears all four: ${passers.join(", ")}.`
    : `**Verdict.** No existing algorithm's short rule clears all four tests on both sets.`);
  lines.push(``);
  lines.push(`## What it does not say\n`);
  lines.push(`- Funding is today's rate carried as a constant, not each coin's history.`);
  lines.push(`- A stop is filled at its own price even when a day gaps through it, and nothing is net of slippage.`);
  lines.push(`- V2's confluence count and higher-timeframe check need the scanner's own inputs, so V2 is tested on its ` +
    `structure checks only.`);
  lines.push(`- The confirmation set is 18 coins: a small sample, and a rule that clears it is a candidate, not a proof.`);

  const text = lines.join("\n") + "\n";
  await Deno.writeTextFile(new URL("./SHORT_ENGINE_RESULTS.md", import.meta.url), text);
  console.log(`\nwritten vps/SHORT_ENGINE_RESULTS.md\n`);
  console.log(text);
}

await main();
