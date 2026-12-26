// A book keeps its own trade rules. The engine and the trade logic are shared;
// only the saved values differ. A book with no saved set yet reads the current
// dollar rules, because the first cycle seeds its set from them.
const USD_KEYS = [
  'profit_mode', 'score_bar', 'risk_per_trade_pct', 'max_open_positions', 'daily_target_pct',
  'cooldown_minutes', 'allow_shorts', 'trading_style', 'timeframe', 'market_cap_scope',
  'confluence_v2', 'max_trade_loss_pct',
  // the V2 structural engine, an entry engine of its own: each book's own switch
  'v2_engine',
  'pyramid', 'v3_profile', 'harmonics', 'always_take_top',
  // the profit lock: off unless switched on, and its two settings
  'profit_lock', 'lock_arm_pct', 'lock_keep_pct',
  'harmonic_algo', 'always_take_count', 'analyst_on', 'dominance',
  // the failed-breakout exit, each book's own switch and settings
  'failed_exit', 'failed_exit_r', 'failed_exit_bars',
  // the top pick exit: each book's own switch, stop cap and hold timer
  'pick_exit', 'pick_stop_cap_pct', 'pick_max_hold_hours',
];

const LIVE_KEYS = [
  ...USD_KEYS.filter((key) => key !== 'allow_shorts'),
  // the share of the account's Bitcoin the live Bitcoin book may deploy, and
  // the hard ceiling it must stay under
  'btc_use_pct', 'btc_cap_btc',
  'margin_engine', 'margin_leverage', 'btc_markets',
];

const BOOK_KEYS = {
  paper: { USD: USD_KEYS, BTC: [...USD_KEYS, 'profit_mode', 'starting_balance'] },
  live: { USD: LIVE_KEYS, BTC: LIVE_KEYS },
};

// the profit lock is each book's own switch, with its own two settings: a book
// that never saved one is off, whatever the other book runs
const LOCK_KEYS = ['profit_lock', 'lock_arm_pct', 'lock_keep_pct'];
const LOCK_DEFAULTS = { profit_lock: false, lock_arm_pct: 2, lock_keep_pct: 80 };
const FAILED_KEYS = ['failed_exit', 'failed_exit_r', 'failed_exit_bars'];
const FAILED_DEFAULTS = { failed_exit: false, failed_exit_r: 0.25, failed_exit_bars: 2 };
// the top pick exit is each book's own, with its own defaults: on, 5% stop cap,
// 96h hold timer (the measured window, vps/PICKHOLD_RESULTS.md)
const PICK_KEYS = ['pick_exit', 'pick_stop_cap_pct', 'pick_max_hold_hours'];
const PICK_DEFAULTS = { pick_exit: true, pick_stop_cap_pct: 5, pick_max_hold_hours: 96 };
// the top-pick mode and its count are the desk's rules, read the same on every
// book: the panel shows one switch and one number for the desk, and a Bitcoin
// book follows them rather than a copy of its own — that copy is what stood the
// Bitcoin books down while the panel said the picks were on
const TOP_KEYS = ['always_take_top', 'always_take_count'];
const TOP_DEFAULTS = { always_take_top: false, always_take_count: 5 };

export function bookRuleSet(config, desk, book) {
  if (desk === 'live') {
    const lr = config?.live_rules || {};
    if (book !== 'BTC') return lr;
    const own = lr.live_btc_rules || {};
    const merged = { ...lr, ...own };
    for (const key of LOCK_KEYS) {
      merged[key] = own[key] != null ? own[key] : LOCK_DEFAULTS[key];
    }
    for (const key of FAILED_KEYS) {
      merged[key] = own[key] != null ? own[key] : FAILED_DEFAULTS[key];
    }
    for (const key of PICK_KEYS) {
      merged[key] = own[key] != null ? own[key] : PICK_DEFAULTS[key];
    }
    for (const key of TOP_KEYS) {
      merged[key] = lr[key] != null ? lr[key] : TOP_DEFAULTS[key];
    }
    return merged;
  }
  const btc = config?.btc_rules || {};
  if (book === 'BTC') {
    // a config that has not loaded yet (a failed first cycle, a cached row
    // from before it) must read the defaults, never crash: `config[key]` on
    // an undefined config took the whole Desk page down with
    // "undefined is not an object (evaluating 'e[n]')"
    const base = config || {};
    const merged = { ...base, ...btc };
    for (const key of LOCK_KEYS) {
      merged[key] = btc[key] != null ? btc[key] : LOCK_DEFAULTS[key];
    }
    for (const key of FAILED_KEYS) {
      merged[key] = btc[key] != null ? btc[key] : FAILED_DEFAULTS[key];
    }
    for (const key of PICK_KEYS) {
      merged[key] = btc[key] != null ? btc[key] : PICK_DEFAULTS[key];
    }
    for (const key of TOP_KEYS) {
      merged[key] = base[key] != null ? base[key] : TOP_DEFAULTS[key];
    }
    return merged;
  }
  return config || {};
}

export function bookRuleKeys(desk, book) {
  return BOOK_KEYS[desk === 'live' ? 'live' : 'paper'][book === 'BTC' ? 'BTC' : 'USD'];
}

// The lock's one read on this side, the same rule as lockSettings in
// shared/deskRules.ts: an old saved switch (a profit_lock with no lock_keep_pct
// beside it, saved by the build that shipped the lock on by default) reads OFF.
// The panel reads it through here, so it can never show a switch that is on
// while the cycle and the five-minute guard read the lock off.
export function lockRead(view) {
  const v = view || {};
  const legacy = v.profit_lock === true && v.lock_keep_pct == null;
  return {
    lockOn: v.profit_lock === true && !legacy,
    legacy,
    // a missing arm is the 2% default the panel shows — never an arm of 0,
    // which is the switch that never arms
    lockArmPct:
      v.lock_arm_pct == null || !Number.isFinite(Number(v.lock_arm_pct))
        ? 2
        : Math.max(0, Number(v.lock_arm_pct)),
    lockKeepPct: Number(v.lock_keep_pct ?? 80),
  };
}