// Self-test for the TradingView-batch votes (pages 1-13, 2026-12-20): the names
// are in the pool, every one reads only candles[0..i], and the branch each is
// built on fires where it should.
//   deno run --allow-read vps/tv_selftest.ts
// Pure functions, synthetic candles, non-zero exit on the first failed assertion.
import { INDICATORS, type Candle } from "../base44/shared/ranking_indicators.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const byName = new Map(INDICATORS.map((i) => [i.name, i]));
const NEW = [
  "smi_14_3_3", "vp_value_accept_100", "eqh_eql_break", "double_top_bottom",
  "qrb_quarter", "session_asia_break", "fvg_3bar", "linreg_midline_50",
  // page 2 of the scripts board
  "liq_sweep_reject", "vwap_band_revert_20", "sa_supertrend_10",
  // page 3 of the scripts board
  "nw_regression_slope_50", "vw_median_osc_50", "hma_trend_50", "wedge_break",
  // page 4 of the scripts board
  "vsa_climax", "smvi_20", "inside_bar_break", "entropy_trend_50",
  // page 5 of the scripts board
  "ifvg_flip", "liq_z_reversal", "simple_line_flip", "ob_zscore_retest",
  // page 6 of the scripts board
  "stoch_zscore_50", "key_level_cluster", "prev_day_break", "avq_quality_band_20",
  // page 7 of the scripts board
  "rmi_14_4", "kalman_trend", "hilbert_resonance", "diamond_pattern",
  // pages 8-13 of the scripts board
  "emv_14", "variance_ratio_20", "vw_rsi_14", "fisher_rsi_14",
  "spectral_entropy_64", "zlema_trend_50", "ha_roc_percentile", "vpsa_absorption",
  // the sibling categories of the board (technical analysis ends at page 13)
  "half_life_bands", "mad_bands_20", "ma_gap_mix", "whipsaw_regime",
  "cup_handle", "auto_trendline_break", "seven_bar_low",
  "conditional_persistence_200",
  // mean reversion page 2 of the categories
  "turtle_soup_20", "kaufman_er_20", "rsi_hook_14",
  // mean reversion page 3 of the categories
  "ha_deviation", "stopping_volume_retrace", "streak_extension",
  // mean reversion page 4 of the categories
  "reversal_band_reject", "rsi_bb_revert", "p_reversion",
  // batch 13: Nison's candlestick vocabulary
  "inverted_hammer", "dragonfly_doji", "long_legged_doji", "spinning_top",
  "belt_hold_bullish", "belt_hold_bearish", "kicking_bullish", "kicking_bearish",
  "rising_three_methods", "falling_three_methods", "three_inside_up",
  "three_inside_down", "two_crows", "advance_block", "tweezer_bottom",
  "tweezer_top", "hikkake",
  // batch 14: the same shapes with the book's confluence attached
  "inside_bar_false_break", "pin_bar_at_support", "pin_bar_at_resistance",
  "engulfing_at_support", "engulfing_at_resistance", "inside_bar_with_trend",
  "pin_bar_with_volume", "engulfing_with_volume",
  // batch 15: taker flow
  "taker_delta_slope_20", "taker_imbalance_14", "taker_absorption",
  "taker_divergence", "taker_flow_zscore", "rvol_breakout", "trend_persistence_20",
  // batch 16: the ICT sequence and the level question
  "ict_sequence", "round_number_break", "sweep_level_quality",
  // batch 17: the editors' picks page
  "alma_ribbon_flip", "vacci_20", "iakf_trend",
  // batch 18: the mean-reversion category, page 5
  "fracdiff_momentum", "aedo_revert", "sr_retest_break",
  // batch 19: the mean-reversion category, page 6
  "aft_cci", "knn_reversion", "kas_vwap_revert",
  // batch 20: the trend-analysis category, page 2
  "dir_occupancy", "cold_ribbon_structure", "tvp_trend",
  // batch 21: the mean-reversion category, page 7
  "ibs_revert", "dmmo_fade", "vwapz_fade",
  // batch 22: the trend-analysis category, page 3
  "theil_sen_slope", "ribbon_stress", "di_spread_accel", "edge_fade_rank",
  // batch 23: the trend-analysis category, page 4
  "recursive_bands", "trend_phase_curve", "crab_harmonic",
  // batch 24: the support-and-resistance category, page 2
  "polarity_hold", "rsi_price_level", "triangle_break",
];

// ---- 1. the names are in the pool
for (const name of NEW) assert(!!byName.get(name), `${name} is in the pool`);

// a deterministic synthetic tape: a random walk on hourly bars
const N = 420;
const T0 = Date.UTC(2026, 0, 1);
const walk: Candle[] = [];
let px = 100;
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let i = 0; i < N; i++) {
  const drift = (rnd() - 0.5) * 2;
  const o = px;
  const c = Math.max(1, o + drift);
  walk.push({
    t: T0 + i * 3600000, o, h: Math.max(o, c) + rnd(), l: Math.min(o, c) - rnd(), c,
    v: 10 + rnd() * 100,
  });
  px = c;
}

// ---- 2. every vote is a full-length Int8Array, causal, and only {-1, 0, 1}
for (const name of NEW) {
  const ind = byName.get(name)!;
  const full = ind.votes(walk);
  assert(full instanceof Int8Array && full.length === walk.length, `${name} votes every bar`);
  let clean = true;
  for (let i = 0; i < full.length; i++) if (![-1, 0, 1].includes(full[i])) clean = false;
  assert(clean, `${name} votes only -1, 0 or 1`);
  // cutting the tape after bar k never moves a vote at or before k
  const k = 320;
  const cut = ind.votes(walk.slice(0, k));
  let same = true;
  for (let i = 0; i < k; i++) if (cut[i] !== full[i]) same = false;
  assert(same, `${name} only reads candles[0..i]`);
}

// ---- 3. fvg_3bar: a gap under bar i votes +1, over it -1
{
  const mk = (lv: number[]) => lv.map((v, i) => ({ t: i * 3600000, o: v, h: v + 0.5, l: v - 0.5, c: v, v: 1 }));
  const up = mk([10, 10, 10]);
  up[2].l = 12; up[2].c = 12; up[2].h = 12.5;
  assert(byName.get("fvg_3bar")!.votes(up)[2] === 1, "a gap left under the bar votes long");
  const dn = mk([10, 10, 10]);
  dn[2].h = 8; dn[2].l = 7.5; dn[2].c = 8;
  assert(byName.get("fvg_3bar")!.votes(dn)[2] === -1, "a gap left over the bar votes short");
}

// ---- 4. session_asia_break: the Asia range broken after 08:00 UTC votes with the break
{
  const day = Date.UTC(2026, 5, 1);
  const cs: Candle[] = [];
  for (let h = 0; h < 24; h++) {
    const hi = h < 8 ? 100 : 99, lo = h < 8 ? 90 : 91;
    cs.push({ t: day + h * 3600000, o: 95, h: hi, l: lo, c: 95, v: 1 });
  }
  assert(byName.get("session_asia_break")!.votes(cs)[5] === 0, "nothing votes inside the Asia session");
  cs[9].c = 101; cs[9].h = 101.5;
  assert(byName.get("session_asia_break")!.votes(cs)[9] === 1, "the Asia high broken at 09:00 votes long");
  cs[9].c = 89; cs[9].h = 95; cs[9].l = 88.5;
  assert(byName.get("session_asia_break")!.votes(cs)[9] === -1, "the Asia low broken votes short");
}

// ---- 5. qrb_quarter: the previous quarter's range broken votes with the break
{
  const cs: Candle[] = [];
  for (let i = 0; i < 10; i++) {
    cs.push({ t: Date.UTC(2026, 0, 15) + i * 86400000, o: 95, h: 100, l: 90, c: 95, v: 1 });
  }
  cs.push({ t: Date.UTC(2026, 3, 2), o: 95, h: 101, l: 94, c: 101, v: 1 });
  const up = byName.get("qrb_quarter")!.votes(cs);
  assert(up[0] === 0 && up[9] === 0, "inside the quarter the prior range is not broken");
  assert(up[10] === 1, "a close above the previous quarter's high votes long");
  cs[10].c = 89; cs[10].h = 96; cs[10].l = 88;
  assert(byName.get("qrb_quarter")!.votes(cs)[10] === -1, "a close below the previous low votes short");
}

// ---- 6. linreg_midline_50: a convex rise sits above the midline and votes long,
//         a convex fall below it and votes short (a straight line sits on it)
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 80 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("linreg_midline_50")!.votes(mk((i) => 100 + i + (i * i) / 200))[79] === 1, "a convex rise votes long");
  assert(byName.get("linreg_midline_50")!.votes(mk((i) => 400 - i - (i * i) / 200))[79] === -1, "a convex fall votes short");
}

// ---- 7. smi: a fall reads oversold and votes long; a rise overbought, short
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 60 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("smi_14_3_3")!.votes(mk((i) => 200 - i))[59] === 1, "a straight fall votes long");
  assert(byName.get("smi_14_3_3")!.votes(mk((i) => 100 + i))[59] === -1, "a straight rise votes short");
}

// ---- 8. liq_sweep_reject: a wick through a swing, the close back inside it
{
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ t: i * 3600000, o: 100, h: 101, l: 99, c: 100, v: 1 }));
  const up = mk(12);
  up[4].h = 110; up[4].c = 105; up[4].o = 104; // a swing high confirmed at bar 6
  up[8].h = 112; up[8].c = 104.5; up[8].o = 105; up[8].l = 104; // swept and rejected
  assert(byName.get("liq_sweep_reject")!.votes(up)[8] === -1, "a swept swing high closed back under it votes short");
  const dn = mk(12);
  dn[4].l = 90; dn[4].c = 95; dn[4].o = 96;
  dn[8].l = 88; dn[8].c = 95.5; dn[8].o = 95; dn[8].h = 96;
  assert(byName.get("liq_sweep_reject")!.votes(dn)[8] === 1, "a swept swing low closed back over it votes long");
}

// ---- 9. vwap_band_revert_20: a close outside two volume-weight deviations fades
{
  const cs: Candle[] = [];
  for (let i = 0; i < 30; i++) {
    const tp = i % 2 ? 99.2 : 100.8;
    cs.push({ t: i * 3600000, o: tp, h: tp + 0.5, l: tp - 0.5, c: tp, v: 10 });
  }
  cs.push({ t: 30 * 3600000, o: 104, h: 105, l: 104, c: 105, v: 10 });
  assert(byName.get("vwap_band_revert_20")!.votes(cs)[30] === -1, "a close above the upper band votes short");
  cs[30].c = 95; cs[30].o = 96; cs[30].h = 96; cs[30].l = 95;
  assert(byName.get("vwap_band_revert_20")!.votes(cs)[30] === 1, "a close below the lower band votes long");
}

