// vps/improvement_study.ts — the five follow-ups from BACKTEST_RESULTS.md.
//
//   deno run --allow-read vps/improvement_study.ts
//
// 1. Scored engine: 2R vs 1R vs 1.2R vs trailing vs time exit (1h, OOS, 6h step)
// 2. V3 default profile: strict vs loose vs aggressive (daily, OOS) [already loose]
// 3. Harmonic standalone vs V3+weight (daily, OOS)
// 4. Desk exits on V3 entries: trailing 1.5ATR / profit lock / loss cap
// 5. V3 on more symbols: the Kraken USD daily series on disk (AVAX has only a
//    USDT series, so it is read under that name).
// 6. Minervini's VCP: does requiring the base to contract before a breakout —
//    and the trend to stack — beat the scored engine it filters? Daily entries,
//    same OOS window, the indicators warmed on the training bars.
//
// Signals come from the CURRENT production modules. Read-only, no keys/orders.

import { analyzeCoin } from "../base44/shared/strategy.ts";
import { entryRulesFor, gateReason } from "../base44/shared/entryRules.ts";
import { evaluateV3, v3Plan, btcTrendUp, V3 } from "../base44/shared/v3algo.ts";
import { detectHarmonic } from "../base44/shared/harmonics.ts";
import { harmonicPlan, HARMONIC_ALGO } from "../base44/shared/harmonicAlgo.ts";
import { capPositionSize, trailingStop, profitLock, safetyExit } from "../base44/shared/risk.ts";

const CG = new URL("./output/cache/", import.meta.url);
const KR = "/root/candlestick-research/data/raw/kraken/";
const COST = 0.0068, HIGH = 0.0130, NOTIONAL = 0.25;
// run one section only: `deno run --allow-read vps/improvement_study.ts 6` —
// the exit variants take minutes each, and a single section should not.
const ONLY = (Deno.args[0] || "").trim();
const want = (n: string) => !ONLY || ONLY === n;
type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
// the desk-sizing pass needs the entry's stop and both dates; the other
// sections only read entry/exit/side and ignore these
type Trade = {
  entry: number;
  exit: number;
  side: "long" | "short";
  stop?: number;
  tEntry?: number;
  tExit?: number;
  symbol?: string;
  // the price the setup was planned at, so a fill that gapped away can be told
  planned?: number;
};

const load = (sym: string, tf = "1d"): Bar[] => JSON.parse(Deno.readTextFileSync(new URL(`${sym}_${tf}.json`, CG)));
function loadKraken(name: string): Bar[] {
  const text = Deno.readTextFileSync(`${KR}${name}_1440.csv`);
  return text.trim().split("\n").slice(1).map((line) => {
    const [t, o, h, l, c, v] = line.split(",").map(Number);
    return { t: t * 1000, o, h, l, c, v };
  }).filter((b) => b.c > 0 && b.o > 0 && b.h >= b.l);
}
// the 4h Kraken series, same columns as the daily ones: the same coin on a
// coarser bar, which is the fine-grained sample the five cached 1h series cannot
// give, and ten independent names rather than the same five again
function loadKraken4h(name: string): Bar[] {
  const text = Deno.readTextFileSync(`${KR}${name}_240.csv`);
  return text.trim().split("\n").slice(1).map((line) => {
    const [t, o, h, l, c, v] = line.split(",").map(Number);
    return { t: t * 1000, o, h, l, c, v };
  }).filter((b) => b.c > 0 && b.o > 0 && b.h >= b.l);
}
function splits<T>(a: T[]) { const p = Math.floor(a.length * .5), q = Math.floor(a.length * .75); return { train: a.slice(0, p), val: a.slice(p, q), oos: a.slice(q) }; }
function stats(ts: Trade[], cost: number) {
  if (!ts.length) return { n: 0, win: 0, mean: 0, pnl: 0 };
  let w = 0, sum = 0, pnl = 0;
  for (const t of ts) {
    const r = ((t.exit - t.entry) / t.entry) * (t.side === "long" ? 1 : -1) - cost;
    if (r > 0) w++;
    sum += r; pnl += r * NOTIONAL * 100;
  }
  return { n: ts.length, win: w / ts.length * 100, mean: sum / ts.length * 100, pnl };
}
const row = (label: string, ts: Trade[]) => {
  const s = stats(ts, COST), hi = stats(ts, HIGH);
  console.log(`  ${label.padEnd(26)} n=${String(s.n).padStart(4)} win=${s.win.toFixed(1).padStart(5)}% mean=${s.mean.toFixed(2).padStart(6)}% $10k=${s.pnl.toFixed(1).padStart(7)}% hi=${hi.mean.toFixed(2)}%`);
};

