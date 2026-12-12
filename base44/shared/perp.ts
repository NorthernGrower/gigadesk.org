// The perp book: a third book on this desk, beside the dollar and Bitcoin spot
// books. It trades Hyperliquid's perpetual futures against USDC collateral, so a
// position there is a margin wager rather than a holding — its size is a notional,
// its stop rests on the venue, and it can be liquidated. Everything in this file
// is pure and dependency-free, so vps/perp_selftest.ts can prove every rule with
// no network, no keys and no orders.
//
// The one identity that must never blur: a perp position is closed only by the
// perp book, and a spot position only by the spot book that owns it. A perp coin
// is called BTC, ETH or SOL exactly as a spot coin is, and the two wallets are
// separate — so the book recorded on the row, never the symbol, decides which
// close may touch a position.

export type Book = "USD" | "BTC" | "PERP";

/** Hyperliquid settles a perp position in USDC — the perp book's own money. */
export const PERP_QUOTE = "USDC";

/** The desk's own ceiling on a coin, whatever leverage the venue allows. */
export const PERP_MAX_LEVERAGE = 10;

/** Hyperliquid's smallest order value, in USDC (minTradeNtl). */
export const PERP_MIN_NOTIONAL = 10;

// Hyperliquid's taker and maker fees in basis points. A position that opens and
// closes at market pays both sides of the taker fee, which is why every perp
// figure the desk shows as a result must be net of them.
export const HL_TAKER_BPS = 4.5;
export const HL_MAKER_BPS = 1.5;

const num = (value: any) => Number(value) || 0;

const to8 = (value: any) => Math.round(num(value) * 1e8) / 1e8;

/** Whether a stored `funded_from` names the perp book. */
export function isPerpBook(fundedFrom: any): boolean {
  return String(fundedFrom || "").toUpperCase() === PERP_QUOTE;
}

/** The book a trade belongs to, with the perp book read from its own money. */
export function bookOfTrade(trade: any): Book {
  if (isPerpBook(trade && trade.funded_from)) return "PERP";
  return String((trade && trade.quote_asset) || "").toUpperCase() === "BTC" ? "BTC" : "USD";
}

/**
 * Whether a close would reach into another book's position. The order path is
 * the one choke point every close passes, and the three books need three rules
 * rather than the two they had:
 *
 *   - a perp close names the perp book, or it is refused — it is a reduce-only
 *     order on a perp market, never a spot sale;
 *   - a spot close never names the perp book: a perp position's coin (BTC, ETH,
 *     SOL) reads exactly like a spot holding's, so a sale that reached the perp
 *     venue would close a wager the spot book never opened.
 *
 * A row that names no book is the dollar book's, as it always was.
 */
export function refusesCrossBookClose(params: any): boolean {
  const book = String((params && params.book) || "USD").toUpperCase();
  const perp = Boolean(params && params.perp === true);
  if (perp) return book !== "PERP";
  return book === "PERP";
}

/**
 * The margin to put on one perp position: sized so a stop-out costs the book
 * `riskPct` of its bankroll, and never more than the bankroll after it (or the
 * book's own cap) in margin.
 *
 * The stop's distance sets the notional: risking 1% on a 2.5% stop is a 40% of
 * bankroll notional, and the same risk on a 5% stop is half of that. Leverage
 * only divides that notional into margin — it never makes a position riskier,
 * because the stop is what decides the loss. A position whose notional is under
 * the venue's minimum is refused rather than inflated: the stop would have to be
 * tighter than the plan says, which is not the trade that was measured.
 */
