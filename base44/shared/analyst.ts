// The desk analyst's arithmetic. Pure on purpose: nothing here reads the
// network, a model or a database, so every figure can be unit-tested under Deno
// in vps/analyst_selftest.ts. The callers do the reads and pass the rows in.
//
// The division of labour is the whole point. This file computes every number.
// The model reads them back and writes prose. Nothing the model writes is
// executed, and the response schema it answers to carries no numeric field, so
// an invented figure can never arrive on screen dressed up as a measurement.
//
// The analyst is a helper. Its setups, alerts and BTC read are shown beside the
// desk; nothing here is fed into what the desk buys, sells, sizes or skips.

import { entryReady } from "./topPicks.ts";
import { btcTrendUp, closedBars } from "./v3algo.ts";
import { atr, pivots, swingTrend } from "./indicators.ts";
import { chartPattern } from "./patterns.ts";
import { elliottRead, fibRead, zoneRead } from "./confluence.ts";

const round = (n: any, d = 2) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;
const text = (value: any, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const DAY_MS = 86400000;

/**
 * The classic patterns a chart reader is taught to name, with the direction each
 * one is drawn in on the TradingView "trading patterns" cheat sheet (18 named
 * drawings; the idea's title says 20). The directions are the sheet's drawings,
 * not a claim: a channel or a triangle resolves either way, and Gartley and
 * Cypher take their direction from where price is in the leg. This list is the
 * vocabulary the analyst may choose from — a name outside it is dropped, so the
 * note can never invent a pattern the desk has no word for.
 */
export const PATTERN_VOCABULARY: { name: string; family: string; direction: string }[] = [
  { name: "Pennant", family: "continuation", direction: "either" },
  { name: "Megaphone", family: "continuation", direction: "either" },
  { name: "Bearish Flag", family: "continuation", direction: "bearish" },
  { name: "Bullish Flag", family: "continuation", direction: "bullish" },
  { name: "Channel", family: "continuation", direction: "either" },
  { name: "Symmetrical Triangle", family: "neutral", direction: "either" },
  { name: "Descending Triangle", family: "neutral", direction: "either" },
  { name: "Ascending Triangle", family: "neutral", direction: "either" },
  { name: "Diamond", family: "reversal", direction: "either" },
  { name: "Livermore Cylinder", family: "reversal", direction: "bullish" },
  { name: "Double Top", family: "reversal", direction: "bearish" },
  { name: "Double Bottom", family: "reversal", direction: "bullish" },
  { name: "Head and Shoulders", family: "reversal", direction: "bearish" },
  { name: "Cup and Handle", family: "reversal", direction: "bullish" },
  { name: "Descending Wedge", family: "special", direction: "bullish" },
  { name: "Ascending Wedge", family: "special", direction: "bearish" },
  { name: "Gartley", family: "special", direction: "bearish" },
  { name: "Cypher", family: "special", direction: "bullish" },
];

/** The pattern names the note may use, and the one word for none of them. */
export const PATTERN_NAMES = PATTERN_VOCABULARY.map((p) => p.name);

/** Alternating swings: two highs in a row keep the higher, lows the lower. */
function alternateSwings(list: any[]): any[] {
  const out: any[] = [];
  for (const p of list) {
    const prev = out[out.length - 1];
    if (prev && prev.kind === p.kind) {
      if ((p.kind === "high" && p.price > prev.price) || (p.kind === "low" && p.price < prev.price)) {
        out[out.length - 1] = p;
      }
    } else out.push(p);
  }
  return out;
}

/**
 * The big picture, computed rather than guessed: the last six swings with how
 * long ago each printed, the trend they make, where price sits in the last 60
 * bars, the Elliott wave the impulse rules allow (and the level that kills it),
 * the Fibonacci phase, the nearest strong zone, and the chart pattern our own
 * detector named. All of it is arithmetic on the candles — the analyst reads it
 * and puts words to it, which is the one job the hard code cannot do: saying
 * which classic pattern the shape resembles, and where the code and the eye
 * disagree. Pure, so the shape can be unit-tested.
 */
export function structureRead(input: any) {
  const rows = Array.isArray(input && input.candles) ? input.candles : [];
  const bars = rows.filter((c: any) => c && Number(c.c) > 0 && Number(c.h) >= Number(c.l));
  if (bars.length < 45) return null;
  const last = bars[bars.length - 1];
  const price = Number(input && input.price) || Number(last.c);
  if (!(price > 0)) return null;
  const pv = alternateSwings(pivots(bars, 2));
  if (pv.length < 3) return null;

  const dp = (v: number) => round(v, Math.abs(v) < 1 ? 8 : 2);
  const long = elliottRead(pv, 1);
  const short = elliottRead(pv, -1);
  const fib = fibRead(pv, price, 1);
  const zones = zoneRead(pv, price);
  const pattern = chartPattern(pv, bars, price);
  // atr() is a series: the last finite value is the current one
  const atrLine = atr(bars, 14);
  const atrNow = Number(Array.isArray(atrLine) ? atrLine[atrLine.length - 1] : atrLine) || 0;
  const window = bars.slice(-60);
  const high = Math.max(...window.map((b: any) => Number(b.h)));
  const low = Math.min(...window.map((b: any) => Number(b.l)));
  // the swing that would invalidate an up count is the last low under price, and
  // the last high over it for a down count: the levels the note may name
  const lastLowBelow = [...pv].reverse().find((p: any) => p.kind === "low" && p.price < price);
  const lastHighAbove = [...pv].reverse().find((p: any) => p.kind === "high" && p.price > price);

  return {
    price: dp(price),
    trend: swingTrend(pv),
    atr_pct: round((atrNow / price) * 100, 2),
    last_6_swings: pv.slice(-6).map((p: any) => ({
      kind: p.kind,
      price: dp(Number(p.price)),
      bars_ago: bars.length - 1 - Number(p.i),
    })),
    range_60: {
      high: dp(high),
      low: dp(low),
      position_pct: high > low ? round(((price - low) / (high - low)) * 100, 0) : 50,
    },
    elliott_long: { scenario: long.scenario, wave: long.wave ?? null, rules: long.rules === true },
    elliott_short: { scenario: short.scenario, wave: short.wave ?? null, rules: short.rules === true },
    invalidation_long: lastLowBelow ? dp(Number(lastLowBelow.price)) : null,
    invalidation_short: lastHighAbove ? dp(Number(lastHighAbove.price)) : null,
    fib: { phase: fib.phase, retracement: fib.retracement == null ? null : round(fib.retracement, 3) },
    zones: {
      support: zones.strong_support == null ? null : dp(zones.strong_support),
      resistance: zones.strong_resistance == null ? null : dp(zones.strong_resistance),
      at_support: zones.at_support === true,
      at_resistance: zones.at_resistance === true,
    },
    detected_pattern: pattern && pattern.name && pattern.name !== "none"
      ? { name: pattern.name, bias: pattern.bias || null }
      : null,
  };
}

/**
 * What each entry source was measured to do, and where the number came from.
 * Only a source listed here gets a verdict. Top picks never do: they are judged
 * by their trade card and the exit rules, not against a backtest. Gated entries
 * have no measured figure yet, so they report their numbers with no verdict.
 */
export const EXPECTATIONS: Record<string, { label: string; per_trade_pct: number; trades_per_year: number; source: string }> = {
  v3: {
    label: "V3 loose",
    per_trade_pct: 7.44,
    trades_per_year: 52,
    source: "RELAXATION_LADDER.md — loose profile, out of sample, 4 of 6 folds positive",
  },
};

/** Trades a source needs before its verdict is worth reading. Below it the
 *  report still prints the numbers and says they are too few to judge. */
export const MIN_TRADES_FOR_VERDICT = 20;

/** The entry sources a desk can produce, in the order the report lists them. */
export const SOURCES = ["v3", "harmonic", "gated", "top_pick"];

/** Which entry source a closed trade came from, defaulting to the scored gates. */
export function sourceOf(trade: any): string {
  const src = String((trade && trade.entry_source) || "");
  return src === "v3" || src === "harmonic" || src === "top_pick" ? src : "gated";
}

function medianOf(values: number[]) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function groupStats(trades: any[]) {
  const pcts = trades.map((t) => Number(t.pnl_pct) || 0);
  // a break-even close is not a win: the memory in learn.ts counts it as one,
  // but a briefing that flatters the desk is worse than no briefing
  const wins = trades.filter((t) => (Number(t.pnl_usd) || 0) > 0).length;
  return {
    trades: trades.length,
    mean_pct: trades.length ? round(pcts.reduce((a, v) => a + v, 0) / trades.length) : 0,
    median_pct: round(medianOf(pcts)),
    win_rate: trades.length ? Math.round((wins / trades.length) * 100) : 0,
    best_pct: trades.length ? round(Math.max(...pcts)) : 0,
    worst_pct: trades.length ? round(Math.min(...pcts)) : 0,
    booked_usd: round(trades.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0)),
  };
}