// ---- 1. scored engine exit variants on 1h OOS (sampled 6h)
function scored(bars: Bar[], sym: string, exitMode: string): Trade[] {
  const out: Trade[] = [];
  const rules = entryRulesFor({ combo_engine: true, engine_v2: true, champion_engine: true, score_bar: 70 }, "paper", null);
  let openIdx = -1, entry = 0, stop = 0, target = 0, side: "long" | "short" = "long", peak = 0;
  for (let i = 80; i < bars.length - 6; i += 6) {
    if (openIdx >= 0) {
      const up = side === "long";
      const hitS = up ? bars[i].c <= stop : bars[i].c >= stop;
      const hitT = exitMode !== "trail" && exitMode !== "time" && (up ? bars[i].c >= target : bars[i].c <= target);
      const gain = up ? bars[i].c / entry - 1 : 1 - bars[i].c / entry;
      peak = up ? Math.max(peak, bars[i].c) : Math.min(peak, bars[i].c);
      if (exitMode === "trail" && gain > 0.02) {
        const trail = up ? peak * 0.985 : peak * 1.015;
        stop = up ? Math.max(stop, trail) : Math.min(stop, trail);
      }
      if (hitS || hitT || i - openIdx >= 120) {
        out.push({ entry, exit: hitS ? stop : hitT ? target : bars[i].c, side });
        openIdx = -1;
      }
      continue;
    }
    const coin = { symbol: sym.replace("USDT", ""), name: sym, market_cap: 1e10, volume24h: 1e8, change24h: 0, change7d: 0 };
    const r = analyzeCoin(coin, bars.slice(0, i + 1), { minBars: 80, confluenceV2: true, barsPerDay: 24 });
    if (!r || gateReason(r, "paper", rules)) continue;
    entry = bars[i + 1].o; stop = r.stop; target = r.target; peak = entry;
    // the R variants scale the engine's target around the same stop
    if (exitMode === "1R" || exitMode === "1.2R") {
      const rUnit = Math.abs(r.entry - r.stop);
      target = r.side === "short" ? entry - rUnit * (exitMode === "1R" ? 1 : 1.2) : entry + rUnit * (exitMode === "1R" ? 1 : 1.2);
    }
    side = r.side === "short" ? "short" : "long";
    openIdx = i + 1;
  }
  return out;
}

// ---- 2/4/5. V3 on daily bars with a configurable exit policy
function v3(bars: Bar[], btcAll: Bar[], profile: string, exitMode: string, symbol = ""): Trade[] {
  const out: Trade[] = [];
  let openIdx = -1, entry = 0, stop = 0, entryStop = 0, peak = 0, side: "long" | "short" = "long";
  const regimeAt = (time: number) => {
    const upto = btcAll.filter((b) => b.t <= time);
    return upto.length >= V3.sma_regime + 1 ? btcTrendUp(upto.slice(-260)) : false;
  };
  for (let i = V3.min_bars; i < bars.length - 1; i++) {
    // the band open: the sections in BACKTEST_RESULTS.md were measured before
    // the volatility gate existed, and this harness exists to reproduce them
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: regimeAt(bars[i].t), profile, atrBand: [0, 100] });
    if (openIdx >= 0) {
      const up = side === "long";
      peak = up ? Math.max(peak, bars[i].c) : Math.min(peak, bars[i].c);
      // production exits: trailing only raises, lock only raises, cap closes
      if (exitMode !== "horizon") {
        const tr = trailingStop({ side, entry, stop, peak, price: bars[i].c, triggerPct: 3, distancePct: 1.5 });
        if (tr) { stop = tr.stop; peak = tr.peak; }
      }
      if (exitMode === "lock" || exitMode === "trail+lock") {
        const lk = profitLock({ side, entry, stop, peak, price: bars[i].c, armPct: 2, givebackPct: 50 });
        if (lk) { stop = lk.stop; peak = lk.peak; }
      }
      const safety = safetyExit({ side, entry, stop, price: bars[i].c, maxLossPct: 20 });
      const hit = safety != null || (up ? bars[i].c <= stop : bars[i].c >= stop);
      if (hit || i - openIdx >= V3.horizon_bars) {
        out.push({
          entry,
          exit: hit ? stop : bars[i].c,
          side,
          stop: entryStop,
          tEntry: bars[openIdx - 1]?.t ?? bars[i].t,
          tExit: bars[i].t,
          symbol,
          // the signal bar's close: what the setup was planned at, against the
          // open it actually filled at
          planned: bars[openIdx - 1]?.c ?? entry,
        });
        openIdx = -1;
      }
      continue;
    }
    if (ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    entry = bars[i + 1].o; stop = plan.stop; entryStop = plan.stop; peak = entry; side = "long"; openIdx = i + 1;
  }
  return out;
}

