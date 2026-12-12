// The short study: what actually earns on Hyperliquid's tape, sold short.
//
// The perp book was built to short, and the mirror of the long rule loses money
// there (−0.43% a trade against a −1.71% always-short control). A breakdown is
// not the short-side twin of a breakout: a market that grinds up and falls
// grinds down and bounces, so this measures six short setups side by side on the
// same bars, the same 2xATR stop and the same 30-bar horizon, each against an
// always-short control and each on a held-out second half.
//
//   deno run --allow-net --allow-write --allow-read vps/perp_short_study.ts
//   ... --coins 12 --bars 800
//
// It writes vps/PERP_SHORT_RESULTS.md. Nothing here changes the desk: the rule
// that wins is the one the perp book is then built around.

const HOST = "https://api.hyperliquid.xyz";

const args = new Map();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), Deno.args[i + 1]);
}
const COIN_COUNT = Math.max(1, Math.min(30, Number(args.get("coins")) || 12));
const BAR_COUNT = Math.max(200, Math.min(2000, Number(args.get("bars")) || 800));

const TAKER = 0.00045;
const STOP_ATR = 2;
const HORIZON = 30;
const DAY_MS = 86400000;

// the setups measured, each a short entry:
//   mirror        a close under the 20-bar low with the 50-EMA under the 200
//   pullback      a bounce over the prior 5-bar high, still under the 50-EMA,
//                 in a downtrend — selling strength rather than weakness
//   overbought    RSI(14) over 60 in a downtrend
//   lower_high    a lower high (the last 10 bars under the 20 before them) then
//                 a close under the prior 5-bar low
//   vol_break     the mirror with volume over 1.5x its 20-bar average
//   atr_floor     the mirror on a coin moving more than 3% of ATR a day
//   always        every bar (the control)
const RULES = ["mirror", "pullback", "overbought", "lower_high", "vol_break", "atr_floor", "always"];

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

function ema(values: number[], len: number) {
  const k = 2 / (len + 1);
  const out: number[] = [];
  let prev = values[0] || 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] || 0 : values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

function atr(bars: any[], len = 14) {
  const out: number[] = [];
  let prev = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const tr = i === 0
      ? b.h - b.l
      : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
    prev = i === 0 ? tr : (prev * (len - 1) + tr) / len;
    out.push(prev);
  }
  return out;
}

function rsi(closes: number[], len = 14) {
  const out: number[] = [];
  let gain = 0;
  let loss = 0;
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) {
      out.push(50);
      continue;
    }
    const diff = closes[i] - closes[i - 1];
    const up = Math.max(0, diff);
    const down = Math.max(0, -diff);
    gain = i === 1 ? up : (gain * (len - 1) + up) / len;
    loss = i === 1 ? down : (loss * (len - 1) + down) / len;
    out.push(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
  }
  return out;
}

const window = (bars: any[], from: number, to: number, key: string) => {
  let best = key === "h" ? -Infinity : Infinity;
  for (let j = Math.max(0, from); j < to; j++) {
    const v = Number(bars[j][key]);
    if (key === "h" ? v > best : v < best) best = v;
  }
  return best;
};