export function perpSizing(input: any) {
  const bankroll = Math.max(0, num(input && input.bankrollUsd));
  const riskPct = Math.max(0, num(input && input.riskPct));
  const stopPct = Math.max(0, num(input && input.stopPct));
  const leverage = clampLeverage(input && input.leverage, input && input.maxLeverage);
  const cap = Math.max(0, num(input && input.capUsd));
  const riskUsd = (bankroll * riskPct) / 100;
  if (!(riskUsd > 0) || !(stopPct > 0) || !(bankroll > 0)) {
    return { ok: false, marginUsd: 0, notionalUsd: 0, riskUsd: 0, leverage, reason: "No bankroll, risk or stop to size with" };
  }
  const notional = riskUsd / (stopPct / 100);
  if (!(notional >= PERP_MIN_NOTIONAL)) {
    return {
      ok: false,
      marginUsd: 0,
      notionalUsd: 0,
      riskUsd: 0,
      leverage,
      reason: `A ${Math.round(notional * 100) / 100} USDC position is under the venue's ${PERP_MIN_NOTIONAL} USDC minimum`,
    };
  }
  // the margin can never exceed the money there is: a notional of 100 USDC at
  // 10x is 10 USDC of margin, but a 40% notional on a 200 USDC bankroll at 2x
  // would want 40 and be cut to what the book holds
  const wanted = notional / leverage;
  const margin = Math.min(wanted, bankroll, cap > 0 ? cap : wanted);
  const finalNotional = margin * leverage;
  if (!(finalNotional >= PERP_MIN_NOTIONAL)) {
    return {
      ok: false,
      marginUsd: 0,
      notionalUsd: 0,
      riskUsd: 0,
      leverage,
      reason: `The book cannot fund the venue's ${PERP_MIN_NOTIONAL} USDC minimum`,
    };
  }
  return {
    ok: true,
    marginUsd: Math.round(margin * 100) / 100,
    notionalUsd: Math.round(finalNotional * 100) / 100,
    // what a stop-out actually costs, after the margin had to be trimmed
    riskUsd: Math.round(((finalNotional * stopPct) / 100) * 100) / 100,
    leverage,
    reason: null,
  };
}

/** The leverage a coin may be traded at: the venue's ceiling, the desk's, or less. */
export function clampLeverage(wanted: any, venueMax: any) {
  const venue = Math.max(1, Math.floor(num(venueMax) || PERP_MAX_LEVERAGE));
  const ceiling = Math.min(venue, PERP_MAX_LEVERAGE);
  const asked = Math.floor(num(wanted) || 1);
  return Math.max(1, Math.min(asked, ceiling));
}

/**
 * Where a position would be liquidated, at isolated margin. A position's margin
 * absorbs a 1/leverage adverse move before the maintenance requirement is
 * reached, so a 10x long is liquidated after a 7.5% fall (10% less the 2.5%
 * maintenance rate).
 *
 * This is the desk's own estimate from the venue's published maintenance rate,
 * not the venue's number: Hyperliquid prices liquidation from each coin's margin
 * table, and that table is not in the meta response. It is therefore only ever
 * used as a floor the stop must clear by a wide margin, never as a target.
 */
export function perpLiquidationPrice(input: any) {
  const entry = num(input && input.entry);
  const leverage = clampLeverage(input && input.leverage, input && input.maxLeverage);
  const mmr = Math.min(0.5, Math.max(0, num(input && input.maintenanceMarginRate) || 0.025));
  if (!(entry > 0)) return 0;
  const move = 1 / leverage - mmr;
  if (!(move > 0)) return 0;
  const price = String((input && input.side) || "long") === "short" ? entry * (1 + move) : entry * (1 - move);
  return Math.round(price * 1e8) / 1e8;
}

/**
 * A perp plan: the entry, the stop, the size and where the position would be
 * liquidated. A plan whose stop sits inside the liquidation distance — or too
 * close to it, under `bufferPct` — is refused: the venue would close the
 * position before the stop the plan was measured on ever fired, which is a
 * different trade from the one the study measured.
 */
export function perpPlan(input: any) {
  const side = String((input && input.side) || "long") === "short" ? "short" : "long";
  const price = num(input && input.price);
  const atr = num(input && input.atr);
  const multiplier = Math.max(0.5, num(input && input.stopMultiplier) || 2);
  const bufferPct = Math.max(0, num(input && input.bufferPct) || 15);
  if (!(price > 0) || !(atr > 0)) {
    return { ok: false, reason: "No price or ATR to place a stop from", entry: price, stop: 0, quantity: 0 };
  }
  const distance = atr * multiplier;
  const stop = side === "short" ? price + distance : price - distance;
  if (!(stop > 0)) {
    return { ok: false, reason: `A ${multiplier}xATR stop from ${price} is not a price`, entry: price, stop: 0, quantity: 0 };
  }
  const stopPct = Math.abs((stop - price) / price) * 100;
  const liquidation = perpLiquidationPrice({ ...input, entry: price, side });
  const leverage = clampLeverage(input && input.leverage, input && input.maxLeverage);
  const sizing = perpSizing({ ...input, stopPct, leverage });
  const venueRisk = liquidation > 0 ? Math.abs((liquidation - price) / price) * 100 : 0;
  const clearance = venueRisk - stopPct;
  if (liquidation > 0 && clearance < (venueRisk * bufferPct) / 100) {
    return {
      ok: false,
      reason: `The ${Math.round(stopPct * 100) / 100}% stop sits ${Math.round(clearance * 100) / 100}% from liquidation at ${leverage}x — too close to be the trade that was measured`,
      entry: price,
      stop,
      quantity: 0,
      stopPct,
      liquidation,
    };
  }
  if (!sizing.ok) {
    return { ok: false, reason: sizing.reason, entry: price, stop, quantity: 0, stopPct, liquidation };
  }
  const quantity = perpQuantity(sizing.notionalUsd, price, input && input.szDecimals);
  if (!(quantity > 0)) {
    return {
      ok: false,
      reason: `A ${sizing.notionalUsd} USDC position is under ${input && input.symbol || "this coin"}'s smallest step`,
      entry: price,
      stop,
      quantity: 0,
      stopPct,
      liquidation,
    };
  }
  return {
    ok: true,
    reason: null,
    side,
    entry: price,
    stop,
    stopPct,
    quantity,
    notionalUsd: sizing.notionalUsd,
    marginUsd: sizing.marginUsd,
    riskUsd: sizing.riskUsd,
    leverage,
    liquidation,
  };
}