/**
 * How each source is doing against what it was measured to do. This is the
 * decay monitor: a live desk that drifts away from its backtest is the one
 * thing a paper run can catch early, and it is the only figure here that is
 * allowed to carry a verdict.
 */
export function decayReport(trades: any[], options: any = {}) {
  const rows = Array.isArray(trades) ? trades : [];
  const minTrades =
    Number(options.minTrades) > 0 ? Math.round(Number(options.minTrades)) : MIN_TRADES_FOR_VERDICT;
  const groups = SOURCES.map((source) => {
    const own = rows.filter((t) => sourceOf(t) === source);
    const stats = groupStats(own);
    const expectation = EXPECTATIONS[source] || null;
    let verdict = "unmeasured";
    // top picks are never judged against a backtest, so they get no verdict
    // at all rather than a "no expectation" line
    if (source === "top_pick") verdict = "none";
    else if (expectation) {
      if (stats.trades < minTrades) verdict = "too_few";
      else if (stats.mean_pct <= 0) verdict = "losing";
      else if (stats.mean_pct < expectation.per_trade_pct * 0.5) verdict = "below_backtest";
      else verdict = "in_line";
    }
    return { source, label: (expectation && expectation.label) || source, ...stats, expectation, verdict };
  });
  // the desk's headline state comes from a measured source that actually has
  // results behind it. A measured source with no trades yet can not describe
  // the desk — it would read as "too few trades" for a desk that never ran
  // that engine at all — so the desk says it is unmeasured instead
  const measured = groups.filter((g) => g.expectation && g.trades > 0);
  const rank: Record<string, number> = { losing: 0, below_backtest: 1, too_few: 2, in_line: 3 };
  const worst = measured
    .slice()
    .sort((a, b) => (rank[a.verdict] ?? 4) - (rank[b.verdict] ?? 4))[0];
  return {
    groups,
    state: worst ? worst.verdict : "unmeasured",
    min_trades: minTrades,
    as_of: new Date().toISOString(),
  };
}

