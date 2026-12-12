// The perp study: does the desk's own entry idea survive on Hyperliquid's tape?
//
// The perp book is not shipped because the venue exists: it is shipped only if
// the rules this desk already trades earn there, net of Hyperliquid's taker fee
// and of the funding a position pays to hold. This measures exactly that, using
// the venue's own daily bars and its own funding rate, with no keys and no
// orders.
//
//   deno run --allow-net --allow-write --allow-read vps/perp_study.ts
//   ... --coins 12 --bars 400        (the universe's largest by open interest)
//
// What it measures, per coin, on Hyperliquid's daily bars:
//   * the V3 read the desk trades — a close above the 20-bar high with the
//     50-EMA over the 200-EMA — entered at that close, stopped at 2xATR and
//     held to a 30-bar horizon, one position at a time;
//   * the same rule short, from a close under the 20-bar low with the trend down
//     (a perp book may short, unlike the live Bitcoin spot book);
//   * a control that enters every bar with the same stop and horizon, so the
//     market's own drift is separated from the rule's edge;
//   * the cost of the trade: Hyperliquid's taker fee on both sides, and the
//     venue's own current funding rate carried for the trade's own holding time.
//
// It writes vps/PERP_RESULTS.md and prints a verdict. Nothing here is a live
// change: the rules only reach the desk if this reading is positive.

const HOST = "https://api.hyperliquid.xyz";

const args = new Map();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), Deno.args[i + 1]);
}
const COIN_COUNT = Math.max(1, Math.min(30, Number(args.get("coins")) || 12));
const BAR_COUNT = Math.max(200, Math.min(2000, Number(args.get("bars")) || 400));

// Hyperliquid's taker fee, per side, as a fraction of the notional. A position
// that opens and closes at market pays it twice.
const TAKER = 0.00045;
// the exit the desk's own plan uses
const STOP_ATR = 2;
const HORIZON = 30;
const BREAKOUT = 20;

const DAY_MS = 86400000;

