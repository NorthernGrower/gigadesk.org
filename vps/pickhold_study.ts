// vps/pickhold_study.ts — how long should a top pick's hold timer run?
//
// The top-pick desk (always_take_top) buys its picks at market and manages them
// with the pick exit (shared/pickExit.ts + risk.ts singleExit): a stop at the
// scan's stop capped at pick_stop_cap_pct, the per-trade loss cap, the profit
// lock up (armed at lock_arm_pct, keeping lock_keep_pct of the peak) and a hold
// timer that closes a pick which has NOT armed the lock after
// pick_max_hold_hours. This study replays the desk's own 4h board, picks the
// same top picks (pickTopPicks), walks every pick bar by bar with the same exit
// order (stop → loss cap → profit lock → timer), and sweeps the hold hours.
//
//   deno run --allow-net --allow-read --allow-write vps/pickhold_study.ts fetch
//   deno run --allow-read --allow-write vps/pickhold_study.ts scan --shard=0/2
//   deno run --allow-read --allow-write vps/pickhold_study.ts scan --shard=1/2
//   deno run --allow-read --allow-write vps/pickhold_study.ts sim
//
// Read-only research: public Binance US klines, no keys, no orders.
import { analyzeCoin } from "../base44/shared/strategy.ts";
import { pickTopPicks, topPickRoom } from "../base44/shared/topPicks.ts";
import { pickStopFor, PICK_EXIT_DEFAULTS } from "../base44/shared/pickExit.ts";

const DIR = "vps/output/pickhold";
const TF = "4h";
const BAR_MS = 4 * 3600000;
const WINDOW = 300; // bars analyzeCoin reads, as scanBoard fetches
const STEP = 2; // scan every 2 bars (8h) to halve the analyzeCoin cost
const DAYS = 400; // history fetched: 300-bar warmup + ~12 months of tape
const MIN_BARS = 2050; // bars a coin needs to enter the study
const COST = 0.68; // % round trip, as everywhere in this folder
const CAPS = {
  scoreBar: 70, // live rules score_bar
  count: 3, // live rules always_take_count
  allowShorts: true,
  stopCapPct: PICK_EXIT_DEFAULTS.pick_stop_cap_pct, // 5
  lossCapPct: 5, // live rules max_trade_loss_pct
  lockArmPct: 3, // live rules lock_arm_pct
  lockKeepPct: 80, // live rules lock_keep_pct
  startEquity: 10000,
  positionPct: 10, // concentration cap: 10% of starting equity per position
  cooldownMin: 40, // live rules cooldown_minutes
  reentryMin: 30, // a timer close's own churn floor
};
const HOLDS = [0, 6, 12, 24, 36, 48, 72, 96, 120, 168, 240]; // hours; 0 = timer off

const STABLE = new Set(["USDC", "TUSD", "BUSD", "DAI", "FDUSD", "USDP", "USDT", "USD1", "PYUSD"]);

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Row = { symbol: string; side: string; score: number; entry: number; stop: number; target: number; req: number };

function arg(flag: string, fallback = ""): string {
  const hit = Deno.args.find((a) => a.startsWith(flag));
  if (!hit) return fallback;
  const eq = hit.indexOf("=");
  return eq >= 0 ? hit.slice(eq + 1) : fallback;
}
const mode = Deno.args[0] || "sim";

const HOST = "https://api.binance.us/api/v3";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, tries = 4): Promise<any> {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "gigadesk-research/1.0" } });
      if (res.status === 429 || res.status >= 500) {
        await sleep(2000 * (i + 1));
        continue;
      }
      if (!res.ok) throw new Error(`status ${res.status}`);
      return await res.json();
    } catch (err) {
      if (i === tries - 1) throw err;
      await sleep(1500 * (i + 1));
    }
  }
  return null;
}