/**
 * Everything the analyst is allowed to know about one desk: its own rules, its
 * open positions, its recent closes and its booked totals. Whitelisted field by
 * field — the desk config carries far more than a note needs, and none of it is
 * sent.
 */
export function deskDigest(input: any) {
  const { desk, closed, open, config } = input || {};
  const rows = Array.isArray(closed) ? closed : [];
  const openRows = Array.isArray(open) ? open : [];
  const nowMs = Number.isFinite(Number(input && input.nowMs)) ? Number(input.nowMs) : Date.now();
  const recent = [...rows].sort((a, b) =>
    String((b && b.closed_at) || "").localeCompare(String((a && a.closed_at) || "")),
  );
  const lastDay = recent.filter(
    (t) => t && t.closed_at && nowMs - Date.parse(t.closed_at) < DAY_MS,
  );

  const fact = (t: any) => ({
    symbol: (t && t.symbol) || "",
    side: t && t.side === "short" ? "short" : "long",
    source: sourceOf(t),
    // a Bitcoin-book trade is a different market and a different bankroll
    quote: t && t.quote_asset === "BTC" ? "BTC" : "USD",
    pnl_pct: round(Number(t && t.pnl_pct) || 0),
    pnl_usd: round(Number(t && t.pnl_usd) || 0),
    exit_reason: (t && t.exit_reason) || "",
    score: Number(t && t.score) || 0,
    closed_at: (t && t.closed_at) || null,
  });
  const position = (t: any) => ({
    symbol: (t && t.symbol) || "",
    side: t && t.side === "short" ? "short" : "long",
    source: sourceOf(t),
    quote: t && t.quote_asset === "BTC" ? "BTC" : "USD",
    size_usd: round(Number(t && t.size_usd) || 0),
    days_open: t && t.opened_at ? Math.max(0, Math.floor((nowMs - Date.parse(t.opened_at)) / DAY_MS)) : 0,
    stop_price: Number(t && t.stop_price) || 0,
    v3: !!(t && t.v3_algo === true),
    horizon_bars: Number(t && t.v3_horizon_bars) || null,
  });
  const cfg = config || {};

  return {
    desk: desk === "live" ? "live" : "paper",
    as_of: new Date(nowMs).toISOString(),
    counts: { closed_180d: rows.length, closed_24h: lastDay.length, open: openRows.length },
    booked: {
      usd_24h: round(lastDay.reduce((a, t) => a + (Number(t && t.pnl_usd) || 0), 0)),
      usd_180d: round(rows.reduce((a, t) => a + (Number(t && t.pnl_usd) || 0), 0)),
    },
    recent_closes: recent.slice(0, 5).map(fact),
    open_positions: openRows.slice(0, 8).map(position),
    rules: {
      mode: cfg.mode || "approve",
      v3_algo: cfg.v3_algo === true,
      v3_profile: cfg.v3_profile || "loose",
      always_take_top: cfg.always_take_top === true,
      always_take_count: Number(cfg.always_take_count) || 0,
      score_bar: Number(cfg.score_bar) || 0,
      risk_per_trade_pct: Number(cfg.risk_per_trade_pct) || 0,
      max_open_positions: Number(cfg.max_open_positions) || 0,
      allow_shorts: cfg.allow_shorts !== false,
      trading_style: cfg.trading_style || "mild",
      timeframe: cfg.timeframe || "1h",
      // Bitcoin's share of the board as a score weight on alt entries
      dominance: cfg.dominance !== false,
    },
  };
}

