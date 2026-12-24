// V3 DIRECTION ENGINE — Phase C rebuild: every weight comes from the replay.
//
// The engine composes its read from the indicators the 8-year direction-ranking
// replay KEPT (positive hit-rate edge vs base rate on train AND validation, with
// enough signals), weighted by that measured edge — no vote survives on design
// taste. Provenance: weights generated from vps/output/indicator_ranking.json,
// first full pass 2026-11-14 (harness commit b7a5e89; 8 years of Binance public
// klines; 55-indicator pool; 50/25/25 splits pooled over BTC/ETH/BNB/XRP/SOL).
// The evidence cut cleanly: the old trend/structure/flow votes lost their seats,
// S/R pressure and the mean-reversion cluster carry intraday, and
// three_white_soldiers carries daily.
//
// Review batch (2026-12-17): connors_rsi joined the 1h table at weight 8 (the
// 1h read went +2.80/+2.94/+1.65 → +3.18/+3.33/+1.84; vps/REVIEW_RESULTS.md),
// not 4h or 1d. The measured path is the read with no htf score —
// directionRead's norm is 100, so a 1h caller passes no htfScore.
//
// Wide tape (2026-12-20): the 1h and 4h tables are rebuilt from the fifty-coin
// significance pass (50 coins, 100 candidates a board, FDR 0.1 on hit rate):
// every vote it kept is in the table, weighted by its mean(train, validation)
// edge and rescaled to 100; the ones it did not keep left. Re-run on the same
// tape, the rebuilt composed read is +3.23 / +1.85 / +1.91 (1h) and +2.54 /
// +1.34 / +3.37 (4h) on hit rate, p 0.001, q 0.005–0.006; it still does not
// pay after cost. The scanner reads these two tables: strategy.ts folds
// directionRead into analyzeCoin's score on 1h and 4h only, as an additive
// nudge, never a gate.
//
// Owner-required feature: a larger timeframe's read confirms direction for a
// shorter-timeframe setup. Pass opts.timeframe + opts.htfScore (the daily read's
// score) on an intraday timeframe and the confirmation enters as its own weighted
// vote (HTF_WEIGHT) — an additive vote, never a hard filter (the SMA200 gate
// already failed its forward test in the research).
//
// Kept from the original chassis: the ATR-scaled drift band, agreement-discounted
// conviction, and structural invalidation — none of that is contradicted by the
// replay, and the Phase D forward test judges the whole read together.
//
// Pure functions only: no network, no storage, no keys, deterministic.

import { INDICATORS } from "./ranking_indicators.ts";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;
const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/** Wilder-free simple ATR: mean true range over `period` bars (kept from v1). */
export function atrMean(candles: any[], period = 14): number | null {
  if (!candles || candles.length < period + 1) return null;
  const ranges = [];
  for (let i = Math.max(1, candles.length - period); i < candles.length; i++) {
    const prev = candles[i - 1].c;
    ranges.push(Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - prev),
      Math.abs(candles[i].l - prev),
    ));
  }
  const atr = ranges.reduce((a: number, b: number) => a + b, 0) / ranges.length;
  return atr > 0 ? atr : null;
}