// ---- 3. harmonic standalone on daily bars
function harmonic(bars: Bar[]): Trade[] {
  const out: Trade[] = [];
  let openIdx = -1, entry = 0, stop = 0, target = 0, side: "long" | "short" = "long";
  for (let i = 90; i < bars.length - 1; i++) {
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: true, profile: "loose", atrBand: [0, 100] });
    if (openIdx >= 0) {
      const hitS = side === "long" ? bars[i].c <= stop : bars[i].c >= stop;
      const hitT = side === "long" ? bars[i].c >= target : bars[i].c <= target;
      if (hitS || hitT || i - openIdx >= 30) { out.push({ entry, exit: hitS ? stop : hitT ? target : bars[i].c, side }); openIdx = -1; }
      continue;
    }
    const hit = detectHarmonic({ candles: bars.slice(0, i + 1), atr: ev.atr });
    if (!hit) continue;
    const plan = harmonicPlan({ hit, price: bars[i].c });
    if (!plan) continue;
    entry = bars[i + 1].o; stop = plan.stop; target = plan.target; side = plan.side; openIdx = i + 1;
  }
  return out;
}

// ---- 6. Minervini's VCP, read off the daily bars
//
// Two independent tests, exactly as the method states them, and the trend stack it
// insists on before any pattern talk:
//   range   the last 20 bars' average range is under 85% of the 60 before them
//   swings  the last swing lows each gave up less than the one before
//   both    range AND swings
//   template price > SMA50 > SMA150 > SMA200, the 200 rising over a month,
//            outside the bottom 30% of the year and within 25% of its high
function smaAt(closes: number[], end: number, n: number): number {
  if (end + 1 < n) return 0;
  let sum = 0;
  for (let k = end - n + 1; k <= end; k++) sum += closes[k];
  return sum / n;
}
function meanRange(bars: Bar[], from: number, to: number): number {
  let sum = 0, n = 0;
  for (let k = Math.max(0, from); k <= to; k++) {
    if (!(bars[k].c > 0)) continue;
    sum += (bars[k].h - bars[k].l) / bars[k].c;
    n++;
  }
  return n ? sum / n : 0;
}
function rangeContracted(bars: Bar[], i: number): boolean {
  if (i < 80) return false;
  const recent = meanRange(bars, i - 19, i);
  const prior = meanRange(bars, i - 79, i - 20);
  return prior > 0 && recent > 0 && recent < prior * 0.85;
}
function pullbacksShrinking(bars: Bar[], i: number): boolean {
  const from = Math.max(1, i - 119);
  const depths: number[] = [];
  let high = 0;
  for (let k = from; k <= i; k++) {
    if (bars[k].c > high) { high = bars[k].c; continue; }
    if (k + 1 <= i && bars[k].c <= bars[k - 1].c && bars[k].c <= bars[k + 1].c && high > 0) {
      depths.push((high - bars[k].c) / high);
    }
  }
  if (depths.length < 2) return false;
  const last = depths.slice(-3);
  for (let k = 1; k < last.length; k++) if (!(last[k] <= last[k - 1] * 0.9)) return false;
  return true;
}
function trendTemplate(bars: Bar[], i: number): boolean {
  if (i < 260) return false;
  const closes = bars.map((b) => b.c);
  const price = closes[i];
  const ma50 = smaAt(closes, i, 50), ma150 = smaAt(closes, i, 150), ma200 = smaAt(closes, i, 200);
  const ma200Prior = smaAt(closes, i - 21, 200);
  if (!(ma50 > 0 && ma150 > 0 && ma200 > 0 && ma200Prior > 0)) return false;
  if (!(price > ma50 && ma50 > ma150 && ma150 > ma200)) return false;
  if (!(ma200 > ma200Prior)) return false;
  const year = closes.slice(Math.max(0, i - 364), i + 1);
  const hi52 = Math.max(...year), lo52 = Math.min(...year);
  return price >= 1.3 * lo52 && price >= 0.75 * hi52;
}

