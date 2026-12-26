// The "always take the top picks" selection, as a pure function so it can be
// tested without a bot cycle. It decides *which* coins to buy; it never touches
// how they are managed — the caller keeps its own stop, target, trailing, sizing,
// cooldown, slot and risk rules.

/**
 * How many picks may open in this pass. The desk's number is the TOTAL open
 * top picks for that desk and book, never a count per cycle: with its number
 * already open a desk takes nothing, and one closing frees exactly one place
 * for the next pass. Anything not closed counts — a proposal becomes a position
 * when it is taken — so two proposals can never become a third position.
 */
export function topPickRoom(args: any): number {
  const count = Math.max(0, Math.min(10, Number(args && args.count) || 0));
  const open = Math.max(0, Math.round(Number((args && args.open) || 0)));
  return Math.max(0, count - open);
}

/**
 * How many new top-pick entries this book may take now. The requested top-pick
 * count and the book's free positions are both rules; neither may be exceeded.
 * `openTop` counts the current cycle's still-open picks plus waiting proposals,
 * while `openBook` and `pending` are the book's total positions and approvals.
 */
export function topPickSlots(args: any): number {
  const topRoom = topPickRoom({ count: args && args.count, open: args && args.openTop });
  const maxOpen = Math.max(1, Math.round(Number(args && args.maxOpen) || 8));
  const openBook = Math.max(0, Math.round(Number(args && args.openBook) || 0));
  const pending = Math.max(0, Math.round(Number(args && args.pending) || 0));
  return Math.min(topRoom, Math.max(0, maxOpen - openBook - pending));
}

export type TopPickOptions = {
  blocked: Set<string>;
  openSymbols: Set<string>;
  allowShorts?: boolean;
  count?: number;
  requireEntry?: boolean;
  /** the book's score bar: rows under it are not picks. Omitted, there is none. */
  minScore?: number;
  /** return the whole eligible ranked pool so the caller can replace a candidate that cannot be filled */
  pool?: boolean;
};

/**
 * Is this the moment to enter the pick, rather than chasing it?
 *
 * The scan gives us the coin's side and its indicators at the last close. A
 * good entry is near the mean, not extended from it: a long wants price within
 * 0.75 ATR of the 20 EMA, a short wants the mirror. An extreme RSI against the
 * side also means wait. Rows without indicator data are let through — missing
 * data must not silently disable the option.
 *
 * A setup running WITH its higher timeframe is the exception: that extension is
 * the trend it is joining, not a chase. Measured flat, the rule threw away
 * every trending setup in both directions — in a rising tape the longs sit
 * above their 20 EMA and every one was refused, so the top picks could only
 * ever be the counter-trend side, and in a trending tape they were offered
 * nothing at all. The with-trend bound is wide (3 ATR, RSI 82) so a blow-off is
 * still refused, and both sides are considered.
 */
export function entryReady(row: any): boolean {
  if (!row) return false;
  const ind = row.indicators || {};
  const price = Number(row.price ?? row.entry);
  const ema20 = Number(ind.ema20);
  const atr = Number(ind.atr);
  const rsi = Number(ind.rsi);
  const long = row.side !== "short";
  if (!(price > 0)) return false;
  // the higher timeframe this setup trades with, when the scan read one
  const htf = String(row.htf_trend || ind.htf_trend || "").toLowerCase();
  const withTrend = long ? htf === "up" : htf === "down";
  if (ema20 > 0 && atr > 0) {
    const stretch = long ? (price - ema20) / atr : (ema20 - price) / atr;
    const limit = withTrend ? 3 : 0.75;
    if (stretch > limit) return false;
  }
  if (Number.isFinite(rsi)) {
    if (long && rsi >= (withTrend ? 82 : 75)) return false;
    if (!long && rsi <= (withTrend ? 18 : 25)) return false;
  }
  return true;
}

/**
 * The highest scoring rows that are safe to buy right now.
 *
 * A row is skipped when its symbol is blocked (cooldown, open position,
 * proposal), already held, missing a usable entry/stop pair, a short on a venue
 * that cannot short, under the caller's score bar (`minScore`), or — when
 * `requireEntry` is set — too extended from its 20 EMA to be a good entry today.
 * The result is deduplicated by symbol and never longer than `count`.
 *
 * A desk that takes both sides never lists one alone: when the picks all came
 * out one way and the other side had a qualifying setup, that side's best joins
 * the list in place of its weakest pick. The list is the order the setups are
 * bought in, so a one-sided tape must not hide the other side's best entry.
 */
export function pickTopPicks(rows: any[], options: TopPickOptions): any[] {
  const blocked = options.blocked || new Set();
  const open = options.openSymbols || new Set();
  const allowShorts = options.allowShorts === true;
  // the user's own score bar: top picks selects among the setups that clear it,
  // so a book whose board never clears the bar opens nothing. With no bar passed
  // the pure function stays a plain ranked selection — 0 floors nothing.
  const raw = Number(options.minScore);
  const minScore = Number.isFinite(raw) && raw > 0 ? raw : 0;
  const count = Math.max(0, Math.min(10, Number(options.count) || 0));
  if (!count) return [];

  const rankRows = (a: any, b: any) =>
    Number(Boolean(b.paid_long && b.paid_long.priority)) -
      Number(Boolean(a.paid_long && a.paid_long.priority)) ||
    (Number(b.score) || 0) - (Number(a.score) || 0) ||
    (Number(b.paid_long && b.paid_long.tie) || 0) - (Number(a.paid_long && a.paid_long.tie) || 0);
  const seen = new Set<string>();
  const eligible = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row.symbol && !seen.has(row.symbol))
    .filter((row) => !blocked.has(row.symbol) && !open.has(row.symbol))
    .filter((row) => Number(row.entry) > 0 && Number(row.stop) > 0 && row.entry !== row.stop)
    .filter((row) => allowShorts || row.side !== "short")
    .filter((row) => (Number(row.score) || 0) >= minScore)
    .filter((row) => options.requireEntry !== true || entryReady(row))
    .sort(rankRows)
    .filter((row) => {
      // dedupe after the sort, so the first (highest scoring) wins — by symbol
      if (seen.has(row.symbol)) return false;
      seen.add(row.symbol);
      return true;
    });

  const picked = eligible.slice(0, options.pool ? eligible.length : count);
  const byScore = rankRows;
  // both sides, when the desk takes both: the best setup of the missing side
  // takes the weakest pick's place, so the list is never one way while the
  // other side had something worth taking
  if (allowShorts && !options.pool && count > 1 && picked.length) {
    const missing = picked.some((row) => row.side !== "short")
      ? picked.some((row) => row.side === "short")
        ? null
        : "short"
      : "long";
    const other = missing
      ? eligible.find((row) => (missing === "short" ? row.side === "short" : row.side !== "short"))
      : null;
    if (other) {
      if (picked.length < count) picked.push(other);
      else picked[picked.length - 1] = other;
      picked.sort(byScore);
    }
  }

  return picked.map((row) => ({ ...row, top_pick: true }));
}
