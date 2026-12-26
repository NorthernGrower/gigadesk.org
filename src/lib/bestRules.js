// The settings a desk gets when it asks to reset its rules to the best measured
// ones. One set for every book: the paper and live desks, in dollars and in
// bitcoin, run the same algorithms, so the same measured rules apply to each.
//
// Where the numbers came from (vps/BACKTEST_RESULTS.md and the follow-up study):
//   - V3 loose is the only strategy that cleared the bar out of sample: 29 OOS
//     trades, +5.51% each at 68 bps and +4.89% at 130 bps. Strict had fewer
//     trades and aggressive lost most of the edge when its BTC regime gate was
//     removed, so the gate stays on.
//   - The scored engine's fixed target loses out of sample (-0.78% each). Top
//     picks and the standalone harmonic book also lose on average on the live
//     record. They are switched off; V3's own harmonic score weight stays off
//     too, since it was never measured on its own.
//   - 4% risk, 8 slots and a 120-minute cooldown are the desk's own defaults and
//     the sizing used in the ten-symbol replay that ended +23.33% on $10k.
//   - 70 score bar, 1h scan, 3%/1.5% trailing, the profit lock armed at 2% and
//     keeping 80% of the peak, a 20% loss cap and the compound profit mode are
//     the production defaults. The score bar orders the board; V3's daily gates
//     decide the entries, so it is no longer a switch.

export const BEST_RULES = {
  profit_mode: 'compound',
  score_bar: 70,
  risk_per_trade_pct: 4,
  max_open_positions: 8,
  daily_target_pct: 2,
  cooldown_minutes: 120,
  trailing_stop: true,
  trailing_trigger_pct: 3,
  trailing_distance_pct: 1.5,
  profit_lock: true,
  lock_arm_pct: 2,
  // the keep setting must be written with the switch: a row carrying
  // `profit_lock: true` and no keep is an old row, and lockSettings reads it as
  // OFF, so a reset without this line would turn the lock on and disarm it
  lock_keep_pct: 80,
  giveback_pct: 50,
  allow_shorts: true,
  trading_style: 'mild',
  timeframe: '1h',
  market_cap_scope: 'all',
  sentiment_watch: true,
  confluence_v2: true,
  engine_v2: true,
  margin_engine: false,
  margin_leverage: 2,
  max_trade_loss_pct: 20,
  pyramid: false,
  v3_exit: false,
  v3_profile: 'loose',
  harmonics: false,
  harmonic_algo: false,
  always_take_top: false,
  always_take_count: 5,
  // top picks' own exit: the scan's stop capped at 5% from the entry, and a
  // 96-hour hold timer that closes a pick whose profit lock has not armed
  // (vps/PICKHOLD_RESULTS.md: the measured window)
  pick_exit: true,
  pick_stop_cap_pct: 5,
  pick_max_hold_hours: 96,
  dominance: true,
  // the live Bitcoin book's own spending limits: use the whole BTC holding,
  // with no hard cap. Neither reads or changes the dollar book's cash.
  btc_use_pct: 100,
  btc_cap_btc: 0,
};

// Only the live desk's budget cap is left out: it is the dollar book's budget,
// not a strategy setting, and the live connection and real-orders switch are
// never part of a rules reset.
export function bestRulesFor(desk, book) {
  const out = { ...BEST_RULES };
  if (desk === 'paper' && book !== 'BTC') delete out.btc_use_pct, delete out.btc_cap_btc;
  if (desk === 'live' && book === 'BTC') delete out.live_cap_usd;
  return out;
}