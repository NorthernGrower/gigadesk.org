// Pins the wide-tape tables and the read's vote to the scanner (2026-12-21):
// the 1h and 4h direction tables hold the votes the fifty-coin cross-sectional
// pass kept (re-run on the full 50-coin tape, vps/TABLE_REBUILD_BATCH16.md),
// the 1d table is the first replay's (the one that pays), and analyzeCoin
// weighs the read as its own category (MEASURED_WEIGHT) — it moves a side's
// score and can pick the side; on every other timeframe the desks stand alone,
// exactly as before.
//   deno run --allow-read vps/measured_selftest.ts
// Pure functions, synthetic candles, non-zero exit on the first failed assertion.
import { analyzeCoin, MEASURED_WEIGHT, PAID_LONG_4H, paidLongSignals } from "../base44/shared/strategy.ts";
import { directionRead, WEIGHTS_BY_TF } from "../base44/shared/direction.ts";
import { INDICATORS, type Candle } from "../base44/shared/ranking_indicators.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const byName = new Map(INDICATORS.map((i) => [i.name, i]));

// ---- 1. the tables: the wide-tape keepers, all in the pool, all positive
const KEEP: Record<string, string[]> = {
  "1h": [
    "adx_di_14", "aft_cci", "alma_ribbon_flip", "ao_5_34", "aroon_25", "cci_20",
    "chassis_momentum", "chassis_trend", "chop_14_trend", "cmf_20", "cmo_14",
    "cold_ribbon_structure", "dpo_20", "ema50_above_200", "ema_stack_9_21_50", "emv_14",
    "force_index_13", "fracdiff_momentum", "hma_trend_50", "iakf_trend", "ichimoku_cloud",
    "ichimoku_tenkan_kijun", "kalman_trend", "kst_confirm", "linreg_midline_50", "ma_gap_mix",
    "macd_hist_sign", "macd_line_vs_signal", "nw_regression_slope_50", "polarity_hold",
    "price_vs_sma200", "recursive_bands", "ribbon_stress", "rsi_cross_50_event",
    "rsi_divergence", "rsi_level_14", "sa_supertrend_10", "schaff_trend_cycle",
    "session_asia_break", "simple_line_flip", "sma50_slope_3", "smvi_20", "supertrend_10_3",
    "theil_sen_slope", "trix_15", "tsi_25_13", "tvp_trend", "vacci_20", "vp_value_accept_100",
    "vortex_14", "vwap_dist_20", "whipsaw_regime", "williams_r_14", "zlema_trend_50",
  ],
  "4h": [
    "adx_di_14", "aft_cci", "ao_5_34", "aroon_25", "auto_trendline_break", "cci_20",
    "chassis_momentum", "chassis_trend", "cmo_14", "cold_ribbon_structure", "di_spread_accel",
    "dpo_20", "ema50_above_200", "ema_stack_9_21_50", "emv_14", "force_index_13",
    "fracdiff_momentum", "hma_trend_50", "iakf_trend", "ichimoku_cloud", "ichimoku_tenkan_kijun",
    "kaufman_er_20", "kst_confirm", "ma_gap_mix", "macd_hist_sign", "macd_line_vs_signal",
    "nw_regression_slope_50", "polarity_hold", "price_vs_sma200", "recursive_bands",
    "ribbon_stress", "rsi_divergence", "rsi_level_14", "sa_supertrend_10", "schaff_trend_cycle",
    "seven_bar_low", "simple_line_flip", "sma50_slope_3", "smvi_20", "supertrend_10_3",
    "theil_sen_slope", "trend_phase_curve", "trix_15", "tsi_25_13", "tvp_trend", "vacci_20",
    "vortex_14", "vwap_dist_20", "whipsaw_regime", "williams_r_14", "zlema_trend_50",
  ],
};
const namesOf = (tf: string) => WEIGHTS_BY_TF[tf].map(([n]) => n).sort().join(",");
const sumOf = (tf: string) => WEIGHTS_BY_TF[tf].reduce((s, [, w]) => s + w, 0);
for (const tf of ["1h", "4h"]) {
  const table = WEIGHTS_BY_TF[tf];
  assert(table.length === KEEP[tf].length, `${tf} table holds the ${KEEP[tf].length} votes the wide tape kept`);
  assert(namesOf(tf) === KEEP[tf].slice().sort().join(","), `${tf} table is exactly the votes the wide tape kept`);
  for (const [name, w] of table) {
    assert(!!byName.get(name), `${tf} ${name} is a vote in the pool`);
    assert(w > 0, `${tf} ${name} carries the weight its edge earned`);
  }
}
assert(Math.abs(sumOf("1h") - 100.1) < 1e-9, "the 1h weights sum 100.1 (one decimal each)");
assert(Math.abs(sumOf("4h") - 100.1) < 1e-9, "the 4h weights sum 100.1 (one decimal each)");
assert(WEIGHTS_BY_TF["1d"].length === 10 && Math.abs(sumOf("1d") - 98.6) < 1e-9, "the 1d table is the first replay's, unchanged");