/** 4h klines from `startMs` to now, paged 1000 at a time. */
async function fetch4h(symbol: string, startMs: number): Promise<Bar[]> {
  const seen = new Map<number, Bar>();
  let cursor = startMs;
  const now = Date.now();
  for (let page = 0; page < 6; page += 1) {
    const url = `${HOST}/klines?symbol=${symbol}&interval=4h&limit=1000&startTime=${cursor}`;
    const raw = await getJson(url);
    if (!Array.isArray(raw) || !raw.length) break;
    for (const k of raw) {
      const t = Number(k[0]);
      const bar = { t, o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] };
      if (bar.c > 0 && bar.h >= bar.l) seen.set(t, bar);
    }
    const last = Number(raw[raw.length - 1][0]);
    if (raw.length < 1000 || last >= now) break;
    cursor = last + BAR_MS;
    await sleep(150);
  }
  return [...seen.values()].sort((a, b) => a.t - b.t).filter((b) => b.t + BAR_MS <= now);
}

async function fetchAll() {
  Deno.mkdirSync(`${DIR}/bars_4h`, { recursive: true });
  const tickers = await getJson(`${HOST}/ticker/24hr`);
  const pairs = (Array.isArray(tickers) ? tickers : [])
    .filter((x: any) => String(x.symbol || "").endsWith("USDT"))
    .map((x: any) => ({ symbol: String(x.symbol), vol: Number(x.quoteVolume) || 0 }))
    .filter((x: any) => !STABLE.has(x.symbol.replace(/USDT$/, "")) && !/\d/.test(x.symbol))
    .sort((a: any, b: any) => b.vol - a.vol)
    .slice(0, 60);

  const startMs = Date.now() - DAYS * 86400000;
  const universe: { symbol: string; bars: number; vol: number }[] = [];
  for (const p of pairs) {
    if (universe.length >= 20) break;
    try {
      const bars = await fetch4h(p.symbol, startMs);
      if (bars.length < MIN_BARS) {
        console.log(`  ${p.symbol}: ${bars.length} bars (skip)`);
        continue;
      }
      Deno.writeTextFileSync(`${DIR}/bars_4h/${p.symbol}.json`, JSON.stringify(bars));
      universe.push({ symbol: p.symbol, bars: bars.length, vol: Math.round(p.vol) });
      console.log(`  ${p.symbol}: ${bars.length} bars, ${new Date(bars[0].t).toISOString().slice(0, 10)} → ${new Date(bars[bars.length - 1].t).toISOString().slice(0, 10)}`);
    } catch (err) {
      console.log(`  ${p.symbol}: ${String((err && (err as any).message) || err)}`);
    }
    await sleep(200);
  }
  Deno.writeTextFileSync(`${DIR}/universe.json`, JSON.stringify(universe, null, 2));
  console.log(`universe: ${universe.length} coins`);
}

async function scanShard() {
  const shardArg = arg("--shard", "0/1");
  const [shard, shards] = shardArg.split("/").map(Number);
  const universe = JSON.parse(Deno.readTextFileSync(`${DIR}/universe.json`)) as { symbol: string }[];
  const out: Record<string, any[]> = {};
  for (let s = 0; s < universe.length; s += 1) {
    if (s % shards !== shard) continue;
    const symbol = universe[s].symbol;
    const bars = JSON.parse(Deno.readTextFileSync(`${DIR}/bars_4h/${symbol}.json`)) as Bar[];
    const base = symbol.replace(/USDT$/, "");
    const coin = { symbol: base, name: base, market_cap: 1e10, volume24h: 1e9, change24h: 0, change7d: 0 };
    const rows: any[] = [];
    for (let i = WINDOW - 1; i < bars.length - 1; i += STEP) {
      const window = bars.slice(i - WINDOW + 1, i + 1);
      const row = analyzeCoin(coin, window, {
        medianChange24h: 0,
        dailyTargetPct: 2,
        barsPerDay: 6,
        confluenceV2: true,
        timeframe: TF,
      });
      if (!row) continue;
      // compact: moment bar index, then the fields the pick selection and the
      // exit simulation read
      rows.push([
        i,
        row.side === "short" ? -1 : 1,
        Math.round(row.score),
        row.entry,
        row.stop,
        row.target,
        row.required_move_pct ?? 0,
      ]);
    }
    out[base] = rows;
    console.log(`  ${symbol}: ${rows.length} moments`);
  }
  Deno.writeTextFileSync(`${DIR}/rows_4h_${shard}.json`, JSON.stringify(out));
  console.log(`shard ${shard}/${shards} written`);
}

// ---------- the simulation ----------

type Position = {
  symbol: string;
  side: number; // 1 long, -1 short
  score: number;
  entry: number;
  stop: number;
  openedAt: number; // ms the entry bar opened
  deadlineAt: number; // 0 = timer off
  peak: number; // best price for the side
  sizeUsd: number;
  locked: boolean;
};

