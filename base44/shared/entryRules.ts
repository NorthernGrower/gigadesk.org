// One managed entry policy for every desk, account and setup check.
//
// The desk trades V3: its researched daily gates — a 55-bar breakout or a
// Keltner thrust on a liquid pair, BTC above its 200-day average and a survivor
// candle behind it — decide every entry, and its own 2xATR stop and bar horizon
// decide every exit. The scored gate stack that preceded it is gone with the
// champion's tape veto and the optimizer's rounds 25-28 combo gates: measured
// as a $10,000 portfolio on the same 1h tape, the combo gates took the desk
// from −61.44% (a 63.77% drawdown) to −4.00% by keeping it out of the market —
// 34 entries instead of 1,864. Removing them without V3 would hand that loss
// back, which is why V3 is the desk's entry policy rather than a switch.
//
// The margin engine's tested universe (optimizer rounds 29-36): the nine majors
// plus AVAX — widened small caps bleed on margin fees.
export const MARGIN_UNIVERSE = new Set([
  "BTC", "ETH", "SOL", "XRP", "ADA", "DOT", "LINK", "LTC", "DOGE", "AVAX",
]);

export function entryRulesFor(config = {}, desk = "paper") {
  const margin = config.margin_engine === true;
  const engineV2 = config.engine_v2 !== false;
  // each view carries its own score bar at the top level: the dollar live view
  // is built from its live rules, and a Bitcoin book view from its own rules.
  // A lower bar takes more trades with weaker setups; the rules panel warns
  // whenever a desk runs away from 70.
  const userBar = Number(config.score_bar);
  return {
    min_score: Number.isFinite(userBar) ? userBar : 70,
    // shorts on the live desk are a margin-engine feature: the margin account
    // can open them without holdings, a spot account cannot
    allow_shorts: config.allow_shorts !== false && (desk === "paper" || margin),
    margin,
    // the V2 structural gate answers to engine_v2 alone
    engine_v2: engineV2,
    // the margin engine's own 3R target, and no fixed target otherwise: V3 has
    // none, and the V2 engine was measured without one
    target_r: margin ? 3 : null,
  };
}

export function gateReason(row, desk, rules) {
  if ((Number(row.score) || 0) < rules.min_score) return "score under the managed minimum";
  if (row.side !== "long" && !rules.allow_shorts)
    return desk === "live" ? "short setup (live desk takes longs only — margin engine off)" : "shorts are switched off";
  const entry = Number(row.entry), stop = Number(row.stop), target = Number(row.target);
  if (![entry, stop, target].every(n => Number.isFinite(n) && n > 0)) return "invalid trade levels";
  const long = row.side === "long";
  if (long ? stop >= entry || target <= entry : stop <= entry || target >= entry)
    return "trade levels face the wrong direction";
  const ind = row.indicators || {};
  // An unfinished candle is not required to beat a full-candle volume average.
  // Keep activity screening, but accept recent flow as well as the current bar.
  if (Math.max(Number(ind.vol_ratio) || 0, Number(ind.vol_ratio_3) || 0) <= 0)
    return "no recent trading activity";
  // ---- V2 ENGINE: the structural stack (higher timeframe must confirm, ADX
  // trend strength, the DI pair owned, 3 confluences, no chasing, 5% stretch).
  // This block answers to engine_v2 and to nothing else: with engine_v2 off the
  // desk trades score-only.
  if (rules.engine_v2 !== false) {
    // Range/unknown higher-timeframe readings are not a veto. A confirmed
    // opposing trend still is; score and momentum qualify early trend entries.
    if (row.htf_trend === (long ? "down" : "up")) return "higher timeframe opposes the trade";
    if ((Number(ind.adx) || 0) < 15) return "ADX under 15";
    if (long ? Number(ind.plus_di) <= Number(ind.minus_di) : Number(ind.minus_di) <= Number(ind.plus_di))
      return "momentum opposes the trade";
    if ((Number(row.confluence) || 0) < 3) return "under 3 confluences";
    if (Number(ind.ema20) > 0) {
      const stretch = (Number(row.price) / Number(ind.ema20) - 1) * 100 * (long ? 1 : -1);
      if (stretch > 5) return "stretch over 5%";
    }
    if (row.fib_phase === "chasing") return "entry is chasing";
  }
  // ---- MARGIN ENGINE: its own tested universe and its own 50% conviction
  // bar, and nothing else answers to it.
  if (rules.margin) {
    if (!MARGIN_UNIVERSE.has(String(row.symbol || "").toUpperCase()))
      return "margin engine trades the majors + AVAX only";
    if ((Number(row.body_ratio) || 0) < 0.5)
      return "signal bar lacks conviction (body under 50%)";
  }
  // The optimizer's rounds 25-28 combo gates and the champion's tape veto
  // stood here and are gone: V3's daily gates decide the entries now (see the
  // header), and this scored path is the desk's check, not its trader.
  return null;
}

/** The smallest order a pair will accept, or the floor given — none by default.
 *  `floor` is in the quote the pair is priced in: a BTC market's floor is a
 *  fraction of a bitcoin, so its caller passes the dollar floor in BTC. */
export function entryMinimum(constraints, symbol, quoteAsset, entry, floor = 0) {
  const pair = `${String(symbol || "").toUpperCase()}${quoteAsset || "USDT"}`;
  const m = constraints ? constraints.get(pair) : null;
  const min = Math.max(0, Number(floor) || 0);
  return Math.max(min, Number(m?.minNotional) || 0, (Number(m?.minQty) || 0) * entry * 1.01);
}

export function liveEntrySize({ row, balance, budget, slots, riskPct, minimum = 0, floor = 0, decimals = 2 }) {
  // `floor` and `decimals` follow the quote the row is priced in: a floor is
  // quote units on a dollar market, and a fraction of a bitcoin on a BTC market,
  // whose lot sizes are counted in satoshis rather than cents.
  // Both default to the dollar behaviour, so a USD market sizes as it always did.
  const step = 10 ** Math.max(0, Math.min(8, Math.round(Number(decimals) || 2)));
  const minOrder = Math.max(Math.max(0, Number(floor) || 0), Number(minimum) || 0);
  const available = Math.min(Math.max(0, balance) * 0.995, Math.max(0, budget));
  if (!(available > 0)) return 0;
  if (minOrder > 0 && available < minOrder) return 0;
  const affordableSlots = minOrder > 0
    ? Math.max(1, Math.min(slots, Math.floor(available / minOrder)))
    : Math.max(1, Number(slots) || 1);
  const stopDistance = Math.abs(Number(row.entry) - Number(row.stop));
  if (!(stopDistance > 0)) return 0;
  const riskCap = ((balance * riskPct / 100) / stopDistance) * Number(row.entry);
  const size = Math.floor(Math.min(riskCap, available / affordableSlots) * step) / step;
  if (!(size > 0)) return 0;
  return size >= minOrder ? size : 0;
}