/** One short setup on one coin: one position at a time, stopped or timed out. */
function simulate(bars: any[], rule: string, fundingApr: number) {
  const closes = bars.map((b) => b.c);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const a14 = atr(bars, 14);
  const r14 = rsi(closes, 14);
  const trades: any[] = [];
  let openUntil = -1;

  for (let i = 25; i < bars.length - 1; i++) {
    if (i <= openUntil) continue;
    const bar = bars[i];
    const c = bar.c;
    const down = e50[i] < e200[i];
    const low20 = window(bars, i - 20, i, "l");
    const low5 = window(bars, i - 5, i, "l");
    const high5 = window(bars, i - 5, i, "h");
    const high10 = window(bars, i - 10, i, "h");
    const high20 = window(bars, i - 20, i - 10, "h");
    const volAvg = (() => {
      let sum = 0;
      for (let j = Math.max(0, i - 20); j < i; j++) sum += Number(bars[j].v) || 0;
      return (i - Math.max(0, i - 20)) > 0 ? sum / (i - Math.max(0, i - 20)) : 0;
    })();
    const atrPct = c > 0 ? (a14[i] / c) * 100 : 0;

    let fires = false;
    if (rule === "always") fires = true;
    else if (rule === "mirror") fires = c < low20 && down;
    else if (rule === "pullback") fires = down && c > high5 && c < e50[i];
    else if (rule === "overbought") fires = down && r14[i] > 60;
    else if (rule === "lower_high") fires = down && high10 < high20 && c < low5;
    else if (rule === "vol_break") fires = c < low20 && down && volAvg > 0 && Number(bar.v) > volAvg * 1.5;
    else if (rule === "atr_floor") fires = c < low20 && down && atrPct >= 3;
    if (!fires || !(a14[i] > 0)) continue;

    const entry = c;
    const stop = entry + STOP_ATR * a14[i];
    let exit = bars[Math.min(bars.length - 1, i + HORIZON)].c;
    let held = Math.min(HORIZON, bars.length - 1 - i);
    for (let j = i + 1; j <= Math.min(bars.length - 1, i + HORIZON); j++) {
      if (bars[j].h >= stop) {
        exit = stop;
        held = j - i;
        break;
      }
    }
    const gross = (entry - exit) / entry;
    const carry = (fundingApr / 100) * (held / 365) * -1; // a short is paid a positive rate
    const net = gross - TAKER * 2 - carry;
    trades.push({
      gross,
      net,
      carry,
      r: (entry - exit) / Math.abs(stop - entry),
      held,
    });
    openUntil = i + held;
  }
  return trades;
}

function stats(trades: any[]) {
  if (!trades.length) return { n: 0, winRate: 0, meanNet: 0, meanR: 0, total: 0, maxDD: 0, meanDays: 0 };
  let wins = 0;
  let sumNet = 0;
  let sumR = 0;
  let sumDays = 0;
  let equity = 0;
  let peak = 0;
  let maxDD = 0;
  for (const t of trades) {
    if (t.net > 0) wins++;
    sumNet += t.net;
    sumR += t.r;
    sumDays += t.held;
    equity += t.net;
    peak = Math.max(peak, equity);
    maxDD = Math.min(maxDD, equity - peak);
  }
  return {
    n: trades.length,
    winRate: (wins / trades.length) * 100,
    meanNet: (sumNet / trades.length) * 100,
    meanR: sumR / trades.length,
    total: sumNet * 100,
    maxDD: maxDD * 100,
    meanDays: sumDays / trades.length,
  };
}