// The scored engine's own gates and its 2R target, run on daily bars with one
// VCP filter in front of the entry. Entries are taken only inside the OOS window;
// the bars before it warm the indicators so the first signal is a real one.
function scoredDaily(bars: Bar[], sym: string, filter: string, oosStart: number, blocked: { n: number }) {
  const out: Trade[] = [];
  const rules = entryRulesFor({ combo_engine: true, engine_v2: true, champion_engine: true, score_bar: 70 }, "paper", null);
  let openIdx = -1, entry = 0, stop = 0, target = 0, side: "long" | "short" = "long";
  for (let i = 260; i < bars.length - 1; i++) {
    if (openIdx >= 0) {
      const up = side === "long";
      const hitS = up ? bars[i].c <= stop : bars[i].c >= stop;
      const hitT = up ? bars[i].c >= target : bars[i].c <= target;
      if (hitS || hitT || i - openIdx >= 30) {
        out.push({ entry, exit: hitS ? stop : hitT ? target : bars[i].c, side });
        openIdx = -1;
      }
      continue;
    }
    if (i < oosStart) continue;
    if (filter === "range" && !rangeContracted(bars, i)) { blocked.n++; continue; }
    if (filter === "both" && !(rangeContracted(bars, i) && pullbacksShrinking(bars, i))) { blocked.n++; continue; }
    if (filter === "template" && !trendTemplate(bars, i)) { blocked.n++; continue; }
    const coin = { symbol: sym.replace("USDT", ""), name: sym, market_cap: 1e10, volume24h: 1e8, change24h: 0, change7d: 0 };
    const r = analyzeCoin(coin, bars.slice(Math.max(0, i - 299), i + 1), { minBars: 80, confluenceV2: true, barsPerDay: 1 });
    if (!r || gateReason(r, "paper", rules)) continue;
    entry = bars[i + 1].o; stop = r.stop; target = r.target;
    side = r.side === "short" ? "short" : "long";
    openIdx = i + 1;
  }
  return out;
}

// The daily rows already answer half of it: the scored engine takes NO daily
// entry at all — on daily bars its own gates never open one (417 of 575 rows sat
// under the score floor, 105 were more than 5% stretched). So the VCP read is
// applied where the engine actually trades: on the 1h breakout, with the daily
// base looked up by time at the entry bar.
function vcpFlags(bars: Bar[]) {
  const range: boolean[] = [], swings: boolean[] = [], template: boolean[] = [];
  for (let i = 0; i < bars.length; i++) {
    range.push(rangeContracted(bars, i));
    swings.push(pullbacksShrinking(bars, i));
    template.push(trendTemplate(bars, i));
  }
  return { range, swings, template };
}
// the daily bar a 1h entry belongs to: the last one that opened at or before it
function dailyIndexAt(bars: Bar[], time: number): number {
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t <= time) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
// Al Brooks' second entry, read off the bars. In an uptrend the first attempt to
// resume after a pullback (H1) often fails; the second (H2) is the one he takes.
// An attempt fires on a bar that closes above the previous bar's high while still
// under the pullback's own swing high; the attempt has failed once price closes
// below that bar's low, which arms the next one. An entry bar taking out the
// swing high is a breakout, not a pullback entry, and is not counted here.
function h2Entry(bars: Bar[], i: number, requireTrend = true): boolean {
  if (i < 40) return false;
  if (!(bars[i].c > bars[i - 1].h)) return false;
  const closes = bars.map((b) => b.c);
  const trendUp = smaAt(closes, i, 20) > smaAt(closes, i - 5, 20) && bars[i].c > smaAt(closes, i, 20);
  if (requireTrend && !trendUp) return false;
  let swingHigh = 0;
  for (let k = Math.max(1, i - 20); k < i; k++) swingHigh = Math.max(swingHigh, bars[k].h);
  if (!(swingHigh > 0) || bars[i].c > swingHigh) return false;
  let attempts = 0;
  let armed = true;
  for (let k = Math.max(2, i - 20); k <= i; k++) {
    if (armed && bars[k].c > bars[k - 1].h) {
      attempts++;
      armed = false;
      continue;
    }
    if (!armed && bars[k].c < bars[k - 1].l) armed = true;
  }
  return attempts >= 2;
}

