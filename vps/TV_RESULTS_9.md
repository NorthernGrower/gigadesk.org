# TradingView batch 9 — the categories beside the board

The technical-analysis board ends at page 13, so this batch reads the categories
beside it on TradingView's scripts board (2026-12-20): mean reversion, trend
analysis, support/resistance, oscillators, moving averages, volume, volatility
and cycles. Of roughly 160 scripts on their first pages, eight proposed a
mechanism the pool did not have and computable from one coin's OHLCV:

- **half_life_bands** (AIQ Genesis Half-Life Bollinger Bands, mean reversion) —
  bands whose mean and deviation both forget at a half-life instead of dropping
  the 21st bar whole: `alpha = 1 - 0.5^(1/20)` on both moments. A close two of
  those deviations from the mean is faded.
- **mad_bands_20** (Median Absolute Deviation Bands, trend analysis) — median and
  median-absolute-deviation bands, scaled by 1.4826 so the width reads like a
  standard deviation, and faded at 2.5. One wild bar cannot inflate it the way it
  inflates a mean and a variance.
- **ma_gap_mix** (MA Gap Mix, oscillators / moving averages) — the four classic
  crosses (9/21, 21/50, 50/100, 100/200) as one number: the average percent gap
  between each fast average and its slow partner.
- **whipsaw_regime** (200-Day Whipsaw Counter, moving averages) — how often the
  close has crossed its own 50-bar average in the last 20 bars; the trend is
  followed only while that count is 4 or less.
- **cup_handle** (cup and handle, support/resistance) — two swing highs at about
  the same height, a rounded dip between them at least two ATR deep, and a handle
  since the right rim that holds above the cup's midpoint; the first close
  through the rim votes long. The mirror is a rounded top.
- **auto_trendline_break** (Auto Trendline Breakout, support/resistance) — the
  line through the last two swing lows, or the last two descending highs,
  projected forward; a close through it votes with the break.
- **seven_bar_low** (Dip Ladder / Seven Low, mean reversion) — a fresh seven-bar
  extreme taken with the prevailing side of the 50-bar average: a seven-bar low
  above it is the dip a pullback buyer waits for, a seven-bar high below it the
  rally a seller fades.
- **conditional_persistence_200** (probability cone / persistence, mean
  reversion) — for a five-bar move of this size, how often this coin's own last
  200 bars continued it; above 58% the move is followed, below 42% faded.

Skipped as already in the pool or already priced: CLV force (`cmf_20`), Kairi
deviation and the z-score oscillators (`stoch_zscore_50`, `price_vs_sma200`),
EMA slope and ribbon variants (`ema_stack_9_21_50`), VWAP bands and profiles
(`vwap_band_revert_20`, `vw_median_osc_50`, `vp_value_accept_100`), liquidation
heatmaps and stop pools (`liq_sweep_reject`, `liq_z_reversal`), Kumo and Ichimoku
stats, supply/demand zones, Ricochet zones and order blocks
(`ob_zscore_retest`), equal highs/lows, prior week/month levels (the day version
was priced and rejected), and the whole Cycles category (halving, lunar, Gann,
ICT sessions — none computable from one coin's OHLCV, or already covered by
`session_asia_break`).

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 120 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **half_life_bands** | 4h | yes | **3.40** | **3.01** | **2.14** | 0.001 | 0.005 | 54.0% (50.2%) | −0.964 | no |
| | 1h | yes | **2.75** | **2.07** | **4.39** | 0.001 | 0.004 | 54.6% (50.1%) | −0.641 | no |
| **mad_bands_20** | 4h | yes | **2.19** | **2.63** | **4.15** | 0.001 | 0.005 | 52.3% (49.9%) | −0.878 | no |
| | 1h | yes | **2.74** | **2.56** | **3.29** | 0.001 | 0.004 | 53.5% (49.9%) | −0.660 | no |
| **seven_bar_low** | 4h | yes | 2.70 | 0.58 | −0.17 | 0.001 | 0.005 | 52.0% (50.1%) | −0.501 | no |
| | 1h | yes | 1.41 | 1.02 | −0.50 | 0.001 | 0.004 | 52.1% (50.1%) | −0.630 | no |
| conditional_persistence_200 | 4h | no | −0.01 | 0.06 | 0.26 | 0.957 | 1.000 | 50.4% (50.0%) | −0.666 | no |
| | 1h | no | −0.05 | 0.10 | −0.61 | 0.868 | 1.000 | 50.3% (50.0%) | −0.677 | no |
| ma_gap_mix | 4h | no | 0.31 | −0.66 | −0.13 | 0.981 | 1.000 | 49.9% (50.1%) | −0.578 | no |
| | 1h | no | −0.39 | −0.59 | −0.76 | 1.000 | 1.000 | 49.8% (50.1%) | −0.655 | no |
| auto_trendline_break | 4h | no | −0.86 | 0.04 | −0.18 | 1.000 | 1.000 | 49.5% (50.0%) | −0.628 | no |
| | 1h | no | −1.48 | −1.09 | −0.80 | 1.000 | 1.000 | 48.2% (50.0%) | −0.704 | no |
| whipsaw_regime | 4h | no | −0.65 | −0.98 | −1.65 | 1.000 | 1.000 | 49.2% (50.0%) | −0.583 | no |
| | 1h | no | −1.87 | −1.22 | −1.54 | 1.000 | 1.000 | 48.3% (50.0%) | −0.673 | no |
| cup_handle | 4h | no | −1.97 | −1.75 | −4.01 | 1.000 | 1.000 | 48.2% (50.1%) | −0.594 | no |
| | 1h | no | −3.20 | −2.30 | −1.86 | 1.000 | 1.000 | 46.7% (50.0%) | −0.710 | no |