async function info(body: any) {
  const res = await fetch(`${HOST}/info`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`${body.type} answered ${res.status}: ${(await res.text()).slice(0, 140)}`);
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

/** The highest close of the window before bar i (or the lowest). */
function priorExtreme(closes: number[], i: number, len: number) {
  let high = -Infinity;
  let low = Infinity;
  for (let j = Math.max(0, i - len); j < i; j++) {
    if (closes[j] > high) high = closes[j];
    if (closes[j] < low) low = closes[j];
  }
  return { high, low };
}

/**
 * One side of the rule on one coin. One position at a time: a bar while a
 * position is open is skipped, so overlapping entries never flatter the result.
 * A stop is hit when the bar's own low (long) or high (short) reaches it; a
 * horizon exit is that bar's close.
 */
function simulate(bars: any[], side: "long" | "short", opts: any = {}) {
  const always = opts.always === true;
  const fundingApr = Number(opts.fundingApr) || 0;
  const closes = bars.map((b) => b.c);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const a14 = atr(bars, 14);
  const trades: any[] = [];
  let openUntil = -1;

  for (let i = BREAKOUT + 1; i < bars.length - 1; i++) {
    if (i <= openUntil) continue;
    const bar = bars[i];
    const range = priorExtreme(closes, i, BREAKOUT);
    const long = side === "long";
    const trendUp = e50[i] > e200[i];
    const trendDown = e50[i] < e200[i];
    const fires = always
      ? true
      : long
        ? bar.c > range.high && trendUp
        : bar.c < range.low && trendDown;
    if (!fires) continue;
    if (!(a14[i] > 0)) continue;

    const entry = bar.c;
    const stop = long ? entry - STOP_ATR * a14[i] : entry + STOP_ATR * a14[i];
    let exit = bars[Math.min(bars.length - 1, i + HORIZON)].c;
    let barsHeld = Math.min(HORIZON, bars.length - 1 - i);
    let stopped = false;
    for (let j = i + 1; j <= Math.min(bars.length - 1, i + HORIZON); j++) {
      const hit = long ? bars[j].l <= stop : bars[j].h >= stop;
      if (hit) {
        exit = stop;
        barsHeld = j - i;
        stopped = true;
        break;
      }
    }
    const gross = long ? (exit - entry) / entry : (entry - exit) / entry;
    const fees = TAKER * 2;
    // the venue's own rate, carried for the days the position was held: a long
    // pays a positive rate, and is paid a negative one
    const carry = (fundingApr / 100) * (barsHeld / 365) * (long ? 1 : -1);
    const net = gross - fees - carry;
    trades.push({
      at: bar.t,
      entry,
      exit,
      stop,
      stopped,
      barsHeld,
      gross,
      fees,
      carry,
      net,
      // the R multiple, so a tighter stop and a wider one are comparable
      r: (long ? (exit - entry) : (entry - exit)) / Math.abs(entry - stop),
    });
    openUntil = i + barsHeld;
  }
  return trades;
}

function stats(trades: any[]) {
  if (!trades.length) return { n: 0, winRate: 0, meanNet: 0, meanR: 0, meanGross: 0, meanCarry: 0, meanDays: 0, total: 0, maxDD: 0 };
  let wins = 0;
  let sumNet = 0;
  let sumGross = 0;
  let sumCarry = 0;
  let sumR = 0;
  let sumDays = 0;
  let equity = 0;
  let peak = 0;
  let maxDD = 0;
  for (const t of trades) {
    if (t.net > 0) wins++;
    sumNet += t.net;
    sumGross += t.gross;
    sumCarry += t.carry;
    sumR += t.r;
    sumDays += t.barsHeld;
    equity += t.net;
    peak = Math.max(peak, equity);
    maxDD = Math.min(maxDD, equity - peak);
  }
  return {
    n: trades.length,
    winRate: (wins / trades.length) * 100,
    meanNet: (sumNet / trades.length) * 100,
    meanGross: (sumGross / trades.length) * 100,
    meanCarry: (sumCarry / trades.length) * 100,
    meanR: sumR / trades.length,
    meanDays: sumDays / trades.length,
    total: sumNet * 100,
    maxDD: maxDD * 100,
  };
}

const pct = (value: number, digits = 2) => `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;

async function dailyBars(coin: string, bars: number) {
  const endTime = Date.now();
  // a little slack: a daily series asked for exactly `bars` days sometimes
  // answers one bar short, and the window costs nothing extra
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
  console.log(`perp study: the ${COIN_COUNT} largest perps by open interest, ${BAR_COUNT} daily bars\n`);

  const [meta, ctxs] = await info({ type: "metaAndAssetCtxs" });
  const universe = (meta && meta.universe) || [];
  const rows = universe
    .map((coin: any, i: number) => {
      const ctx = (ctxs && ctxs[i]) || {};
      return {
        symbol: String(coin.name || ""),
        delisted: coin.isDelisted === true,
        mark: Number(ctx.markPx) || 0,
        funding: Number(ctx.funding) || 0,
        oi: (Number(ctx.openInterest) || 0) * (Number(ctx.markPx) || 0),
      };
    })
    .filter((row: any) => row.symbol && !row.delisted && row.mark > 0 && row.oi > 0)
    .sort((a: any, b: any) => b.oi - a.oi)
    .slice(0, COIN_COUNT);

  console.log(`${universe.length} perps listed, ${rows.length} studied\n`);

  const lines: string[] = [];
  const totals = { long: [] as any[], short: [] as any[], controlLong: [] as any[], controlShort: [] as any[], oosLong: [] as any[] };
  const perCoin: any[] = [];

  for (const row of rows) {
    let bars: any[] = [];
    try {
      bars = await dailyBars(row.symbol, BAR_COUNT);
    } catch (err) {
      console.log(`${row.symbol}: candles failed — ${err.message}`);
      continue;
    }
    if (bars.length < 220) {
      console.log(`${row.symbol}: ${bars.length} bars, too few to read`);
      continue;
    }
    const fundingApr = row.funding * 24 * 365 * 100;
    const long = simulate(bars, "long", { fundingApr });
    const short = simulate(bars, "short", { fundingApr });
    const controlLong = simulate(bars, "long", { fundingApr, always: true });
    const controlShort = simulate(bars, "short", { fundingApr, always: true });
    // the held-out half: the same rule on the second half of each coin's own
    // history, which is the only reading that says whether the edge survives
    const half = Math.floor(bars.length / 2);
    const oosBars = bars.slice(half);
    const oosLongTrades = simulate(oosBars, "long", { fundingApr });
    const outLong = stats(oosLongTrades);
    const outShort = stats(simulate(oosBars, "short", { fundingApr }));
    const sl = stats(long);
    const ss = stats(short);
    const cl = stats(controlLong);
    const cs = stats(controlShort);
    totals.long.push(...long);
    totals.short.push(...short);
    totals.controlLong.push(...controlLong);
    totals.controlShort.push(...controlShort);
    totals.oosLong.push(...oosLongTrades);

    perCoin.push({ symbol: row.symbol, fundingApr, long: sl, short: ss, controlLong: cl, controlShort: cs, outLong, outShort });
    console.log(
      `${row.symbol.padEnd(7)} funding ${pct(fundingApr, 1).padStart(8)}/yr | ` +
        `long ${String(sl.n).padStart(3)} trades ${pct(sl.meanNet).padStart(7)} net (${pct(sl.meanGross)} gross) | ` +
        `short ${String(ss.n).padStart(3)} trades ${pct(ss.meanNet).padStart(7)} net | ` +
        `hold-every-bar ${pct(cl.meanNet).padStart(7)} / ${pct(cs.meanNet).padStart(7)}`,
    );
  }

  const aggLong = stats(totals.long);
  const aggShort = stats(totals.short);
  const aggControlLong = stats(totals.controlLong);
  const aggControlShort = stats(totals.controlShort);
  // the held-out half, over every coin: the reading that decides the book
  const aggOosLong = stats(totals.oosLong);

  lines.push(`# Perp study — Hyperliquid\n`);
  lines.push(`Read ${new Date().toISOString()} · ${rows.length} coins · ${BAR_COUNT} daily bars · ` +
    `rule: a ${BREAKOUT}-bar breakout with the 50-EMA over the 200-EMA, a ${STOP_ATR}xATR stop, a ${HORIZON}-bar horizon · ` +
    `cost: ${(TAKER * 10000).toFixed(1)} bps a side, plus the venue's own funding carried for the holding time\n`);
  lines.push(`| Coin | Funding a year | Long trades | Long win% | Long net | Long gross | Short trades | Short win% | Short net | Both every bar |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
  for (const row of perCoin) {
    lines.push(
      `| ${row.symbol} | ${pct(row.fundingApr, 1)} | ${row.long.n} | ${row.long.winRate.toFixed(0)}% | ` +
        `${pct(row.long.meanNet)} | ${pct(row.long.meanGross)} | ${row.short.n} | ${row.short.winRate.toFixed(0)}% | ` +
        `${pct(row.short.meanNet)} | ${pct(row.controlLong.meanNet)} / ${pct(row.controlShort.meanNet)} |`,
    );
  }
  const verdict = [
    ``,
    `## Every coin together`,
    ``,
    `| Cell | Trades | Win% | Net a trade | Gross a trade | Funding a trade | Mean R | Mean days | Cumulative | Worst drawdown |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
    ...[
      ["**Long, the rule**", aggLong],
      ["Short, the rule", aggShort],
      ["Long, every bar (control)", aggControlLong],
      ["Short, every bar (control)", aggControlShort],
      ["**Long, held-out second half**", aggOosLong],
    ].map(([label, s]: any) =>
      `| ${label} | ${s.n} | ${s.winRate.toFixed(0)}% | ${pct(s.meanNet)} | ${pct(s.meanGross)} | ` +
      `${pct(-s.meanCarry)} | ${s.meanR.toFixed(2)}R | ${s.meanDays.toFixed(0)} | ${pct(s.total, 1)} | ${pct(s.maxDD, 1)} |`),
    ``,
  ];
  lines.push(...verdict);

  const edgeLong = aggLong.meanNet > aggControlLong.meanNet && aggLong.meanNet > 0;
  const edgeShort = aggShort.meanNet > aggControlShort.meanNet && aggShort.meanNet > 0;
  lines.push(`**Verdict.** The long rule ${edgeLong ? "beats" : "does not beat"} entering every bar, ` +
    `net of the venue's fee and funding (${pct(aggLong.meanNet)} against ${pct(aggControlLong.meanNet)} a trade). ` +
    `The short rule ${edgeShort ? "beats" : "does not beat"} its control ` +
    `(${pct(aggShort.meanNet)} against ${pct(aggControlShort.meanNet)}).`);
  if (!edgeLong && !edgeShort) {
    lines.push(``, `Neither cell earns its cost, so the perp book stays unbuilt: the desk's spot edge does not carry over to Hyperliquid's perpetuals.`);
  } else {
    lines.push(``, `A cell earns its cost here, which is what the perp book needs before it is built — but one reading is not a decision: the same cell must also hold out of sample and on a testnet order round trip.`);
  }
  lines.push(``, `Funding is the venue's rate read today, carried as a constant over each trade's holding time. It is a sensitivity, not a backtest of past funding: a coin whose rate was different then paid a different carry.`);

  const text = lines.join("\n") + "\n";
  await Deno.writeTextFile(new URL("./PERP_RESULTS.md", import.meta.url), text);
  console.log(`\nwritten vps/PERP_RESULTS.md\n`);
  console.log(text);
}

await main();