/**
 * The score bump a pattern's own record earns it — one rule, written once here
 * so the panel, the analyst and the engine's own memory can never disagree.
 */
export function scoreAdjustment(trades: number, winRate: number) {
  const count = Math.max(0, Math.floor(Number(trades) || 0));
  const rate = Number(winRate) || 0;
  if (count < 5) return 0;
  if (rate >= 0.65) return Math.min(8, Math.round((rate - 0.5) * 20));
  if (rate <= 0.35) return -Math.min(8, Math.round((0.5 - rate) * 20));
  return 0;
}

/**
 * What the bot learned: its closed calls grouped by the pattern it traded and by
 * the exit that closed them, with the same win rate and average the panel shows
 * and the score bump each pattern has actually earned. Pure — the caller reads
 * the Lesson rows and passes them in.
 *
 * This is the desk's own record, not a measurement of an edge: a handful of
 * trades is listed as a handful, and the note that reads this is told so.
 */
export function learningReport(rows: any[], options: any = {}) {
  const lessons = (Array.isArray(rows) ? rows : []).filter((r) => r && r.pattern);
  const patterns = new Map<string, any>();
  const exits = new Map<string, any>();
  const tally = (bucket: Map<string, any>, key: string) => {
    const row = bucket.get(key) || { key, trades: 0, wins: 0, pct: 0, r: 0, rCount: 0, hours: 0, hoursCount: 0 };
    bucket.set(key, row);
    return row;
  };
  const add = (row: any, lesson: any) => {
    row.trades += 1;
    row.wins += Number(lesson.win) === 1 ? 1 : 0;
    row.pct += Number(lesson.pnl_pct) || 0;
    // the R multiple and the hold time are only there once a stop was known
    const r = Number(lesson.r_multiple);
    if (lesson.r_multiple != null && Number.isFinite(r)) {
      row.r += r;
      row.rCount += 1;
    }
    const hours = Number(lesson.hold_hours);
    if (lesson.hold_hours != null && Number.isFinite(hours)) {
      row.hours += hours;
      row.hoursCount += 1;
    }
  };
  for (const lesson of lessons) {
    add(tally(patterns, String(lesson.pattern)), lesson);
    add(tally(exits, String(lesson.exit_reason || "unknown")), lesson);
  }
  const shape = (row: any) => ({
    trades: row.trades,
    win_rate: Math.round((row.wins / row.trades) * 100),
    avg_pct: round(row.pct / row.trades),
    // the result in units of the risk taken: 1 is a stop-out, 3 the scale-out
    avg_r: row.rCount ? round(row.r / row.rCount) : null,
    // a stop-out after two hours is a different problem from one after two weeks
    avg_hours: row.hoursCount ? round(row.hours / row.hoursCount, 1) : null,
    adj: scoreAdjustment(row.trades, row.wins / row.trades),
  });
  const ranked = [...patterns.values()].sort((a, b) => b.trades - a.trades);
  const limit = Math.max(1, Math.min(12, Number(options.limit) || 8));
  const byPattern = ranked.slice(0, limit).map((row) => ({ pattern: row.key, ...shape(row) }));
  const byExit = [...exits.values()]
    .sort((a, b) => b.trades - a.trades)
    .map((row) => ({ reason: row.key, ...shape(row) }));
  const wins = lessons.filter((row) => Number(row.win) === 1).length;
  return {
    as_of: new Date().toISOString(),
    lessons: lessons.length,
    win_rate: lessons.length ? Math.round((wins / lessons.length) * 100) : 0,
    avg_pct: lessons.length
      ? round(lessons.reduce((a, row) => a + (Number(row.pnl_pct) || 0), 0) / lessons.length)
      : 0,
    // how many patterns are actually shaping future scores right now
    adjusting: ranked.filter((row) => scoreAdjustment(row.trades, row.wins / row.trades) !== 0).length,
    patterns: byPattern,
    exits: byExit,
  };
}


