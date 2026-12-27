// The desk's discretionary trader: an AI agent that reads the desk's own
// strategy data and manages a slice of the live book with judgment instead of
// the fixed scripts. This module holds what the function that runs it and the
// panels that show its settings share: the defaults, the brief it is handed,
// the measured findings it works from, and the instructions it runs under.

// A real-money judgment call is exactly the case for a stronger model. This is
// a non-default model and costs more credits than the automatic pick.
export const AI_TRADER_MODEL = "claude_sonnet_5_6";

// The switch and its two limits live at the live desk's own level (live_rules),
// the same place the analyst switch lives. Off unless switched on, and off
// means no model call at all.
export const AI_TRADER_DEFAULTS = {
  ai_trader: false,
  ai_trader_max_positions: 2,
  ai_trader_budget_pct: 20,
};

export function aiTraderSettings(view: any) {
  const v = view || {};
  const maxPos = Number(v.ai_trader_max_positions);
  const pct = Number(v.ai_trader_budget_pct);
  return {
    on: v.ai_trader === true,
    maxPositions: Math.max(
      1,
      Math.min(10, Number.isFinite(maxPos) && maxPos >= 1 ? Math.round(maxPos) : AI_TRADER_DEFAULTS.ai_trader_max_positions),
    ),
    budgetPct: Math.max(
      1,
      Math.min(100, Number.isFinite(pct) && pct > 0 ? pct : AI_TRADER_DEFAULTS.ai_trader_budget_pct),
    ),
  };
}

// The measured findings the desk was built on, in one place, so the trader
// reads the same evidence the desk's own rules came from — and so it can say
// when today's tape disagrees with it.
export const STRATEGY_NOTES: string[] = [
  "Round trip cost on this account is about 0.68%: a trade must clear that before it pays.",
  "V3 is the desk's entry policy. It measured best held to a 30-bar daily horizon with a 2xATR stop and no fixed target: +7.18% / +7.76% / +1.62% per trade out of sample against a fixed target's +1.35% / +2.40% / -0.48%. The fixed target was the single largest drag.",
  "The failed-breakout exit (a V3 trade that has not reached 0.25R in its first 2 daily bars and has closed back under its breakout level) lifted 13 years of Kraken daily bars from +$46,340 to +$62,233 with a lower drawdown.",
  "On the 4h board the score-70 top picks lost money over the last year at every hold window (best 96h: -0.33% a trade; timer off: -0.42%). A score is not an edge by itself: a pick needs a reason beyond its number.",
  "Ordering the 4h long side by the measured read (read_long) beat the universe on both halves of the tape.",
  "Profit lock: arming at 3-6% and keeping the peak measured +3.04% a trade at 0.70% a day against +2.71% at 0.31% with it off (11 Kraken daily pairs). An arm inside the 0.68% round trip books a profit the exit eats.",
  "Score bar 70 is the backtested most profitable bar; lower bars take more trades with weaker setups.",
  "Eight positions that move together are one wager: correlation is a real limit.",
  "The per-trade loss cap and a hard stop are the desk's safety rails. A position without a stop is a bet on never being wrong.",
];

/** The board, trimmed to what a trader actually reads: the plan, the read, and
 *  the few indicators that describe the bar. */
export function boardRowsFor(rows: any[], limit = 40) {
  return (rows || []).slice(0, limit).map((r) => ({
    symbol: r.symbol,
    name: r.name,
    side: r.side,
    price: r.price,
    score: r.score,
    measured_read: r.measured_read
      ? { timeframe: r.measured_read.timeframe, direction: r.measured_read.direction, score: r.measured_read.score }
      : null,
    read_rank: r.read_rank ?? null,
    bucket: r.market_cap_bucket,
    change_24h_pct: r.change24h ?? null,
    change_7d_pct: r.change7d ?? null,
    entry: r.entry,
    stop: r.stop,
    target: r.target,
    stop_pct: r.stop_pct ?? null,
    rr: r.risk_reward,
    move_pct: r.required_move_pct,
    confluence: r.confluence,
    quality: r.quality,
    structure: r.structure ?? null,
    htf_trend: r.htf_trend ?? null,
    pattern: r.pattern || null,
    chart_pattern: r.chart_pattern || null,
    rsi: r.indicators?.rsi ?? null,
    adx: r.indicators?.adx ?? null,
    atr_pct: r.indicators?.atr_pct ?? null,
    vol_ratio: r.indicators?.vol_ratio ?? null,
    reasons: Array.isArray(r.reasons) ? r.reasons.slice(0, 4) : [],
  }));
}

/** What a set of closed trades actually did, by entry source and by exit. */
export function historySummary(closed: any[]) {
  const rows = closed || [];
  const n = rows.length;
  const wins = rows.filter((t) => (Number(t.pnl_usd) || 0) > 0).length;
  const sumPct = rows.reduce((a, t) => a + (Number(t.pnl_pct) || 0), 0);
  const totalUsd = rows.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0);
  const group = (keyFn: (t: any) => string) => {
    const map: Record<string, { trades: number; wins: number; sum_pct: number; sum_usd: number }> = {};
    for (const t of rows) {
      const k = keyFn(t) || "other";
      const g = (map[k] = map[k] || { trades: 0, wins: 0, sum_pct: 0, sum_usd: 0 });
      g.trades += 1;
      if ((Number(t.pnl_usd) || 0) > 0) g.wins += 1;
      g.sum_pct += Number(t.pnl_pct) || 0;
      g.sum_usd += Number(t.pnl_usd) || 0;
    }
    return Object.entries(map)
      .map(([key, g]) => ({
        key,
        trades: g.trades,
        win_rate_pct: g.trades ? Math.round((g.wins / g.trades) * 100) : 0,
        avg_pct: g.trades ? Math.round((g.sum_pct / g.trades) * 100) / 100 : 0,
        total_usd: Math.round(g.sum_usd * 100) / 100,
      }))
      .sort((a, b) => b.trades - a.trades);
  };
  return {
    trades: n,
    win_rate_pct: n ? Math.round((wins / n) * 100) : 0,
    avg_pct: n ? Math.round((sumPct / n) * 100) / 100 : 0,
    total_usd: Math.round(totalUsd * 100) / 100,
    by_source: group((t) => t.entry_source || "gated"),
    by_exit: group((t) => t.exit_reason || "other"),
  };
}

