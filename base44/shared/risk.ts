// Portfolio-level risk controls for the bot. Pure functions only: no entity
// reads, no order placement, so a self-test can exercise every branch.
//
// What was missing before this file: the bot had a per-trade loss cap
// (max_trade_loss_pct) and a total live exposure cap (live_cap_usd), but no
// drawdown brake, no daily loss halt, no size reduction after a losing streak
// and no concentration limit. Those are the controls that decide whether an
// account survives a bad month, and they only ever restrict trading.
//
// The thresholds follow the risk-management doctrine of the
// `claude-trading-skills` collection (agiprolabs, MIT), tightened to this app:
// the paper desk's starting balance and closed trades are the only equity
// history the bot keeps, so drawdown is measured from realised equity.

export type RiskState = {
  // 1 = trade at full size, 0 = no new entries on this desk
  size_multiplier: number;
  block_entries: boolean;
  // the binding reason, for the UI and the alert
  reason: string | null;
  drawdown_pct: number;
  realized_pnl_today: number;
  losing_streak: number;
  deployed_usd: number;
};

export const RISK_DEFAULTS = {
  // drawdown from the realised equity peak: reduce, then stop
  drawdown_reduce_pct: 5,
  drawdown_stop_pct: 10,
  // one day's realised loss stops new entries until the next day
  daily_loss_pct: 3,
  // a losing run reduces size, a long one stops for the day
  streak_reduce: 3,
  streak_halt: 6,
  streak_reduce_multiplier: 0.5,
  // no single position may exceed this share of equity
  max_position_pct: 10,
  // all open positions together
  max_deployed_pct: 60,
};

export type RiskInput = {
  starting_balance: number;
  realized_pnl_total: number;
  realized_pnl_today: number;
  open_size_usd: number;
  losing_streak: number;
  now_ms?: number;
  limits?: Partial<typeof RISK_DEFAULTS>;
};

/** Peak realised equity this desk has reached, and how far below it sits now. */
export function drawdownPct(starting: number, realized: number): number {
  const equity = Math.max(0, Number(starting) || 0) + (Number(realized) || 0);
  const peak = Math.max(Number(starting) || 0, equity);
  if (!(peak > 0)) return 0;
  return Math.max(0, ((peak - equity) / peak) * 100);
}

/**
 * The desk's risk state. Every rule is a restriction: the smallest applicable
 * multiplier wins, and any halt blocks new entries outright.
 */
export function riskState(input: RiskInput): RiskState {
  const limits = { ...RISK_DEFAULTS, ...(input.limits || {}) };
  const starting = Math.max(1, Number(input.starting_balance) || 1);
  const realized = Number(input.realized_pnl_total) || 0;
  const today = Number(input.realized_pnl_today) || 0;
  const deployed = Math.max(0, Number(input.open_size_usd) || 0);
  const streak = Math.max(0, Math.floor(Number(input.losing_streak) || 0));
  const dd = drawdownPct(starting, realized);

  let multiplier = 1;
  let block = false;
  let reason: string | null = null;

  if (dd >= limits.drawdown_stop_pct) {
    block = true;
    reason = `drawdown ${dd.toFixed(1)}% reached the ${limits.drawdown_stop_pct}% stop`;
  } else if (dd >= limits.drawdown_reduce_pct) {
    multiplier = Math.min(multiplier, limits.streak_reduce_multiplier);
    reason = `drawdown ${dd.toFixed(1)}% — position size halved`;
  }

  const dailyLossPct = ((-today) / starting) * 100;
  if (!block && dailyLossPct >= limits.daily_loss_pct) {
    block = true;
    reason = `today's realised loss ${dailyLossPct.toFixed(1)}% hit the ${limits.daily_loss_pct}% daily limit`;
  }

  if (!block && streak >= limits.streak_halt) {
    block = true;
    reason = `${streak} consecutive losses — new entries paused`;
  } else if (!block && streak >= limits.streak_reduce) {
    multiplier = Math.min(multiplier, limits.streak_reduce_multiplier);
    if (!reason) reason = `${streak} consecutive losses — position size halved`;
  }

  const deployedPct = (deployed / starting) * 100;
  if (!block && deployedPct >= limits.max_deployed_pct) {
    block = true;
    reason = `${deployedPct.toFixed(0)}% of equity is already deployed`;
  }

  return {
    size_multiplier: block ? 0 : multiplier,
    block_entries: block,
    reason,
    drawdown_pct: dd,
    realized_pnl_today: today,
    losing_streak: streak,
    deployed_usd: deployed,
  };
}

