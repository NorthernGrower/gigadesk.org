# TradingView batch 12 — mean reversion, page 4 of the category

Source read: tradingview.com/scripts/meanreversion/page-4/ (2026-12-20). Of the
24 scripts on the page, three proposed a mechanism the pool did not have and
computable from one coin's OHLCV:

- **reversal_band_reject** (Reversal Signals & Trailing Stop, AlgoAlpha) — bands
  around the 20-bar average sized by the moves the tape actually makes (two
  average close-to-close moves): a wick through the band that closes back inside
  votes back toward the average.
- **rsi_bb_revert** (YES RSI + BB Sniper) — a tag of the 20-bar Bollinger band
  (2 sd) with the RSI turning back out of its extreme (below 30 for the lower
  band, above 70 for the upper).
- **p_reversion** (PReversion, MohaveTrader) — the close's distance from its
  20-bar average in ATR units: a stretched extension that has stopped growing
  (or stopped falling) is voted back to the mean.

Skipped as already in the pool, as regimes with no vote in them, or as not
computable from one coin's OHLCV: the anchored VWAP engines and suites (the
pool's rolling `vwap_band_revert_20`, `vwap_dist_20`), the volume-profile
shapes and value distributions (`vp_value_accept_100`, `vw_median_osc_50`), the
auto trend channel (`auto_trendline_break`), the self-adaptive SuperTrend
(`sa_supertrend_10`), the Brownian-motion residual (the pool's
`variance_ratio_20`), the two-sigma factor composite (quality and value are
cross-sectional), the intermarket and multi-timeframe divergence studies, the
regression-slope divergence (`rsi_divergence` / slope votes) and the Wyckoff
range, which is a consolidation detector.

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 129 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **p_reversion** | 4h | yes | **3.00** | **2.18** | **3.34** | 0.001 | 0.005 | 53.1% (50.0%) | −0.843 | no |
| | 1h | yes | **1.69** | **1.08** | **2.34** | 0.001 | 0.004 | 52.0% (50.0%) | −0.727 | no |
| **rsi_bb_revert** | 4h | yes | **1.89** | **1.92** | **4.97** | 0.001 | 0.005 | 51.8% (50.0%) | −0.912 | no |
| | 1h | yes | 0.49 | **1.25** | **2.59** | 0.001 | 0.004 | 50.8% (50.0%) | −0.756 | no |
| reversal_band_reject | 4h | no | −0.06 | 0.67 | 1.99 | 0.042 | 0.164 | 49.8% (50.0%) | −0.819 | no |
| | 1h | yes | 0.84 | 0.42 | 0.52 | 0.001 | 0.004 | 50.4% (50.0%) | −0.713 | no |

## The boards after batch 12 (129 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 32 | 32 | 2 (`eqh_eql_break` +0.268%, `three_white_soldiers` +0.006%) |
| 1h | 37 | 36 | 0 |

## What was kept

**`p_reversion`** is the keeper of the batch on both boards: 3/3 horizons on
each, positive on train, validation and the untouched quarter (4h 3.00 / 2.18 /
3.34 at 53.1% hit; 1h 1.69 / 1.08 / 2.34 at 52.0%), p 0.001, q 0.005 / 0.004.
It is the same stretch the band votes measure, with the turn required before it
counts — an unwinding extreme rather than a level.

**`rsi_bb_revert`** is kept on both boards and has the strongest out-of-sample
edge in the batch on 4h (+4.97, with 2/3 horizons; train 1.89 / validation
1.92 at 51.8% hit). On 1h its train edge is thin (0.49), so most of its keep
is validation and out of sample.

**`reversal_band_reject`** is kept on 1h only (0.84 / 0.42 / 0.52 at 50.4% hit,
q 0.004) — the weakest keeper of the batch; on 4h its train is flat (−0.06) and
it fails the old rule there. None of the three pays after cost: net −0.73% to
−0.91% a trade, with p(return) near 1 (direction edges, not payers).

## The scanner tables, rebuilt again

| TF | Votes | Engine train / val / OOS | Hit (base) | Net / trade |
| --- | ---: | --- | --- | ---: |
| 1h | 34 | **3.59 / 2.28 / 2.29** (was 3.57 / 2.27 / 2.25) | 54.1% (50.0%) | −0.665% |
| 4h | 28 | **3.07 / 2.12 / 4.48** (was 3.00 / 1.86 / 4.27) | 53.3% (50.0%) | −0.822% |

p 0.001 and 3/3 horizons on both boards; the 4h engine is better on every edge,
the 1h slightly better (train 3.57 → 3.59, out of sample 2.24 → 2.29), and still
not paying. The keeper set after twelve batches: `rmi_14_4`, `half_life_bands`,
`mad_bands_20`, `vw_rsi_14`, `hilbert_resonance`, `vwap_band_revert_20`,
`vsa_climax`, `vw_median_osc_50`, `smi_14_3_3`, `liq_sweep_reject`,
`stoch_zscore_50`, `fisher_rsi_14`, `variance_ratio_20`, `seven_bar_low`,
`turtle_soup_20`, `rsi_hook_14`, `stopping_volume_retrace`, `p_reversion`,
`rsi_bb_revert`, plus (1h) `ha_deviation`, `reversal_band_reject` and
`eqh_eql_break` as the one payer with a margin. A measured probability is not
a certainty, and not financial advice.