function scoredVcp(bars: Bar[], sym: string, oosStart: number, filter: string, daily: Bar[], flags: any, blocked: { n: number }, step = 6, barsPerDay = 24): Trade[] {
  const out: Trade[] = [];
  const rules = entryRulesFor({ combo_engine: true, engine_v2: true, champion_engine: true, score_bar: 70 }, "paper", null);
  let openIdx = -1, entry = 0, stop = 0, target = 0, side: "long" | "short" = "long";
  for (let i = 80; i < bars.length - 6; i += step) {
    if (openIdx >= 0) {
      const up = side === "long";
      const hitS = up ? bars[i].c <= stop : bars[i].c >= stop;
      const hitT = up ? bars[i].c >= target : bars[i].c <= target;
      if (hitS || hitT || i - openIdx >= 120) {
        out.push({ entry, exit: hitS ? stop : hitT ? target : bars[i].c, side });
        openIdx = -1;
      }
      continue;
    }
    if (i < oosStart) continue;
    if (filter !== "none") {
      if (filter === "h2" || filter === "h2trend") {
        if (!h2Entry(bars, i, filter === "h2trend")) {
          blocked.n++;
          continue;
        }
      } else {
        const d = dailyIndexAt(daily, bars[i].t);
        if (d < 0) continue;
        const pass =
          filter === "range" ? flags.range[d]
            : filter === "both" ? flags.range[d] && flags.swings[d]
              : flags.template[d];
        if (!pass) {
          blocked.n++;
          continue;
        }
      }
    }
    const coin = { symbol: sym.replace("USDT", ""), name: sym, market_cap: 1e10, volume24h: 1e8, change24h: 0, change7d: 0 };
    const r = analyzeCoin(coin, bars.slice(Math.max(0, i - 299), i + 1), { minBars: 80, confluenceV2: true, barsPerDay });
    if (!r || gateReason(r, "paper", rules)) continue;
    entry = bars[i + 1].o; stop = r.stop; target = r.target; side = r.side === "short" ? "short" : "long";
    openIdx = i + 1;
  }
  return out;
}

// ---- 7. the desk's own two guards, on the entries V3 actually takes
//
// The desk risks 4% against each trade's own stop, caps a position at 10% of
// equity, holds at most 8 and blocks a symbol for 120 minutes after a close.
// Two candidates on top of that:
//   heat   the worst case at the stops of everything open, plus this entry, may
//          not exceed a share of equity — eight positions each risking 4% are a
//          32% wager if every stop fires at once
//   stale  an entry whose fill gapped away from the level it was planned at is
//          skipped instead of chased
const DESK = { START: 10_000, RISK: 4, SLOTS: 8, MAX_POS_PCT: 10, COOLDOWN_MS: 120 * 60000 };