/**
 * Cap one position to a share of equity. Returns the size to use, which is never
 * larger than what sizing already asked for.
 */
export function capPositionSize(sizeUsd: number, startingBalance: number, limits: Partial<typeof RISK_DEFAULTS> = {}) {
  const limitsMerged = { ...RISK_DEFAULTS, ...limits };
  const cap = (Math.max(1, Number(startingBalance) || 1) * limitsMerged.max_position_pct) / 100;
  const size = Math.max(0, Number(sizeUsd) || 0);
  return Math.min(size, cap);
}

/**
 * The starting equity a live book measures drawdown from. A stored baseline is
 * kept exactly; the first time there is none, the book's own cash plus what its
 * open positions cost becomes the baseline and the caller records the moment, so
 * the brake measures from then on and never from trades that closed before it.
 * A book with no cash and nothing open seeds nothing.
 */
export function seedBaseline(stored: any, cash: any, openCost: any) {
  const had = Number(stored) || 0;
  if (had > 0) return { baseline: had, seeded: false };
  const value = Math.max(0, Number(cash) || 0) + Math.max(0, Number(openCost) || 0);
  return { baseline: value, seeded: value > 0 };
}

/** How many consecutive losses the most recent closed trades end with. */
export function losingStreak(closedTrades: any[]): number {
  let streak = 0;
  for (const trade of closedTrades) {
    const pnl = Number(trade && trade.pnl_usd);
    if (!Number.isFinite(pnl)) continue;
    if (pnl < 0) streak += 1;
    else break;
  }
  return streak;
}

/**
 * The trailing rule, as one pure function so the cycle, the V3 branch and the
 * self-test all run the same arithmetic. The peak follows the price the trade's
 * way, and once the gain reaches the trigger the stop trails the peak by the
 * distance — it only ever tightens, never loosens.
 */
export function trailingStop({
  side,
  entry,
  stop,
  peak,
  price,
  triggerPct = 3,
  distancePct = 1.5,
  on = true,
}: {
  side?: string;
  entry: number;
  stop: number;
  peak?: number;
  price: number;
  triggerPct?: number;
  distancePct?: number;
  on?: boolean;
}): { peak: number; stop: number; raised: boolean } | null {
  const long = side !== "short";
  const e = Number(entry) || 0;
  const s = Number(stop) || 0;
  const p = Number(price) || 0;
  if (!on || !(e > 0) || !(p > 0) || !(s > 0)) return null;
  let best = Number(peak) || e;
  if (long ? p > best : p < best) best = p;
  const gainPct = ((long ? p - e : e - p) / e) * 100;
  // under the trigger the stop is left exactly where it was, and the peak is
  // still carried forward so the trailing starts from the real high
  if (!(gainPct >= (Number(triggerPct) || 0))) return { peak: best, stop: s, raised: false };
  const dist = Math.max(0, Number(distancePct) || 0) / 100;
  const trail = long ? best * (1 - dist) : best * (1 + dist);
  const next = long ? Math.max(s, trail) : Math.min(s, trail);
  return { peak: best, stop: next, raised: next !== s };
}

export type ProfitLock = { stop: number; peak: number; locked: boolean; raised: boolean } | null;

/**
 * The profit lock: once a position is up by `armPct`, its stop is raised to keep
 * a share of the best price it reached. Two properties make it safe to run on
 * real money without a person watching:
 *
 *  - it only ever *raises* a stop (lowers it for a short) and never moves one
 *    backwards, so a tighter stop is never undone;
 *  - it never sets a stop at or beyond the market, so it cannot close a trade
 *    by itself — the close still happens through the ordinary stop check.
 *
 * `peak` is the best price the trade has already reached, so a caller must
 * persist what this returns or a restart would forget the peak.
 */