/** A coin's quantity at the venue's own size step, floored (never rounded up). */
export function perpQuantity(notionalUsd: any, price: any, szDecimals: any) {
  const px = num(price);
  const notional = num(notionalUsd);
  if (!(px > 0) || !(notional > 0)) return 0;
  const decimals = Math.max(0, Math.min(8, Math.floor(num(szDecimals) || 0)));
  const step = 10 ** -decimals;
  const raw = notional / px;
  return Math.round(Math.floor(raw / step) * step * 1e8) / 1e8;
}

/**
 * The daily-trend regime behind the short side, mirrored from the uptrend tools
 * this desk already runs: V3's `btcTrendUp` (the daily SMA200) and the
 * `regime_daily_sma50` / `regime_daily_sma50_btcgate` research specs.
 *
 * Measured on ranks 91-120 by vps/short_regime_study.ts: *being* under the
 * SMA200 was worth nothing (shorting every bar under it returned +0.88% a trade,
 * less than shorting anywhere, +1.43%), while the ten bars after the close
 * crossed under it returned +7.82% on the desk's two short setups, with 34% of
 * trades stopped against 52%. So the state that matters is the transition.
 *
 * The caller counts the bars since the cross: it has the closes and the averages,
 * and this module stays pure and dependency-free.
 */
export const PERP_REGIME_ENTERED_BARS = 10;

export type RegimeRead = "entering" | "under" | "none";

/** Whether the coin is under its daily SMA200, and whether that is fresh. */
export function perpDownRegime(input: any): RegimeRead {
  const close = num(input && input.close);
  const sma200 = num(input && input.sma200);
  if (!(close > 0) || !(sma200 > 0)) return "none";
  if (!(close < sma200)) return "none";
  const window = Math.max(1, num(input && input.enteredBars) || PERP_REGIME_ENTERED_BARS);
  const since = Number(input && input.barsSinceUnder200);
  // a bar count the caller could not read is not an entry: it reads as "under"
  if (Number.isFinite(since) && since <= window) return "entering";
  return "under";
}

/**
 * Whether the perp book may open a short: the coin must have just broken under
 * its daily SMA200, and BTC must be under its own when the caller knows where it
 * is. The transition is the gate, not the state — the measurement above is why.
 */
export function perpShortGate(input: any) {
  const regime = perpDownRegime(input);
  if (regime === "none") {
    return { ok: false, regime, reason: "the coin is not under its daily SMA200" };
  }
  const btc = input && input.btcUnder;
  if (btc === false) {
    return { ok: false, regime, reason: "BTC is above its own daily SMA200" };
  }
  if (regime !== "entering") {
    return { ok: false, regime, reason: "the coin is under its SMA200 but did not just cross under" };
  }
  return { ok: true, regime, reason: null };
}

/**
 * The perp book's Scanz setups, pure: a rejection at the 50-day average and a
 * death cross. Both held on two untouched coin sets (ranks 91-120 and 121-145):
 * the rejection +2.45% and +6.39% a trade, the death cross +9.87% and +10.06%.
 */
export function perpRejectionAt50(input: any) {
  const close = num(input && input.close);
  const high5 = num(input && input.high5);
  const sma50 = num(input && input.sma50);
  if (!(close > 0) || !(sma50 > 0) || !(high5 > 0)) return false;
  return high5 >= sma50 && close < sma50 * 0.97 && close < high5 * 0.95;
}