/**
 * BTC's tape from its daily candles: above its 200-day average, and its last
 * daily move. Null when the candles are missing or too short to read.
 */
export function btcRegime(daily: any): { above_200d: boolean | null; change_24h_pct: number | null; last_close: number } | null {
  if (!Array.isArray(daily)) return null;
  const bars = closedBars(daily);
  if (bars.length < 2) return null;
  const closes = bars.map((c: any) => Number(c.c));
  const last = closes[closes.length - 1];
  const prev = closes[closes.length - 2];
  return {
    above_200d: bars.length > 200 ? btcTrendUp(daily) : null,
    change_24h_pct: prev > 0 ? round((last / prev - 1) * 100) : null,
    last_close: round(last),
  };
}

/**
 * The scanner's setups from the last day, best score per coin, with the two
 * facts a person looks at first: does it clear the desk's score bar, and is the
 * price near its mean rather than stretched. Nothing here is a call to trade.
 */
export function liveSetups(rows: any[], scoreBar: number, nowMs: number) {
  const cutoff = nowMs - DAY_MS;
  const best = new Map<string, any>();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.symbol) continue;
    if (r.detected_at && Date.parse(r.detected_at) < cutoff) continue;
    const prior = best.get(r.symbol);
    if (!prior || (Number(r.score) || 0) > (Number(prior.score) || 0)) best.set(r.symbol, r);
  }
  return [...best.values()]
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
    .map((r) => {
      const score = Number(r.score) || 0;
      return {
        symbol: String(r.symbol).toUpperCase(),
        side: r.side === "short" ? "short" : "long",
        score,
        grade: String(r.grade || ""),
        clears_bar: score >= scoreBar,
        entry_ready: entryReady(r),
      };
    });
}

/** This desk's own alerts from the last day. Paper and live never mix. */
export function recentAlerts(rows: any[], desk: string, nowMs: number, limit = 4) {
  const mode = desk === "live" ? "live" : "paper";
  const cutoff = nowMs - DAY_MS;
  return (Array.isArray(rows) ? rows : [])
    .filter((a) => a && (a.mode || "paper") === mode && a.created_date && Date.parse(a.created_date) >= cutoff)
    .slice(0, limit)
    .map((a) => ({
      kind: String(a.kind || ""),
      symbol: String(a.symbol || "").toUpperCase(),
      title: text(a.title, 120),
      severity: String(a.severity || "info"),
    }));
}