function deskRun(trades: Trade[], opts: { heatPct?: number; gapPct?: number } = {}) {
  const { START, RISK, SLOTS, MAX_POS_PCT, COOLDOWN_MS } = DESK;
  let equity = START, peak = START, maxDD = 0;
  let taken = 0, noSlot = 0, cooling = 0, heatBlocked = 0, gapBlocked = 0;
  const open: { freeAt: number; size: number; pnl: number; risk: number; symbol: string }[] = [];
  const lastClose = new Map<string, number>();
  for (const t of [...trades].sort((a, b) => (a.tEntry || 0) - (b.tEntry || 0))) {
    const now = t.tEntry || 0, symbol = t.symbol || "";
    for (let k = open.length - 1; k >= 0; k--) {
      if (open[k].freeAt > now) continue;
      equity += open[k].pnl;
      open.splice(k, 1);
      peak = Math.max(peak, equity);
      maxDD = Math.max(maxDD, ((peak - equity) / peak) * 100);
    }
    if (open.length >= SLOTS) { noSlot++; continue; }
    if (now - (lastClose.get(symbol) ?? -Infinity) < COOLDOWN_MS) { cooling++; continue; }
    const stopDist = Math.abs(t.entry - (t.stop || 0));
    if (!(stopDist > 0)) continue;
    if (opts.gapPct != null && t.planned && t.planned > 0) {
      const gap = (Math.abs(t.entry - t.planned) / t.planned) * 100;
      if (gap > opts.gapPct) { gapBlocked++; continue; }
    }
    let size = ((equity * RISK) / 100 / stopDist) * t.entry;
    size = Math.min(capPositionSize(size, equity), (equity * MAX_POS_PCT) / 100);
    const occupied = open.reduce((sum, o) => sum + o.size, 0);
    size = Math.min(size, Math.max(0, equity - occupied) / Math.max(1, SLOTS - open.length));
    if (!(size >= 10)) { noSlot++; continue; }
    const riskUsd = size * (stopDist / t.entry);
    if (opts.heatPct != null) {
      const heat = open.reduce((sum, o) => sum + o.risk, 0) + riskUsd;
      if (heat > (equity * opts.heatPct) / 100) { heatBlocked++; continue; }
    }
    const sign = t.side === "long" ? 1 : -1;
    const ret = ((t.exit - t.entry) / t.entry) * sign - COST;
    open.push({ freeAt: t.tExit || now, size, pnl: size * ret, risk: riskUsd, symbol });
    lastClose.set(symbol, t.tExit || now);
    taken++;
  }
  for (const o of open) equity += o.pnl;
  return { equity, taken, noSlot, cooling, heatBlocked, gapBlocked, maxDD };
}
function deskRow(label: string, r: ReturnType<typeof deskRun>, signals: number) {
  const pct = (r.equity / DESK.START - 1) * 100;
  console.log(
    `  ${label.padEnd(18)} taken=${String(r.taken).padStart(3)}/${String(signals).padStart(4)} heat=${String(r.heatBlocked).padStart(3)} gap=${String(r.gapBlocked).padStart(3)} cool=${String(r.cooling).padStart(2)} end=$${r.equity.toFixed(0)} (${pct.toFixed(2)}%) maxDD=${r.maxDD.toFixed(2)}%`,
  );
}

// ---------------------------------------------------------------- run
console.log("IMPROVEMENT STUDY — production signals, saved klines, OOS only\n");

const SCORED = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
console.log("1) Scored engine — exit variants (1h, 6h sample, pooled OOS)");
for (const mode of (want("1") ? ["2R", "1R", "1.2R", "trail", "time"] : [])) {
  const pool: Trade[] = [];
  for (const s of SCORED) {
    const oos = splits(load(s, "1h")).oos;
    // scale the target from the engine's default 2R for the R variants
    pool.push(...scored(oos, s, mode));
  }
  row(`exit=${mode}`, pool);
}

const btcAll = load("BTCUSDT");
console.log("\n2) V3 profiles — daily OOS, five symbols");
for (const p of (want("2") ? ["strict", "loose", "aggressive"] : [])) {
  const pool: Trade[] = [];
  for (const s of SCORED) pool.push(...v3(splits(load(s)).oos, btcAll, p, "horizon"));
  row(`profile=${p}`, pool);
}

console.log("\n3) Harmonic standalone vs V3+weight (weight already in V3 score)");
if (want("3")) {
  const pool: Trade[] = [];
  for (const s of SCORED) pool.push(...harmonic(splits(load(s)).oos));
  row("harmonic standalone", pool);
}

console.log("\n4) Desk exits on V3 entries (loose profile, pooled OOS)");
for (const mode of (want("4") ? ["horizon", "trail", "lock", "trail+lock"] : [])) {
  const pool: Trade[] = [];
  for (const s of SCORED) pool.push(...v3(splits(load(s)).oos, btcAll, "loose", mode));
  row(`v3 exit=${mode}`, pool);
}

