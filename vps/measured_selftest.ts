// Pins the wide-tape tables and the read's vote to the scanner (2026-12-21):
// the 1h and 4h direction tables hold the votes the fifty-coin significance
// pass kept, the 1d table is the first replay's (the one that pays), and
// analyzeCoin weighs the read as its own category (MEASURED_WEIGHT) — it moves
// a side's score and can pick the side; on every other timeframe the desks
// stand alone, exactly as before.
//   deno run --allow-read vps/measured_selftest.ts
// Pure functions, synthetic candles, non-zero exit on the first failed assertion.
import { analyzeCoin, MEASURED_WEIGHT } from "../base44/shared/strategy.ts";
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
    "vwap_band_revert_20", "rmi_14_4", "vsa_climax", "connors_rsi",
    "ha_deviation", "stopping_volume_retrace", "hilbert_resonance", "vw_rsi_14",
    "mad_bands_20", "stoch_overbought_meanrev", "half_life_bands",
    "mfi_14_extreme", "vw_median_osc_50", "turtle_soup_20", "hanging_man",
    "sr_pressure_2atr", "smi_14_3_3", "streak_extension", "stoch_zscore_50",
    "p_reversion", "piercing_line", "rsi_hook_14", "seven_bar_low",
    "liq_sweep_reject", "stoch_rsi_14_extreme", "matching_high",
    "obv_price_divergence", "fisher_rsi_14", "rsi_bb_revert", "variance_ratio_20",
    "reversal_band_reject", "fisher_9", "harami_reversal", "ob_zscore_retest",
  ],
  "4h": [
    "three_white_soldiers", "stopping_volume_retrace", "rmi_14_4",
    "half_life_bands", "p_reversion", "mfi_14_extreme", "mad_bands_20",
    "hanging_man", "turtle_soup_20", "rsi_bb_revert", "rsi_hook_14", "vw_rsi_14",
    "eqh_eql_break", "vsa_climax", "seven_bar_low", "hilbert_resonance", "fisher_9",
    "matching_high", "stoch_overbought_meanrev", "connors_rsi", "fisher_rsi_14",
    "wavetrend_10_21", "smi_14_3_3", "vw_median_osc_50", "liq_sweep_reject",
    "stoch_rsi_14_extreme", "shooting_star", "sr_pressure_2atr",
    "streak_extension",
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
assert(Math.abs(sumOf("4h") - 99.8) < 1e-9, "the 4h weights sum 99.8 (one decimal each)");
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

console.log("measured-read selftest passed");