// Per-timeframe vote tables: [indicator name, weight]. The 1d table is
// mean(train, validation) hit-rate edge, rescaled to sum 100.
// The 4h and 1h tables are selected on the CROSS-SECTIONAL ruler
// (vps/CROSS_SECTIONAL_RESULTS.md, vps/TABLE_REBUILD_BATCH16.md), not on hit
// rate. The scanner's board is a ranking, and a ranking is judged by whether
// the coin a vote likes beats the one it dislikes at the same moment — a
// different question from how often the vote is right on one coin. A vote is in
// when its long-short spread is positive on the fitted part AND on the
// untouched quarter, and it clears that study's FDR; the weight is that mean
// spread, rescaled to 100.
//
// What that changed: the mean-reversion fades the hit-rate ruler kept for ten
// batches are almost all gone (rmi_14_4, half_life_bands, mad_bands_20,
// vsa_climax, vwap_band_revert_20, stopping_volume_retrace...), and the trend
// votes it rejected — ema_stack, price_vs_sma200, supertrend, adx, aroon, dpo —
// are most of both tables. seven_bar_low, kaufman_er_20, vp_value_accept_100,
// spinning_top, ma_gap_mix and qrb_quarter lead 4h; chop_14_trend and
// seven_bar_low lead 1h. On 4h/1h, chassis_location is merged into
// sr_pressure_2atr (identical vote series); on 1d, chassis_flow is merged into
// obv_slope_10. The 1d table is the first replay's, unchanged.
//
// Batch 16 (2026-12-22): re-run on the full fifty-coin tape. The previous run
// had 48 symbols, which had held three qualifying votes just above q 0.1 out of
// 4h: force_index_13, qrb_quarter and smvi_20 now enter (q 0.097, 0.055, 0.068),
// and nothing leaves. 1h membership is unchanged and re-weighted. The batch-16
// sweep, ICT sequence and the pin bars fire on too few coins at one moment to
// have a cross-sectional spread, so they stay unwired; round_number_break is
// priced and negative on both halves.
//
// Batch 17 (2026-12-22, vps/TV_RESULTS_13.md): three editors'-picks votes
// priced on both rulers. All three fail the hit-rate screen (negative train,
// validation and out of sample on both boards) and all three pass the
// cross-sectional screen (spread positive on fit AND holdout, q ≤ 0.1) on 4h
// and 1h: iakf_trend, vacci_20 and alma_ribbon_flip enter both tables.
// 4h now 41 votes, 1h 40.
//
// Batch 18 (2026-12-22, vps/TV_RESULTS_14.md): three mean-reversion page-5
// votes priced on both rulers. All three fail the hit-rate screen on both
// boards; on the cross-sectional screen only fracdiff_momentum passes (4h
// +25.2 / +51.0 bps, q 0.076) and enters 4h. aedo_revert fires on too few
// coins a moment to form a spread (0/0 moments, like the pin bars) and stays
// out; sr_retest_break is +1.8 / +6.9 on 4h but at q 1.0. coppock_curve
// re-enters 1h (it had just left on the batch-17 run). 4h now 42 votes,
// 1h 41, everything re-weighted on the fresh tape.
//
// Batch 19 (2026-12-22, vps/TV_RESULTS_15.md): three mean-reversion page-6
// votes priced on both rulers. knn_reversion is the hit-rate keeper of the
// batch and the first strong one in a while (4h +3.02 / +1.79 / +2.43, 53.4%
// hit, q 0.006; 1h +3.58 / +2.46 / +2.55, 54.3%, q 0.004) — and on the
// ranking ruler it is inverted (4h −114.1 / −54.7), so it stays out of the
// tables. aft_cci fails the hit rate and passes the cross-sectional screen on
// both boards (4h +55.1 / +40.6, q 0.0001; 1h +8.9 / +14.0, q 0.015) and
// enters both. kas_vwap_revert fails both and forms too few moments (1/0).
// 4h now 43 votes, 1h 42, everything re-weighted.
//
// Batch 20 (2026-12-22, vps/TV_RESULTS_16.md): three trend-analysis page-2
// votes priced on both rulers. All three fail the hit-rate screen on both
// boards; all three pass the cross-sectional screen on 4h (dir_occupancy
// +58.2 / +68.8, q 0.034; cold_ribbon_structure +45.8 / +63.9, q 0.0006;
// tvp_trend +38.0 / +62.5, q 0.0047) and enter 4h. On 1h only tvp_trend
// passes (+6.5 / +8.4, q 0.092) and enters; dir_occupancy's 1h fitted is
// +0.8 at q 1.0 and cold_ribbon_structure's is +4.7 at q 0.24. 4h now 46
// votes, 1h 43, everything re-weighted.
//
// Batch 21 (2026-12-22, vps/TV_RESULTS_17.md): three mean-reversion page-7
// votes priced on both rulers. On the hit-rate ruler vwapz_fade is kept on
// both boards, but on 191/82 moments on 4h and 594/342 on 1h (q 1.0 / 0.218);
// ibs_revert is flat and dmmo_fade fails. On the cross-sectional ruler
// dmmo_fade and vwapz_fade form no moments at all (0/0, like the pin bars)
// and ibs_revert is +15.5 / −48.6 on 4h and −3.6 / +3.3 on 1h and fails.
// coppock_curve, iakf_trend and tvp_trend drop out of 1h at q 0.1026, just
// over the line (they were 0.0924 on the previous tape); nothing enters.
// 4h stays 46 votes and 1h is 40, everything re-weighted.
//
// Batch 22 (2026-12-22, vps/TV_RESULTS_18.md): four trend-analysis page-3
// votes priced on the cross-sectional ruler. ribbon_stress passes both boards
// strongly (4h +78.3 / +80.9 bps, q 0.000; 1h +18.5 / +27.3, q 0.0005) and
// theil_sen_slope passes both thinly (4h +28.7 / +20.8, q 0.029; 1h +6.9 /
// +9.1, q 0.063); di_spread_accel is +8.6 / +42.6 on 4h but at q 0.73 and
// negative on 1h, and edge_fade_rank is +21.9 fitted then −127.1 on the
// holdout — the contrarian read is backwards on this tape. Nothing leaves.
// 4h now 48 votes, 1h 42, everything re-weighted; the composed read on this
// tape is +60.9 fitted / +66.5 holdout on 4h.
//
// Batch 24 (2026-12-23, vps/TV_RESULTS_20.md): three support-and-resistance
// page-2 votes priced on the cross-sectional ruler. polarity_hold — a level
// touched three times, broken, and then held as the opposite role — passes both
// boards (4h +47.1 / +39.6 bps, q 0.0002; 1h +7.0 / +9.4, q 0.063) and enters
// both. triangle_break shows the biggest holdout spread in the pool (+35.0 /
// +221.5 on 4h) but on 21 holdout moments at q 0.81, which is not a spread the
// null cannot produce, and it is negative on 1h; rsi_price_level is negative
// fitted on 4h. 4h now 49 votes, 1h 43, everything re-weighted.
//
// Batch 25 (2026-12-24, vps/SECTION_ALIGNMENT.md): the ruler itself was wrong.
// The cross-section was taken by bar POSITION, but the tapes start in different
// years (BTC 2018-12, BONK 2023-12), so "at one moment across coins" was
// comparing bars from different years. Every screen and every rejection before
// this batch was computed that way. The study now indexes by timestamp on the
// union timeline and counts only moments with at least twenty coins in the
// panel; triangle_break's +221.5 bps holdout was an artefact of the misalignment
// and is negative out of sample in the pooled event test, while polarity_hold
// still passes both boards. The tables were rebuilt: a vote is dropped only when
// it is measured and negative on a half (or fails the screen), and a member that
// fires too rarely to price — fewer than thirty moments — keeps its seat
// unmeasured rather than being discarded for lack of evidence.
export const WEIGHTS_BY_TF: Record<string, [string, number][]> = {
  "1d": [
    ["three_white_soldiers", 39.7],
    ["hanging_man", 20.0],
    ["bb_squeeze_break", 16.8],
    ["donchian_break_20", 6.1],
    ["keltner_break_20_2atr", 5.3],
    ["bb_breakout_20_2", 4.5],
    ["macd_line_vs_signal", 1.7],
    ["macd_hist_sign", 1.7],
    ["chassis_momentum", 1.4],
    ["obv_slope_10", 1.4],
  ],
  "4h": [
    ["seven_bar_low", 5.6],
    ["kaufman_er_20", 4.0],
    ["rsi_level_14", 3.6],
    ["cmo_14", 3.1],
    ["di_spread_accel", 2.8],
    ["vwap_dist_20", 2.7],
    ["recursive_bands", 2.5],
    ["ichimoku_cloud", 2.3],
    ["vacci_20", 2.3],
    ["adx_di_14", 2.1],
    ["force_index_13", 2.1],
    ["nw_regression_slope_50", 2.1],
    ["trend_phase_curve", 2.1],
    ["aft_cci", 2.1],
    ["fracdiff_momentum", 2.1],
    ["supertrend_10_3", 2.0],
    ["price_vs_sma200", 2.0],
    ["dpo_20", 2.0],
    ["vortex_14", 2.0],
    ["schaff_trend_cycle", 2.0],
    ["ichimoku_tenkan_kijun", 1.9],
    ["chassis_trend", 1.9],
    ["hma_trend_50", 1.9],
    ["zlema_trend_50", 1.9],
    ["iakf_trend", 1.9],
    ["ema_stack_9_21_50", 1.8],
    ["sma50_slope_3", 1.8],
    ["rsi_divergence", 1.8],
    ["ma_gap_mix", 1.8],
    ["whipsaw_regime", 1.8],
    ["cold_ribbon_structure", 1.8],
    ["williams_r_14", 1.7],
    ["cci_20", 1.7],
    ["smvi_20", 1.6],
    ["emv_14", 1.6],
    ["tvp_trend", 1.6],
    ["theil_sen_slope", 1.6],
    ["aroon_25", 1.5],
    ["sa_supertrend_10", 1.5],
    ["auto_trendline_break", 1.5],
    ["ribbon_stress", 1.5],
    ["ao_5_34", 1.4],
    ["tsi_25_13", 1.4],
    ["polarity_hold", 1.4],
    ["macd_line_vs_signal", 1.3],
    ["macd_hist_sign", 1.3],
    ["chassis_momentum", 1.3],
    ["kst_confirm", 1.2],
    ["trix_15", 1.1],
    ["simple_line_flip", 1.1],
    ["ema50_above_200", 1.0],
  ],
  "1h": [
    ["chop_14_trend", 9.0],
    ["rsi_cross_50_event", 5.2],
    ["linreg_midline_50", 3.8],
    ["session_asia_break", 3.7],
    ["vp_value_accept_100", 2.8],
    ["cmo_14", 2.5],
    ["cci_20", 2.2],
    ["rsi_level_14", 2.2],
    ["ema_stack_9_21_50", 2.2],
    ["vortex_14", 2.2],
    ["ichimoku_tenkan_kijun", 2.1],
    ["vwap_dist_20", 2.0],
    ["ribbon_stress", 2.0],
    ["price_vs_sma200", 1.9],
    ["ma_gap_mix", 1.9],
    ["whipsaw_regime", 1.9],
    ["theil_sen_slope", 1.9],
    ["dpo_20", 1.8],
    ["iakf_trend", 1.8],
    ["aft_cci", 1.8],
    ["tvp_trend", 1.8],
    ["chassis_trend", 1.7],
    ["tsi_25_13", 1.7],
    ["vacci_20", 1.7],
    ["ema50_above_200", 1.6],
    ["ichimoku_cloud", 1.6],
    ["nw_regression_slope_50", 1.6],
    ["cold_ribbon_structure", 1.6],
    ["sma50_slope_3", 1.5],
    ["aroon_25", 1.5],
    ["sa_supertrend_10", 1.5],
    ["alma_ribbon_flip", 1.5],
    ["adx_di_14", 1.4],
    ["supertrend_10_3", 1.4],
    ["force_index_13", 1.4],
    ["ao_5_34", 1.4],
    ["zlema_trend_50", 1.4],
    ["williams_r_14", 1.3],
    ["chassis_momentum", 1.3],
    ["kst_confirm", 1.3],
    ["emv_14", 1.3],
    ["polarity_hold", 1.3],
    ["macd_line_vs_signal", 1.2],
    ["macd_hist_sign", 1.2],
    ["trix_15", 1.2],
    ["kalman_trend", 1.2],
    ["fracdiff_momentum", 1.2],
    ["cmf_20", 1.1],
    ["smvi_20", 1.0],
    ["hma_trend_50", 1.0],
    ["rsi_divergence", 0.9],
    ["schaff_trend_cycle", 0.9],
    ["recursive_bands", 0.8],
    ["simple_line_flip", 0.7],
  ],
};