console.log("\n5) V3 loose on ten Kraken daily series (full history, OOS)");
if (want("5")) {
  // AVAX has no USD series on disk; its USDT series is the same daily tape for
  // this read, and the crash on a missing file cost the other nine rows their
  // pooled total.
  const extra = ["ADAUSD", "DOTUSD", "LINKUSD", "LTCUSD", "BCHUSD", "ALGOUSD", "ATOMUSD", "AVAXUSDT", "XTZUSD", "XBTUSD"];
  const krBtc = loadKraken("XBTUSD");
  const pool: Trade[] = [];
  for (const name of extra) {
    const bars = loadKraken(name);
    if (bars.length < 400) { console.log(`  ${name.padEnd(10)} skipped (${bars.length} bars)`); continue; }
    const ts = v3(splits(bars).oos, krBtc, "loose", "horizon", name);
    pool.push(...ts);
    const s = stats(ts, COST);
    console.log(`  ${name.padEnd(10)} n=${String(s.n).padStart(3)} win=${s.win.toFixed(1).padStart(5)}% mean=${s.mean.toFixed(2).padStart(6)}% hi=${stats(ts, HIGH).mean.toFixed(2)}%`);
  }
  row("POOLED 10 symbols", pool);
  // The desk risks 4% against the trade's own stop, caps a position at 10% of
  // equity, holds at most 8 and blocks a symbol for 120 minutes after a close.
  // Daily entries are days apart, so the cooldown cannot bind here; the stop,
  // slot and concentration caps can. Signals are placed in entry-date order
  // across symbols, the way one bot cycle would meet them.
  const START = 10_000, RISK = 4, SLOTS = 8, MAX_POS_PCT = 10, COOLDOWN_MS = 120 * 60000;
  let equity = START;
  const open: { freeAt: number; size: number; pnl: number; symbol: string }[] = [];
  const lastClose = new Map<string, number>();
  let taken = 0, noSlot = 0, cooling = 0, peakEquity = START, maxDD = 0;
  const ordered = [...pool].sort((a, b) => (a.tEntry || 0) - (b.tEntry || 0));
  for (const t of ordered) {
    const now = t.tEntry || 0, symbol = t.symbol || "";
    for (let k = open.length - 1; k >= 0; k--) {
      if (open[k].freeAt > now) continue;
      equity += open[k].pnl;
      open.splice(k, 1);
      peakEquity = Math.max(peakEquity, equity);
      maxDD = Math.max(maxDD, ((peakEquity - equity) / peakEquity) * 100);
    }
    if (open.length >= SLOTS) { noSlot++; continue; }
    if (now - (lastClose.get(symbol) ?? -Infinity) < COOLDOWN_MS) { cooling++; continue; }
    const stopDist = Math.abs(t.entry - (t.stop || 0));
    if (!(stopDist > 0)) continue;
    let size = ((equity * RISK) / 100 / stopDist) * t.entry;
    size = Math.min(capPositionSize(size, equity), (equity * MAX_POS_PCT) / 100);
    const occupied = open.reduce((sum, o) => sum + o.size, 0);
    size = Math.min(size, Math.max(0, equity - occupied) / Math.max(1, SLOTS - open.length));
    if (!(size >= 10)) { noSlot++; continue; }
    const sign = t.side === "long" ? 1 : -1;
    const ret = ((t.exit - t.entry) / t.entry) * sign - COST;
    open.push({ freeAt: t.tExit || now, size, pnl: size * ret, symbol });
    lastClose.set(symbol, t.tExit || now);
    taken++;
  }
  for (const o of open) equity += o.pnl;
  console.log(`  DESK $10k: risk ${RISK}%, max ${MAX_POS_PCT}% per position, ${SLOTS} slots, ${COOLDOWN_MS / 60000}m cooldown`);
  console.log(`  signals=${pool.length} taken=${taken} skipped(no slot/afford)=${noSlot} skipped(cooldown)=${cooling} end=$${equity.toFixed(0)} (${(((equity / START) - 1) * 100).toFixed(2)}%) maxDD=${maxDD.toFixed(2)}%`);
}

console.log("\n6) VCP contraction on the scored engine");
console.log("   A) daily entries — the engine's own gates, 2R exit (does it trade at all?)");
for (const filter of (want("6") ? ["none", "range", "both", "template"] : [])) {
  const pool: Trade[] = [];
  const blocked = { n: 0 };
  for (const s of SCORED) {
    const full = load(s);
    pool.push(...scoredDaily(full, s, filter, Math.floor(full.length * 0.75), blocked));
  }
  row(`daily vcp=${filter}`, pool);
  if (filter !== "none") console.log(`      ${filter} blocked ${blocked.n} daily bars`);
}
console.log("   B) 1h entries with the DAILY base read by time at the entry (2R exit, pooled OOS)");
for (const filter of (want("6") ? ["none", "range", "both", "template"] : [])) {
  const pool: Trade[] = [];
  const blocked = { n: 0 };
  for (const s of SCORED) {
    const hourly = load(s, "1h");
    const daily = load(s);
    const flags = vcpFlags(daily);
    pool.push(...scoredVcp(hourly, s, Math.floor(hourly.length * 0.75), filter, daily, flags, blocked));
  }
  row(`1h vcp=${filter}`, pool);
  if (filter !== "none") console.log(`      ${filter} blocked ${blocked.n} 1h entries the engine would have taken`);
}