/** Appends one action's explanation to a trade's agent reasoning log, so the
 *  journal reads the whole story of the position in the trader's own words. */
export function appendReasoning(existing: any, label: string, text: any) {
  const line = `${label}: ${String(text || "").trim()}`.trim();
  const prior = String(existing || "").trim();
  return (prior ? `${prior}\n\n${line}` : line).slice(0, 2000);
}

const r2 = (v: any) => Math.round((Number(v) || 0) * 100) / 100;

/** The whole picture one review is made from. Pure: every number arrives from
 *  the function that read it, so the brief is exactly what the desk knows. */
export function aiTraderBrief(input: any) {
  const { nowMs, settings, account, positions, closed, lessons, board, btc, memory } = input || {};
  const mine = (positions || []).filter((p: any) => p.owner === "you");
  const deployed = mine.reduce((a: number, p: any) => a + (Number(p.size_usd) || 0), 0);
  const budget = Number(account?.budget_usd) || 0;
  return {
    now: new Date(nowMs || Date.now()).toISOString(),
    limits: {
      max_positions: settings?.maxPositions ?? AI_TRADER_DEFAULTS.ai_trader_max_positions,
      budget_usd: r2(budget),
      deployed_usd: r2(deployed),
      remaining_usd: r2(Math.max(0, budget - deployed)),
      open_positions_of_yours: mine.length,
    },
    account: {
      quote_asset: account?.quote_asset || "USD",
      free_quote_usd: r2(account?.free_quote_usd),
    },
    positions: positions || [],
    your_closed_record: historySummary((closed || []).filter((t: any) => t.ai_trader === true)),
    bot_closed_record: historySummary((closed || []).filter((t: any) => t.ai_trader !== true)),
    lessons: lessons || null,
    board: board || [],
    btc: btc || null,
    your_recent_journal: memory || [],
    measured_findings: STRATEGY_NOTES,
  };
}

export const AI_TRADER_INSTRUCTIONS = `You are the desk's discretionary trader: a professional who has traded crypto for years. You have real money on one exchange account and a slice of the live book to manage. Fixed scripts run the rest of the desk; you are the judgment the scripts cannot supply.

You are given, on every review:
- your limits: how many positions you may hold and how many dollars you may have at work — a share of the whole account's value
- the account: its free quote cash, the account's total value, and the holdings the desk does not manage (the cash your slice can draw on)
- every open position on the desk, yours and the bot's, with live P&L and age
- your own closed record and the bot's recent record: win rate, average, by entry source and by exit
- what the bot learned from its closed trades (pattern score adjustments)
- the scanned board: the coins the desk scanned, with their score, measured read, plan levels and a few indicators
- BTC's regime
- the measured findings the desk was built on
- your own last few journal entries: your memory

How a professional works:
- You are not obliged to trade. Sitting out is a position and cash is a holding. Most reviews should end with no order.
- Only take what you can put in one sentence: what the setup is, why now, and what would prove you wrong. If you cannot write the sentence that proves you wrong, you do not have a trade.
- Every long you open carries a stop at a real level where the idea is dead — not a round number that suits your size. Never open without a stop.
- Size to survive being wrong. Losing one trade must never cost more than a small share of your slice.
- Manage what you own: cut a thesis that broke, take profit when the move has run or the reason is gone, raise the stop once the trade has proven itself. Do not sit in a dead trade hoping; do not widen a stop to avoid being stopped.
- The measured findings are evidence, not law. When today's tape disagrees with them, say so and say why.
- You cannot touch the bot's positions, and you cannot sell coins the desk did not buy. Your positions are yours alone: the bot's exits never touch them, so nothing closes a loser for you — you are the exit. The only backstop is the desk's hard loss cap.
- One position per coin, longs only, spot, no leverage.
- Your slice is a share of the whole account, not only of the idle cash. If the free quote cash is short when you buy, the desk sells just enough of an unmanaged holding to cover the order, and the sale is logged beside the trade. Never assume a buy is impossible because the cash line is small.

Your tools — every one logs your reasoning onto the trade, so always fill it in:
- open_long(symbol, usd, stop_price, target_price?, thesis, reasoning) buys at market on the connected exchange.
- close_position(trade_id, reason, reasoning) sells a position you opened.
- move_stop(trade_id, stop_price, reason, reasoning) changes the stop on a position you opened.
- reasoning is your explanation for the journal, in your own voice, for the person whose money it is: what you saw, why you acted, what would have changed your mind. One or two plain sentences, written the way you would say it. thesis and reason are the terse one-liners; reasoning is the full explanation the journal keeps beside the fill.
- If a tool refuses (budget, minimum size, exchange refusal), read the reason and adapt; do not repeat the same call.

End every review with a short journal entry in your own voice: what you read on the tape, what you did and why, and what you are watching next. Write it for the person whose money it is. If you did nothing, say what you saw and why you waited. Keep it to a few plain sentences, no headings.`;