// ---- 10. sa_supertrend_10: a steady rise votes long, a steady fall short
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 80 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("sa_supertrend_10")!.votes(mk((i) => 100 + i))[79] === 1, "a straight rise votes long");
  assert(byName.get("sa_supertrend_10")!.votes(mk((i) => 200 - i))[79] === -1, "a straight fall votes short");
}

// ---- 11. nw_regression_slope_50 and hma_trend_50: a steady rise votes long
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 90 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("nw_regression_slope_50")!.votes(mk((i) => 100 + i))[89] === 1, "the Nadaraya-Watson slope of a rise votes long");
  assert(byName.get("hma_trend_50")!.votes(mk((i) => 100 + i))[89] === 1, "the Hull average of a rise votes long");
  assert(byName.get("hma_trend_50")!.votes(mk((i) => 300 - i))[89] === -1, "and of a fall votes short");
}

// ---- 12. vw_median_osc_50: a close far above the volume-weighted median fades
{
  const cs: Candle[] = [];
  for (let i = 0; i < 60; i++) {
    const tp = i % 2 ? 99.5 : 100.5;
    cs.push({ t: i * 3600000, o: tp, h: tp + 0.5, l: tp - 0.5, c: tp, v: 10 });
  }
  cs.push({ t: 60 * 3600000, o: 105, h: 106, l: 104, c: 105, v: 10 });
  assert(byName.get("vw_median_osc_50")!.votes(cs)[60] === -1, "a close above the volume-weighted median votes short");
  cs[60].c = 95; cs[60].o = 96; cs[60].h = 96; cs[60].l = 95;
  assert(byName.get("vw_median_osc_50")!.votes(cs)[60] === 1, "a close below it votes long");
}

// ---- 13. wedge_break: a rising wedge's floor broken votes short, a falling wedge's ceiling long
{
  const flat = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      t: i * 3600000, o: 100, h: 100.2 + i * 0.02, l: 99.8 + i * 0.02, c: 100, v: 1,
    }));
  // rising wedge: higher highs 101,103,104 and higher lows 90,95,98, narrowing
  const up = flat(32);
  up[6].h = 101; up[14].h = 103; up[22].h = 104;
  up[10].l = 90; up[18].l = 95; up[26].l = 98;
  up[29].c = 97; up[29].o = 98; up[29].h = 98; up[29].l = 97;
  assert(byName.get("wedge_break")!.votes(up)[29] === -1, "a rising wedge's floor broken votes short");
  // falling wedge: lower highs 110,104,101 and lower lows 92,87,84, narrowing
  const dn = flat(32);
  dn[6].h = 110; dn[14].h = 104; dn[22].h = 101;
  dn[10].l = 92; dn[18].l = 87; dn[26].l = 84;
  dn[29].c = 102; dn[29].o = 101; dn[29].h = 102; dn[29].l = 101;
  assert(byName.get("wedge_break")!.votes(dn)[29] === 1, "a falling wedge's ceiling broken votes long");
}

// ---- 14. vsa_climax: a wide, heavy bar after a stretched run fades
{
  const cs: Candle[] = [];
  for (let i = 0; i < 25; i++) {
    const c = 100 + i * 0.2;
    cs.push({ t: i * 3600000, o: c - 0.1, h: c + 0.05, l: c - 0.15, c, v: 10 });
  }
  cs.push({ t: 25 * 3600000, o: 104.8, h: 107.5, l: 104.5, c: 107, v: 1000 });
  assert(byName.get("vsa_climax")!.votes(cs)[25] === -1, "a wide high-volume up bar at the top of a run votes short");
  const dn: Candle[] = [];
  for (let i = 0; i < 25; i++) {
    const c = 105 - i * 0.2;
    dn.push({ t: i * 3600000, o: c + 0.1, h: c + 0.15, l: c - 0.05, c, v: 10 });
  }
  dn.push({ t: 25 * 3600000, o: 100.2, h: 100.5, l: 97.5, c: 98, v: 1000 });
  assert(byName.get("vsa_climax")!.votes(dn)[25] === 1, "a wide high-volume down bar at the bottom of a run votes long");
}

// ---- 15. smvi_20: money flow follows the returns on rising volume
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 40 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 10 + 2 * i }));
  assert(byName.get("smvi_20")!.votes(mk((i) => 100 + i))[39] === 1, "a rise on rising volume votes long");
  assert(byName.get("smvi_20")!.votes(mk((i) => 300 - i))[39] === -1, "a fall on rising volume votes short");
}

// ---- 16. inside_bar_break: the first close outside the inside bar votes with the break
{
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ t: i * 3600000, o: 100, h: 101, l: 99, c: 100, v: 1 }));
  const up = mk(10);
  up[5] = { t: 5 * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 1 };
  up[6] = { t: 6 * 3600000, o: 100, h: 102, l: 99, c: 101.5, v: 1 };
  assert(byName.get("inside_bar_break")!.votes(up)[6] === 1, "a close above the inside bar votes long");
  const dn = mk(10);
  dn[5] = { t: 5 * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 1 };
  dn[6] = { t: 6 * 3600000, o: 100, h: 101, l: 98, c: 98.8, v: 1 };
  assert(byName.get("inside_bar_break")!.votes(dn)[6] === -1, "a close below the inside bar votes short");
  // the level holds for ten bars (the bars widening around it are never inside),
  // and is dropped before the eleventh
  const wings = (n: number) => {
    const a = mk(n);
    a[5] = { t: 5 * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 1 };
    for (let j = 6; j < n; j++) a[j] = { t: j * 3600000, o: 100, h: 101 + j * 0.1, l: 99 - j * 0.1, c: 100, v: 1 };
    return a;
  };
  const late = wings(20);
  late[15].c = 101;
  assert(byName.get("inside_bar_break")!.votes(late)[15] === 1, "a break ten bars later still votes");
  const stale = wings(20);
  stale[17].c = 102;
  assert(byName.get("inside_bar_break")!.votes(stale)[17] === 0, "a break eleven bars later is too late");
}

// ---- 17. entropy_trend_50: only a one-sided tape votes, with the 20-bar average
{
  const rise = Array.from({ length: 80 }, (_, i) => ({
    t: i * 3600000, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1,
  }));
  assert(byName.get("entropy_trend_50")!.votes(rise)[79] === 1, "a one-sided rise votes long");
  const chop = Array.from({ length: 80 }, (_, i) => ({
    t: i * 3600000, o: i % 2 ? 101 : 100, h: i % 2 ? 102 : 101, l: i % 2 ? 100 : 99, c: i % 2 ? 101 : 100, v: 1,
  }));
  assert(byName.get("entropy_trend_50")!.votes(chop)[79] === 0, "a tape that goes both ways has no vote");
}

// ---- 18. ifvg_flip: a gap filled flips polarity; the first close out of the
//          inverted zone votes with the side it broke toward
{
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ t: i * 3600000, o: 10, h: 10.5, l: 9.5, c: 10, v: 1 }));
  // bullish gap at bar 20: bar 18's high 10.5, bar 20's low 12 (≥ 0.5 ATR)
  const up = mk(30);
  up[20] = { t: 20 * 3600000, o: 12, h: 12.6, l: 12, c: 12.3, v: 1 };
  up[21] = { t: 21 * 3600000, o: 12, h: 12.2, l: 10.9, c: 11, v: 1 };
  up[22] = { t: 22 * 3600000, o: 11, h: 12.6, l: 10.9, c: 12.5, v: 1 };
  const vu = byName.get("ifvg_flip")!.votes(up);
  assert(vu[20] === 0, "a fresh gap does not vote");
  assert(vu[21] === 0, "a close inside the gap flips it without a vote");
  assert(vu[22] === 1, "a close above the inverted gap votes long");
  // bearish gap at bar 20: bar 20's high 8.6 against bar 18's low 9.5
  const dn = mk(30);
  dn[20] = { t: 20 * 3600000, o: 8.9, h: 8.6, l: 8.0, c: 8.3, v: 1 };
  dn[21] = { t: 21 * 3600000, o: 8.3, h: 9.3, l: 8.2, c: 9.2, v: 1 };
  dn[22] = { t: 22 * 3600000, o: 9.2, h: 9.2, l: 8.0, c: 8.2, v: 1 };
  const vd = byName.get("ifvg_flip")!.votes(dn);
  assert(vd[20] === 0, "a fresh bearish gap does not vote");
  assert(vd[21] === 0, "a close inside a bearish gap flips it without a vote");
  assert(vd[22] === -1, "a close below the inverted bearish gap votes short");
}

// ---- 19. liq_z_reversal: a directional-volume 3σ outlier, then a SuperTrend
//          flip within the timeout, votes with the flip
{
  // an oscillating taper, so both up- and down-volume have a spread to be an
  // outlier against (a tape with no volume one way has no z-score at all)
  const taper = (start: number, step: (i: number) => number) => {
    const a: Candle[] = [];
    let px = start;
    for (let i = 0; i < 60; i++) {
      const up = i % 2 === 1;
      const o = px, c = px + step(i);
      a.push({ t: i * 3600000, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: up ? 12 : 8 });
      px = c;
    }
    return a;
  };
  const decline = (i: number) => (i % 2 === 1 ? 0.4 : -0.6); // net drift down
  const rise = (i: number) => (i % 2 === 1 ? 0.6 : -0.4); // net drift up

  // a falling tape, then an up-volume spike on the bar that flips it: shorts
  // were squeezed, so the vote goes long
  const dn = taper(120, decline);
  const dnPx = dn[59].c;
  dn.push({ t: 60 * 3600000, o: dnPx, h: dnPx + 8.4, l: dnPx, c: dnPx + 8, v: 1000 });
  assert(byName.get("liq_z_reversal")!.votes(dn)[60] === 1, "an up flip on an up-volume spike votes long");

  // a rising tape, then a down-volume spike on the bar that flips it: longs were
  // flushed, so the vote goes short
  const up = taper(100, rise);
  const upPx = up[59].c;
  up.push({ t: 60 * 3600000, o: upPx, h: upPx, l: upPx - 8.4, c: upPx - 8, v: 1000 });
  assert(byName.get("liq_z_reversal")!.votes(up)[60] === -1, "a down flip on a down-volume spike votes short");

  // the same flip on ordinary volume has no liquidation behind it and does not vote
  const calm = taper(120, decline);
  const calmPx = calm[59].c;
  calm.push({ t: 60 * 3600000, o: calmPx, h: calmPx + 8.4, l: calmPx, c: calmPx + 8, v: 12 });
  assert(byName.get("liq_z_reversal")!.votes(calm)[60] === 0, "a flip with no liquidation spike has no vote");
}