const FALLBACK_TF = "1d";
const HTF_WEIGHT = 15; // intraday confirmation share, pre-registered for Phase D
const BY_NAME = new Map(INDICATORS.map((i) => [i.name, i]));

const NEUTRAL = () => ({
  direction: "neutral", score: 0, conviction: 0, drift_band: null,
  invalidation: null, reasons: ["insufficient history"],
  components: {}, agreement: { agree: 0, total: 0 },
});

export function directionRead(candles: any[], opts: any = {}) {
  const tf = WEIGHTS_BY_TF[opts.timeframe] ? opts.timeframe : FALLBACK_TF;
  if (!candles || candles.length < 220) return { timeframe: tf, ...NEUTRAL() };

  const price = candles[candles.length - 1].c;
  const atrVal = atrMean(candles, 14);
  const table = [...WEIGHTS_BY_TF[tf]];
  const hasHtf = tf !== "1d" && Number.isFinite(Number(opts.htfScore));
  if (hasHtf) table.push(["htf_confirmation", HTF_WEIGHT]);
  const norm = 100 + (hasHtf ? HTF_WEIGHT : 0);

  const components: Record<string, number> = {};
  let score = 0;
  for (const [name, w] of table) {
    let vote = 0;
    if (name === "htf_confirmation") {
      const h = Number(opts.htfScore);
      vote = h >= 20 ? 1 : h <= -20 ? -1 : 0;
    } else {
      const ind = BY_NAME.get(name);
      vote = ind ? ind.votes(candles)[candles.length - 1] : 0;
    }
    components[name] = vote;
    score += (w / norm) * vote * 100;
  }
  score = clamp(score, -100, 100);

  // agreement: share of non-zero votes on the dominant side — one loud tool
  // cannot fake a read when the desk disagrees
  const values = Object.values(components);
  const nonzero = values.filter((v) => v !== 0);
  const dominant = sgn(values.reduce((a: number, b: number) => a + b, 0));
  const agree = nonzero.length
    ? nonzero.filter((v) => (v > 0) === (dominant > 0)).length / nonzero.length
    : 0;
  const conviction = clamp(Math.round(Math.abs(score) * (0.5 + 0.5 * agree)), 0, 100);
  const direction = score >= 20 ? "up" : score <= -20 ? "down" : "neutral";

  // probabilistic drift band over 6 bars: diffusion-scaled by ATR, skewed by score
  let drift_band: any = null;
  if (atrVal) {
    const width = 0.7 * atrVal * Math.sqrt(6);
    const expected = (score / 100) * 0.5 * width;
    drift_band = {
      horizon_bars: 6,
      low: r3(price + expected - 0.6 * width),
      high: r3(price + expected + 0.6 * width),
      low_atr: r3((expected - 0.6 * width) / atrVal),
      high_atr: r3((expected + 0.6 * width) / atrVal),
    };
  }

  // structural invalidation: last confirmed swing plus the 0.786 retracement of
  // the current leg — the levels that would falsify the read
  const { ph1, pl1 } = legLevels(candles);
  let invalidation: any = null;
  const fib = Number.isNaN(ph1) || Number.isNaN(pl1) ? null : pl1 + (ph1 - pl1) * 0.786;
  if (direction === "up") {
    const floors = [pl1, fib].filter((v) => v != null && !Number.isNaN(v) && v < price);
    if (floors.length) invalidation = { level: r3(Math.max(...floors)), kind: "swing_low_or_fib_0.786" };
  } else if (direction === "down") {
    const ceilings = [ph1, fib].filter((v) => v != null && !Number.isNaN(v) && v > price);
    if (ceilings.length) invalidation = { level: r3(Math.min(...ceilings)), kind: "swing_high_or_fib_0.786" };
  }

  const reasons = table
    .map(([name]) => [name, components[name]])
    .filter(([, vote]) => vote !== 0)
    .sort((a: any, b: any) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 3)
    .map(([name, vote]) => `${name} ${vote > 0 ? "up" : "down"}`);

  return {
    timeframe: tf,
    direction, score: r3(score), conviction, drift_band, invalidation,
    components: Object.fromEntries(Object.entries(components).map(([k, v]) => [k, r3(v)])),
    agreement: { agree: Math.round(agree * 100), total: values.length },
    reasons,
  };
}