/** The user's watchlist, each coin with its score now when the scanner has one. */
export function watchRows(rows: any[], setups: any[]) {
  const score = new Map<string, number>(setups.map((s: any) => [s.symbol, s.score] as [string, number]));
  return (Array.isArray(rows) ? rows : [])
    .filter((w) => w && w.symbol)
    .slice(0, 20)
    .map((w) => {
      const symbol = String(w.symbol).toUpperCase();
      return { symbol, score_now: score.has(symbol) ? score.get(symbol) : null };
    });
}

/**
 * The read-only context the analyst sees beside the desk: BTC's tape, the
 * scanner's setups, this desk's alerts and the watchlist. Every part is a
 * fact from the app's own data.
 */
export function marketContext(input: any) {
  const nowMs = Number.isFinite(Number(input && input.nowMs)) ? Number(input.nowMs) : Date.now();
  const desk = input && input.desk === "live" ? "live" : "paper";
  const scoreBar = Number(input && input.scoreBar) || 70;
  const setups = liveSetups(input && input.signals, scoreBar, nowMs);
  return {
    // false on a desk that runs V3: it has no score bar, so its setups must
    // not be labelled against one
    scored: !(input && input.scored === false),
    btc: btcRegime(input && input.btcDaily),
    setups: setups.slice(0, 5),
    setups_total: setups.length,
    alerts: recentAlerts(input && input.alerts, desk, nowMs),
    watchlist: watchRows(input && input.watchlist, setups),
  };
}

/**
 * The answer shape. Prose only: no numbers, no levels, no sizes, nothing the
 * page would render as a measurement. If a figure is not in the digest above,
 * the note can not state it.
 */
export const BRIEFING_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    summary: { type: "string" },
    stance: { type: "string", enum: ["stand_aside", "selective", "normal", "caution"] },
    closes: {
      type: "array",
      items: {
        type: "object",
        properties: { symbol: { type: "string" }, note: { type: "string" } },
        required: ["symbol", "note"],
      },
    },
    watch: { type: "array", items: { type: "string" } },
    risks: { type: "string" },
    lesson: { type: "string" },
    // the big picture: the structure read in words, and at most three classic
    // patterns chosen from the fixed vocabulary, each saying whether our own
    // detector named the same one
    structure: { type: "string" },
    patterns: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", enum: [...PATTERN_NAMES, "none"] },
          direction: { type: "string", enum: ["bullish", "bearish", "either", "none"] },
          agrees_with_code: { type: "boolean" },
          note: { type: "string" },
        },
        required: ["name", "direction", "agrees_with_code", "note"],
      },
    },
  },
  required: ["headline", "summary", "stance", "closes", "watch", "risks", "lesson"],
};

/** The one prompt the analyst sends. Kept here so the rules travel with the
 *  schema and a change to either is visible in one place. */