## The boards after batch 9 (120 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 26 | 26 | 2 (`eqh_eql_break` +0.250%, `three_white_soldiers` +0.013%) |
| 1h | 29 | 28 | 0 |

## What was kept

**`half_life_bands`** and **`mad_bands_20`** are the strongest pair since
`rmi_14_4`, and they are the same idea read two ways: how far is price from where
it has been, measured in a spread that the tape itself sets rather than a fixed
window. Both hold 3/3 horizons on both boards, both clear p 0.001 and q ≤ 0.005,
and both are positive on train, validation and the untouched quarter — the
half-life bands at 54.0% and 54.6% hit rates, the highest in the pool beside
`rmi_14_4`.

**`seven_bar_low`** is kept but is the weakest of the three: it clears the rule on
both boards, yet its out-of-sample edge is negative on both (−0.17 on 4h, −0.50 on
1h) and its 4h validation edge is 0.58. It is in the tables because the rule the
tables have always used — kept and significant — puts it there, and because
`three_white_soldiers` and `matching_high` already sit in them with negative
out-of-sample reads. Its weight is 4.2 and 2.6, small enough not to carry a read.

The other four are red on train and validation on both boards. `cup_handle` is
the clearest rejection of the batch at 46.7-48.2% hit rates; `ma_gap_mix`,
`auto_trendline_break` and `whipsaw_regime` all have significantly positive gross
returns before cost (p(return) 0.001) and all lose net — the same pattern now seen
in eleven separate ideas.

## The scanner tables, rebuilt again

| TF | Votes | Engine train / val / OOS | Hit (base) | Net / trade |
| --- | ---: | --- | --- | ---: |
| 1h | 26 | **3.40 / 2.05 / 2.09** (was 3.30 / 1.94 / 1.98) | 53.9% (50.0%) | −0.665% |
| 4h | 22 | **2.88 / 1.66 / 3.94** (was 2.70 / 1.32 / 3.67) | 53.1% (50.0%) | −0.785% |

p 0.001, and now 3/3 horizons on **both** boards (4h was 2/3 before). Better on
every edge on both boards than the previous tables, and still not paying.

The keeper set after nine batches: `rmi_14_4`, `half_life_bands`, `mad_bands_20`,
`vw_rsi_14`, `hilbert_resonance`, `vwap_band_revert_20`, `vsa_climax`,
`vw_median_osc_50`, `smi_14_3_3`, `liq_sweep_reject`, `stoch_zscore_50`,
`fisher_rsi_14`, `variance_ratio_20`, `seven_bar_low`, plus `eqh_eql_break` as the
one payer with a margin. A measured probability is not a certainty, and not
financial advice.