// ---- 20. simple_line_flip: a steady rise votes long, a steady fall short, and
//          a drop of more than twice the ATR flips it
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 40 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("simple_line_flip")!.votes(mk((i) => 100 + i))[39] === 1, "a straight rise votes long");
  assert(byName.get("simple_line_flip")!.votes(mk((i) => 300 - i))[39] === -1, "a straight fall votes short");
  const rev = mk((i) => 100 + i);
  rev[31] = { t: 31 * 3600000, o: 129, h: 129.5, l: 124.5, c: 125, v: 1 };
  assert(byName.get("simple_line_flip")!.votes(rev)[31] === -1, "a four-point drop off the peak flips it short");
}

// ---- 21. ob_zscore_retest: a two-bar impulse's order block, retested and
//          rejected, votes with the block
{
  const base = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const body = i % 2 ? 0.3 : 0.1;
      const dir = i % 3 === 2 ? -1 : 1;
      return { t: i * 3600000, o: 100, h: 100.6, l: 99.4, c: 100 + dir * body, v: 1 };
    });
  // bars 59 (down), 60 and 61 (two big up bodies) — a z-score outlier impulse
  const up = base(70);
  up[59] = { t: 59 * 3600000, o: 100, h: 100.5, l: 99.5, c: 99.9, v: 1 };
  up[60] = { t: 60 * 3600000, o: 100, h: 101.7, l: 99.9, c: 101.5, v: 1 };
  up[61] = { t: 61 * 3600000, o: 101.5, h: 103.2, l: 101.5, c: 103, v: 1 };
  // the first bar back into the block's high closed back above it is the entry;
  // bar 67 retests it and closes above 100.5
  const v = byName.get("ob_zscore_retest")!.votes(up);
  let fired = -1;
  for (let i = 62; i < 70; i++) if (v[i] !== 0) { fired = i; break; }
  const back = base(70);
  back[59] = up[59]; back[60] = up[60]; back[61] = up[61];
  back[65] = { t: 65 * 3600000, o: 101, h: 101, l: 100.2, c: 100.8, v: 1 };
  const v2 = byName.get("ob_zscore_retest")!.votes(back);
  assert(v2[65] === 1, "a retest of the bullish block closed back above it votes long");
  // a block never retested never votes
  assert(fired === -1, "the impulse alone does not vote");
  // mirror: a two-bar down impulse off bar 59's high, retested from below
  const dn = base(70);
  dn[59] = { t: 59 * 3600000, o: 100, h: 100.5, l: 99.5, c: 100.1, v: 1 };
  dn[60] = { t: 60 * 3600000, o: 100, h: 100.1, l: 98.3, c: 98.5, v: 1 };
  dn[61] = { t: 61 * 3600000, o: 98.5, h: 98.5, l: 96.8, c: 97, v: 1 };
  dn[65] = { t: 65 * 3600000, o: 99, h: 99.8, l: 99.5, c: 99.2, v: 1 };
  assert(byName.get("ob_zscore_retest")!.votes(dn)[65] === -1, "a retest of the bearish block closed back below it votes short");
}

// ---- 22. stoch_zscore_50: the z-score of a close at its own extreme fades
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 140 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 0.3, l: f(i) - 0.3, c: f(i), v: 1 }));
  // a long quiet band, then one close far above it: the oscillator is at its top
  const up = mk((i) => (i < 135 ? 100 + (i % 2 ? 0.4 : -0.4) : 112));
  assert(byName.get("stoch_zscore_50")!.votes(up)[135] === -1, "a close at the oscillator's top fades");
  const dn = mk((i) => (i < 135 ? 100 + (i % 2 ? 0.4 : -0.4) : 88));
  assert(byName.get("stoch_zscore_50")!.votes(dn)[135] === 1, "a close at its bottom votes long");
  const flat = mk(() => 100);
  assert(byName.get("stoch_zscore_50")!.votes(flat)[138] === 0, "a dead-flat tape has no vote");
}

// ---- 23. key_level_cluster: three swing highs agreeing, then a close above them
{
  const cs: Candle[] = [];
  for (let i = 0; i < 60; i++) cs.push({ t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 1 });
  // three equal swing highs at 105, confirmed two bars later each time
  for (const j of [8, 18, 28]) { cs[j].h = 105; cs[j].o = 104; cs[j].c = 104; cs[j].l = 103.5; }
  // three equal swing lows at 95
  for (const j of [13, 23, 33]) { cs[j].l = 95; cs[j].o = 96; cs[j].c = 96; cs[j].h = 96.5; }
  const up = cs.map((c) => ({ ...c }));
  up[45] = { t: 45 * 3600000, o: 104, h: 108, l: 104, c: 107, v: 1 };
  assert(byName.get("key_level_cluster")!.votes(up)[45] === 1, "a close through the shared high votes long");
  const dn = cs.map((c) => ({ ...c }));
  dn[45] = { t: 45 * 3600000, o: 96, h: 96, l: 92, c: 93, v: 1 };
  assert(byName.get("key_level_cluster")!.votes(dn)[45] === -1, "a close through the shared low votes short");
  // a single pivot is not a level: no vote without three agreeing. A drifting
  // tape, because flat bars share their extremes and every one of them is a pivot.
  const thin: Candle[] = Array.from({ length: 60 }, (_, i) => ({
    t: i * 3600000, o: 100 + i * 0.1, h: 100.5 + i * 0.1, l: 99.5 + i * 0.1, c: 100 + i * 0.1, v: 1,
  }));
  thin[8].h = 105;
  thin[45] = { t: 45 * 3600000, o: 104, h: 108, l: 104, c: 107, v: 1 };
  assert(byName.get("key_level_cluster")!.votes(thin)[45] === 0, "one pivot is not a level");
}

// ---- 24. prev_day_break: yesterday's range taken today votes with the break
{
  const day = Date.UTC(2026, 5, 1);
  const cs: Candle[] = [];
  for (let i = 0; i < 8; i++) cs.push({ t: day + i * 3600000, o: 95, h: 100, l: 90, c: 95, v: 1 });
  const v0 = byName.get("prev_day_break")!.votes(cs);
  assert(v0[3] === 0, "nothing votes inside the first day");
  cs.push({ t: day + 86400000, o: 95, h: 101, l: 94, c: 101, v: 1 });
  const v1 = byName.get("prev_day_break")!.votes(cs);
  assert(v1[8] === 1, "a close above yesterday's high votes long");
  cs[8] = { t: day + 86400000, o: 95, h: 96, l: 88, c: 89, v: 1 };
  const v2 = byName.get("prev_day_break")!.votes(cs);
  assert(v2[8] === -1, "a close below yesterday's low votes short");
}

// ---- 25. avq_quality_band_20: a heavy breakout bar votes, a wick-heavy one does not
{
  const tight = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const c = 100 + (i % 2 ? 0.5 : -0.5);
      return { t: i * 3600000, o: c - 0.05, h: c + 0.6, l: c - 0.6, c, v: 1 };
    });
  // a full-bodied close: body fills the range, so the band stays tight
  const solid = tight(30);
  solid[25] = { t: 25 * 3600000, o: 100, h: 106, l: 100, c: 105.8, v: 1 };
  assert(byName.get("avq_quality_band_20")!.votes(solid)[25] === 1, "a full-bodied breakout votes long");
  // the same range, but almost all wick: the band widens and the break does not count
  const wicky = tight(30);
  wicky[25] = { t: 25 * 3600000, o: 100.2, h: 106, l: 100, c: 100.4, v: 1 };
  assert(byName.get("avq_quality_band_20")!.votes(wicky)[25] === 0, "a wick-heavy bar has no vote");
}

// ---- 26. rmi_14_4: an accelerating move reads as the index's extreme
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 70 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 0.2, l: f(i) - 0.2, c: f(i), v: 1 }));
  // momentum still growing: the index is pinned at its top, so the vote fades
  assert(byName.get("rmi_14_4")!.votes(mk((i) => 100 + (i * i) / 20))[69] === -1, "an accelerating rise fades");
  assert(byName.get("rmi_14_4")!.votes(mk((i) => 400 - (i * i) / 20))[69] === 1, "an accelerating fall votes long");
  // a constant slope has zero momentum change: the index has nothing to read
  assert(byName.get("rmi_14_4")!.votes(mk((i) => 100 + i))[69] === 0, "a constant slope has no vote");
}

// ---- 27. kalman_trend: the filtered trend follows a clean move
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 70 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("kalman_trend")!.votes(mk((i) => 100 + i))[69] === 1, "a clean rise votes long");
  assert(byName.get("kalman_trend")!.votes(mk((i) => 300 - i))[69] === -1, "a clean fall votes short");
}

// ---- 28. hilbert_resonance: the tape's own cycle, read at its turns
{
  // a 20-bar cycle: the dominant period the sweep must find
  const cs = Array.from({ length: 90 }, (_, i) => {
    const c = 100 + 10 * Math.sin((2 * Math.PI * i) / 20);
    return { t: i * 3600000, o: c, h: c + 0.5, l: c - 0.5, c, v: 1 };
  });
  // the cycle crests at bars 5, 25, 45, 65, 85 and troughs at 15, 35, 55, 75
  assert(byName.get("hilbert_resonance")!.votes(cs)[85] === -1, "a crest of the dominant cycle fades");
  assert(byName.get("hilbert_resonance")!.votes(cs)[75] === 1, "a trough of the dominant cycle votes long");
}