console.log("\n7) Desk guards on V3 loose entries (ten Kraken daily series, 4% risk, 8 slots, 10% cap)");
if (want("7")) {
  const extra = ["ADAUSD", "DOTUSD", "LINKUSD", "LTCUSD", "BCHUSD", "ALGOUSD", "ATOMUSD", "AVAXUSDT", "XTZUSD", "XBTUSD"];
  const krBtc = loadKraken("XBTUSD");
  const pool: Trade[] = [];
  for (const name of extra) {
    const bars = loadKraken(name);
    if (bars.length < 400) continue;
    pool.push(...v3(splits(bars).oos, krBtc, "loose", "horizon", name));
  }
  deskRow("baseline", deskRun(pool), pool.length);
  deskRow("heat 8%", deskRun(pool, { heatPct: 8 }), pool.length);
  deskRow("heat 12%", deskRun(pool, { heatPct: 12 }), pool.length);
  deskRow("stale 2%", deskRun(pool, { gapPct: 2 }), pool.length);
  deskRow("heat 8 + stale 2", deskRun(pool, { heatPct: 8, gapPct: 2 }), pool.length);
  // The budget fires once in 49 out-of-sample entries, which says nothing either
  // way. The same run over the whole history — in sample, so it is read ONLY for
  // how often the budget binds and what it costs — gives the count something to
  // stand on. It is not a promotion measurement.
  const allPool: Trade[] = [];
  for (const name of extra) {
    const bars = loadKraken(name);
    if (bars.length < 400) continue;
    allPool.push(...v3(bars, krBtc, "loose", "horizon", name));
  }
  console.log("   all history (in sample — how often the guard binds, not a backtest):");
  deskRow("ALL baseline", deskRun(allPool), allPool.length);
  deskRow("ALL heat 8%", deskRun(allPool, { heatPct: 8 }), allPool.length);
  deskRow("ALL heat 6%", deskRun(allPool, { heatPct: 6 }), allPool.length);
}

console.log("\n8) Al Brooks' second entry (H2) in front of the scored engine (1h, 2R exit, pooled OOS)");
// every sixth 1h bar, then every bar: the coarse pass keeps the other sections
// comparable, the fine one is the H2 read — an H2 triggers on a single bar, so a
// six-bar sample never sees most of them and its count cannot settle anything
for (const step of (want("8") ? [6, 1] : [])) {
  console.log(`   entries sampled every ${step} bar${step > 1 ? "s" : ""}`);
  for (const mode of ["none", "h2", "h2trend"]) {
    const pool: Trade[] = [];
    const blocked = { n: 0 };
    for (const s of SCORED) {
      const hourly = load(s, "1h");
      pool.push(...scoredVcp(hourly, s, Math.floor(hourly.length * 0.75), mode, [], {}, blocked, step));
    }
    row(`h2=${mode}`, pool);
    if (mode !== "none") console.log(`      ${mode} blocked ${blocked.n} candidate bars`);
  }
}

// ten more names on their own 4h bars: a genuinely larger out-of-sample set,
// not the same five symbols again. The 4h bar is coarser than the 1h the cache
// holds, so this reads the same rule on a third timeframe — a robustness check
// rather than a second measurement of the same thing.
const K4H = ["ADAUSD", "DOTUSD", "LINKUSD", "LTCUSD", "BCHUSD", "ALGOUSD", "ATOMUSD", "AVAXUSDT", "XTZUSD", "XBTUSD"];
console.log("   ten Kraken symbols on 4h bars, every bar (independent names, OOS)");
for (const mode of (want("8") ? ["none", "h2"] : [])) {
  const pool: Trade[] = [];
  const blocked = { n: 0 };
  for (const name of K4H) {
    const bars = loadKraken4h(name);
    if (bars.length < 400) {
      console.log(`      ${name} skipped (${bars.length} bars)`);
      continue;
    }
    pool.push(...scoredVcp(bars, name, Math.floor(bars.length * 0.75), mode, [], {}, blocked, 1, 6));
  }
  row(`4h h2=${mode}`, pool);
  if (mode !== "none") console.log(`      ${mode} blocked ${blocked.n} candidate bars`);
}

console.log(`\nHarness defaults: harmonic target floor ${HARMONIC_ALGO.target_r}R, 1.5 ATR stop, confirmation on.`);