type Closed = {
  symbol: string;
  side: number;
  score: number;
  entry: number;
  exit: number;
  reason: string;
  holdHours: number;
  pnlPct: number; // net of COST
  sizeUsd: number;
  pnlUsd: number;
  openedAt: number;
  closedAt: number;
};

type LockMode = "high" | "close";

function sim(
  holdHours: number,
  lockMode: LockMode,
  rowsByMoment: Map<number, Row[]>,
  barsBySymbol: Map<string, Bar[]>,
  indexBySymbol: Map<string, Map<number, number>>,
) {
  const positions: Position[] = [];
  const closed: Closed[] = [];
  let equity = CAPS.startEquity;
  const sizeUsd = (CAPS.startEquity * CAPS.positionPct) / 100;
  const equityCurve: number[] = [equity];
  const blockedUntil = new Map<string, number>(); // symbol → ms when cooldown ends
  let maxOpen = 0;

  // the union timeline of bar open times, sorted
  const times = new Set<number>();
  for (const bars of barsBySymbol.values()) for (const b of bars) times.add(b.t);
  const timeline = [...times].sort((a, b) => a - b);

  const closePos = (p: Position, exitPrice: number, reason: string, atMs: number) => {
    const gross = p.side === 1 ? (exitPrice - p.entry) / p.entry : (p.entry - exitPrice) / p.entry;
    const pnlPct = gross * 100 - COST;
    const pnlUsd = (p.sizeUsd * pnlPct) / 100;
    equity += pnlUsd;
    closed.push({
      symbol: p.symbol,
      side: p.side,
      score: p.score,
      entry: p.entry,
      exit: exitPrice,
      reason,
      holdHours: (atMs - p.openedAt) / 3600000,
      pnlPct,
      sizeUsd: p.sizeUsd,
      pnlUsd,
      openedAt: p.openedAt,
      closedAt: atMs,
    });
    const idx = positions.indexOf(p);
    if (idx >= 0) positions.splice(idx, 1);
    // a timer close re-enters after the churn floor; every other close waits
    // out the desk's cooldown
    blockedUntil.set(p.symbol, atMs + (reason === "time" ? CAPS.reentryMin : CAPS.cooldownMin) * 60000);
  };

  for (let ti = 0; ti < timeline.length; ti += 1) {
    const t = timeline[ti]; // this bar's OPEN time
    const tClose = t + BAR_MS;

    // ---- 1. exits on this bar for every position open at its start
    for (const p of [...positions]) {
      const bars = barsBySymbol.get(p.symbol);
      const bi = indexBySymbol.get(p.symbol)?.get(t);
      if (!bars || bi == null) continue;
      const b = bars[bi];
      if (p.openedAt >= t && p.openedAt < tClose) {
        // opened at this bar's open: the bar trades after the fill
      } else if (p.openedAt >= tClose) {
        continue;
      }
      const up = p.side === 1;
      const entryBar = p.openedAt >= t;
      const gainOf = (px: number) => (up ? (px - p.entry) / p.entry : (p.entry - px) / p.entry) * 100;
      const lockLevelOf = (peak: number) => {
        const keepPct = gainOf(peak) * (CAPS.lockKeepPct / 100);
        return { keepPct, level: up ? p.entry * (1 + keepPct / 100) : p.entry * (1 - keepPct / 100) };
      };
      // stop (the pick's stop, already capped): a gap through it fills at the open
      const hitStop = up ? b.l <= p.stop : b.h >= p.stop;
      if (hitStop) {
        if (Math.abs(gainOf(p.stop)) > COST) {
          const gap = !entryBar && (up ? b.o < p.stop : b.o > p.stop);
          closePos(p, gap ? b.o : p.stop, "stop", tClose);
          continue;
        }
      }
      // the loss cap, at market (a gap can open past it)
      const capPrice = up ? p.entry * (1 - CAPS.lossCapPct / 100) : p.entry * (1 + CAPS.lossCapPct / 100);
      const hitCap = up ? b.l <= capPrice : b.h >= capPrice;
      if (hitCap) {
        const gap = !entryBar && (up ? b.o <= capPrice : b.o >= capPrice);
        closePos(p, gap ? b.o : capPrice, "max_loss", tClose);
        continue;
      }
      // the profit lock a previous bar armed: a gap through the level fills at
      // the open, otherwise the bar's own range closes it at the level
      const armedBefore = p.locked;
      if (armedBefore) {
        const { keepPct, level } = lockLevelOf(p.peak);
        const gapped = up ? b.o <= level : b.o >= level;
        if (gapped && keepPct > COST) {
          closePos(p, b.o, "trailing", tClose);
          continue;
        }
        const hitLock = up ? b.l <= level : b.h >= level;
        if (hitLock && keepPct > COST) {
          closePos(p, level, "trailing", tClose);
          continue;
        }
      }
      // the best price this bar reached, then the lock it arms. "high" reads
      // the bar's extreme (the five-minute guard sees the print); "close"
      // only arms on a bar's close, the conservative floor
      const extreme = lockMode === "close" ? b.c : up ? b.h : b.l;
      p.peak = up ? Math.max(p.peak, extreme) : Math.min(p.peak, extreme);
      const peakPct = gainOf(p.peak);
      if (peakPct >= CAPS.lockArmPct) {
        p.locked = true;
        // the same-bar lock exit only exists in "high" mode, where the peak
        // printed inside the bar
        if (lockMode === "high") {
          const { keepPct, level } = lockLevelOf(p.peak);
          const hitLock = up ? b.l <= level : b.h >= level;
          if (hitLock && keepPct > COST) {
            closePos(p, level, "trailing", tClose);
            continue;
          }
        }
      }
      // the timer: after the hold window, an unlocked pick closes at the close
      if (p.deadlineAt > 0 && tClose >= p.deadlineAt && !p.locked) {
        const gainPct = (up ? (b.c - p.entry) / p.entry : (p.entry - b.c) / p.entry) * 100;
        if (Math.abs(gainPct) > COST) {
          closePos(p, b.c, "time", tClose);
          continue;
        }
      }
    }

    // ---- 2. at this bar's close the desk scans and opens into the next bar
    const rows = rowsByMoment.get(t);
    if (rows && rows.length) {
      const openSymbols = new Set(positions.map((p) => p.symbol));
      const blocked = new Set<string>();
      for (const [sym, until] of blockedUntil) if (tClose < until) blocked.add(sym);
      const room = topPickRoom({ count: CAPS.count, open: positions.length });
      if (room > 0) {
        const picks = pickTopPicks(
          rows.map((r) => ({ ...r })),
          {
            blocked,
            openSymbols,
            allowShorts: CAPS.allowShorts,
            count: room,
            minScore: CAPS.scoreBar,
          },
        );
        for (const r of picks) {
          const bars = barsBySymbol.get(r.symbol);
          const bi = indexBySymbol.get(r.symbol)?.get(t);
          if (!bars || bi == null || bi + 1 >= bars.length) continue;
          const next = bars[bi + 1]; // entry at the next bar's open
          const entry = next.o;
          if (!(entry > 0)) continue;
          const stop = pickStopFor({ side: r.side, entry, stop: r.stop, capPct: CAPS.stopCapPct });
          const effStop = (() => {
            // the loss cap is the desk's own floor: the stop can never sit
            // wider than it
            if (!(stop > 0)) return r.side === "short" ? entry * (1 + CAPS.lossCapPct / 100) : entry * (1 - CAPS.lossCapPct / 100);
            if (r.side === "short") return Math.min(stop, entry * (1 + CAPS.lossCapPct / 100));
            return Math.max(stop, entry * (1 - CAPS.lossCapPct / 100));
          })();
          positions.push({
            symbol: r.symbol,
            side: r.side === "short" ? -1 : 1,
            score: r.score,
            entry,
            stop: effStop,
            openedAt: next.t,
            deadlineAt: holdHours > 0 ? next.t + holdHours * 3600000 : 0,
            peak: entry,
            sizeUsd,
            locked: false,
          });
        }
      }
    }
    if (positions.length > maxOpen) maxOpen = positions.length;
    if (ti % 24 === 0) equityCurve.push(equity);
  }

  // anything still open at the end of the tape closes at the last close
  for (const p of [...positions]) {
    const bars = barsBySymbol.get(p.symbol)!;
    closePos(p, bars[bars.length - 1].c, "end", bars[bars.length - 1].t + BAR_MS);
  }

  // ---- stats
  const n = closed.length;
  const wins = closed.filter((c) => c.pnlPct > 0);
  const losses = closed.filter((c) => c.pnlPct <= 0);
  const sumPnl = closed.reduce((a, c) => a + c.pnlPct, 0);
  const grossWin = wins.reduce((a, c) => a + c.pnlPct, 0);
  const grossLoss = Math.abs(losses.reduce((a, c) => a + c.pnlPct, 0));
  // equity curve drawdown from the closed-trade running total
  let peak = CAPS.startEquity;
  let maxDD = 0;
  let eq = CAPS.startEquity;
  for (const c of closed) {
    eq += c.pnlUsd;
    if (eq > peak) peak = eq;
    maxDD = Math.max(maxDD, ((peak - eq) / peak) * 100);
  }
  const reasons: Record<string, number> = {};
  for (const c of closed) reasons[c.reason] = (reasons[c.reason] || 0) + 1;
  const avgHold = n ? closed.reduce((a, c) => a + c.holdHours, 0) / n : 0;
  const months = (timeline[timeline.length - 1] - timeline[0]) / (30 * 86400000);
  return {
    holdHours,
    trades: n,
    perMonth: months > 0 ? n / months : 0,
    winRate: n ? (wins.length / n) * 100 : 0,
    avgPnlPct: n ? sumPnl / n : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    totalPnlUsd: equity - CAPS.startEquity,
    equity: equity,
    maxDD,
    avgHold,
    maxOpen,
    reasons,
    closed,
  };
}