// ---- 29. diamond_pattern: a range that opens out then closes in, resolved
{
  const base = Array.from({ length: 46 }, (_, i) => ({
    t: i * 3600000, o: 100, h: 100.2 + i * 0.02, l: 99.8 + i * 0.02, c: 100, v: 1,
  }));
  // highs 102, 106, 103 spreading then contracting; lows 98, 94, 97 the same.
  // Each injected bar keeps its other extreme inside the filler's, so it is a
  // pivot of one kind only.
  const mark = (i: number, h: number, l: number) => {
    base[i] = { ...base[i], h, l, o: (h + l) / 2, c: (h + l) / 2 };
  };
  mark(10, 102, 100.3); mark(18, 106, 100.4); mark(26, 103, 100.6);
  mark(14, 100.2, 98); mark(22, 100.4, 94); mark(30, 100.5, 97);
  const up = base.map((c) => ({ ...c }));
  up[38] = { t: 38 * 3600000, o: 101, h: 104.5, l: 101, c: 104, v: 1 };
  assert(byName.get("diamond_pattern")!.votes(up)[38] === 1, "a diamond resolved upward votes long");
  const dn = base.map((c) => ({ ...c }));
  dn[38] = { t: 38 * 3600000, o: 100, h: 100, l: 95.5, c: 96, v: 1 };
  assert(byName.get("diamond_pattern")!.votes(dn)[38] === -1, "a diamond resolved downward votes short");
  // a range that only widens is not a diamond: no vote
  const wide = Array.from({ length: 46 }, (_, i) => ({
    t: i * 3600000, o: 100, h: 100.2 + i * 0.02, l: 99.8 + i * 0.02, c: 100, v: 1,
  }));
  const m2 = (i: number, h: number, l: number) => { wide[i] = { ...wide[i], h, l, o: (h + l) / 2, c: (h + l) / 2 }; };
  m2(10, 102, 100.3); m2(18, 104, 100.4); m2(26, 106, 100.6);
  m2(14, 100.2, 98); m2(22, 100.4, 96); m2(30, 100.5, 94);
  wide[38] = { t: 38 * 3600000, o: 102, h: 108, l: 102, c: 107, v: 1 };
  assert(byName.get("diamond_pattern")!.votes(wide)[38] === 0, "a range that only widens is not a diamond");
}

// ---- 30. emv_14: the midpoint's travel per unit of volume
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 40 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 100 }));
  assert(byName.get("emv_14")!.votes(mk((i) => 100 + i))[39] === 1, "a rise votes long");
  assert(byName.get("emv_14")!.votes(mk((i) => 200 - i))[39] === -1, "a fall votes short");
}

// ---- 31. variance_ratio_20: a tape that gives back what it moved, and one that does not
{
  // alternating closes: every two-bar round trip undoes the last, so the
  // five-bar move varies far less than five one-bar moves would
  const chop: Candle[] = [];
  for (let i = 0; i < 200; i++) {
    const c = i % 2 ? 102 : 100;
    chop.push({ t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 10 });
  }
  const vchop = byName.get("variance_ratio_20")!.votes(chop);
  // closes alternate, so bar 198 sits five down-bars from a higher close and
  // bar 199 five up-bars from a lower one; the tape mean-reverts, so each vote
  // leans against its own move
  assert(vchop[198] === 1, "a tape that gives back its moves is faded (down move, long vote)");
  assert(vchop[199] === -1, "and the same the other way round");
  // a stepped rise: five bars up, five flat, repeated — the five-bar window
  // carries more variance than one-bar steps
  const step: Candle[] = [];
  let px = 100;
  for (let i = 0; i < 220; i++) {
    if (i % 10 < 5) px *= 1.01;
    step.push({ t: i * 3600000, o: px, h: px * 1.002, l: px * 0.998, c: px, v: 10 });
  }
  const vstep = byName.get("variance_ratio_20")!.votes(step);
  let followed = 0;
  for (let i = 0; i < vstep.length; i++) if (vstep[i] !== 0) followed++;
  assert(followed > 0, "a stepped rise has a variance-ratio read");
}

// ---- 32. vw_rsi_14: the RSI with the volume behind each move
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 60 }, (_, i) => ({ t: i * 3600000, o: f(i) + 0.1, h: f(i) + 0.5, l: f(i) - 0.5, c: f(i), v: 100 }));
  assert(byName.get("vw_rsi_14")!.votes(mk((i) => 200 - i))[59] === 1, "a fall the volume traded reads oversold");
  assert(byName.get("vw_rsi_14")!.votes(mk((i) => 100 + i))[59] === -1, "a rise reads overbought");
}

// ---- 33. fisher_rsi_14: the RSI's own range, sharpened at the tails
{
  // chop first: a monotone tape drives the RSI to 0 or 100 and its range to
  // nothing, so the Fisher has no distribution to sharpen (that is asserted
  // below, it is a property of the read, not a gap in it)
  const chop = (px0: number) => {
    const a: Candle[] = [];
    for (let i = 0; i < 120; i++) {
      const c = px0 + (i % 2 ? 0.6 : -0.6);
      a.push({ t: i * 3600000, o: c, h: c + 0.3, l: c - 0.3, c, v: 10 });
    }
    return a;
  };
  const dn = chop(100);
  let px = 100;
  for (let k = 0; k < 4; k++) {
    px *= 0.97;
    dn.push({ t: (120 + k) * 3600000, o: px, h: px + 0.1, l: px - 0.2, c: px, v: 10 });
  }
  assert(byName.get("fisher_rsi_14")!.votes(dn)[123] === 1, "a sharp fall to the RSI's low votes long at the Fisher tail");
  const up = chop(100);
  px = 100;
  for (let k = 0; k < 4; k++) {
    px *= 1.03;
    up.push({ t: (120 + k) * 3600000, o: px, h: px + 0.2, l: px - 0.1, c: px, v: 10 });
  }
  assert(byName.get("fisher_rsi_14")!.votes(up)[123] === -1, "a sharp rise to its high votes short");
  // a monotone tape has no RSI range at all, so no vote is available
  const mono = Array.from({ length: 80 }, (_, i) => ({ t: i * 3600000, o: 300 - i, h: 300.5 - i, l: 299.5 - i, c: 300 - i, v: 10 }));
  let fired = 0;
  const vm = byName.get("fisher_rsi_14")!.votes(mono);
  for (let i = 0; i < vm.length; i++) if (vm[i] !== 0) fired++;
  assert(fired === 0, "a monotone tape leaves the RSI no range and the vote silent");
}

// ---- 34. spectral_entropy_64: a tape with a beat votes with its mean, noise does not
{
  const rise = Array.from({ length: 200 }, (_, i) => {
    const c = 100 + i;
    return { t: i * 3600000, o: c, h: c + 0.6, l: c - 0.6, c, v: 10 };
  });
  const vr = byName.get("spectral_entropy_64")!.votes(rise);
  let fired = 0, allUp = true;
  for (let i = 0; i < vr.length; i++) { if (vr[i] !== 0) fired++; if (vr[i] === -1) allUp = false; }
  assert(fired > 0, "a one-sided rise has a low-entropy read");
  assert(allUp, "and every vote it makes follows the mean");
  const fall = Array.from({ length: 200 }, (_, i) => {
    const c = 300 - i;
    return { t: i * 3600000, o: c, h: c + 0.6, l: c - 0.6, c, v: 10 };
  });
  const vf = byName.get("spectral_entropy_64")!.votes(fall);
  let allDown = true;
  for (let i = 0; i < vf.length; i++) if (vf[i] === 1) allDown = false;
  assert(allDown, "a one-sided fall only ever votes short");
}

// ---- 35. zlema_trend_50: the zero-lag average's slope
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 120 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 10 }));
  assert(byName.get("zlema_trend_50")!.votes(mk((i) => 100 + i))[119] === 1, "a rise votes long");
  assert(byName.get("zlema_trend_50")!.votes(mk((i) => 300 - i))[119] === -1, "a fall votes short");
}

// ---- 36. ha_roc_percentile: a smoothed rate of change at its own extreme
{
  const flat = (n: number) => Array.from({ length: n }, (_, i) => {
    const c = 100;
    return { t: i * 3600000, o: c, h: c + 0.3, l: c - 0.3, c, v: 10 };
  });
  // 120 flat bars, then ten that climb: the last bar's rate of change is the
  // highest of the last hundred
  const up = flat(140);
  for (let k = 0; k < 10; k++) {
    const i = 130 + k, c = 100 + k * 2;
    up[i] = { t: i * 3600000, o: c, h: c + 0.3, l: c - 0.3, c, v: 10 };
  }
  assert(byName.get("ha_roc_percentile")!.votes(up)[139] === 1, "the fastest smoothed rise in its own history votes long");
  const dn = flat(140);
  for (let k = 0; k < 10; k++) {
    const i = 130 + k, c = 100 - k * 2;
    dn[i] = { t: i * 3600000, o: c, h: c + 0.3, l: c - 0.3, c, v: 10 };
  }
  assert(byName.get("ha_roc_percentile")!.votes(dn)[139] === -1, "the fastest smoothed fall votes short");
}

// ---- 37. vpsa_absorption: heavy volume, no range, after a move
{
  const mk = (f: (i: number) => number) => Array.from({ length: 40 }, (_, i) => {
    const c = f(i);
    return { t: i * 3600000, o: c, h: c + 1, l: c - 1, c, v: 10 };
  });
  // a drifting-up tape, then a bar that is heavy on volume and flat on range
  const up = mk((i) => 100 + i * 0.2);
  up[39] = { t: 39 * 3600000, o: 107.9, h: 108, l: 107.9, c: 107.95, v: 100 };
  assert(byName.get("vpsa_absorption")!.votes(up)[39] === -1, "an absorbed rise votes short");
  const dn = mk((i) => 100 - i * 0.2);
  dn[39] = { t: 39 * 3600000, o: 92.1, h: 92.1, l: 92.0, c: 92.05, v: 100 };
  assert(byName.get("vpsa_absorption")!.votes(dn)[39] === 1, "an absorbed fall votes long");
  // heavy volume with a real range is not absorption: it is a climax or a move
  const wide = mk((i) => 100 + i * 0.2);
  wide[39] = { t: 39 * 3600000, o: 107.8, h: 112, l: 107.8, c: 111.5, v: 100 };
  assert(byName.get("vpsa_absorption")!.votes(wide)[39] === 0, "a heavy bar with a real range is not absorption");
}

// ---- 38. half_life_bands and mad_bands_20: a stretched close is faded
{
  // a real tape varies: with more than half the window at one price the median
  // absolute deviation is exactly zero, and the band has no width at all
  const flat = (n: number) => Array.from({ length: n }, (_, i) => {
    const c = i % 2 ? 100.3 : 99.7;
    return { t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 10 };
  });
  const up = flat(120);
  up[110] = { t: 110 * 3600000, o: 100, h: 112, l: 100, c: 111, v: 10 };
  assert(byName.get("half_life_bands")!.votes(up)[110] === -1, "a close far above the half-life mean fades");
  assert(byName.get("mad_bands_20")!.votes(up)[110] === -1, "and far above the median absolute deviation band");
  const dn = flat(120);
  dn[110] = { t: 110 * 3600000, o: 100, h: 100, l: 88, c: 89, v: 10 };
  assert(byName.get("half_life_bands")!.votes(dn)[110] === 1, "a close far below it votes long");
  assert(byName.get("mad_bands_20")!.votes(dn)[110] === 1, "and below the deviation band");
}

