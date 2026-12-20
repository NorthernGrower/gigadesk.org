# TradingView batch 10 — mean reversion, page 2 of the category

Source read: tradingview.com/scripts/meanreversion/page-2/ (2026-12-20). Of the
24 scripts on the page, three proposed a mechanism the pool did not have and
computable from one coin's OHLCV:

- **turtle_soup_20** (Turtle Soup Failed Breakout, MarkitTick) — a push through
  a 20-bar extreme that fails to hold and closes back inside the range: the
  breakout failed, and the vote goes against the attempt.
- **rsi_hook_14** (GM RSI Hook) — the RSI turns back up out of the lower band
  (below 30) or down out of the upper band (above 70): the extreme is letting
  go, and the vote goes with the turn.
- **kaufman_er_20** (Kaufman's Efficiency Ratio, [DAOL] Market Mode Signals) —
  the 20-bar move over the 20-bar path; only a straight path (0.3 or more) is
  followed, and the vote goes with the move.

Skipped as already in the pool or already priced: anchored VWAP deviations and
volume profiles (`vwap_band_revert_20`, `vw_median_osc_50`, `vp_value_accept_100`),
equal highs/lows (`eqh_eql_break`), Nadaraya-Watson (`nw_regression_slope_50`),
support/resistance zones (`sr_pressure_2atr`, `key_level_cluster`), the z-score
and band-reaction statistics (`stoch_zscore_50`, `half_life_bands`,
`mad_bands_20`), RSI divergence statistics (`rsi_divergence`), and the
cross-asset / basket strategies (Sadashi, Volatility Arbitrage Dispersion — not
computable from one coin's OHLCV).

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 123 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **turtle_soup_20** | 4h | yes | **2.24** | **1.92** | **3.52** | 0.001 | 0.005 | 52.1% (50.0%) | −0.865 | no |
| | 1h | yes | **2.59** | **1.59** | **2.03** | 0.001 | 0.004 | 52.7% (50.0%) | −0.691 | no |
| **rsi_hook_14** | 4h | yes | **2.27** | **1.53** | **5.36** | 0.001 | 0.005 | 52.3% (50.0%) | −0.864 | no |
| | 1h | yes | **1.28** | **1.31** | **2.26** | 0.001 | 0.004 | 51.5% (50.0%) | −0.754 | no |
| kaufman_er_20 | 4h | no | −1.87 | −2.05 | −4.36 | 1.000 | 1.000 | 47.7% (50.0%) | −0.572 | no |
| | 1h | no | −2.80 | −2.12 | −2.17 | 1.000 | 1.000 | 47.3% (50.0%) | −0.669 | no |

## The boards after batch 10 (123 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 28 | 28 | 2 (`eqh_eql_break` +0.268%, `three_white_soldiers` +0.006%) |
| 1h | 31 | 30 | 0 |

## What was kept

**`turtle_soup_20`** — the strongest new read, kept on both boards: 3/3 horizons
on each, positive on train, validation and the untouched quarter (4h 2.24 / 1.92 /
3.52 at 52.1% hit; 1h 2.59 / 1.59 / 2.03 at 52.7%), p 0.001 and q 0.005 / 0.004.
It is the failed-breakout idea the desk already ships as an exit, read as a
direction vote, and it is the first vote born from the exit rule's own logic.

**`rsi_hook_14`** — kept on both boards: 3/3 horizons on 1h (1.28 / 1.31 / 2.26,
51.5% hit) and 2/3 on 4h (2.27 / 1.53 / 5.36, 52.3%), q 0.005 / 0.004. It reads
the turn out of an extreme rather than the extreme itself, which the pool's
level-based RSI votes (`connors_rsi`, `stoch_rsi_14_extreme`) do not.

`kaufman_er_20` is rejected: negative on train and validation on both boards,
−4.36 out of sample on 4h, 0/3 horizons. Following the efficient path does not
work on this tape; the trend-following votes in the pool have all failed the same
way. Neither keeper pays after cost: both have net around −0.69% to −0.87% a
trade and p(return) near 1 — direction edges again, not payers.

## The scanner tables, rebuilt again

| TF | Votes | Engine train / val / OOS | Hit (base) | Net / trade |
| --- | ---: | --- | --- | ---: |
| 1h | 28 | **3.42 / 2.11 / 2.13** (was 3.40 / 2.06 / 2.09) | 53.9% (50.0%) | −0.665% |
| 4h | 24 | **3.03 / 1.79 / 4.19** (was 2.88 / 1.66 / 3.93) | 53.2% (50.0%) | −0.798% |

p 0.001 and horizons +++ on both boards; better on every edge than before, and
still not paying. The keeper set after ten batches: `rmi_14_4`, `half_life_bands`,
`mad_bands_20`, `vw_rsi_14`, `hilbert_resonance`, `vwap_band_revert_20`,
`vsa_climax`, `vw_median_osc_50`, `smi_14_3_3`, `liq_sweep_reject`,
`stoch_zscore_50`, `fisher_rsi_14`, `variance_ratio_20`, `seven_bar_low`,
`turtle_soup_20` and `rsi_hook_14`, plus `eqh_eql_break` as the one payer with a
margin. A measured probability is not a certainty, and not financial advice.
