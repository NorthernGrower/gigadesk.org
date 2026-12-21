// vps/v3_gate_study.ts — does the 4h read improve V3's own entries?
//
// The market-timing study (vps/MARKET_TIMING_RESULTS.md) found the one real edge
// in this line of work: on 4h the composed read times the basket, IC 0.117 fitted
// and 0.068 on the untouched quarter. As a standalone strategy it still loses to
// the round trip — but a direction edge does not have to pay its own toll. Used as
// a filter on trades the desk was going to take anyway, it costs nothing.
//
// So this replays V3's real entries on daily bars, with the measured plan (2xATR
// stop, 30-bar horizon), and splits them by what the 4h read said at the moment
// each was taken. If V3's entries taken while the read was positive do better than
// the ones taken while it was negative, the read is a free filter on the desk.
//
// The 4h read at a daily entry is taken from the last 4h bar that had CLOSED
// before the daily bar closed — no look-ahead.
//
//   deno run --allow-read vps/v3_gate_study.ts --symbols <list>
//
// Read-only research: it reads the cache, places no orders, holds no keys.
import { evaluateV3, v3Plan } from "../base44/shared/v3algo.ts";
import { directionRead } from "../base44/shared/direction.ts";

const COST = 0.0068;

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const STOP_ATR = 2, HORIZON = 30;

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

const cache = new Map<string, Candle[]>();
async function load(symbol: string, tf: string): Promise<Candle[] | null> {
  const key = `${symbol}_${tf}`;
  if (cache.has(key)) return cache.get(key)!;
  try {
    const cs: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${key}.json`));
    cache.set(key, cs);
    return cs;
  } catch { return null; }
}

/** The 4h read as of the moment a daily bar closed: the last 4h bar before it. */
function readAt(w4: Candle[], tMs: number): number | null {
  let hi = -1;
  for (let i = 0; i < w4.length; i++) {
    if (w4[i].t + 4 * 3600_000 <= tMs) hi = i; else break;
  }
  if (hi < 240) return null;
  const window = w4.slice(0, hi + 1);
  const r = directionRead(window, { timeframe: "4h" });
  return r && Number.isFinite(r.score) ? r.score : null;
}

interface Trade { symbol: string; read: number | null; ret: number; }

const trades: Trade[] = [];
let v3Checked = 0;
for (const symbol of symbols) {
  const daily = await load(symbol, "1d");
  const w4 = await load(symbol, "4h");
  if (!daily || !w4 || daily.length < 260) continue;
  // the regime gate V3 ships with: BTC above its 200-day. Approximated by the
  // coin's own 200-day here, because the study prices the read, not the gate.
  for (let i = 210; i < daily.length - 1; i++) {
    const window = daily.slice(Math.max(0, i - 260), i + 1);
    if (window.length < 260) continue;
    v3Checked++;
    let verdict: any;
    try {
      verdict = evaluateV3({ candles: window, btcAboveSma200: true });
    } catch { continue; }
    if (!verdict || !verdict.passed) continue;
    const atr = Number(verdict.atr) || 0;
    const entry = window[window.length - 1].c;
    const plan = v3Plan({ entryPx: entry, atr });
    if (!plan) continue;
    // the measured exit: stop at 2xATR, else the close HORIZON bars on
    const stopPx = entry - STOP_ATR * atr;
    let exitPx = NaN, barsHeld = 0;
    for (let k = 1; k <= HORIZON && i + k < daily.length; k++) {
      const bar = daily[i + k];
      if (bar.l <= stopPx) { exitPx = stopPx; barsHeld = k; break; }
      if (k === HORIZON) { exitPx = bar.c; barsHeld = k; }
    }
    if (!Number.isFinite(exitPx)) continue;
    const ret = exitPx / entry - 1 - COST;
    trades.push({ symbol, read: readAt(w4, daily[i].t), ret });
  }
}

const withRead = trades.filter((t) => t.read != null);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const group = (label: string, xs: Trade[]) => ({
  label,
  n: xs.length,
  mean: mean(xs.map((t) => t.ret)),
  hit: xs.length ? xs.filter((t) => t.ret > 0).length / xs.length : NaN,
  total: xs.reduce((a, t) => a + t.ret, 0),
});

const up = withRead.filter((t) => (t.read as number) >= 20);
const flat = withRead.filter((t) => Math.abs(t.read as number) < 20);
const down = withRead.filter((t) => (t.read as number) <= -20);
const rows = [group("read up (≥ +20)", up), group("read neutral", flat), group("read down (≤ −20)", down), group("all with a read", withRead)];

const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%` : "—");
const lines = [
  "# Does the 4h read improve V3's own entries?",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · ${v3Checked} daily bars checked · ` +
    `${trades.length} V3 entries · measured plan (2xATR stop, ${HORIZON}-bar horizon) · cost ${COST * 10000} bps`,
  "",
  "V3's real gates are replayed on daily bars; each entry is split by the composed",
  "4h read as it stood when the daily bar closed (the last 4h bar that had already",
  "closed, so nothing looks forward).",
  "",
  "| Group | Entries | Mean net / trade | Hit rate | Sum of returns |",
  "| --- | ---: | ---: | ---: | ---: |",
];
for (const r of rows) {
  lines.push(`| ${r.label} | ${r.n} | ${pct(r.mean)} | ${Number.isFinite(r.hit) ? (r.hit * 100).toFixed(1) + "%" : "—"} | ${pct(r.total)} |`);
}
lines.push(
  "",
  "A filter earns its place only if the `read up` group is materially better than",
  "`all with a read` — the trades it would remove are the ones the read called down.",
  "",
  "Read-only research; nothing here is wired into the app, and the desk's gates are",
  "unchanged.",
  "",
);
await Deno.writeTextFile("vps/V3_GATE_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