// ---- 39. ma_gap_mix: the four crosses read as one number
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 260 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 10 }));
  assert(byName.get("ma_gap_mix")!.votes(mk((i) => 100 + i))[259] === 1, "a stacked rise votes long");
  assert(byName.get("ma_gap_mix")!.votes(mk((i) => 400 - i))[259] === -1, "a stacked fall votes short");
}

// ---- 40. whipsaw_regime: a clean trend is followed, a tape crossing its average is not
{
  const clean = Array.from({ length: 120 }, (_, i) => {
    const c = 100 + i;
    return { t: i * 3600000, o: c, h: c + 1, l: c - 1, c, v: 10 };
  });
  assert(byName.get("whipsaw_regime")!.votes(clean)[119] === 1, "a clean rise votes long");
  // price crosses its own 50-bar average nearly every bar
  const chop: Candle[] = [];
  for (let i = 0; i < 200; i++) {
    const c = 100 + (i % 2 ? 3 : -3);
    chop.push({ t: i * 3600000, o: c, h: c + 0.5, l: c - 0.5, c, v: 10 });
  }
  assert(byName.get("whipsaw_regime")!.votes(chop)[199] === 0, "a whipsawing tape has no side to take");
}

// ---- 41. cup_handle: two rims, a rounded dip, a handle, then the break
{
  const cs: Candle[] = [];
  const put = (i: number, h: number, l: number) => {
    const c = (h + l) / 2;
    cs[i] = { t: i * 3600000, o: c, h, l, c, v: 10 };
  };
  // filler that rises 0.05 a bar: no bar is an extreme of its neighbours, so the
  // only pivots in this fixture are the ones it means to have
  for (let i = 0; i < 50; i++) put(i, 98.5 + i * 0.05, 97.5 + i * 0.05);
  put(10, 105, 99);          // left rim
  put(15, 99, 95.5);
  put(20, 95.9, 95);         // the bottom of the cup
  put(25, 102, 100);
  put(30, 105, 102.5);       // right rim, level with the left within the ATR
  // the handle: every low between the rim and the break holds above the cup's
  // midpoint (100), which is what makes it a handle and not a second leg down
  put(31, 103, 102);
  put(32, 102.8, 102.2);
  put(33, 102.5, 101.8);
  put(34, 102, 101.5);
  put(35, 101.9, 101.6);
  put(36, 101.8, 101.4);
  for (let i = 37; i < 44; i++) put(i, 103 + (i - 37), 102 + (i - 37));
  put(44, 107, 105);
  const v = byName.get("cup_handle")!.votes(cs);
  let fired = -1;
  for (let i = 38; i < 45; i++) if (v[i] !== 0) { fired = i; break; }
  // the first close above the right rim is bar 40 (105.5 against a rim at 105)
  assert(fired === 40, "a cup whose right rim is taken votes long at the first close through it");
  assert(v[40] === 1 && v[41] === 1, "and it keeps voting while the break holds");
  // without the handle holding above the middle, there is no cup
  const noHandle: Candle[] = cs.map((c) => ({ ...c }));
  noHandle[36] = { t: 36 * 3600000, o: 97, h: 98, l: 96.5, c: 97.5, v: 10 };
  let firedBad = 0;
  const vb = byName.get("cup_handle")!.votes(noHandle);
  for (let i = 0; i < vb.length; i++) if (vb[i] !== 0) firedBad++;
  assert(firedBad === 0, "a cup that gave the handle back is not a cup");
}

// ---- 42. auto_trendline_break: the line through the last two lows, broken
{
  const cs: Candle[] = [];
  for (let i = 0; i < 40; i++) {
    const c = 100 + i * 0.4;
    cs[i] = { t: i * 3600000, o: c, h: c + 0.3, l: c - 0.3, c, v: 10 };
  }
  cs[8] = { t: 8 * 3600000, o: 96, h: 96.5, l: 95, c: 96, v: 10 };   // first low
  cs[18] = { t: 18 * 3600000, o: 99, h: 99.4, l: 98, c: 99, v: 10 }; // a higher low
  const v = byName.get("auto_trendline_break")!.votes(cs);
  // the line from 95 at bar 8 through 98 at bar 18 is 96.5 at bar 25; the tape
  // there is well above it, so nothing votes
  assert(v[25] === 0, "a tape above its own rising line does not vote");
  const brk = cs.map((c) => ({ ...c }));
  brk[25] = { t: 25 * 3600000, o: 100, h: 100, l: 95.5, c: 95.8, v: 10 };
  assert(byName.get("auto_trendline_break")!.votes(brk)[25] === -1, "a close under the rising line votes short");
}

// ---- 43. seven_bar_low: a fresh seven-bar extreme inside the trend
{
  const cs: Candle[] = [];
  let px = 100;
  for (let i = 0; i < 90; i++) {
    px += 0.5;
    cs.push({ t: i * 3600000, o: px, h: px + 0.4, l: px - 0.4, c: px, v: 10 });
  }
  // a dip bar: its low is the lowest of the last seven, the close still above
  // the 50-bar average
  cs[85] = { t: 85 * 3600000, o: 143, h: 143.2, l: 137.8, c: 142.5, v: 10 };
  assert(byName.get("seven_bar_low")!.votes(cs)[85] === 1, "a seven-bar low inside a rise votes long");
  // the same bar on a falling tape, where the close is under the average, is
  // a rally to sell rather than a dip to buy
  const down: Candle[] = [];
  px = 200;
  for (let i = 0; i < 90; i++) {
    px -= 0.5;
    down.push({ t: i * 3600000, o: px, h: px + 0.4, l: px - 0.4, c: px, v: 10 });
  }
  down[85] = { t: 85 * 3600000, o: 158, h: 162, l: 157.9, c: 158, v: 10 };
  assert(byName.get("seven_bar_low")!.votes(down)[85] === -1, "a seven-bar low under the average votes short");
}

// ---- 44. conditional_persistence_200: how this tape's own moves have continued
{
  // a compounding rise: every five-bar move of this size has continued
  const rise: Candle[] = [];
  let px = 100;
  for (let i = 0; i < 400; i++) {
    px *= 1.004;
    rise.push({ t: i * 3600000, o: px, h: px * 1.002, l: px * 0.998, c: px, v: 10 });
  }
  const vr = byName.get("conditional_persistence_200")!.votes(rise);
  let up = 0, down = 0;
  for (let i = 0; i < vr.length; i++) { if (vr[i] === 1) up++; if (vr[i] === -1) down++; }
  assert(up > 0 && down === 0, "a tape whose moves continue votes with them");
  // a tape that round-trips every two bars: every five-bar move of this size has
  // reversed, so the read is confidently against it, and the vote alternates
  // with the move rather than following it
  const chop: Candle[] = [];
  for (let i = 0; i < 400; i++) {
    const c = i % 2 ? 102 : 100;
    chop.push({ t: i * 3600000, o: c, h: c + 0.1, l: c - 0.1, c, v: 10 });
  }
  const vc = byName.get("conditional_persistence_200")!.votes(chop);
  let against = 0, withIt = 0;
  for (let i = 206; i < vc.length; i++) {
    if (vc[i] === 0) continue;
    const move = Math.sign(chop[i].c - chop[i - 5].c);
    if (vc[i] === move) withIt++; else against++;
  }
  assert(withIt === 0 && against > 0, "a two-bar round trip is read as reversing, never as continuing");
}

// ---- 45. turtle_soup_20: a push through a 20-bar extreme that closes back inside fades
{
  const mk = () => Array.from({ length: 25 }, (_, i) => ({ t: i * 3600000, o: 100, h: 101, l: 99, c: 100, v: 10 }));
  const up = mk();
  up[20] = { t: 20 * 3600000, o: 100, h: 103, l: 99.5, c: 100.5, v: 10 };
  assert(byName.get("turtle_soup_20")!.votes(up)[20] === -1, "a high taken out and given back votes short");
  const dn = mk();
  dn[20] = { t: 20 * 3600000, o: 100, h: 100.5, l: 97, c: 99.5, v: 10 };
  assert(byName.get("turtle_soup_20")!.votes(dn)[20] === 1, "a low taken out and recovered votes long");
}

// ---- 46. kaufman_er_20: a straight path is followed, a noisy one left alone
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 60 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 0.5, l: f(i) - 0.5, c: f(i), v: 10 }));
  assert(byName.get("kaufman_er_20")!.votes(mk((i) => 100 + i))[59] === 1, "a straight rise is followed long");
  assert(byName.get("kaufman_er_20")!.votes(mk((i) => 200 - i))[59] === -1, "a straight fall is followed short");
  // a saw-tooth moves a little net over lots of path: no efficiency to follow
  const saw = mk((i) => 100 + i * 0.005 + (i % 2 ? 1 : 0));
  assert([...byName.get("kaufman_er_20")!.votes(saw)].every((x) => x === 0), "a saw-tooth has no move to follow");
}

// ---- 47. rsi_hook_14: RSI turning up out of the low band votes long, and the mirror
{
  const dn: Candle[] = [];
  let px = 200;
  for (let i = 0; i < 40; i++) {
    const o = px;
    if (i % 5 === 0) px += 0.3; else px -= 0.5 + i * 0.08;
    dn.push({ t: i * 3600000, o, h: Math.max(o, px) + 0.05, l: Math.min(o, px) - 0.05, c: px, v: 10 });
  }
  dn.push({ t: 40 * 3600000, o: px, h: px + 1.05, l: px - 0.05, c: px + 1.0, v: 10 });
  assert(byName.get("rsi_hook_14")!.votes(dn)[40] === 1, "RSI turning up from under 30 votes long");
  const up: Candle[] = [];
  px = 100;
  for (let i = 0; i < 40; i++) {
    const o = px;
    if (i % 5 === 0) px -= 0.3; else px += 0.5 + i * 0.08;
    up.push({ t: i * 3600000, o, h: Math.max(o, px) + 0.05, l: Math.min(o, px) - 0.05, c: px, v: 10 });
  }
  up.push({ t: 40 * 3600000, o: px, h: px + 0.05, l: px - 1.05, c: px - 1.0, v: 10 });
  assert(byName.get("rsi_hook_14")!.votes(up)[40] === -1, "RSI turning down from over 70 votes short");
}

