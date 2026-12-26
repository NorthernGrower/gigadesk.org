// The Bitcoin books' own rule sets. The dollar book and the Bitcoin book run the
// same engine and the same trade logic, but each keeps its own values: the paper
// Bitcoin book reads btc_rules, the live Bitcoin book reads live_btc_rules. Each
// is seeded once from the dollar desk's values, so nothing changes on upgrade,
// and from then on a dollar rule change never reaches a Bitcoin book.

// the trade rules each book keeps its own copy of (the rules panel's values)
export const BOOK_RULE_KEYS = [
  "profit_mode",
  "score_bar",
  "risk_per_trade_pct",
  "max_open_positions",
  "btc_use_pct",
  "btc_cap_btc",
  "daily_target_pct",
  "cooldown_minutes",
  "trailing_stop",
  "trailing_trigger_pct",
  "trailing_distance_pct",
  // the same two rules stated in R, which is the form that travels: 1.5% behind
  // the peak is 0.75R on a 2% stop and 0.3R on a 5% one
  "trail_trigger_r",
  "trail_distance_r",
  "lock_arm_r",
  "allow_shorts",
  "trading_style",
  "timeframe",
  "market_cap_scope",
  "sentiment_watch",
  "confluence_v2",
  "engine_v2",
  // the V2 structural engine as a strategy of its own: its own entries from the
  // scanned board, beside V3 rather than in front of it
  "v2_engine",
  "max_trade_loss_pct",
  // the correlation cap: how much of a book one cluster of positions that move
  // together may take, and how closely two daily charts must move to be one
  "correlation_cap_pct",
  "correlation_threshold",
  "pyramid",
  "v3_exit",
  "v3_profile",
  // the failed-breakout exit: a V3 trade that has not moved in its first bars
  // and has lost the level it broke out of is closed and its slot freed
  "failed_exit",
  "failed_exit_r",
  "failed_exit_bars",
  // the profit lock: the owner's own switch, off by default. Armed once the
  // trade is up lock_arm_pct, the stop keeps lock_keep_pct of the best gain —
  // and it overrides every other exit, V3's horizon and the sentiment flip
  // included, because the owner asked for it by name
  "profit_lock",
  "lock_arm_pct",
  "lock_keep_pct",
  // V3 only: a harmonic pattern at the price moves the setup's score by 5
  "harmonics",
  // the harmonic pattern tool, a strategy of its own: a pattern at its reversal
  // zone is an entry, with the tool's own stop and target. Independent of V3
  "harmonic_algo",
  // all books: Bitcoin's share of the board, as a score weight on alt entries
  "dominance",
  "always_take_top",
  "always_take_count",
  // top picks' own exit: a stop from the pick's plan and a hold window in hours
  "pick_exit",
  "pick_stop_cap_pct",
  "pick_max_hold_hours",
  // the old percent-give-back lock, kept only so a saved value still loads
  "giveback_pct",
];

// the value a rule takes when neither the book nor its desk has one saved
export const BOOK_RULE_DEFAULTS: Record<string, any> = {
  profit_mode: "compound",
  score_bar: 70,
  risk_per_trade_pct: 4,
  max_open_positions: 8,
  // the share of the account's spot Bitcoin the live Bitcoin book may deploy
  btc_use_pct: 100,
  // ... and the hard ceiling it must stay under, in BTC. 0 turns it off
  btc_cap_btc: 0,
  daily_target_pct: 2,
  cooldown_minutes: 120,
  trailing_stop: true,
  trailing_trigger_pct: 3,
  trailing_distance_pct: 1.5,
  trail_trigger_r: 2,
  trail_distance_r: 1.5,
  lock_arm_r: 1.5,
  allow_shorts: true,
  trading_style: "mild",
  timeframe: "1h",
  market_cap_scope: "all",
  sentiment_watch: true,
  confluence_v2: true,
  engine_v2: true,
  // the V2 structural engine is its own entry engine and off unless a desk asks
  // for it: with the switch off nothing of it runs, so a table that never turned
  // it on trades exactly as it did before the engine existed
  v2_engine: false,
  max_trade_loss_pct: 20,
  // the correlation cap: a cluster of positions that move together may take at
  // most this share of the book, and two daily charts count as one bet at this
  // correlation. Off by default (0): it only runs once a book sets it
  correlation_cap_pct: 0,
  correlation_threshold: 0.7,
  pyramid: false,
  // the profit lock is off unless the owner turns it on, and its arm starts at
  // 2% — about three times the 0.68% round trip, so a 1h trade cannot lock a
  // "profit" the fees would eat. It keeps 80% of the best gain: a run to 6%
  // locks 4.8% and a market maker's wick through the peak takes the rest
  profit_lock: false,
  lock_arm_pct: 2,
  lock_keep_pct: 80,
  // the add trigger is baked in at 1.5%; no per-book value any more
  v3_exit: false,
  // the V3 profile a book evaluates with: its own gates, never another book's
  v3_profile: "loose",
  // the failed-breakout exit: off unless the book asks for it. 0.25R after two
  // days is the cell that measured best; every cell from 0.25R to 1R beat the
  // control on the historical tape, which is why the number is a setting and
  // not a constant
  failed_exit: false,
  failed_exit_r: 0.25,
  failed_exit_bars: 2,
  // harmonic patterns as a score nudge for V3, off until the desk asks for it
  harmonics: false,
  // the harmonic pattern tool: its own entries, stop and target, its own trades.
  // Off by default, and it never needs V3 on
  // The 2R target, 1.5 ATR stop and confirmation are baked into the tool.
  harmonic_algo: false,
  // Bitcoin dominance as a score weight on alt entries: on, because the desk
  // otherwise trades the same setup in either tape
  dominance: true,
  always_take_top: false,
  always_take_count: 5,
  pick_exit: true,
  pick_stop_cap_pct: 5,
  pick_max_hold_hours: 96,
  giveback_pct: 50,
};

