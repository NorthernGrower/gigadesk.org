// vps/champion_backtest.ts — the CHAMPION engine as a real portfolio, not a
// per-trade average: $10,000, 4% risk a trade, 8 slots, one position per symbol,
// 68 bps round trip, next-open fill, exits on the daily close.
//
//   deno run --allow-read --allow-write --allow-net vps/champion_backtest.ts
//   deno run ... vps/champion_backtest.ts --days 1500 --lock   (profit lock on)
//
// Price data: Binance daily klines, the same feed the research harness caches
// (research/scripts/binance_vision.py). Fetched once into vps/output/cache and
// read from there after that, so a rerun costs nothing and reads no network.
//
// The champion is the tape layer of the scored engine (shared/entryRules.ts):
// every entry is analyzeCoin's setup passed through the live gate with
// champion_engine on. Three runs answer "what does the champion do with $10k":
//
//   champion on,  tape gate "any"            — what the desk ships today
//   champion on,  tape gate "risk_off_only"  — the champion's original rule
//   champion off                             — the same engine without the layer
//
// Every run uses the desk's own exit: shared/risk.ts singleExit — the trade's
// stop, the 20% per-trade loss cap and 15 bars of its own timeframe — with the
// profit lock optional (off by default, exactly as the book ships).

import { analyzeCoin } from "../base44/shared/strategy.ts";
import { entryRulesFor, gateReason } from "../base44/shared/entryRules.ts";
import { singleExit, barMsFor } from "../base44/shared/risk.ts";

const CACHE = new URL("./output/cache/", import.meta.url);
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT", "DOGEUSDT", "AVAXUSDT", "LINKUSDT", "DOTUSDT", "BNBUSDT"];
const arg = (name: string, fb: string) => {
  const i = Deno.args.indexOf(name);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fb;
};
// The timeframe the champion is replayed on. Its gates were measured on 1h
// candles, which is also what the desk trades; daily is here because a daily
// bar is the same setup read once a day, and it is worth seeing how little of
// it survives that. 8000 1h bars is about eleven months.
const TF = arg("--tf", "1h");
const BARS = Math.max(200, Math.min(20000, Number(arg("--bars", TF === "1d" ? "1100" : "8000")) || 8000));
// Signals are read every STEP bars: a 6-bar step on 1h data is one look every
// six hours, which is what the earlier scored replay used to stay tractable.
const STEP = Math.max(1, Math.min(24, Number(arg("--step", TF === "1d" ? "1" : "6")) || 1));
const LOCK = Deno.args.includes("--lock");
const COST = 0.0068;          // 68 bps round trip, the cost model every study uses
const START = 10_000;         // the portfolio the owner asked for
const RISK_PCT = 4;           // risk per trade, the desk's default
const MAX_OPEN = 8;           // slots, the desk's default
const MAX_POSITION_PCT = 10;  // no one position over this share of equity
const MAX_LOSS_PCT = 20;      // the per-trade loss cap
const HORIZON = 15;           // bars of the trade's own timeframe
const BAR_MS = barMsFor(TF);
// the bar count that makes one day on this timeframe — the row's own 24h change
const BARS_PER_DAY = TF === "1d" ? 1 : TF === "4h" ? 6 : 1;
// the champion gate reads bitcoin's 24h move, which is TAPE_BARS bars here
const TAPE_BARS = TF === "1d" ? 1 : TF === "4h" ? 6 : 24;

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Pos = {
  symbol: string;
  side: "long" | "short";
  entry: number;
  stop: number;
  qty: number;
  size: number;
  peak: number;
  openedAt: string;
  openedIdx: number;
};
type Trade = {
  symbol: string;
  side: "long" | "short";
  entry: number;
  exit: number;
  size: number;
  pnl: number;
  pct: number;
  bars: number;
  reason: string;
  openedIdx: number;
};

// ---------------------------------------------------------------- price data