export function perpDeathCross(input: any) {
  const sma50 = num(input && input.sma50);
  const sma60 = num(input && input.sma60);
  const sma200 = num(input && input.sma200);
  const rsi = num(input && input.rsi);
  if (!(sma50 > 0) || !(sma60 > 0) || !(sma200 > 0)) return false;
  return sma50 < sma200 && sma60 > sma200 && rsi < 50;
}

/**
 * THE PERP BOOK'S SHORT ENGINE — one switch, everything that held.
 *
 * A short is opened only when all three of these agree, which is what the studies
 * on six untouched coin sets kept:
 *   1. the regime (perpShortGate): the coin has just broken under its daily
 *      SMA200, and BTC is under its own. Being under it was worth nothing
 *      (shorting that regime returned +0.88% against +1.43% for every bar); the
 *      ten bars after the cross returned +7.82% and +7.27% on the same setups.
 *   2. a setup: a volume-confirmed breakdown (perpShortFires), a Scanz rejection
 *      at the 50-day, or a Scanz death cross. The first is the one that earned
 *      on the volume, the other two earned twice on untouched sets.
 *   3. a plan: a 2xATR stop above the entry, cleared of the liquidation
 *      distance by the buffer, sized from the book's own risk.
 *
 * The exit is 30 bars with the stop, which beat 10 bars on every set where both
 * were measured. Returns the plan, or why it refused.
 */
export const PERP_ENGINE_HORIZON_BARS = 30;

export function perpShortEngine(input: any) {
  const args = input || {};
  const gate = perpShortGate(args);
  const setup = perpShortFires(args)
    ? "vol_break"
    : perpRejectionAt50(args)
      ? "rejection_50"
      : perpDeathCross(args)
        ? "death_cross"
        : null;
  if (!setup) {
    return { ok: false, setup: null, regime: gate.regime, reason: "no short setup fires on this bar" };
  }
  if (!gate.ok) {
    return { ok: false, setup, regime: gate.regime, reason: gate.reason };
  }
  const plan = perpShortPlan({
    ...args,
    stopMultiplier: num(args.stopMultiplier) || PERP_SHORT_STOP_ATR,
  });
  if (!plan.ok) return { ok: false, setup, regime: gate.regime, reason: plan.reason };
  return { ...plan, ok: true, setup, regime: gate.regime, reason: null, horizonBars: PERP_ENGINE_HORIZON_BARS };
}

/**
 * The perp book's SHORT side, which is not the long rule mirrored.
 *
 * A breakdown is not the twin of a breakout: the mirror lost money on
 * Hyperliquid's tape (−1.28% a trade against a −1.80% always-short control), and
 * so did selling a bounce in a downtrend and selling an overbought RSI. What
 * earned was the one setup that waits for volume: a close under the 20-bar low,
 * the 50-EMA under the 200, and volume over 1.5x its own 20-bar average. And it
 * earned only when it was cut fast — a 10-bar horizon at 2xATR returned +0.52% a
 * trade over the whole tape and +3.98% on the held-out half, while the same
 * setup held 30 bars lost money. Every cell is in vps/PERP_SHORT_RESULTS.md.
 *
 * These are the short side's own figures, stated once so the study, the cycle
 * and the card can never disagree about them.
 */
export const PERP_SHORT_VOLUME_MULTIPLE = 1.5;
export const PERP_SHORT_HORIZON_BARS = 10;
export const PERP_SHORT_STOP_ATR = 2;

/**
 * Whether a closed bar is a short entry: a breakdown under the 20-bar low, in a
 * downtrend, confirmed by volume. The caller passes the bar's own figures, so
 * this is pure and a self-test can prove it.
 *
 * Volume is the confirmation that matters: on the same breakdowns without it the
 * rule lost money, and with it the rule earned in both halves of the history.
 */
export function perpShortFires(input: any) {
  const close = num(input && input.close);
  const low20 = num(input && input.low20);
  const ema50 = num(input && input.ema50);
  const ema200 = num(input && input.ema200);
  const volume = num(input && input.volume);
  const avgVolume = num(input && input.avgVolume);
  const multiple = Math.max(1, num(input && input.volumeMultiple) || PERP_SHORT_VOLUME_MULTIPLE);
  if (!(close > 0) || !(low20 > 0) || !(ema50 > 0) || !(ema200 > 0)) return false;
  if (!(avgVolume > 0)) return false;
  // the trend has to be down, the bar has to have broken the range, and the
  // volume has to be there: all three, or this is not the setup that earned
  return ema50 < ema200 && close < low20 && volume > avgVolume * multiple;
}