// ---- 48. ha_deviation: a close far from its Heikin-Ashi path is faded
{
  const flat = Array.from({ length: 30 }, (_, i) => ({ t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 10 }));
  const up = flat.concat([{ t: 30 * 3600000, o: 100, h: 110, l: 100, c: 110, v: 10 }]);
  assert(byName.get("ha_deviation")!.votes(up)[30] === -1, "a close far above its smoothed path fades");
  const dn = flat.concat([{ t: 30 * 3600000, o: 100, h: 100, l: 90, c: 90, v: 10 }]);
  assert(byName.get("ha_deviation")!.votes(dn)[30] === 1, "a close far below it buys");
}

// ---- 49. stopping_volume_retrace: stretched, heavy volume and a rejection wick fades
{
  const up: Candle[] = [];
  for (let i = 0; i < 25; i++) up.push({ t: i * 3600000, o: 100 + i, h: 101.2 + i, l: 99.8 + i, c: 101 + i, v: 10 });
  up.push({ t: 25 * 3600000, o: 125, h: 131, l: 124.5, c: 125.5, v: 100 });
  assert(byName.get("stopping_volume_retrace")!.votes(up)[25] === -1, "a stretched high-volume upper wick votes short");
  const dn: Candle[] = [];
  for (let i = 0; i < 25; i++) dn.push({ t: i * 3600000, o: 200 - i, h: 200.2 - i, l: 198.8 - i, c: 199 - i, v: 10 });
  dn.push({ t: 25 * 3600000, o: 175, h: 175.5, l: 169, c: 174.5, v: 100 });
  assert(byName.get("stopping_volume_retrace")!.votes(dn)[25] === 1, "a stretched high-volume lower wick votes long");
}

// ---- 50. streak_extension: the coin's own tape says whether a run continues
{
  const mk = (closes: number[]) =>
    closes.map((c, i) => ({
      t: i * 3600000, o: i ? closes[i - 1] : c, h: Math.max(i ? closes[i - 1] : c, c) + 0.1,
      l: Math.min(i ? closes[i - 1] : c, c) - 0.1, c, v: 10,
    }));
  // every run of four up closes extends its third; a fifth bar gives it back
  const extCloses: number[] = [];
  let p = 100;
  for (let i = 0; i < 400; i++) { p += i % 5 < 4 ? 1 : -4; extCloses.push(p); }
  const ext = mk(extCloses);
  assert(byName.get("streak_extension")!.votes(ext)[302] === 1, "a run that historically extends is followed long");
  // a run of three up closes that historically gives its fourth back is faded
  const fadeCloses: number[] = [];
  p = 100;
  for (let i = 0; i < 400; i++) { p += i % 4 < 3 ? 1 : -3; fadeCloses.push(p); }
  const fade = mk(fadeCloses);
  assert(byName.get("streak_extension")!.votes(fade)[298] === -1, "a run that historically reverses is faded short");
}

// ---- 51. reversal_band_reject: a wick through the adaptive band closed back inside
{
  const alt: Candle[] = Array.from({ length: 30 }, (_, i) => {
    const c = i % 2 ? 100.5 : 99.5;
    return { t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 10 };
  });
  const up = alt.concat([{ t: 30 * 3600000, o: 100.5, h: 103.5, l: 100, c: 100.5, v: 10 }]);
  assert(byName.get("reversal_band_reject")!.votes(up)[30] === -1, "a wick through the upper band closed back inside votes short");
  const dn = alt.concat([{ t: 30 * 3600000, o: 99.5, h: 100, l: 96.5, c: 99.5, v: 10 }]);
  assert(byName.get("reversal_band_reject")!.votes(dn)[30] === 1, "a wick through the lower band closed back inside votes long");
}

// ---- 52. rsi_bb_revert: a band tag with the RSI turning back out of its extreme
{
  const flat = Array.from({ length: 25 }, (_, i) => ({ t: i * 3600000, o: 100, h: 100.1, l: 99.9, c: 100, v: 10 }));
  const dn = flat.concat([
    { t: 25 * 3600000, o: 100, h: 100, l: 96.8, c: 97, v: 10 },
    { t: 26 * 3600000, o: 97, h: 97.8, l: 96.5, c: 97.5, v: 10 },
  ]);
  assert(byName.get("rsi_bb_revert")!.votes(dn)[26] === 1, "a lower band tag with the RSI turning up buys");
  const up = flat.concat([
    { t: 25 * 3600000, o: 100, h: 103.2, l: 100, c: 103, v: 10 },
    { t: 26 * 3600000, o: 103, h: 103.5, l: 102.2, c: 102.5, v: 10 },
  ]);
  assert(byName.get("rsi_bb_revert")!.votes(up)[26] === -1, "an upper band tag with the RSI turning down sells");
}

// ---- 53. p_reversion: a stretched move that stops growing is voted back to the mean
{
  const flat = Array.from({ length: 25 }, (_, i) => ({ t: i * 3600000, o: 100, h: 100.1, l: 99.9, c: 100, v: 10 }));
  const up = flat.concat([
    { t: 25 * 3600000, o: 100, h: 110, l: 100, c: 110, v: 10 },
    { t: 26 * 3600000, o: 110, h: 110.5, l: 109.8, c: 110.3, v: 10 },
  ]);
  assert(byName.get("p_reversion")!.votes(up)[26] === -1, "a stretched move that stops growing votes short");
  const dn = flat.concat([
    { t: 25 * 3600000, o: 100, h: 100, l: 90, c: 90, v: 10 },
    { t: 26 * 3600000, o: 90, h: 90.2, l: 89.5, c: 89.7, v: 10 },
  ]);
  assert(byName.get("p_reversion")!.votes(dn)[26] === 1, "a stretched fall that stops falling votes long");
}

// ---- 54. alma_ribbon_flip: a steady ramp beyond the ALMA deviation band flips the state
{
  const up: Candle[] = [];
  for (let i = 0; i < 120; i++) up.push({ t: i * 3600000, o: 100 + i, h: 100.6 + i, l: 99.6 + i, c: 100 + i, v: 10 });
  const uv = byName.get("alma_ribbon_flip")!.votes(up);
  assert(uv[119] === 1, "a steady climb outside the ALMA band votes long");
  const dn: Candle[] = [];
  for (let i = 0; i < 120; i++) dn.push({ t: i * 3600000, o: 300 - i, h: 300.6 - i, l: 299.4 - i, c: 300 - i, v: 10 });
  const dv = byName.get("alma_ribbon_flip")!.votes(dn);
  assert(dv[119] === -1, "a steady fall outside the band votes short");
  // the flip is a state: a quieter bar inside the band keeps the side it took
  const pause = up.concat([{ t: 120 * 3600000, o: 219, h: 219.5, l: 218.5, c: 219, v: 10 }]);
  assert(byName.get("alma_ribbon_flip")!.votes(pause)[120] === 1, "a pause inside the band keeps the long state");
}

// ---- 55. vacci_20: the volume-weighted CCI votes with the side of zero
{
  const up = Array.from({ length: 30 }, (_, i) => ({ t: i * 3600000, o: 100 + i, h: 100.4 + i, l: 99.9 + i, c: 100.3 + i, v: 10 }));
  assert(byName.get("vacci_20")!.votes(up)[29] === 1, "a rise above its volume-weighted mean votes long");
  const dn = Array.from({ length: 30 }, (_, i) => ({ t: i * 3600000, o: 130 - i, h: 130.1 - i, l: 129.6 - i, c: 129.7 - i, v: 10 }));
  assert(byName.get("vacci_20")!.votes(dn)[29] === -1, "a fall below it votes short");
}

// ---- 56. iakf_trend: the filtered line's colour is the side, with a 0.25 ATR pullback to turn
{
  const up: Candle[] = [];
  for (let i = 0; i < 120; i++) up.push({ t: i * 3600000, o: 100 + i, h: 100.5 + i, l: 99.5 + i, c: 100 + i, v: 10 });
  assert(byName.get("iakf_trend")!.votes(up)[119] === 1, "a steady climb turns the filtered line long");
  const dn: Candle[] = [];
  for (let i = 0; i < 120; i++) dn.push({ t: i * 3600000, o: 300 - i, h: 300.5 - i, l: 299.5 - i, c: 300 - i, v: 10 });
  assert(byName.get("iakf_trend")!.votes(dn)[119] === -1, "a steady fall turns it short");
  // an outlier bar is damped: the line holds its side through a spike
  const spike = up.concat([{ t: 120 * 3600000, o: 219, h: 269, l: 218, c: 268, v: 10 }]);
  assert(byName.get("iakf_trend")!.votes(spike)[120] === 1, "an upward outlier does not turn the line short");
}

// ---- 57. fracdiff_momentum: the memory-preserving difference votes with the side of its z
{
  const base: Candle[] = [];
  for (let i = 0; i < 300; i++) {
    const c = i % 2 ? 99.5 : 100.5;
    base.push({ t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 10 });
  }
  const dn = base.concat([{ t: 300 * 3600000, o: 100.5, h: 100.6, l: 90, c: 90, v: 10 }]);
  assert(byName.get("fracdiff_momentum")!.votes(dn)[300] === -1, "a sharp drop votes short");
  const up = base.concat([{ t: 300 * 3600000, o: 99.5, h: 110, l: 99.4, c: 110, v: 10 }]);
  assert(byName.get("fracdiff_momentum")!.votes(up)[300] === 1, "a sharp jump votes long");
}

// ---- 58. aedo_revert: the oscillator turning back inside its band is the reversion
{
  const base: Candle[] = [];
  for (let i = 0; i < 299; i++) {
    const c = i % 2 ? 99.5 : 100.5;
    base.push({ t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 10 });
  }
  const dn = base.concat([
    { t: 299 * 3600000, o: 100.5, h: 105.2, l: 100.3, c: 105, v: 10 },
    { t: 300 * 3600000, o: 105, h: 105.1, l: 100.3, c: 100.5, v: 10 },
  ]);
  assert(byName.get("aedo_revert")!.votes(dn)[300] === -1, "a spike above the band that closes back inside votes short");
  const up = base.concat([
    { t: 299 * 3600000, o: 99.5, h: 99.7, l: 94.8, c: 95, v: 10 },
    { t: 300 * 3600000, o: 95, h: 99.7, l: 94.9, c: 99.5, v: 10 },
  ]);
  assert(byName.get("aedo_revert")!.votes(up)[300] === 1, "a spike below the band that closes back inside votes long");
}

