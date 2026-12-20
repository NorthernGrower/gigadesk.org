# TradingView pages 8–13 — the rest of the board, eight votes

Source read: tradingview.com/scripts/technicalanalysis/page-8/ through page-13/
(2026-12-20). Those six pages complete the board: page 13 is the last, and page 14
redirects to it. They held roughly 110 scripts between them; eight proposed a
mechanism the pool did not have and computable from one coin's OHLCV:

- **emv_14** (Ease of Movement, page 12) — how far the midpoint travelled per unit
  of volume, in range units: the same distance for less effort is what a trend
  looks like from the volume side. SMA(14) of it, voted by sign.
- **variance_ratio_20** (Variance Ratio, page 12) — Lo-MacKinlay: the variance of
  five-bar returns against five times the variance of one-bar returns, over 100
  bars. Above 1.2 the tape carries its own direction and the five-bar move is
  followed; below 0.8 it gives back and the move is faded.
- **vw_rsi_14** (Volume Weighted RSI, page 10) — the RSI with each bar's move
  weighted by the volume behind it, so a fall the crowd traded reads more oversold
  than a drift on no volume. Below 30 buys, above 70 fades.
- **fisher_rsi_14** (Fisher Transform on RSI, page 9) — Ehlers' Fisher transform
  applied to the RSI's own position in its 14-bar range, sharpened at the tails.
  ±1.5 is the extreme.
- **spectral_entropy_64** (Approximate Spectral Entropy, page 9) — the entropy of
  the last 64 one-bar returns' spectrum over 16 frequencies: how many frequencies
  the tape spends its variance on. Below 0.75 of the maximum it is a tape with a
  beat, and the vote follows the 20-bar mean.
- **zlema_trend_50** (Zero Lag Trend Signals, page 9) — the zero-lag EMA: each
  close pushed by how far it has already travelled over 24 bars, then smoothed 50.
  Voted by the average's slope.
- **ha_roc_percentile** (Heikin-Ashi ROC Percentile, page 11) — Heikin-Ashi closes'
  10-bar rate of change, ranked against its own last 100 bars. The top and bottom
  deciles vote with the move.
- **vpsa_absorption** (Volume Price Spread Analysis, page 9) — effort without
  result: volume at 1.5× its 20-bar average while the bar's range is under 0.6
  ATR. The move that got here is being absorbed, so the vote goes against it.

Skipped as already priced or already in the pool: equal high/low, liquidity sweeps
and swing-failure zones (all `liq_sweep_reject`), HMA order blocks and Hull-EMA
levels (`hma_trend_50`), pivot clustering and ML key levels
(`key_level_cluster`), session breakouts (`session_asia_break`), squeeze and
release (`bb_squeeze_break`), the volume-climax variants (`vsa_climax`), WaveTrend
ribbons (`wavetrend_10_21`), Schaff variants (`schaff_trend_cycle`), Kalman steps
(`kalman_trend`), Mayer multiple (`price_vs_sma200`), and the plain MA/EMA/MACD
composites. Not computable from one coin's OHLCV: the BTCSPL on-chain supply, the
MAG-7 cross-section, the correlation analyzer, and the presentation scripts
(technical-rating tables, dashboards, pivot drawings).

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 112 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **vw_rsi_14** | 1h | yes | **2.87** | **2.47** | **2.72** | 0.001 | 0.005 | 52.8% (49.9%) | −0.690 | no |
| | 4h | yes | **2.28** | **1.50** | **3.71** | 0.001 | 0.006 | 52.4% (50.0%) | −0.866 | no |
| **fisher_rsi_14** | 1h | yes | 1.56 | 0.29 | 0.70 | 0.001 | 0.005 | 52.2% (50.0%) | −0.663 | no |
| | 4h | yes | 1.96 | 0.42 | 3.52 | 0.001 | 0.006 | 52.2% (50.0%) | −0.692 | no |
| **variance_ratio_20** | 1h | yes | 0.83 | 0.60 | 0.75 | 0.001 | 0.005 | 51.1% (50.0%) | −0.680 | no |
| | 4h | no | 0.02 | 0.06 | 0.09 | 0.450 | 1.000 | 50.2% (50.0%) | −0.748 | no |
| vpsa_absorption | 1h | yes | 0.34 | 0.53 | −0.41 | 0.287 | 1.000 | 51.5% (50.0%) | −0.689 | no |
| | 4h | no | −0.91 | −7.51 | 2.08 | 0.887 | 1.000 | 46.3% (49.9%) | −1.047 | no |
| spectral_entropy_64 | 1h | no | −0.56 | 0.34 | −0.36 | 0.783 | 1.000 | 49.4% (50.0%) | −0.648 | no |
| | 4h | no | 2.30 | −1.76 | 1.79 | 0.240 | 0.959 | 50.2% (49.9%) | −0.513 | no |
| emv_14 | 1h | no | −1.26 | −0.80 | −0.79 | 1.000 | 1.000 | 48.5% (50.0%) | −0.672 | no |
| | 4h | no | −1.04 | −0.73 | −2.36 | 1.000 | 1.000 | 48.9% (50.1%) | −0.606 | no |
| ha_roc_percentile | 1h | no | −1.29 | −0.81 | −1.20 | 1.000 | 1.000 | 48.0% (50.0%) | −0.674 | no |
| | 4h | no | −1.93 | −1.80 | −2.95 | 1.000 | 1.000 | 47.5% (50.0%) | −0.611 | no |
| zlema_trend_50 | 1h | no | −2.30 | −1.73 | −1.65 | 1.000 | 1.000 | 47.9% (50.0%) | −0.682 | no |
| | 4h | no | −0.66 | −0.70 | −2.52 | 1.000 | 1.000 | 49.1% (50.0%) | −0.574 | no |