export function briefingPrompt(digest: any, decay: any, context: any = null, learning: any = null) {
  return [
    "You are the read-only analyst on one crypto trading desk. You are writing the note the owner reads when they open the desk page.",
    "",
    "Hard rules:",
    "- You cannot place, open, close, size, approve or change anything. Nothing you write is executed. Never imply otherwise.",
    "- Scanner setups are a read of the market, not a call to trade. Never tell the owner to buy, sell or open anything.",
    "- Use only the numbers below. Do not calculate, annualise, extrapolate, estimate a price or invent a figure.",
    "- Where a source has no measured expectation, say it is unmeasured. Never imply an edge that was not measured.",
    "- Few trades are not evidence. If the desk's record rests on a handful, say that plainly in the note.",
    "- Never promise or predict a return, and never call a result proven.",
    "",
    "Write:",
    "- headline: under 12 words, on what this desk is actually doing.",
    "- summary: at most 90 words on what the desk did and what it means at its own settings.",
    "- closes: one note of at most 30 words for each recent close listed, saying why it worked or failed, in terms of the recorded exit, side and numbers.",
    "- watch: up to 4 short things worth watching on this desk's own terms. You may name scanner setups or the BTC tape from the context.",
    "- risks: the main risk to this desk over the next few days, at most 45 words.",
    "- lesson: at most 45 words on what the closed calls have taught, from the pattern and exit records below — name the pattern that is doing well or badly, the exit that keeps taking the money or giving it back, and the R multiple or hold time that explains why. Say plainly when a pattern has too few trades to judge, and never call a pattern proven.",
    "- stance: stand_aside, selective, normal or caution.",
    "",
    "The bigger picture — where you are allowed to use judgement:",
    "- Under 'Structure' below is the swing skeleton of each symbol the desk is looking at, computed from the candles: its last six swings, the trend they make, where price sits in the last 60 bars, the Elliott wave the impulse rules allow (wave 3 or 5, and whether they passed), the level that would invalidate that count, the Fibonacci phase, the nearest strong zone, and the pattern our own detector named.",
    "- Name at most three classic patterns you can see in that shape, chosen only from this list: " +
      PATTERN_VOCABULARY.map((p) => `${p.name} (${p.family}, ${p.direction})`).join("; ") + ".",
    "- For each, set agrees_with_code true only when our detector named the same pattern; otherwise false and say what the code read instead. Never claim a pattern is confirmed unless the structure says it is.",
    "- structure: at most 60 words on the shape as a whole — where price sits in its range, what the wave count implies, and what would prove it wrong. Use the invalidation level given, and no other level.",
    "- A pattern is a description, not a signal. Never turn one into a call to trade, and never state a target, a size or a probability.",
    "",
    "Desk data:",
    JSON.stringify(digest, null, 2),
    "",
    "Results against the backtest that set the expectation:",
    JSON.stringify(decay, null, 2),
    "",
    "What the bot learned from its closed calls (grouped by pattern and by exit):",
    JSON.stringify(learning || {}, null, 2),
    "",
    "Context beside the desk (scanner setups, BTC tape, alerts, watchlist):",
    JSON.stringify(context || {}, null, 2),
  ].join("\n");
}

/**
 * Validate and clamp whatever came back. A model answer that is missing its
 * headline and summary is discarded outright — the page shows the numbers and
 * says the prose was unavailable, which beats showing half a note.
 */
export function cleanBriefing(raw: any) {
  if (!raw || typeof raw !== "object") return null;
  const headline = text(raw.headline, 120);
  const summary = text(raw.summary, 700);
  if (!headline && !summary) return null;
  const stance = ["stand_aside", "selective", "normal", "caution"].includes(raw.stance) ? raw.stance : "normal";
  const closes = Array.isArray(raw.closes)
    ? raw.closes
        .slice(0, 6)
        .map((c: any) => ({
          symbol: text(c && c.symbol, 12).toUpperCase(),
          note: text(c && c.note, 220),
        }))
        .filter((c: any) => c.symbol && c.note)
    : [];
  const watch = Array.isArray(raw.watch)
    ? raw.watch.map((w: any) => text(w, 140)).filter(Boolean).slice(0, 4)
    : [];
  // only a name the desk has a word for survives, and at most three: an invented
  // pattern, or a fourth one, is dropped rather than shown
  const known = new Set(PATTERN_NAMES);
  const patterns = Array.isArray(raw.patterns)
    ? raw.patterns
        .slice(0, 3)
        .map((p: any) => ({
          name: known.has(String(p && p.name)) ? String(p.name) : "",
          direction: ["bullish", "bearish", "either"].includes(p && p.direction) ? p.direction : "either",
          agrees_with_code: p && p.agrees_with_code === true,
          note: text(p && p.note, 200),
        }))
        .filter((p: any) => p.name && p.note)
    : [];
  return {
    headline,
    summary,
    stance,
    closes,
    watch,
    risks: text(raw.risks, 500),
    lesson: text(raw.lesson, 400),
    structure: text(raw.structure, 400),
    patterns,
  };
}