/**
 * A short plan, from the same numbers the long side uses: the stop above the
 * entry at 2xATR, the size from the risk and that stop's distance, and the
 * liquidation distance the stop must clear. A short's liquidation sits above its
 * entry, so the plan refuses one whose stop is inside that distance exactly as
 * the long side does.
 */
export function perpShortPlan(input: any) {
  return perpPlan({
    ...(input || {}),
    side: "short",
    // the short side's own stop: 2xATR above the entry. The 10-bar horizon is
    // the exit's, not the plan's — a plan is where it stops and how big it is
    stopMultiplier: num(input && input.stopMultiplier) || PERP_SHORT_STOP_ATR,
  });
}

/**
 * Whether a bar reached a perp position's stop — the paper book's own trigger. */
export function perpStopHit(input: any) {
  const stop = num(input && input.stop);
  const high = num(input && input.high);
  const low = num(input && input.low);
  if (!(stop > 0)) return false;
  return String((input && input.side) || "long") === "short" ? high >= stop : low > 0 && low <= stop;
}

/**
 * Funding as an annual percent: Hyperliquid charges the hourly rate in the funding
 * field, so a 0.000001 hourly rate is roughly 0.88% a year, and a run of
 * negative funding is the venue paying a short to hold it.
 */
export function perpFundingApr(hourly: any) {
  return Math.round(num(hourly) * 24 * 365 * 100 * 100) / 100;
}

/** Funding as a percent a day, which is what one day of holding it costs. */
export function perpFundingDaily(hourly: any) {
  return Math.round(num(hourly) * 24 * 100 * 100) / 100;
}

/** The perp's premium over the spot price the desk already reads, in percent. */
export function perpBasisPct(markPx: any, spotPx: any) {
  const mark = num(markPx);
  const spot = num(spotPx);
  if (!(mark > 0) || !(spot > 0)) return 0;
  return Math.round((mark / spot - 1) * 100 * 100) / 100;
}

/** Open interest in dollars: the venue reports it in coins, not in USDC. */
export function perpOiUsd(openInterest: any, markPx: any) {
  const coins = num(openInterest);
  const mark = num(markPx);
  if (!(coins > 0) || !(mark > 0)) return 0;
  return Math.round(coins * mark);
}

/**
 * The venue's own two responses as the desk's perp rows: the universe names each
 * coin and its size step, and the contexts carry the mark, the oracle price, the
 * funding rate, the open interest and the day's volume, in the same order. A
 * delisted coin has no market to trade and is dropped; a coin with no mark is
 * dropped too, rather than shown at 0.
 */
export function perpRows(meta: any, ctxs: any[]) {
  const universe = Array.isArray(meta && meta.universe) ? meta.universe : [];
  const contexts = Array.isArray(ctxs) ? ctxs : [];
  const out = [];
  for (let i = 0; i < universe.length; i++) {
    const coin = universe[i] || {};
    const ctx = contexts[i] || {};
    const symbol = String(coin.name || "").toUpperCase();
    const mark = num(ctx.markPx);
    if (!symbol || coin.isDelisted === true || !(mark > 0)) continue;
    out.push({
      symbol,
      mark,
      oracle: num(ctx.oraclePx),
      funding: num(ctx.funding),
      funding_apr: perpFundingApr(ctx.funding),
      funding_daily: perpFundingDaily(ctx.funding),
      open_interest: num(ctx.openInterest),
      open_interest_usd: perpOiUsd(ctx.openInterest, ctx.markPx),
      volume24h: Math.round(num(ctx.dayNtlVlm)),
      change24h: num(ctx.prevDayPx) > 0 ? Math.round((mark / num(ctx.prevDayPx) - 1) * 100 * 100) / 100 : 0,
      max_leverage: Math.max(1, Math.floor(num(coin.maxLeverage) || 1)),
      sz_decimals: Math.max(0, Math.floor(num(coin.szDecimals) || 0)),
    });
  }
  return out;
}

/**
 * A perp position read from the venue's account summary as the desk's row: a
 * Hyperliquid `szi` is signed, so a negative size is the short it is, and the
 * venue reports the entry, the liquidation price and the unrealized P&L.
 */