/** A book's rule set, copied from the view it is seeded from. */
export function seedBookRules(view: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of BOOK_RULE_KEYS) {
    const value = view ? view[key] : undefined;
    out[key] = value == null ? BOOK_RULE_DEFAULTS[key] : value;
  }
  // the profit lock is the owner's switch for each book on its own: a book
  // seeded while the other one had it on starts with it off
  out.profit_lock = BOOK_RULE_DEFAULTS.profit_lock;
  out.lock_arm_pct = BOOK_RULE_DEFAULTS.lock_arm_pct;
  out.lock_keep_pct = BOOK_RULE_DEFAULTS.lock_keep_pct;
  out.failed_exit = BOOK_RULE_DEFAULTS.failed_exit;
  out.failed_exit_r = BOOK_RULE_DEFAULTS.failed_exit_r;
  out.failed_exit_bars = BOOK_RULE_DEFAULTS.failed_exit_bars;
  // the top-pick mode and its count are seeded with the desk as well: they are
  // the desk's rules, read the same on every book (see btcBookView)
  // the V2 engine is each book's own switch too: a book seeded from a desk that
  // runs it starts with it off, so one desk's choice never trades for another
  out.v2_engine = BOOK_RULE_DEFAULTS.v2_engine;
  return out;
}

/**
 * A Bitcoin book's full rule view: its own saved rules on top, then the desk's
 * view it was seeded from, then the default. The margin engine is a dollar
 * market feature, so it is always off on a Bitcoin book.
 */
export function btcBookView(base: any, saved: any): any {
  const rules: Record<string, any> = {};
  for (const key of BOOK_RULE_KEYS) {
    if (saved && saved[key] != null) rules[key] = saved[key];
    else if (base && base[key] != null) rules[key] = base[key];
    else rules[key] = BOOK_RULE_DEFAULTS[key];
  }
  // the profit lock belongs to each book on its own: a Bitcoin book with none
  // saved reads its defaults, never the dollar book's switch. Turning it on for
  // one book must never turn it on for the other.
  for (const key of [
    "profit_lock",
    "lock_arm_pct",
    "lock_keep_pct",
    "failed_exit",
    "failed_exit_r",
    "failed_exit_bars",
    "pick_exit",
    "pick_stop_cap_pct",
    "pick_max_hold_hours",
    "v2_engine",
  ]) {
    rules[key] = saved && saved[key] != null ? saved[key] : BOOK_RULE_DEFAULTS[key];
  }
  // the top-pick mode and its count are the desk's rules, read the same on
  // every book: the panel shows one switch and one number for the desk, and a
  // Bitcoin book follows them rather than a copy of its own. The copy is what
  // stood the paper Bitcoin book down while the panel said its picks were on —
  // and with them off a Bitcoin book's only entry path is V3's, which stands
  // every setup down while Bitcoin trades under its 200-day average.
  rules.always_take_top =
    base && base.always_take_top != null ? base.always_take_top === true : BOOK_RULE_DEFAULTS.always_take_top === true;
  rules.always_take_count =
    base && base.always_take_count != null ? base.always_take_count : BOOK_RULE_DEFAULTS.always_take_count;
  return { ...base, ...rules, margin_engine: false };
}

/**
 * How much of the account's spot Bitcoin a book may put to work: the share it
 * allows, and the hard cap it must stay under. The two combine, so the smaller
 * one wins — a 100% setting under a 0.001 BTC cap can never deploy more than
 * 0.001 BTC, and a 25% share of a 0.002 BTC holding can never reach it. A cap
 * of 0 is no cap, which keeps the share alone in charge.
 */
export function btcSpendLimit(heldBtc: any, usePct: any, capBtc: any) {
  const held = Math.max(0, Number(heldBtc) || 0);
  const pct = Math.max(1, Math.min(100, Number(usePct) || 100));
  const cap = Math.max(0, Number(capBtc) || 0);
  const share = (held * pct) / 100;
  return cap > 0 ? Math.min(share, cap) : share;
}