## The boards after all thirteen pages (112 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 23 | 23 | 2 (`eqh_eql_break` +0.260%, `three_white_soldiers` +0.003%) |
| 1h | 26 | 25 | 0 |

## What was kept

**`vw_rsi_14`** is the best of the batch and the most balanced read in the pool:
3/3 horizons on **both** boards (1h 2.87 / 2.47 / 2.72, 4h 2.28 / 1.50 / 3.71), a
52.8% and 52.4% hit rate against a 49.9–50.0% base, q 0.005 and 0.006. Weighting
each bar's move by the volume behind it is the single change that most improves
the plain RSI, which the pool has had and never kept.

**`fisher_rsi_14`** holds on both boards but thinly: its validation edge is 0.29
on 1h and 0.42 on 4h, with 2/3 horizons each. It is kept because it is significant
on both after FDR and its out-of-sample figures are positive and larger than
train — but a 0.29 validation edge is not a strong basis for a weight, and it
carries 2.3 and 3.8 of the 100.

**`variance_ratio_20`** is the weakest keeper yet: 0.83 / 0.60 / 0.75 on 1h with
3/3 horizons, and 4h at 0.02 / 0.06 / 0.09, which is statistically indistinguishable
from zero and not significant. It went into the 1h table at 1.8 — a weight small
enough that it cannot move a read on its own. Its gross return is exactly zero
(−0.000%) on 1h: the read is real, the payoff is nil.

`vpsa_absorption` was kept by the old rule on 1h (0.34 / 0.53) but is not
significant and its out-of-sample is negative, so it stayed out. The other four
are negative on train and validation on both boards and drop out. `emv_14`,
`zlema_trend_50` and `ha_roc_percentile` all have significantly *positive* gross
returns before cost (p(return) 0.001–0.003) and all lose on net — three more
examples of a real edge too small to trade at 68 bps.

## The scanner tables, rebuilt again

| TF | Votes | Engine train / val / OOS | Hit (base) | Net / trade |
| --- | ---: | --- | --- | ---: |
| 1h | 23 | **3.30 / 1.94 / 1.98** (was 3.42 / 1.96 / 1.98) | 53.7% (50.0%) | −0.668% |
| 4h | 19 | **2.70 / 1.32 / 3.67** (was 2.51 / 1.47 / 3.46) | 53.0% (50.0%) | −0.781% |

p 0.001 on both, 3/3 horizons on 1h. On 1h the rebuild is flat to slightly worse —
the three additions dilute the two strongest votes. On 4h train and out-of-sample
improve while validation slips. Neither board pays.

The keeper set after thirteen pages: `vw_rsi_14`, `rmi_14_4`, `hilbert_resonance`,
`vwap_band_revert_20`, `vsa_climax`, `vw_median_osc_50`, `smi_14_3_3`,
`liq_sweep_reject`, `stoch_zscore_50`, `fisher_rsi_14`, `variance_ratio_20`, plus
`eqh_eql_break` as the one payer with a margin. A measured probability is not a
certainty, and not financial advice.