async function fetchKlines(symbol: string): Promise<Bar[]> {
  const out: Bar[] = [];
  let endTime: number | null = null;
  // page back until the window asked for is covered (1000 bars a request)
  for (let page = 0; page < 25 && out.length < BARS; page += 1) {
    const url =
      `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${TF}&limit=1000` +
      (endTime ? `&endTime=${endTime}` : "");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${symbol}: ${res.status} ${await res.text()}`);
    const rows = (await res.json()) as any[][];
    if (!rows.length) break;
    for (const r of rows) out.push({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5]) });
    if (rows.length < 1000) break;
    endTime = Number(rows[0][0]) - 1;
  }
  // ascending, one bar per timestamp, the newest BARS kept
  const seen = new Set<number>();
  const bars = out
    .filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true)))
    .sort((a, b) => a.t - b.t);
  return bars.slice(-BARS);
}

async function loadBars(symbol: string): Promise<Bar[]> {
  const file = new URL(`${symbol}_${TF}.json`, CACHE);
  try {
    const cached = JSON.parse(Deno.readTextFileSync(file)) as Bar[];
    // a cached file is reused only when it covers the window this run asked
    // for: an 11-month cache must never answer a two-year question
    if (cached.length >= Math.min(BARS, 200) && cached.length >= BARS) return cached.slice(-BARS);
  } catch {
    // no cache yet: fetch it below
  }
  const bars = await fetchKlines(symbol);
  try {
    Deno.mkdirSync(new URL("./", CACHE), { recursive: true });
    Deno.writeTextFileSync(file, JSON.stringify(bars));
  } catch {
    // a cache that cannot be written costs a fetch next time, never the run
  }
  return bars;
}

// ---------------------------------------------------------------- portfolio

type Run = { label: string; champion: boolean; gateMode: string; combo: boolean };

function simulate(barsBySymbol: Map<string, Bar[]>, run: Run) {
  const btc = barsBySymbol.get("BTCUSDT") || [];
  const times = [...new Set([...barsBySymbol.values()].flatMap((b) => b.map((x) => x.t)))].sort((a, b) => a - b);
  const indexOf = new Map<string, Map<number, number>>();
  for (const [sym, bars] of barsBySymbol) indexOf.set(sym, new Map(bars.map((b, i) => [b.t, i])));

  const rules = entryRulesFor(
    {
      combo_engine: run.combo,
      engine_v2: true,
      champion_engine: run.champion,
      btc_gate: true,
      btc_gate_mode: run.gateMode,
      score_bar: 70,
      allow_shorts: true,
    },
    "paper",
    null,
  );

  let cash = START;
  const open: Pos[] = [];
  const trades: Trade[] = [];
  const curve: number[] = [];
  let pending: { symbol: string; side: "long" | "short"; stop: number }[] = [];
  let equity = START;
  let peakEquity = START;
  let maxDd = 0;
  let btcChange = 0;

  for (let d = 0; d < times.length; d += 1) {
    const t = times[d];

    // ---- fills at today's open, from yesterday's close signal
    for (const p of pending) {
      if (open.length >= MAX_OPEN) break;
      if (open.some((o) => o.symbol === p.symbol)) continue;
      const i = indexOf.get(p.symbol)?.get(t);
      if (i == null) continue;
      const bar = barsBySymbol.get(p.symbol)![i];
      const fill = bar.o > 0 ? bar.o : bar.c;
      if (!(fill > 0) || !(p.stop > 0)) continue;
      const long = p.side === "long";
      if (long ? p.stop >= fill : p.stop <= fill) continue;
      const stopPct = (Math.abs(fill - p.stop) / fill) * 100;
      if (!(stopPct > 0)) continue;
      const riskUsd = (equity * RISK_PCT) / 100;
      const cap = (equity * MAX_POSITION_PCT) / 100;
      const size = Math.min(riskUsd / (stopPct / 100), cap, cash);
      if (!(size >= 10)) continue;
      cash -= size;
      open.push({
        symbol: p.symbol,
        side: p.side,
        entry: fill,
        stop: p.stop,
        qty: size / fill,
        size,
        peak: fill,
        openedAt: new Date(t).toISOString(),
        openedIdx: d,
      });
    }
    pending = [];

    // ---- exits on today's close, by the desk's one rule
    for (const pos of [...open]) {
      const i = indexOf.get(pos.symbol)?.get(t);
      if (i == null) continue;
      const bar = barsBySymbol.get(pos.symbol)![i];
      pos.peak = pos.side === "long" ? Math.max(pos.peak, bar.c) : Math.min(pos.peak, bar.c);
      const dec = singleExit({
        side: pos.side,
        entry: pos.entry,
        stop: pos.stop,
        price: bar.c,
        openedAt: pos.openedAt,
        nowMs: bar.t,
        peak: pos.peak,
        maxLossPct: MAX_LOSS_PCT,
        horizonBars: HORIZON,
        barMs: BAR_MS,
        lockOn: LOCK,
        lockArmPct: 2,
        lockKeepPct: 80,
      });
      if (!dec.exit) continue;
      const exit = Number(dec.price) || bar.c;
      const dir = pos.side === "long" ? 1 : -1;
      const gross = (exit - pos.entry) * pos.qty * dir;
      const pnl = gross - pos.size * COST;
      cash += pos.size + pnl;
      trades.push({
        symbol: pos.symbol.replace("USDT", ""),
        side: pos.side,
        entry: pos.entry,
        exit,
        size: pos.size,
        pnl,
        pct: (pnl / pos.size) * 100,
        bars: dec.bars_held,
        reason: dec.locked ? "lock" : dec.reason,
        openedIdx: pos.openedIdx,
      });
      open.splice(open.indexOf(pos), 1);
    }

    // ---- the book, marked at today's close
    equity = cash;
    for (const pos of open) {
      const i = indexOf.get(pos.symbol)?.get(t);
      const px = i == null ? pos.entry : barsBySymbol.get(pos.symbol)![i].c;
      const dir = pos.side === "long" ? 1 : -1;
      equity += pos.size + (px - pos.entry) * pos.qty * dir;
    }
    curve.push(equity);
    peakEquity = Math.max(peakEquity, equity);
    maxDd = Math.max(maxDd, peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0);

    // ---- signals on this bar's close, filled at the next bar's open. The gates
    // are read once every STEP bars, and only while there is a slot to fill.
    if (open.length + pending.length >= MAX_OPEN) continue;
    if (d % STEP !== 0) continue;
    const bi = indexOf.get("BTCUSDT")?.get(t);
    if (bi != null && bi >= TAPE_BARS) {
      const prev = btc[bi - TAPE_BARS]?.c || 0;
      if (prev > 0) btcChange = ((btc[bi].c - prev) / prev) * 100;
    }
    rules.btc_change24h = btcChange;
    for (const [sym, bars] of barsBySymbol) {
      if (open.length + pending.length >= MAX_OPEN) break;
      if (sym === "BTCUSDT") continue; // BTC is the tape the gate reads, not a trade
      if (open.some((o) => o.symbol === sym) || pending.some((p) => p.symbol === sym)) continue;
      const i = indexOf.get(sym)?.get(t);
      if (i == null || i < 90) continue;
      const candles = bars.slice(0, i + 1);
      const coin = {
        symbol: sym.replace("USDT", ""),
        name: sym,
        market_cap: 1e10,
        volume24h: 1e8,
        change24h: 0,
        change7d: 0,
      };
      const row = analyzeCoin(coin, candles, { minBars: 80, confluenceV2: true, barsPerDay: BARS_PER_DAY });
      if (!row) continue;
      if (gateReason(row, "paper", rules)) continue;
      const side = row.side === "short" ? "short" : "long";
      pending.push({ symbol: sym, side, stop: Number(row.stop) || 0 });
    }
  }

  const final = curve.length ? curve[curve.length - 1] : START;
  const wins = trades.filter((t) => t.pnl > 0);
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = trades.filter((t) => t.pnl <= 0).reduce((a, t) => a + Math.abs(t.pnl), 0);
  const cut = (n: number) => Math.floor(times.length * n);
  const inWindow = (a: number, b: number) => trades.filter((t) => t.openedIdx >= a && t.openedIdx < b);
  const windowStats = (a: number, b: number) => {
    const rows = inWindow(a, b);
    if (!rows.length) return { n: 0, win: 0, mean: 0, pnl: 0, end: curve[Math.min(b, curve.length) - 1] };
    const w = rows.filter((t) => t.pnl > 0).length;
    return {
      n: rows.length,
      win: (w / rows.length) * 100,
      mean: rows.reduce((a, t) => a + t.pct, 0) / rows.length,
      pnl: rows.reduce((a, t) => a + t.pnl, 0),
      end: curve[Math.min(b, curve.length) - 1],
    };
  };
  return {
    label: run.label,
    final,
    ret: ((final - START) / START) * 100,
    trades,
    n: trades.length,
    win: trades.length ? (wins.length / trades.length) * 100 : 0,
    mean: trades.length ? trades.reduce((a, t) => a + t.pct, 0) / trades.length : 0,
    pf: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    maxDd,
    avgBars: trades.length ? trades.reduce((a, t) => a + t.bars, 0) / trades.length : 0,
    wins: inWindow(0, cut(0.5)),
    val: windowStats(cut(0.5), cut(0.75)),
    oos: windowStats(cut(0.75), times.length),
    train: windowStats(0, cut(0.5)),
    perSymbol: [...new Set(trades.map((t) => t.symbol))].map((s) => {
      const rows = trades.filter((t) => t.symbol === s);
      return { symbol: s, n: rows.length, pnl: rows.reduce((a, t) => a + t.pnl, 0), win: (rows.filter((t) => t.pnl > 0).length / rows.length) * 100 };
    }).sort((a, b) => b.pnl - a.pnl),
    reasons: [...new Set(trades.map((t) => t.reason))].map((r) => ({ reason: r, n: trades.filter((t) => t.reason === r).length })),
    bars: times.length,
    from: times[0] ? new Date(times[0]).toISOString().slice(0, 10) : "",
    to: times.length ? new Date(times[times.length - 1]).toISOString().slice(0, 10) : "",
    btcHold: (() => {
      const b = barsBySymbol.get("BTCUSDT") || [];
      return b.length > 1 ? ((b[b.length - 1].c - b[0].c) / b[0].c) * 100 : 0;
    })(),
  };
}

// ---------------------------------------------------------------- run

console.log(`CHAMPION BACKTEST — ${TF} klines, $${START.toLocaleString("en-US")} portfolio`);
console.log(`risk ${RISK_PCT}%/trade · ${MAX_OPEN} slots · ${MAX_POSITION_PCT}% position cap · ${(COST * 100).toFixed(2)}% round trip · ${HORIZON}-bar horizon`);
console.log(`signals every ${STEP} bar(s) · profit lock: ${LOCK ? "ON (arm 2%, keep 80%)" : "off"} · next-open fill · exits on the close\n`);

const barsBySymbol = new Map<string, Bar[]>();
for (const sym of SYMBOLS) {
  try {
    const bars = await loadBars(sym);
    if (bars.length < 120) {
      console.log(`${sym}: only ${bars.length} bars — left out`);
      continue;
    }
    barsBySymbol.set(sym, bars);
    console.log(`${sym.padEnd(9)} ${String(bars.length).padStart(5)} bars  ${new Date(bars[0].t).toISOString().slice(0, 10)} → ${new Date(bars[bars.length - 1].t).toISOString().slice(0, 10)}`);
  } catch (err) {
    console.log(`${sym}: ${(err as Error).message} — left out`);
  }
}
if (!barsBySymbol.size) {
  console.log("no price data: nothing to replay");
  Deno.exit(1);
}

const runs: Run[] = [
  { label: "champion on · tape any (ships today)", champion: true, gateMode: "any", combo: true },
  { label: "champion on · tape risk_off_only (original)", champion: true, gateMode: "risk_off_only", combo: true },
  { label: "champion off (tape layer only)", champion: false, gateMode: "any", combo: true },
  // the other half of the champion: the combo gate stack (ADX, volume, the
  // stochastic pair, the RSI chase block, signal-bar conviction). With it off
  // the desk reads the V2 structural gate and the score bar alone, which is the
  // engine the champion was added to
  { label: "combo + champion off (the V2 engine alone)", champion: false, gateMode: "any", combo: false },
];

for (const run of runs) {
  const r = simulate(barsBySymbol, run);
  console.log(`\n=== ${r.label}`);
  console.log(`  ${r.from} → ${r.to} (${r.bars} bars)`);
  console.log(`  $${START.toLocaleString("en-US")} → $${r.final.toFixed(2)}  ${r.ret >= 0 ? "+" : ""}${r.ret.toFixed(2)}%`);
  console.log(`  trades ${r.n} · win ${r.win.toFixed(1)}% · avg ${r.mean.toFixed(2)}%/trade · profit factor ${r.pf === Infinity ? "∞" : r.pf.toFixed(2)} · max drawdown ${r.maxDd.toFixed(2)}% · held ${r.avgBars.toFixed(0)} bars`);
  console.log(`  windows   train n=${r.train.n} win=${r.train.win.toFixed(0)}% avg=${r.train.mean.toFixed(2)}% equity $${r.train.end.toFixed(0)}`);
  console.log(`            val   n=${r.val.n} win=${r.val.win.toFixed(0)}% avg=${r.val.mean.toFixed(2)}% equity $${r.val.end.toFixed(0)}`);
  console.log(`            oos   n=${r.oos.n} win=${r.oos.win.toFixed(0)}% avg=${r.oos.mean.toFixed(2)}% equity $${r.oos.end.toFixed(0)}`);
  console.log(`  exits     ${r.reasons.map((x) => `${x.reason} ${x.n}`).join(" · ") || "none"}`);
  console.log(`  by symbol ${r.perSymbol.map((s) => `${s.symbol} ${s.n}/${s.pnl >= 0 ? "+" : ""}${s.pnl.toFixed(0)}`).join(" · ") || "none"}`);
  console.log(`  bitcoin bought and held over the same days: ${r.btcHold >= 0 ? "+" : ""}${r.btcHold.toFixed(1)}%`);
}