// ---- 59. sr_retest_break: a broken zone revisited and closed through is the retest
{
  const flat: Candle[] = Array.from({ length: 100 }, (_, i) => ({ t: i * 3600000, o: 100, h: 100.2, l: 99.8, c: 100, v: 10 }));
  // resistance: two swing highs at 110, then a close above, a return to the zone, a close above
  const res = flat.map((b) => ({ ...b }));
  res[60] = { t: 60 * 3600000, o: 100, h: 110, l: 100, c: 105, v: 10 };
  res[70] = { t: 70 * 3600000, o: 100, h: 110.4, l: 100, c: 105, v: 10 };
  for (let i = 80; i <= 84; i++) res[i] = { t: i * 3600000, o: 112, h: 112.5, l: 111.5, c: 112, v: 10 };
  res[85] = { t: 85 * 3600000, o: 111.5, h: 111.6, l: 110.2, c: 110.8, v: 10 };
  res[86] = { t: 86 * 3600000, o: 110.8, h: 112.5, l: 110.7, c: 112, v: 10 };
  const rv = byName.get("sr_retest_break")!.votes(res);
  assert(rv[86] === 1, "a broken resistance revisited and closed through again votes long");
  // support: two swing lows at 90, then a close below, a return to the zone, a close below
  const sup = flat.map((b) => ({ ...b }));
  sup[60] = { t: 60 * 3600000, o: 100, h: 100, l: 90, c: 95, v: 10 };
  sup[70] = { t: 70 * 3600000, o: 100, h: 100, l: 89.6, c: 95, v: 10 };
  for (let i = 80; i <= 84; i++) sup[i] = { t: i * 3600000, o: 88, h: 88.3, l: 87.5, c: 88, v: 10 };
  sup[85] = { t: 85 * 3600000, o: 88, h: 89.8, l: 88, c: 89.3, v: 10 };
  sup[86] = { t: 86 * 3600000, o: 89.3, h: 89.4, l: 87.5, c: 88, v: 10 };
  const sv = byName.get("sr_retest_break")!.votes(sup);
  assert(sv[86] === -1, "a broken support revisited and closed through again votes short");
}

// ---- 60. aft_cci: the cycle-adaptive CCI votes with the side of zero
{
  const base: Candle[] = [];
  for (let i = 0; i < 300; i++) {
    const c = i % 2 ? 99.5 : 100.5;
    base.push({ t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 10 });
  }
  const up = base.concat([{ t: 300 * 3600000, o: 99.5, h: 110, l: 99.4, c: 110, v: 10 }]);
  assert(byName.get("aft_cci")!.votes(up)[300] === 1, "a jump above its cycle mean votes long");
  const dn = base.concat([{ t: 300 * 3600000, o: 100.5, h: 100.6, l: 90, c: 90, v: 10 }]);
  assert(byName.get("aft_cci")!.votes(dn)[300] === -1, "a drop below it votes short");
}

// ---- 61. knn_reversion: an extension that historically snapped back is voted back to the mean
{
  const mk = (extreme: number, above: boolean): Candle[] => {
    const cs: Candle[] = [];
    for (let i = 0; i < 600; i++) {
      if (i % 20 === 10) {
        cs.push(
          above
            ? { t: i * 3600000, o: 100, h: extreme, l: 100, c: extreme, v: 10 }
            : { t: i * 3600000, o: 100, h: 100, l: extreme, c: extreme, v: 10 },
        );
      } else {
        const c = 100 + (i % 2 ? 0.3 : -0.3);
        cs.push({ t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 10 });
      }
    }
    return cs;
  };
  const up = mk(94, false);
  assert(byName.get("knn_reversion")!.votes(up)[590] === 1, "a dip that reverts within the window votes long");
  const dn = mk(106, true);
  assert(byName.get("knn_reversion")!.votes(dn)[590] === -1, "a rally that reverts within the window votes short");
}

// ---- 62. kas_vwap_revert: a new low that closes back inside the band votes long
{
  const flat = (i: number) => ({ t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 100 });
  const up: Candle[] = Array.from({ length: 112 }, (_, i) => flat(i));
  up[60] = { t: 60 * 3600000, o: 100, h: 101, l: 99.5, c: 100.5, v: 100 };
  up[110] = { t: 110 * 3600000, o: 100, h: 100, l: 93, c: 93.5, v: 100 };
  up[111] = { t: 111 * 3600000, o: 93.5, h: 97.5, l: 94, c: 97, v: 100 };
  assert(byName.get("kas_vwap_revert")!.votes(up)[111] === 1, "a new low that closes back inside the inner band votes long");
  const dn: Candle[] = Array.from({ length: 112 }, (_, i) => flat(i));
  dn[60] = { t: 60 * 3600000, o: 100, h: 100.5, l: 99, c: 99.5, v: 100 };
  dn[110] = { t: 110 * 3600000, o: 100, h: 107, l: 100, c: 106.5, v: 100 };
  dn[111] = { t: 111 * 3600000, o: 106.5, h: 106, l: 102.5, c: 103, v: 100 };
  assert(byName.get("kas_vwap_revert")!.votes(dn)[111] === -1, "a new high that closes back inside the inner band votes short");
}

// ---- 63. dir_occupancy: broad bar count and path weight agreeing is the side
{
  const mk = (step: number): Candle[] =>
    Array.from({ length: 120 }, (_, i) => {
      const c = 300 + step * i;
      return {
        t: i * 3600000, o: c - step, h: Math.max(c, c - step) + 0.1,
        l: Math.min(c, c - step) - 0.1, c, v: 10,
      };
    });
  assert(byName.get("dir_occupancy")!.votes(mk(1))[119] === 1, "a steady climb votes long");
  assert(byName.get("dir_occupancy")!.votes(mk(-1))[119] === -1, "a steady fall votes short");
  const flat: Candle[] = Array.from({ length: 120 }, (_, i) => {
    const c = 100 + (i % 2 ? 0.5 : -0.5);
    return { t: i * 3600000, o: c, h: c + 0.1, l: c - 0.1, c, v: 10 };
  });
  assert(byName.get("dir_occupancy")!.votes(flat)[119] === 0, "chop with no agreement votes nothing");
}

// ---- 64. cold_ribbon_structure: the three-ATR trail holds the side until it breaks
{
  const up: Candle[] = Array.from({ length: 120 }, (_, i) => {
    const c = 100 + i;
    return { t: i * 3600000, o: c - 1, h: c + 0.1, l: c - 1.1, c, v: 10 };
  });
  const uv = byName.get("cold_ribbon_structure")!.votes(up);
  assert(uv[119] === 1, "a steady climb is long");
  const breakDn = up.concat([{ t: 120 * 3600000, o: 219, h: 219.1, l: 213, c: 213.5, v: 10 }]);
  assert(byName.get("cold_ribbon_structure")!.votes(breakDn)[120] === -1, "a close three ATR down turns it short");
  const dn: Candle[] = Array.from({ length: 120 }, (_, i) => {
    const c = 300 - i;
    return { t: i * 3600000, o: c + 1, h: c + 1.1, l: c - 0.1, c, v: 10 };
  });
  assert(byName.get("cold_ribbon_structure")!.votes(dn)[119] === -1, "a steady fall is short");
  const breakUp = dn.concat([{ t: 120 * 3600000, o: 181, h: 187, l: 180.9, c: 186.5, v: 10 }]);
  assert(byName.get("cold_ribbon_structure")!.votes(breakUp)[120] === 1, "a close three ATR up turns it long");
}

// ---- 65. tvp_trend: the rolling VWAP over its own signal line is the trend
{
  const mk = (step: number): Candle[] =>
    Array.from({ length: 80 }, (_, i) => {
      const c = 100 + step * i;
      return { t: i * 3600000, o: c - step, h: Math.max(c, c - step) + 0.1, l: Math.min(c, c - step) - 0.1, c, v: 10 };
    });
  assert(byName.get("tvp_trend")!.votes(mk(1))[79] === 1, "a rising rolling VWAP over its signal line votes long");
  assert(byName.get("tvp_trend")!.votes(mk(-1))[79] === -1, "a falling one votes short");
  const flat: Candle[] = Array.from({ length: 80 }, (_, i) => ({
    t: i * 3600000, o: 100, h: 100.1, l: 99.9, c: 100, v: 10,
  }));
  assert(byName.get("tvp_trend")!.votes(flat)[79] === 0, "a flat tape has no trend");
}

// ---- 66. ibs_revert: the cross back out of the bar-range extreme is the signal
{
  const flat: Candle[] = Array.from({ length: 30 }, (_, i) => ({
    t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 10,
  }));
  const up = flat.concat([
    { t: 30 * 3600000, o: 100, h: 100, l: 99.5, c: 99.6, v: 10 },
    { t: 31 * 3600000, o: 99.6, h: 100.5, l: 99.5, c: 100, v: 10 },
  ]);
  assert(byName.get("ibs_revert")!.votes(up)[31] === 1, "an IBS cross back above 0.3 votes long");
  const dn = flat.concat([
    { t: 30 * 3600000, o: 100, h: 100.5, l: 100, c: 100.4, v: 10 },
    { t: 31 * 3600000, o: 100.4, h: 100.5, l: 99.5, c: 100, v: 10 },
  ]);
  assert(byName.get("ibs_revert")!.votes(dn)[31] === -1, "an IBS cross back below 0.7 votes short");
}

// ---- 67. dmmo_fade: the median-distance oscillator coming back inside ±300 is the reversion
{
  const flat: Candle[] = Array.from({ length: 60 }, (_, i) => ({
    t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 10,
  }));
  const up = flat.concat([
    { t: 60 * 3600000, o: 100, h: 106.2, l: 100, c: 106, v: 10 },
    { t: 61 * 3600000, o: 106, h: 106.1, l: 100.2, c: 100.4, v: 10 },
  ]);
  assert(byName.get("dmmo_fade")!.votes(up)[61] === -1, "an oscillator falling back inside +300 votes short");
  const dn = flat.concat([
    { t: 60 * 3600000, o: 100, h: 100, l: 93.8, c: 94, v: 10 },
    { t: 61 * 3600000, o: 94, h: 99.7, l: 93.9, c: 99.6, v: 10 },
  ]);
  assert(byName.get("dmmo_fade")!.votes(dn)[61] === 1, "an oscillator rising back inside -300 votes long");
}