/** Most recent confirmed swing high and low (2-bar confirmation, causal). */
function legLevels(candles: any[]): { ph1: number; pl1: number } {
  let ph1 = NaN, pl1 = NaN;
  for (let p = 2; p <= candles.length - 3; p++) {
    let isHigh = true, isLow = true;
    for (let w = p - 2; w <= p + 2; w++) {
      if (w === p) continue;
      if (candles[w].h > candles[p].h) isHigh = false;
      if (candles[w].l < candles[p].l) isLow = false;
    }
    if (isHigh) ph1 = candles[p].h;
    if (isLow) pl1 = candles[p].l;
  }
  return { ph1, pl1 };
}

/** The read at every bar from 220 bars on — member series computed once. */
export function directionSeries(candles: any[], opts: any = {}) {
  const tf = WEIGHTS_BY_TF[opts.timeframe] ? opts.timeframe : FALLBACK_TF;
  const table = WEIGHTS_BY_TF[tf];
  const series = table.map(([name]) => BY_NAME.get(name)!.votes(candles));
  const out: any[] = [];
  for (let i = 220; i < candles.length; i++) {
    let score = 0;
    for (let k = 0; k < table.length; k++) score += (table[k][1] / 100) * series[k][i] * 100;
    score = clamp(score, -100, 100);
    const values = table.map((_, k) => series[k][i]);
    const nonzero = values.filter((v) => v !== 0);
    const dominant = sgn(values.reduce((a: number, b: number) => a + b, 0));
    const agree = nonzero.length
      ? nonzero.filter((v) => (v > 0) === (dominant > 0)).length / nonzero.length
      : 0;
    const direction = score >= 20 ? "up" : score <= -20 ? "down" : "neutral";
    out.push({
      bar: candles[i].t ?? i,
      direction, score: r3(score),
      conviction: clamp(Math.round(Math.abs(score) * (0.5 + 0.5 * agree)), 0, 100),
      agreement: { agree: Math.round(agree * 100), total: values.length },
    });
  }
  return out;
}