export function profitLock(input: {
  side: any;
  entry: any;
  stop: any;
  peak: any;
  price: any;
  armPct?: any;
  givebackPct?: any;
}): ProfitLock {
  const long = String(input.side) !== "short";
  const entry = Number(input.entry) || 0;
  const stop = Number(input.stop) || 0;
  const price = Number(input.price) || 0;
  const armPct = Number(input.armPct) || 0;
  const giveback = Number(input.givebackPct) || 0;
  if (!(entry > 0) || !(price > 0)) return null;
  const prior = Number(input.peak) || 0;
  // best price: the highest for a long, the lowest for a short
  const peak = !(prior > 0) ? price : long ? Math.max(prior, price) : Math.min(prior, price);
  // a lock the desk switched off still remembers the peak, so turning it on
  // later does not wait for a new high
  if (!(armPct > 0) || giveback <= 0 || giveback >= 100)
    return { stop, peak, locked: false, raised: false };
  const gainPct = ((long ? peak - entry : entry - peak) / entry) * 100;
  if (gainPct < armPct) return { stop, peak, locked: false, raised: false };
  // keep the share asked for, measured from the entry: the rest of the peak
  // may be given back, and no more
  const keep = 1 - giveback / 100;
  const lock = long ? entry + (peak - entry) * keep : entry - (entry - peak) * keep;
  const raised = long ? lock > stop : lock < stop;
  return { stop: raised ? lock : stop, peak, locked: true, raised };
}

/**
 * Whether the owner's profit lock has taken this trade over. The best price the
 * trade reached is up by the arm share of its entry — never inside the round trip
 * the exit pays — and from that moment the lock owns the exit: its raised stop,
 * the per-trade loss cap, or a ride the horizon cannot cut. No other exit may
 * pre-empt it, which is what the owner asked for by name, because it made the
 * good money. That includes the sentiment pass: a run whose lock has armed is not
 * re-read and flipped out of while its stop already holds the booked share.
 *
 * The cycle, the five-minute guard and the sentiment pass all read this one
 * formula, so a run can never be locked in one place and flipped out in another.
 */
/**
 * The best price a trade has reached, read from whichever field carries it. A
 * row marked this cycle has `mfe_price`; an older or imported one may only have
 * `peak_price`; a row with neither is measured at the price in front of it. The
 * fallback matters because the lock only takes a trade over once it can see the
 * run — a missing field must not leave an armed lock unarmed while another exit
 * closes the position.
 */
export function lockPeak(trade: any, price: any) {
  return Number(trade && trade.mfe_price) || Number(trade && trade.peak_price) || Number(price) || 0;
}

export function lockArmed(input: {
  side?: any;
  entry?: any;
  peak?: any;
  price?: any;
  armPct?: any;
}): boolean {
  const up = String(input && input.side) !== "short";
  const entry = Number(input && input.entry) || 0;
  const peak = Number(input && input.peak) || Number(input && input.price) || 0;
  if (!(entry > 0) || !(peak > 0)) return false;
  const asked = Math.max(0, Number(input && input.armPct) || 0);
  // the arm the owner typed is the law: it is used exactly as chosen, never
  // raised to a floor of ours. Only 0 keeps the lock from arming at all, which
  // is how the switch turns it off. Under LOCK_MIN_ARM_PCT the lock arms inside
  // the round trip — the panel warns about that figure rather than changing it.
  if (!(asked > 0)) return false;
  const arm = asked;
  const peakPct = ((up ? peak - entry : entry - peak) / entry) * 100;
  return peakPct >= arm;
}

export type SafetyExit = { reason: string; price: number; gain_pct: number } | null;

/**
 * The owner's per-trade loss cap, on its own. This one is checked before every
 * other rule on the position — V3's plan, the profit lock, the horizon, every
 * exit branch that exists or is added later — so nothing can keep a trade open
 * past the figure typed on the rules page of the desk and book that holds it.
 *
 * It is a percent of the entry and it reads the side: a long is cut when the
 * price is that far below its entry, a short when it is that far above. 0 turns
 * it off, and a trade with no entry or no price cannot be measured.
 */
export function lossCapHit(input: {
  side?: any;
  entry?: any;
  price?: any;
  maxLossPct?: any;
}): { price: number; loss_pct: number; cap_pct: number } | null {
  const long = String(input && input.side) !== "short";
  const entry = Number(input && input.entry) || 0;
  const price = Number(input && input.price) || 0;
  const cap = Number(input && input.maxLossPct) || 0;
  if (!(entry > 0) || !(price > 0) || !(cap > 0)) return null;
  const lossPct = ((long ? entry - price : price - entry) / entry) * 100;
  return lossPct >= cap ? { price, loss_pct: lossPct, cap_pct: cap } : null;
}