const pct = (v: number, d = 2) => `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;

async function dailyBars(coin: string, bars: number) {
  const endTime = Date.now();
  const startTime = endTime - bars * 1.5 * DAY_MS;
  const rows = await info({ type: "candleSnapshot", req: { coin, interval: "1d", startTime, endTime } });
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r: any) => ({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) }))
    .filter((b: any) => Number.isFinite(b.t) && b.c > 0)
    .sort((a: any, b: any) => a.t - b.t)
    .slice(-bars);
}

async function main() {
  console.log(`short study: ${COIN_COUNT} largest perps, ${BAR_COUNT} daily bars, ${RULES.length} setups\n`);

  const [meta, ctxs] = await info({ type: "metaAndAssetCtxs" });
  const universe = (meta && meta.universe) || [];
  const coins = universe
    .map((c: any, i: number) => {
      const ctx = (ctxs && ctxs[i]) || {};
      return {
        symbol: String(c.name || ""),
        delisted: c.isDelisted === true,
        mark: Number(ctx.markPx) || 0,
        funding: Number(ctx.funding) || 0,
        oi: (Number(ctx.openInterest) || 0) * (Number(ctx.markPx) || 0),
      };
    })
    .filter((c: any) => c.symbol && !c.delisted && c.mark > 0 && c.oi > 0)
    .sort((a: any, b: any) => b.oi - a.oi)
    .slice(0, COIN_COUNT);

  const totals: Record<string, any[]> = {};
  const oos: Record<string, any[]> = {};
  for (const rule of RULES) {
    totals[rule] = [];
    oos[rule] = [];
  }

  for (const coin of coins) {
    let bars: any[] = [];
    try {
      bars = await dailyBars(coin.symbol, BAR_COUNT);
    } catch (err) {
      console.log(`${coin.symbol}: candles failed — ${err.message}`);
      continue;
    }
    if (bars.length < 220) {
      console.log(`${coin.symbol}: ${bars.length} bars, too few`);
      continue;
    }
    const fundingApr = coin.funding * 24 * 365 * 100;
    const half = Math.floor(bars.length / 2);
    const line: string[] = [];
    for (const rule of RULES) {
      const all = simulate(bars, rule, fundingApr);
      const held = simulate(bars.slice(half), rule, fundingApr);
      totals[rule].push(...all);
      oos[rule].push(...held);
      line.push(`${rule} ${pct(stats(all).meanNet)}`);
    }
    console.log(`${coin.symbol.padEnd(7)} ${line.join(" | ")}`);
  }

  const rows = RULES.map((rule) => ({ rule, all: stats(totals[rule]), held: stats(oos[rule]) }));
  const control = rows.find((r) => r.rule === "always");

  const lines: string[] = [];
  lines.push(`# Perp short study — Hyperliquid\n`);
  lines.push(`Read ${new Date().toISOString()} · ${coins.length} coins · ${BAR_COUNT} daily bars · ` +
    `a ${STOP_ATR}xATR stop and a ${HORIZON}-bar horizon on every setup · ` +
    `cost ${(TAKER * 10000).toFixed(1)} bps a side plus the venue's funding\n`);
  lines.push(`| Setup | Trades | Win% | Net a trade | Mean R | Held-out net | Held-out trades | Cumulative | Worst drawdown |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
  for (const row of rows) {
    lines.push(
      `| ${row.rule === "always" ? "always short (control)" : row.rule} | ${row.all.n} | ${row.all.winRate.toFixed(0)}% | ` +
        `${pct(row.all.meanNet)} | ${row.all.meanR.toFixed(2)}R | ${pct(row.held.meanNet)} | ${row.held.n} | ` +
        `${pct(row.all.total, 1)} | ${pct(row.all.maxDD, 1)} |`,
    );
  }
  lines.push(``);

  const earners = rows.filter(
    (r) => r.rule !== "always" && r.all.meanNet > control.all.meanNet && r.held.meanNet > 0 && r.held.n >= 10,
  );
  const best = [...earners].sort((a, b) => b.held.meanNet - a.held.meanNet)[0] || null;
  if (best) {
    lines.push(
      `**Verdict.** \`${best.rule}\` is the short setup to build: ${pct(best.all.meanNet)} a trade over ${best.all.n} ` +
        `against the always-short control's ${pct(control.all.meanNet)}, and ${pct(best.held.meanNet)} on the held-out ` +
        `half over ${best.held.n} trades.`,
    );
  } else {
    lines.push(`**Verdict.** No short setup beats the always-short control and stays positive on the held-out half.`);
  }
  lines.push(``);
  lines.push(`Funding is today's rate carried as a constant, and nothing here is net of slippage: a daily-ATR stop is wide, and a market order pays the spread. The setup that wins still needs a testnet order round trip before it is live.`);

  const text = lines.join("\n") + "\n";
  await Deno.writeTextFile(new URL("./PERP_SHORT_RESULTS.md", import.meta.url), text);
  console.log(`\nwritten vps/PERP_SHORT_RESULTS.md\n`);
  console.log(text);
}

await main();