// ---- 68. vwapz_fade: a stretched bar on exhausted volume closing against its own move is the fade
{
  const base: Candle[] = Array.from({ length: 40 }, (_, i) => {
    const c = i % 2 ? 99.5 : 100.5;
    return { t: i * 3600000, o: c, h: c + 0.2, l: c - 0.2, c, v: 100 };
  });
  const up = base.concat([{ t: 40 * 3600000, o: 100, h: 106, l: 100, c: 102.5, v: 50 }]);
  assert(byName.get("vwapz_fade")!.votes(up)[40] === -1, "a stretched bar on exhausted volume that closes low in its range votes short");
  const dn = base.concat([{ t: 40 * 3600000, o: 100, h: 100, l: 94, c: 97.5, v: 50 }]);
  assert(byName.get("vwapz_fade")!.votes(dn)[40] === 1, "a stretched bar on exhausted volume that closes high in its range votes long");
}

// ---- 69. theil_sen_slope: the median of the last twenty per-bar slopes is the side
{
  const mk = (step: number, n = 80): Candle[] => {
    const out: Candle[] = [];
    let c = 100;
    for (let i = 0; i < n; i++) {
      const o = c;
      c = o + step;
      out.push({ t: i * 3600000, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: 100 });
    }
    return out;
  };
  const up = mk(0.5);
  assert(byName.get("theil_sen_slope")!.votes(up)[79] === 1, "a clean climb has a positive median slope and votes long");
  const dn = mk(-0.5);
  assert(byName.get("theil_sen_slope")!.votes(dn)[79] === -1, "a clean fall votes short");
  // one hard down bar inside a climb: the median slope shrugs it off and stays long
  const trend = mk(0.3, 80);
  trend[70] = { ...trend[70], c: trend[70].c - 6, l: trend[70].c - 6.2 };
  assert(byName.get("theil_sen_slope")!.votes(trend)[79] === 1, "one down spike inside a climb leaves the read long");
}

// ---- 70. ribbon_stress: a stacked, unstretched six-EMA ribbon is the side
{
  const ramp = (step: number, n = 300): Candle[] => {
    const out: Candle[] = [];
    let c = 100;
    for (let i = 0; i < n; i++) {
      const o = c;
      c = o + step;
      out.push({ t: i * 3600000, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: 100 });
    }
    return out;
  };
  assert(byName.get("ribbon_stress")!.votes(ramp(0.03))[299] === 1, "a calm stacked-up ribbon votes long");
  assert(byName.get("ribbon_stress")!.votes(ramp(-0.03))[299] === -1, "a calm stacked-down ribbon votes short");
  // a violent climb stretches the ribbon past six ATR and stands the read down
  assert(byName.get("ribbon_stress")!.votes(ramp(2))[299] === 0, "a ribbon stretched past six ATR takes no side");
}

// ---- 71. di_spread_accel: a DI spread that is opening is the early side
{
  const bars: Candle[] = [];
  for (let i = 0; i < 100; i++) bars.push({ t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 100 });
  let c = 100;
  for (let i = 100; i < 120; i++) {
    const o = c;
    c = o + 1;
    bars.push({ t: i * 3600000, o, h: c + 0.2, l: o - 0.2, c, v: 100 });
  }
  assert(byName.get("di_spread_accel")!.votes(bars)[119] === 1, "a positive DI spread that is widening votes long");
  const mirror = bars.map((b) => ({ ...b, o: 200 - b.o, h: 200 - b.l, l: 200 - b.h, c: 200 - b.c }));
  assert(byName.get("di_spread_accel")!.votes(mirror)[119] === -1, "the mirrored tape votes short");
}

// ---- 72. edge_fade_rank: the top of the twenty-bar range is the short edge
{
  const flat: Candle[] = Array.from({ length: 30 }, (_, i) => ({
    t: i * 3600000, o: 100, h: 101, l: 99, c: 100, v: 100,
  }));
  const top = flat.concat([{ t: 30 * 3600000, o: 100, h: 101, l: 99, c: 100.95, v: 100 }]);
  assert(byName.get("edge_fade_rank")!.votes(top)[30] === -1, "the top of the range is the short edge");
  const bottom = flat.concat([{ t: 30 * 3600000, o: 100, h: 101, l: 99, c: 99.05, v: 100 }]);
  assert(byName.get("edge_fade_rank")!.votes(bottom)[30] === 1, "the bottom of the range is the long edge");
  assert(byName.get("edge_fade_rank")!.votes(flat)[29] === 0, "the middle of the range has no edge");
}

// ---- 73. recursive_bands: the band the last extreme reset is the side
{
  const climb: Candle[] = [];
  let c = 100;
  for (let i = 0; i < 60; i++) {
    const o = c;
    c = o + 0.5;
    climb.push({ t: i * 3600000, o, h: c, l: o, c, v: 100 });
  }
  assert(byName.get("recursive_bands")!.votes(climb)[59] === 1, "a tape making new highs resets the upper band and votes long");
  const fall = climb.map((b) => ({ ...b, o: 200 - b.o, h: 200 - b.l, l: 200 - b.h, c: 200 - b.c }));
  assert(byName.get("recursive_bands")!.votes(fall)[59] === -1, "the mirrored tape votes short");
}

// ---- 74. trend_phase_curve: rising and accelerating is the bull leg, turning is not
{
  const bars: Candle[] = [];
  let c = 100;
  for (let i = 0; i < 60; i++) {
    const o = c;
    c = o - 0.5;                                    // a fall first, so the baseline turns up
    bars.push({ t: i * 3600000, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: 100 });
  }
  const accel = bars.slice();
  let px = c;
  for (let i = 60; i < 90; i++) {
    const o = px;
    px = o + 0.6 * (i - 59);                       // a climb that keeps accelerating
    accel.push({ t: i * 3600000, o, h: Math.max(o, px) + 0.2, l: Math.min(o, px) - 0.2, c: px, v: 100 });
  }
  assert(byName.get("trend_phase_curve")!.votes(accel)[89] === 1, "a rising, accelerating baseline votes long");
  const mirror = accel.map((b) => ({ ...b, o: 300 - b.o, h: 300 - b.l, l: 300 - b.h, c: 300 - b.c }));
  assert(byName.get("trend_phase_curve")!.votes(mirror)[89] === -1, "the mirrored tape votes short");
}

// ---- 75. crab_harmonic: the deep overshoot of XA at the fifth pivot is the vote
{
  // X low 90, A high 110 (XA = 20), B low 100 (0.5), C high 106 (0.6 of AB),
  // D low 70 (D beyond X, XD = 2.0 of XA): a textbook bullish crab
  const pts = [90, 110, 100, 106, 70];
  const bars: Candle[] = [];
  let t = 0;
  const push = (p: number, n = 6) => {
    for (let k = 0; k < n; k++) {
      bars.push({ t: t++ * 3600000, o: p, h: p + 0.05, l: p - 0.05, c: p, v: 100 });
    }
  };
  push(95, 8);
  for (let n = 0; n < pts.length; n++) {
    const from = n === 0 ? 95 : pts[n - 1];
    const to = pts[n];
    const steps = 6;
    for (let k = 1; k <= steps; k++) {
      const p = from + ((to - from) * k) / steps;
      bars.push({ t: t++ * 3600000, o: p, h: p + 0.05, l: p - 0.05, c: p, v: 100 });
    }
  }
  push(75, 10);
  const v = [...byName.get("crab_harmonic")!.votes(bars)];
  assert(v.slice(-12).some((x) => x === 1), "a bullish crab confirms a long at its D point");
}

// ---- 76. polarity_hold: a broken three-touch level holds the side, and giving it back flips it
{
  // three pivot highs at ~110 with two dips between them, then a break above,
  // and (on the second tape) the same level given back
  const build = (tail: number) => {
    const bars: Candle[] = [];
    let t = 0;
    const seg = (from: number, to: number, n: number) => {
      for (let k = 1; k <= n; k++) {
        const p = from + ((to - from) * k) / n;
        bars.push({ t: t++ * 3600000, o: p, h: p + 0.05, l: p - 0.05, c: p, v: 100 });
      }
    };
    seg(100, 100, 25);                     // a lead-in, so ATR is warm before the first pivot
    seg(100, 110, 12); seg(110, 100, 8);
    seg(100, 110.2, 10); seg(110.2, 100, 8);
    seg(100, 110.1, 10); seg(110.1, 100, 8);
    seg(100, 114, 6);                      // the break above the level
    seg(114, tail, 8);                     // hold above it, or give it back
    return bars;
  };
  const held = build(113);
  assert(byName.get("polarity_hold")!.votes(held)[held.length - 1] === 1, "a close above a three-touch resistance holds it as support");
  const given = build(106);
  assert(byName.get("polarity_hold")!.votes(given)[given.length - 1] === -1, "the same level given back flips the read short");
}

// ---- 77. rsi_price_level: the price that would print RSI 70 is the band
{
  const flat: Candle[] = Array.from({ length: 40 }, (_, i) => ({
    t: i * 3600000, o: 100, h: 100.2, l: 99.8, c: 100, v: 100,
  }));
  const jump = flat.concat([{ t: 40 * 3600000, o: 100, h: 112, l: 100, c: 111, v: 100 }]);
  assert(byName.get("rsi_price_level")!.votes(jump)[40] === -1, "a close above the 70-line price is overbought");
  const drop = flat.concat([{ t: 40 * 3600000, o: 100, h: 100, l: 88, c: 89, v: 100 }]);
  assert(byName.get("rsi_price_level")!.votes(drop)[40] === 1, "a close below the 30-line price is oversold");
  assert(byName.get("rsi_price_level")!.votes(flat)[39] === 0, "a tape sitting inside both bands votes nothing");
}

// ---- 78. triangle_break: the contracting range is resolved by the close that leaves it
{
  const stem = () => {
    const bars: Candle[] = [];
    let t = 0;
    const seg = (from: number, to: number, n: number) => {
      for (let k = 1; k <= n; k++) {
        const p = from + ((to - from) * k) / n;
        bars.push({ t: t++ * 3600000, o: p, h: p + 0.05, l: p - 0.05, c: p, v: 100 });
      }
    };
    seg(100, 112, 12); seg(112, 104, 10);   // first high 112, first low 104
    seg(104, 111, 10); seg(111, 106, 10);   // lower high 111, higher low 106
    return { bars, seg };
  };
  const up = stem();
  up.seg(106, 112.5, 10);                   // resolve out of the top
  assert(byName.get("triangle_break")!.votes(up.bars)[up.bars.length - 1] === 1, "a close out of the top of a contracting range votes long");
  const dn = stem();
  dn.seg(106, 107.5, 5);                   // a pause off the low, so it can be a pivot
  dn.seg(107.5, 103, 10);                 // resolve out of the bottom
  assert(byName.get("triangle_break")!.votes(dn.bars)[dn.bars.length - 1] === -1, "a close out of the bottom votes short");
}

console.log("tv selftest passed");
