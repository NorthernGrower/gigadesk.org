# The tables rebuilt on the cross-sectional screen

2026-12-20. The 4h and 1h direction tables were re-selected on the cross-sectional
ruler (`vps/CROSS_SECTIONAL_RESULTS.md`) instead of hit rate, and the scanner's
ranking re-measured (`vps/scanner_ranking_study.ts`). What changed and what it
bought.

## What went in

A vote is in the table when its long-short spread is positive on the fitted part
**and** on the untouched quarter, and it clears that study's FDR (q ≤ 0.1);
weight = mean of the two spreads, rescaled to 100.

- **4h: 34 votes** (was 29). Leads: `seven_bar_low` 6.8, `kaufman_er_20` 5.9,
  `vp_value_accept_100` 5.1, `ma_gap_mix` 4.4, `price_vs_sma200` and
  `linreg_midline_50` 4.0 each.
- **1h: 38 votes** (was 34). Leads: `seven_bar_low` 10.5, `chop_14_trend` 4.9,
  `connors_rsi` 4.8, `linreg_midline_50` and `session_asia_break` 4.0 each.
- **What left:** almost the whole mean-reversion keeplist of batches 1–12 —
  `rmi_14_4`, `half_life_bands`, `mad_bands_20`, `vsa_climax`,
  `vwap_band_revert_20`, `stopping_volume_retrace`, `vw_rsi_14`, `p_reversion`,
  `rsi_bb_revert`, `turtle_soup_20`, `fisher_rsi_14`, `three_white_soldiers`,
  `eqh_eql_break`.
- **What came in:** the trend votes the hit-rate ruler had rejected —
  `ema_stack_9_21_50`, `price_vs_sma200`, `ema50_above_200`, `supertrend_10_3`,
  `adx_di_14`, `aroon_25`, `dpo_20`, `ichimoku_cloud`, `linreg_midline_50`,
  `nw_regression_slope_50`, plus `kaufman_er_20`, `ma_gap_mix`, `whipsaw_regime`.

## Did the ranking improve? (4h, 50 coins, 68 bps)

| Hold | Segment | IC score vs signed | top 5 / trade | bottom 5 | universe |
| --- | --- | ---: | ---: | ---: | ---: |
| 6 bars | fitted | 0.036 (was 0.026) | +0.000% (was +0.149%) | −0.678% | −0.354% |
| | holdout | −0.003 (was −0.012) | −0.363% (was +0.077%) | −0.476% | −0.357% |
| 18 bars | fitted | **0.033** (was 0.011) | **+1.065%** (was +0.686%) | −1.003% | +0.122% |
| | holdout | −0.010 (was −0.009) | **+0.519%** (was +1.116%) | −0.128% | −0.168% |

**It improved where the ranking is measured and did not turn the IC positive.**
The fitted IC tripled on the 18-bar hold (0.011 → 0.033) and the fitted top five
improved (+0.686 → +1.065%), and the top-minus-bottom spread widened. But the
holdout IC is still ≈0 or negative on both holds, and the holdout top five got
*worse* at 18 bars (+1.116 → +0.519%). A ranking that works on the fitted part and
not on the untouched quarter is fitted, not fixed.

## What this says

The cross-sectional screen did what it was asked to do — it selected votes whose
long-short spread is positive on both halves, and the composition now orders the
coins correctly in-sample, which the old table did not (−42 bps). But the
out-of-sample ranking is still flat. Two readings, and both point the same way:

1. The spreads are 10–100 bps on a 4h board where one round trip is 68 bps, so even
   a correctly ordered board earns about what it costs. The ordering being right is
   not sufficient.
2. The score the board sorts by is still made of 34 votes each weighted by its own
   spread — a linear blend of 34 noisy signals, each with an IC of a few
   hundredths. Averaging 34 near-zero signals does not produce a signal; it
   produces a near-zero with less variance.

The next lever is not another re-weighting of the same pool. It is either a much
smaller table (the 4–6 votes with the strongest, most stable spread, so the blend
is not diluted) or a ranking built directly on the spread that is measured — i.e.
score the coins by the predicted spread of the handful of best votes rather than by
a 34-vote average. Both are testable with the harnesses now in place;
`scanner_ranking_study.ts` is the judge.

Nothing in the desk changed: these are the scanner's 1h/4h direction tables only,
plus the ±points nudge they feed. The live desk's V3 gates and the daily table are
untouched.