export function perpPositions(state: any) {
  const rows = Array.isArray(state && state.assetPositions) ? state.assetPositions : [];
  const out = [];
  for (const row of rows) {
    const p = (row && row.position) || {};
    const size = num(p.szi);
    const coin = String(p.coin || "").toUpperCase();
    if (!coin || size === 0) continue;
    out.push({
      symbol: coin,
      side: size < 0 ? "short" : "long",
      quantity: Math.abs(to8(size)),
      entry_price: num(p.entryPx),
      mark_price: num(p.markPx),
      liquidation_price: num(p.liquidationPx),
      unrealized_usd: Math.round(num(p.unrealizedPnl) * 100) / 100,
      leverage: Math.max(1, Math.floor(num((p.leverage || {}).value) || 1)),
      margin_used: num(p.marginUsed),
    });
  }
  return out;
}

// the perp book's own rules (the rule panel's values). It keeps its own set:
// nothing on the dollar or Bitcoin side may change what the perp book trades, and
// a perp rule never falls back to a spot rule.
export const PERP_RULE_KEYS = [
  "score_bar",
  "risk_per_trade_pct",
  "max_open_positions",
  "leverage",
  "stop_atr",
  "liquidation_buffer_pct",
  "allow_shorts",
  "timeframe",
  "cooldown_minutes",
  "funding_avoid_apr",
  "perp_use_pct",
  "perp_cap_usdc",
  // one switch for the whole combined short engine: the regime gate, the three
  // setups and the plan, all in perpShortEngine(). Off by default, like every
  // other engine on this desk
  "perp_short_engine",
];

export const PERP_RULE_DEFAULTS: Record<string, any> = {
  score_bar: 70,
  // 1% of the book a stop-out may cost. A perp stop is tighter than a spot one
  // and the venue's fee is 4.5 bps each way, so 4% (the spot figure) would size
  // a position four times larger than this book has measured
  risk_per_trade_pct: 1,
  max_open_positions: 4,
  // leverage divides a notional into margin; 3x leaves the 2xATR stop well clear
  // of liquidation on a 5% stop (25% away at 3x against 7.5% at 10x)
  leverage: 3,
  stop_atr: 2,
  // the stop must sit this share of the liquidation distance away from it
  liquidation_buffer_pct: 15,
  allow_shorts: true,
  timeframe: "1h",
  cooldown_minutes: 120,
  // a coin whose funding would cost this much a year to hold long is not opened
  // long: the carry would eat the edge the setup was measured on. 0 turns it off
  funding_avoid_apr: 25,
  perp_use_pct: 100,
  perp_cap_usdc: 0,
  // the combined short engine, off until the owner switch it on. Its three parts
  // are measured on six untouched coin sets; with it off nothing of it runs
  perp_short_engine: false,
};

/**
 * The perp book's rule view: its own saved rules on top of its own defaults,
 * and never the dollar desk's values underneath. The other books' views seed from
 * the desk; this one must not, or a dollar rule change would silently resize a
 * perp position the study never covered.
 */
export function perpBookView(saved: any) {
  const rules: Record<string, any> = {};
  for (const key of PERP_RULE_KEYS) {
    const value = saved ? saved[key] : undefined;
    rules[key] = value == null ? PERP_RULE_DEFAULTS[key] : value;
  }
  return rules;
}

/**
 * How much USDC of the perp book's bankroll may be put to work: the share it
 * allows, capped by its own hard ceiling. The two combine, so the smaller wins —
 * a 100% setting under a 200 USDC cap can never deploy more than 200.
 */
export function perpSpendLimit(bankrollUsdc: any, usePct: any, capUsdc: any) {
  const bankroll = Math.max(0, num(bankrollUsdc));
  const pct = Math.max(1, Math.min(100, num(usePct) || 100));
  const cap = Math.max(0, num(capUsdc));
  const share = (bankroll * pct) / 100;
  return cap > 0 ? Math.min(share, cap) : share;
}

/**
 * The venue's funding payoff for one open position over `hours`: a long pays when
 * the rate is positive and is paid when it is negative, a short the other way.
 * The desk's results are net of this, so a carry trade and a momentum trade are
 * not read as the same trade.
 */
export function perpFundingCost(input: any) {
  const notional = num(input && input.notionalUsd);
  const hourly = num(input && input.funding);
  const hours = Math.max(0, num(input && input.hours));
  if (!(notional > 0) || !hours) return 0;
  const paid = notional * hourly * hours;
  return Math.round((String((input && input.side) || "long") === "short" ? -paid : paid) * 100) / 100;
}