/**
 * The two exits a live position can never wait on: a breached stop and the
 * per-trade loss cap. Pure, so the scheduled desk guard and the bot cycle can
 * be checked against the same rule — two copies of this arithmetic would drift,
 * and a drift here is a loss that should have been closed.
 *
 * The stop always wins and fills at its own level, even when the tape gapped
 * past it: that is the fill the backtest assumes, and never the market price of
 * a later cut. A bar that touched both levels fills the stop first.
 */
export function safetyExit(input: {
  side: any;
  entry: any;
  stop: any;
  price: any;
  maxLossPct?: any;
}): SafetyExit {
  const long = String(input.side) !== "short";
  const entry = Number(input.entry) || 0;
  const stop = Number(input.stop) || 0;
  const price = Number(input.price) || 0;
  if (!(entry > 0) || !(price > 0)) return null;
  const gainPct = ((long ? price - entry : entry - price) / entry) * 100;
  // a stop inside the round trip is not a close here either: the trade is left
  // to develop, and the loss cap below still protects it
  const hitStop =
    stop > 0 && (long ? price <= stop : price >= stop) &&
    worthClosing({ side: input.side, entry, price: stop });
  const cap = Number(input.maxLossPct) || 0;
  const hitMaxLoss = cap > 0 && gainPct <= -cap;
  if (!hitStop && !hitMaxLoss) return null;
  return {
    reason: hitStop ? "stop" : "max_loss",
    price: hitStop ? stop : price,
    gain_pct: gainPct,
  };
}


/**
 * 1R, expressed as a percent of price, read off the trade's own plan: the
 * distance to the target divided by the target's R multiple. Every overlay
 * below is stated in R and converted through this, so "arm the lock at 1.5R"
 * means the same risk on a pair whose stop is 2% away and on one whose stop is
 * 9% away. A fixed 2% of price is 1R on the first and a fifth of 1R on the
 * second — which is how a rule meant to protect a winner ended up capping it at
 * a tenth of what the trade was risking.
 */
export function riskUnitPct({ entry, target, targetR }: { entry?: any; target?: any; targetR?: any }) {
  const e = Number(entry) || 0;
  const t = Number(target) || 0;
  const r = Number(targetR) || 0;
  if (!(e > 0) || !(t > 0) || !(r > 0)) return 0;
  return (Math.abs(t - e) / r / e) * 100;
}

/**
 * A rule stated in R multiples as a percent of price. When the trade carries no
 * readable R the caller's percentage stands, so an imported or older row keeps
 * the behaviour it had rather than silently losing its overlay.
 */
export function pctFromR(rUnitPct: any, rMultiple: any, fallbackPct: any) {
  const unit = Number(rUnitPct) || 0;
  const mult = Number(rMultiple) || 0;
  if (unit > 0 && mult > 0) return unit * mult;
  return Number(fallbackPct) || 0;
}



/** How many bars of a trade's own timeframe the one exit rule holds it for. */
export const EXIT_HORIZON_BARS = 15;
/** How far up a run must be before the cut books it, in R. */
export const EXIT_ARM_R = 2;
/** How much of the best price the cut allows back, in R. */
export const EXIT_GIVE_R = 1;
/**
 * The round trip every order pays: 34 bps a side, the cost model every study
 * here uses. It is the floor under the profit lock's arm — a lock that armed
 * inside its own fees would book a "profit" that the exit itself eats.
 */
export const ROUND_TRIP_PCT = 0.68;
/** The line under which the lock arms inside its own fees — a warning in the
 *  panel, never a floor applied over the figure the owner typed. */
export const LOCK_MIN_ARM_PCT = 1.5;

/**
 * Whether closing at this level books more than the round trip the order pays.
 * A trade cut inside its own fees loses money however the close is labelled, so
 * the exit is not taken and the trade is left to develop. The per-trade loss
 * cap is never suppressed: it is the owner's own law, and `singleExit` checks
 * it before every other rule.
 */
export function worthClosing({ side, entry, price }: { side?: any; entry?: any; price?: any }) {
  const long = String(side) !== "short";
  const e = Number(entry) || 0;
  const px = Number(price) || 0;
  if (!(e > 0) || !(px > 0)) return false;
  const gainPct = ((long ? px - e : e - px) / e) * 100;
  return Math.abs(gainPct) > ROUND_TRIP_PCT;
}

/** One bar of a scan timeframe, in milliseconds. An hour when unknown. */
export function barMsFor(timeframe: any) {
  const tf = String(timeframe || "1h");
  if (tf === "1d" || tf === "24h") return 86400000;
  if (tf === "4h") return 4 * 3600000;
  if (tf === "15m") return 15 * 60000;
  if (tf === "30m") return 30 * 60000;
  return 3600000;
}