// ---- 2. the read is its own vote on 1h, 4h and 1d
const coin = { symbol: "ETH", name: "Ethereum", market_cap: 1e11, change24h: 1, change7d: 2, volume24h: 5e8 };
// a steady 300-bar climb: the desks pick a side and the tables have a read
const bars: Candle[] = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px;
  const c = px * 1.004;
  bars.push({ t: 1_700_000_000_000 + i * 3600000, o, h: c * 1.001, l: o * 0.999, c, v: 1000 });
  px = c;
}
const plain = analyzeCoin(coin, bars, { barsPerDay: 24 })!;
assert(plain != null && plain.measured_read === null, "a scan without a timeframe reads no measured direction");

for (const [tf, bpd] of [["1h", 24], ["4h", 6], ["1d", 1]] as [string, number][]) {
  const base = analyzeCoin(coin, bars, { barsPerDay: bpd })!;
  const row = analyzeCoin(coin, bars, { barsPerDay: bpd, timeframe: tf })!;
  const read = directionRead(bars, { timeframe: tf });
  assert(Math.abs(read.score) >= 1, `the climb gives the ${tf} read something to say (${read.score})`);
  // the read is a sixth category: the desks scaled to the rest, the read's own
  // category (50 neutral, 100 fully with, 0 fully against) at MEASURED_WEIGHT
  const readLong = 50 + 0.5 * read.score, readShort = 50 - 0.5 * read.score;
  const longSide = row.long_score * (1 - MEASURED_WEIGHT) + readLong * MEASURED_WEIGHT;
  const shortSide = row.short_score * (1 - MEASURED_WEIGHT) + readShort * MEASURED_WEIGHT;
  const expectSide = longSide >= shortSide ? "long" : "short";
  assert(row.side === expectSide, `${tf} the side is the read-weighted side`);
  const category = row.side === "long" ? readLong : readShort;
  assert(row.measured_read != null && row.measured_read.timeframe === tf, `${tf} scan carries its measured read`);
  assert(
    Math.abs(row.measured_read!.category - Math.round(category * 10) / 10) < 1e-9,
    `${tf} reports the read category it weighed`,
  );
  assert(row.measured_read!.weight === MEASURED_WEIGHT, `${tf} reports the weight it weighed at`);
  assert(row.score !== base.score, `${tf} the read moves the scanner score`);
  const why = `The measured ${tf} direction read`;
  assert(row.reasons.some((r: string) => r.startsWith(why)), `${tf} the vote is named in the reasons`);
}

// ---- 3. every other timeframe is untouched: the desks stand alone
for (const tf of ["15m", "12h", "1w"]) {
  const base = analyzeCoin(coin, bars, { barsPerDay: 24 })!;
  const row = analyzeCoin(coin, bars, { barsPerDay: 24, timeframe: tf })!;
  assert(row.measured_read === null && row.score === base.score && row.side === base.side, `${tf} is untouched: the read is 1h, 4h and 1d only`);
}

// ---- 4. the recovered long-only 4h signals: present, USDT/USD only
assert(PAID_LONG_4H.length === 6 && PAID_LONG_4H.every((n: string) => !!byName.get(n)), "the six recovered 4h votes are in the pool");
for (const name of PAID_LONG_4H) assert(!!byName.get(name), `${name} is a real vote`);
const climb = paidLongSignals(bars);
const usd4h = analyzeCoin(coin, bars, { barsPerDay: 6, timeframe: "4h", quote: "USD" })!;
const btc4h = analyzeCoin(coin, bars, { barsPerDay: 6, timeframe: "4h", quote: "BTC" })!;
assert(climb.includes("chop_14_trend") && climb.includes("three_white_soldiers"), "the rising tape fires the recovered CHOP and Three White Soldiers votes");
assert(usd4h.paid_long != null && usd4h.paid_long.signals.length === climb.length && usd4h.paid_long.priority === true,
  "the 4h USD row carries the recovered long signals, its priority, and the score boost");
assert(btc4h.paid_long == null, "the BTC-quoted 4h book is untouched by USDT-measured signals");
assert(analyzeCoin(coin, bars, { barsPerDay: 24, timeframe: "1h" })!.paid_long == null, "1h carries no recovered 4h signals");

console.log("measured-read selftest passed");