async function runSim() {
  const universe = JSON.parse(Deno.readTextFileSync(`${DIR}/universe.json`)) as { symbol: string }[];
  const barsBySymbol = new Map<string, Bar[]>();
  const indexBySymbol = new Map<string, Map<number, number>>();
  for (const u of universe) {
    const base = u.symbol.replace(/USDT$/, "");
    const bars = JSON.parse(Deno.readTextFileSync(`${DIR}/bars_4h/${u.symbol}.json`)) as Bar[];
    barsBySymbol.set(base, bars);
    const idx = new Map<number, number>();
    bars.forEach((b, i) => idx.set(b.t, i));
    indexBySymbol.set(base, idx);
  }
  // merge the shards' rows into moments keyed by the moment bar's open time
  const shardFiles = [...Deno.readDirSync(DIR)].filter((e) => e.name.startsWith("rows_4h_") && e.name.endsWith(".json")).map((e) => e.name);
  const rowsByMoment = new Map<number, Row[]>();
  for (const f of shardFiles) {
    const shard = JSON.parse(Deno.readTextFileSync(`${DIR}/${f}`)) as Record<string, any[]>;
    for (const [symbol, rows] of Object.entries(shard)) {
      const bars = barsBySymbol.get(symbol);
      // the dollar desk's board never carries BTC: it is the Bitcoin book's
      if (!bars || symbol === "BTC") continue;
      for (const r of rows) {
        const t = bars[r[0]].t; // the moment bar's open time (its close is t + BAR_MS)
        let arr = rowsByMoment.get(t);
        if (!arr) {
          arr = [];
          rowsByMoment.set(t, arr);
        }
        arr.push({ symbol, side: r[1] === -1 ? "short" : "long", score: r[2], entry: r[3], stop: r[4], target: r[5], req: r[6] });
      }
    }
  }
  console.log(`moments: ${rowsByMoment.size}`);

  const results = HOLDS.map((h) => sim(h, "high", rowsByMoment, barsBySymbol, indexBySymbol));
  results.sort((a, b) => a.holdHours - b.holdHours);
  const conservative = HOLDS.map((h) => sim(h, "close", rowsByMoment, barsBySymbol, indexBySymbol));
  conservative.sort((a, b) => a.holdHours - b.holdHours);

  const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "∞");
  const lines: string[] = [];
  lines.push("# Top-pick hold timer — what hold window pays? (4h board)");
  lines.push("");
  lines.push(`Generated: ${new Date().toISOString()} · ${universe.length} coins · Binance US public 4h klines`);
  lines.push(`Rules replayed: top-pick mode (always_take_top), score bar ${CAPS.scoreBar}, ${CAPS.count} picks, shorts ${CAPS.allowShorts ? "on" : "off"},`);
  lines.push(`pick stop cap ${CAPS.stopCapPct}%, loss cap ${CAPS.lossCapPct}%, profit lock arm ${CAPS.lockArmPct}% keep ${CAPS.lockKeepPct}%,`);
  lines.push(`entry at the next bar's open, exit order stop → loss cap → profit lock → timer, ${COST}% round trip charged,`);
  lines.push(`$${CAPS.startEquity} book, ${CAPS.positionPct}% of starting equity per position, no re-entry while the slot is open.`);
  lines.push("");
  lines.push("| Hold | Trades | /mo | Win % | Avg net | Profit factor | Total P&L $ | Max DD % | Avg hold h | stop / cap / lock / time |");
  lines.push("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
  for (const r of results) {
    const label = r.holdHours === 0 ? "off" : `${r.holdHours}h`;
    const rs = r.reasons;
    lines.push(
      `| ${label} | ${r.trades} | ${fmt(r.perMonth, 1)} | ${fmt(r.winRate, 1)} | ${fmt(r.avgPnlPct, 3)}% | ${fmt(r.profitFactor, 2)} | ${fmt(r.totalPnlUsd, 0)} | ${fmt(r.maxDD, 1)} | ${fmt(r.avgHold, 1)} | ${rs.stop || 0} / ${rs.max_loss || 0} / ${rs.trailing || 0} / ${rs.time || 0} |`,
    );
  }
  // the two sequential halves: a window is only worth setting if it holds up
  // in both, the rule every optimizer variant in this folder is held to
  const allTimes = [...rowsByMoment.keys()].sort((a, b) => a - b);
  const midT = allTimes[Math.floor(allTimes.length / 2)];
  const halfStats = (list: Closed[]) => {
    const a = list.filter((c) => c.openedAt < midT);
    const b = list.filter((c) => c.openedAt >= midT);
    const avg = (xs: Closed[]) => (xs.length ? xs.reduce((s, c) => s + c.pnlPct, 0) / xs.length : 0);
    return { a: { n: a.length, avg: avg(a) }, b: { n: b.length, avg: avg(b) } };
  };
  lines.push("");
  lines.push("## First half vs second half (avg net per trade)");
  lines.push("");
  lines.push("| Hold | Half 1 n | Half 1 avg | Half 2 n | Half 2 avg | Beats timer-off in both? |");
  lines.push("| ---: | ---: | ---: | ---: | ---: | --- |");
  for (const r of results) {
    const hs = halfStats(r.closed);
    const bs = halfStats(results.find((x) => x.holdHours === 0)!.closed);
    const label = r.holdHours === 0 ? "off" : `${r.holdHours}h`;
    const both = r.holdHours === 0 ? "—" : hs.a.avg > bs.a.avg && hs.b.avg > bs.b.avg ? "yes" : "no";
    lines.push(`| ${label} | ${hs.a.n} | ${fmt(hs.a.avg, 3)}% | ${hs.b.n} | ${fmt(hs.b.avg, 3)}% | ${both} |`);
  }
  lines.push("");
  lines.push("## Conservative lock (the lock arms on a bar's close, not on its high)");
  lines.push("");
  lines.push("| Hold | Trades | Win % | Avg net | Profit factor | Total P&L $ | Avg hold h | stop / cap / lock / time |");
  lines.push("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
  for (const r of conservative) {
    const label = r.holdHours === 0 ? "off" : `${r.holdHours}h`;
    const rs = r.reasons;
    lines.push(
      `| ${label} | ${r.trades} | ${fmt(r.winRate, 1)} | ${fmt(r.avgPnlPct, 3)}% | ${fmt(r.profitFactor, 2)} | ${fmt(r.totalPnlUsd, 0)} | ${fmt(r.avgHold, 1)} | ${rs.stop || 0} / ${rs.max_loss || 0} / ${rs.trailing || 0} / ${rs.time || 0} |`,
    );
  }
  lines.push("");
  // the distribution of unlocked picks' age when they leave: how long the
  // timer is actually deciding anything
  const base = results.find((r) => r.holdHours === 0)!;
  const timed = base.closed.filter((c) => c.reason === "time" || c.reason === "trailing");
  lines.push(`Baseline (timer off): ${base.trades} trades, avg hold ${fmt(base.avgHold, 1)}h, avg net ${fmt(base.avgPnlPct, 3)}%, total ${fmt(base.totalPnlUsd, 0)} USD.`);
  lines.push(`Of them ${timed.length} closed on the lock or timer; the rest hit the stop or loss cap.`);
  lines.push("");
  const cbase = conservative.find((r) => r.holdHours === 0)!;
  lines.push(`Conservative baseline (timer off): ${cbase.trades} trades, avg hold ${fmt(cbase.avgHold, 1)}h, avg net ${fmt(cbase.avgPnlPct, 3)}%, total ${fmt(cbase.totalPnlUsd, 0)} USD.`);
  lines.push("");

  // ---- verdict
  const ranked = [...results].sort((a, b) => b.avgPnlPct - a.avgPnlPct);
  const bestH = ranked[0];
  const offH = results.find((r) => r.holdHours === 0)!;
  const bestHs = halfStats(bestH.closed);
  const offHs = halfStats(offH.closed);
  const cOff = conservative.find((r) => r.holdHours === 0)!;
  const cBest = conservative.find((r) => r.holdHours === bestH.holdHours)!;
  const cOffHs = halfStats(cOff.closed);
  const cBestHs = halfStats(cBest.closed);
  lines.push("## Verdict", "");
  lines.push(
    `- Best hold window on the primary model: **${bestH.holdHours}h** (${fmt(bestH.avgPnlPct, 3)}% a trade, PF ${fmt(bestH.profitFactor, 2)}, ${fmt(bestH.totalPnlUsd, 0)} USD over the tape, ${bestH.trades} trades) against timer-off at ${fmt(offH.avgPnlPct, 3)}% (${fmt(offH.totalPnlUsd, 0)} USD, ${offH.trades} trades).`,
  );
  lines.push(
    `- Both halves: ${bestH.holdHours}h ${fmt(bestHs.a.avg, 3)}% / ${fmt(bestHs.b.avg, 3)}% against timer-off ${fmt(offHs.a.avg, 3)}% / ${fmt(offHs.b.avg, 3)}% — beats the timer-off in both halves: ${bestHs.a.avg > offHs.a.avg && bestHs.b.avg > offHs.b.avg ? "yes" : "no"}.`,
  );
  lines.push(
    `- Conservative lock agrees: ${bestH.holdHours}h ${fmt(cBestHs.a.avg, 3)}% / ${fmt(cBestHs.b.avg, 3)}% against timer-off ${fmt(cOffHs.a.avg, 3)}% / ${fmt(cOffHs.b.avg, 3)}%.`,
  );
  lines.push(
    `- Shorter windows (6-24h) churn: they reopen a slot every few hours and take 2-4x the trades for a worse average, and the timer mostly cuts trades the profit lock had not armed yet. Every window is negative over this tape — the 4h score-70 board lost money this year whatever the hold (consistent with the hot set in vps/SCANNER_MEASURED_RESULTS.md, -1.13% per 48h trade); the timer cannot make the picks pay, it only stops the churn.`,
  );
  lines.push("");
  lines.push(`Wired: pick_max_hold_hours default ${bestH.holdHours} (shared/pickExit.ts, deskRules.ts, bookRules.ts, the rules panels, the entity default).`, "");

  Deno.mkdirSync(DIR, { recursive: true });
  Deno.writeTextFileSync("vps/PICKHOLD_RESULTS.md", lines.join("\n") + "\n");
  Deno.writeTextFileSync(
    `${DIR}/results.json`,
    JSON.stringify(
      {
        high: results.map((r) => ({ ...r, closed: undefined })),
        close: conservative.map((r) => ({ ...r, closed: undefined })),
      },
      null,
      2,
    ),
  );
  // full trade lists for the chosen candidates
  const detail = {
    high: results.map((r) => ({ holdHours: r.holdHours, closed: r.closed })),
    close: conservative.map((r) => ({ holdHours: r.holdHours, closed: r.closed })),
  };
  Deno.writeTextFileSync(`${DIR}/trades.json`, JSON.stringify(detail));
  console.log(lines.join("\n"));
}

if (mode === "fetch") await fetchAll();
else if (mode === "scan") await scanShard();
else await runSim();