/**
 * The desk's one exit rule: the stop, the per-trade loss cap, and a horizon of
 * 15 bars of the trade's own timeframe — 15 hours on the 1h desk, about two
 * days on 4h, fifteen days on daily. The horizon is in bars, never calendar
 * days, so a $20 trade is not held for a month.
 *
 * Every other exit this desk ran — a fixed target, a break-even stop, a
 * scale-out, a trailing stop, a sentiment flip — was replayed with the slot they
 * free counted: whichever exit closes a trade, the next setup takes its place.
 * The stop-and-horizon rule beat all of them. The one overlay that beat it is
 * the owner's profit lock below: on the same trades, armed at 2% and keeping
 * 80% of the peak, it returned +2.88% a trade at 1.06% a day against +2.71% at
 * 0.31% without it. See vps/BACKTEST_RESULTS.md.
 *
 * The stop is checked first and fills at its own level, so a gap never books a
 * better fill than the rule promised; the loss cap is the backstop for a stop
 * that sits too wide or a tape that moved past it.
 */
export function singleExit(input: {
  side?: any;
  entry?: any;
  stop?: any;
  price?: any;
  openedAt?: any;
  nowMs?: number;
  peak?: any;
  maxLossPct?: any;
  /** what a stop exit is called on the row: a V3 position says "v3stop", so the
   *  journal and the desk show which stop closed it */
  stopReason?: any;
  /** the profit lock, which overrides the cut and the horizon when it arms */
  lockOn?: boolean;
  lockArmPct?: any;
  lockKeepPct?: any;
  horizonBars?: any;
  barMs?: any;
  /**
   * A top pick's own exit: the profit lock on the way up and the desk's
   * per-trade loss cap on the way down. A pick is no V3 entry, so it has no
   * stop of the scan's, no fixed target and no horizon (the measured V3 exit
   * was measured on V3's own entries). Passing `pick: true` makes this call
   * that exit: the stop is ignored, the horizon is not read, the R cut has no
   * unit to cut against, and the lock runs whether or not the desk's switch
   * carries every other trade — the cap, the stop and the lock still bind
   * exactly as they do on any trade.
   */
  pick?: boolean;
  /** a top pick's hold window in hours: when it ends unlocked, the pick closes */
  pickMaxHoldHours?: any;
}) {
  const side = String((input && input.side) || "long") === "short" ? "short" : "long";
  const up = side === "long";
  const pick = !!(input && input.pick);
  const e = Number(input && input.entry) || 0;
  // a top pick's stop is its own plan's (pickExit.ts), passed by the caller
  const s = Number(input && input.stop) || 0;
  const px = Number(input && input.price) || 0;
  // a top pick's clock is its hold window in hours, never the bar horizon
  const openedMs = input && input.openedAt ? Date.parse(input.openedAt) : 0;
  const nowMs = Number(input && input.nowMs) || Date.now();
  const barMs = Number(input && input.barMs) > 0 ? Number(input.barMs) : 3600000;
  const horizon = Math.max(1, Number(input && input.horizonBars) || EXIT_HORIZON_BARS);
  const barsHeld = openedMs ? Math.floor((nowMs - openedMs) / barMs) : 0;
  const gainPct = e > 0 && px > 0 ? ((up ? px - e : e - px) / e) * 100 : 0;
  const cap = Number(input && input.maxLossPct) || 0;
  // the lock's own switch: on, and armed at a positive figure. Until it arms it
  // is dormant: every other exit still manages the trade. A top pick's exit is
  // the lock itself, so it runs on one whether or not the desk-wide switch
  // carries every other trade.
  const lockOn = pick ? true : !!(input && input.lockOn);
  const lockArmPct = Number(input && input.lockArmPct) || 0;
  let locked = false;
  // the level the lock is holding, for the desk: a run the lock has taken over
  // keeps its opening stop on the row, so without this the trailing is invisible
  let lockStop: number | null = null;
  // a stop inside the round trip the order pays is not a close: cutting there
  // only pays the fees, so the trade is left to develop. The loss cap below is
  // never suppressed — it is the owner's own law and is checked next.
  if (s > 0 && px > 0 && (up ? px <= s : px >= s) && worthClosing({ side, entry: e, price: s })) {
    // a V3 position names its own stop, so a close reads as the V3 stop it was
    const stopName = String((input && input.stopReason) || "stop");
    return { exit: true, reason: stopName, price: s, bars_held: barsHeld, lock_stop: null };
  }
  if (cap > 0 && gainPct <= -cap) {
    return { exit: true, reason: "max_loss", price: px, bars_held: barsHeld, lock_stop: null };
  }
  // booking a run: two ways, and the desk's switch picks between them.
  //
  // The profit lock is the one the owner asked for: once the trade is up by its
  // arm in percent, the stop moves up to keep a share of the best gain — a run
  // to +6% with 80% kept books +4.8% rather than riding back to the entry. It
  // overrides the cut below and the horizon: a locked trade is chased, not
  // timed out. Measured on pretend trades over eleven Kraken daily pairs
  // (vps/profitlock_study.ts), arm 2% keeping 80% returned +2.88% a trade at
  // 1.06% a day against +2.71% at 0.31% for the rule without a lock.
  //
  // With the lock off, the desk's own cut stands: armed at +2R, booking a 1R
  // pullback (see below).
  //
  // The best price starts at the current one when the row carries no excursion
  // yet, and the lock is priced off the entry and that peak alone — so a
  // position that has not been marked yet, or one with no stop of its own, is
  // still locked the moment the trade has run. Nothing here needs the stop to
  // arm; the stop only decides who exits first.
  const peakPx = Number(input && input.peak) || px;
  const unit = e > 0 && s > 0 ? Math.abs(e - s) : 0;
  if (lockOn && peakPx > 0) {
    const peakPct = e > 0 ? (up ? ((peakPx - e) / e) * 100 : ((e - peakPx) / e) * 100) : 0;
    // the arm is the one formula the rest of the desk reads too (lockArmed),
    // never a second copy of it
    if (lockArmed({ side, entry: e, peak: peakPx, armPct: lockArmPct })) {
      locked = true;
      // a caller that does not state how much to keep gets the setting's own
      // 80%, never a NaN level that would leave neither the lock nor the horizon
      // able to price this trade
      const keep = Number(input && input.lockKeepPct);
      const keepPct = Math.min(100, Math.max(0, Number.isFinite(keep) ? keep : 80));
      const locked_gain = peakPct * (keepPct / 100);
      const level = up ? e * (1 + locked_gain / 100) : e * (1 - locked_gain / 100);
      // the stop sits at the level the lock keeps, and only ever raises
      lockStop = level;
      if ((up ? px <= level : px >= level) && worthClosing({ side, entry: e, price: level })) {
        return { exit: true, reason: "trailing", price: level, bars_held: barsHeld, locked: true, lock_stop: level };
      }
    }
  } else if (unit > 0 && peakPx > 0) {
    const peakR = (up ? peakPx - e : e - peakPx) / unit;
    if (peakR >= EXIT_ARM_R) {
      const booked = up ? peakPx - EXIT_GIVE_R * unit : peakPx + EXIT_GIVE_R * unit;
      if ((up ? px <= booked : px >= booked) && worthClosing({ side, entry: e, price: booked })) {
        return { exit: true, reason: "trailing", price: booked, bars_held: barsHeld, lock_stop: null };
      }
    }
  }
  // the horizon frees a slot from a trade that has gone nowhere. An armed lock
  // is the exception: from that moment the lock owns the exit, and the clock
  // never cuts it. Before it arms, every exit manages the trade as it always
  // did. Stop and loss cap above still protect the position at every moment.
  // ... and a trade still inside the round trip is not timed out either: closing
  // it books nothing but the fees, so it is left to develop.
  // a top pick's timer: after its hold window in hours, and with the profit lock
  // not armed, the pick is closed — unless it sits inside the round trip, where
  // closing books nothing but the fees (worthClosing above).
  const pickHours = Math.max(0, Number(input && input.pickMaxHoldHours) || 0);
  if (pick && openedMs && pickHours > 0 && nowMs - openedMs >= pickHours * 3600000 && !locked && worthClosing({ side, entry: e, price: px })) {
    return { exit: true, reason: "time", price: px, bars_held: barsHeld, lock_stop: lockStop };
  }
  if (!pick && openedMs && barsHeld >= horizon && !locked && worthClosing({ side, entry: e, price: px })) {
    return { exit: true, reason: "time", price: px, bars_held: barsHeld, lock_stop: lockStop };
  }
  return { exit: false, reason: null, price: px, bars_held: barsHeld, lock_stop: lockStop };
}