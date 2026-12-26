// Desk separation: every live rule stands on its own. When a live rule was
// never saved it falls back to the live default below — never to a paper
// (config-level) value — so changing the paper desk can never move the live
// desk, and the other way around.
export const LIVE_DEFAULTS = {
  real_connection_id: "",
  live_cap_usd: 0,
  score_bar: 70,
  risk_per_trade_pct: 4,
  max_open_positions: 8,
  daily_target_pct: 2,
  cooldown_minutes: 120,
  default_stop_pct: 2.5,
  target_pct: 2,
  allow_shorts: true,
  min_score: 62,
  require_daily_target: true,
  trailing_stop: true,
  trailing_trigger_pct: 3,
  trailing_distance_pct: 1.5,
  // The same two rules stated in R, which is the form that means something: a
  // trail 1.5% behind the peak is 0.75R on a 2% stop and 0.3R on a 5% one. When
  // a trade carries a readable R these are used and the percentages above are
  // the fallback (an imported or older row with no target). 0 keeps the percent.
  trail_trigger_r: 2,
  trail_distance_r: 1.5,
  lock_arm_r: 1.5,
  trading_style: "mild",
  timeframe: "1h",
  market_cap_scope: "all",
  // the order of this book's board: "read_long" is the default — the 4h board's
  // long side ordered by the measured read, the one band that beat the universe
  // on both halves of the tape (vps/READ_BAND_RESULTS.md). "score" keeps the old
  // highest-score-first order, and "read" sorts by |read| alone. Every row
  // carries read_rank either way so the orders can be compared on one board.
  board_sort: "read_long",
  sentiment_watch: true,
  confluence_v2: true,
  engine_v2: true,
  // the V2 structural engine as an entry engine of its own: off unless this desk
  // turns it on, so a desk that never asked for it is unchanged
  v2_engine: false,
  margin_engine: false,
  margin_leverage: 2,
  v3_profile: "loose",
  // the measured exit on this desk's own entries: 2xATR stop, no target and a
  // 30-bar horizon, from the exit study (+7.18% / +7.76% / +1.62% per trade
  // out of sample against the fixed target's +1.35% / +2.40% / -0.48%)
  v3_exit: false,
  // the failed-breakout exit: off unless this desk asks for it. A V3 trade that
  // has not moved in its first two bars and has lost the level it broke out of
  // is closed and its slot freed. Measured on the historical tape: +$62,233
  // against +$46,340, and ahead at 1.8x costs
  failed_exit: false,
  failed_exit_r: 0.25,
  failed_exit_bars: 2,
  always_take_top: false,
  always_take_count: 5,
  // top picks' own exit: the scan's stop capped from the entry, and a hold
  // window in hours after which a pick that has not armed the profit lock is
  // closed — so a pick that drifts into the red cannot sit for days
  pick_exit: true,
  pick_stop_cap_pct: 5,
  // 96h: the measured hold window (vps/PICKHOLD_RESULTS.md)
  pick_max_hold_hours: 96,
  // Bitcoin's share of the board as a score weight on alt entries
  dominance: true,
  // BTC-quoted markets: a second, fully separate book on the desk. Each desk
  // switches them on for itself. The live book sizes from the account's own
  // Bitcoin spot balance and takes longs only, so switching this on can never
  // spend dollar cash and can never open a margin short on a Bitcoin market.
  // Its cash, slots, cooldowns, brakes and lessons are its own: nothing on the
  // dollar side can starve it or be starved by it.
  btc_markets: false,
  // read-only commentary. It reaches no order path, and a desk with it off
  // makes no analyst call at all rather than calling and discarding the answer
  analyst_on: false,
  max_trade_loss_pct: 20,
  // the correlation cap, on the live desk's own entries: a cluster of positions
  // that move together may take at most this share of its budget, and two daily
  // charts count as one bet at this correlation. Off by default (0): it only
  // runs once a book sets it
  correlation_cap_pct: 0,
  correlation_threshold: 0.7,
  // the profit lock: off unless switched on, and when armed it overrides every
  // other exit, the horizon and the sentiment flip included
  profit_lock: false,
  lock_arm_pct: 2,
  lock_keep_pct: 80,
  // the live profit lock: armed at +2%, keeping half of the best profit. It
  // runs on the five-minute desk guard, so it holds with the app closed, and
  // it only ever raises a stop
  lock_arm_r: 1.5,
  giveback_pct: 50,
  // the harmonic pattern tool, a strategy of its own: a pattern at its reversal
  // zone is an entry. Its 2R target, 1.5 ATR stop and confirmation are baked in.
  harmonic_algo: false,
  pyramid: false,
  // the add trigger is baked in at 1.5%
};

// one live rule read: the saved live_rules value, else the live default
export function liveRule(LR, key, fb) {
  if (LR && LR[key] != null) return LR[key];
  if (LIVE_DEFAULTS[key] != null) return LIVE_DEFAULTS[key];
  return fb;
}

/**
 * The profit lock's three settings, read the one way everywhere: the cycle, the
 * five-minute guard and the panel all come through here, so a book cannot be
 * locked in one place and open in another.
 *
 * A saved `profit_lock: true` with no `lock_keep_pct` is an OLD row: the earlier
 * build shipped the lock on by default and saved that boolean without the
 * settings this one uses. Reading it as "on" would switch the lock on for books
 * that never asked for it, so a row without the keep setting reads OFF — the
 * switch only counts once its own settings are saved with it.
 */
export function lockSettings(view: any) {
  const v = view || {};
  const legacy = v.profit_lock === true && v.lock_keep_pct == null;
  return {
    lockOn: v.profit_lock === true && !legacy,
    // the arm the owner typed runs exactly: 0 keeps the lock from arming at all,
    // and no floor of ours overrides the figure on screen. A missing or null
    // arm is the 2% default the panel shows — never an arm of 0, which is the
    // switch that never arms
    lockArmPct: v.lock_arm_pct == null || !Number.isFinite(Number(v.lock_arm_pct))
      ? 2
      : Math.max(0, Number(v.lock_arm_pct)),
    lockKeepPct: Number(v.lock_keep_pct ?? 80),
  };
}

// the live desk's full rule view: live defaults underneath, its own saved
// live_rules on top — the paper config's own values are never part of it
export function liveRulesView(config) {
  const LR = (config || {}).live_rules || {};
  const saved = Object.fromEntries(Object.entries(LR).filter(([, v]) => v != null));
  const view = { ...config, ...LIVE_DEFAULTS, ...saved };
  // the lock reads the same here as on the five-minute guard and the rules
  // panel: an old saved switch (a profit_lock with no lock_keep_pct beside it)
  // reads OFF. The live defaults must not fill a keep setting the owner never
  // saved — they did, so the cycle ran a legacy switch the guard never ran.
  if (LR.profit_lock === true && LR.lock_keep_pct == null) view.profit_lock = false;
  return view;
}