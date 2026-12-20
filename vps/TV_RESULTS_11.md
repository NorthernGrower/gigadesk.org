# TradingView batch 11 — mean reversion, page 3 of the category

Source read: tradingview.com/scripts/meanreversion/page-3/ (2026-12-20). Of the
24 scripts on the page, three proposed a mechanism the pool did not have and
computable from one coin's OHLCV:

- **stopping_volume_retrace** (Stopping Volume EMA Retrace, BeatingSmartMoney) —
  the close is stretched two ATR or more from its 20-bar average, volume is at
  least 1.5x its 20-bar average, and the bar leaves a rejection wick of 40% of
  its range or more at the extreme: the vote fades it back.
- **ha_deviation** (Kyokutan-Ashi, ALT_analyst) — the distance the real close
  has travelled from its Heikin-Ashi smoothed path, in ATR units (the noise the
  smoothing hides): one ATR or more stretched is faded.
- **streak_extension** (Streak statistics, QuantitativeQ) — a run of three or
  more same-direction closes: how often this coin's own last 250 bars continued
  runs of that exact length, against its own base rate. Five points above base
  the vote follows the run, five below it fades it.

Skipped as already in the pool, or as regimes and statistics with no vote in
them: the regime classifiers (Market Regime Engine, McGinley Regime Ribbon, and
the Hurst Exponent Regime — Hurst was already priced and refused in
`HURST_REGIME_RESULTS.md`), the trend channels and anchored VWAPs (Zeiierman
Bands, Dynamic Grid, Trend Deviation Channel, Modern VWAP, VWAP Reversal
Probability, Volatility Corridor — the pool's `vwap_*`, `linreg_*` and band
votes cover them), the Fibonacci continuation and the A/R channel strategy
(`fib` reads and the engulfing/pin bars are in the pool), the liquidation sweep
(`liq_sweep_reject`), the reversal-pattern and kNN dip detectors, the Williams
%R ribbon (`williams_r_14`), the Regression Slope Oscillator (the pool's slope
votes) and the Reversal Probability Profile (a map, not a vote).

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 126 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **stopping_volume_retrace** | 4h | yes | **4.23** | **4.26** | **6.06** | 0.001 | 0.005 | 53.3% (50.0%) | −0.973 | no |
| | 1h | yes | **2.99** | **2.41** | **3.95** | 0.001 | 0.004 | 53.7% (50.0%) | −0.698 | no |
| **ha_deviation** | 4h | no | −0.23 | 4.23 | 5.42 | 0.055 | 0.216 | 52.0% (50.2%) | −1.008 | no |
| | 1h | yes | **2.85** | **2.66** | **4.90** | 0.001 | 0.004 | 54.1% (50.1%) | −0.665 | no |
| **streak_extension** | 4h | yes | 1.01 | 0.07 | 0.63 | 0.011 | 0.046 | 50.9% (50.1%) | −0.770 | no |
| | 1h | yes | 1.95 | 1.29 | 0.55 | 0.001 | 0.004 | 52.1% (50.0%) | −0.650 | no |

## The boards after batch 11 (126 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 30 | 30 | 2 (`eqh_eql_break` +0.268%, `three_white_soldiers` +0.006%) |
| 1h | 34 | 33 | 0 |

## What was kept

**`stopping_volume_retrace`** is the strongest read the wide tape has produced:
kept on both boards with 3/3 horizons on each and positive on train, validation
and the untouched quarter (4h **4.23 / 4.26 / 6.06** at 53.3% hit; 1h 2.99 / 2.41
/ 3.95 at 53.7%), p 0.001, q 0.005 / 0.004. It is the same combination the
Wyckoff volume-climax vote looks for, sharpened by the 20-bar average and the
rejection wick, and it is the first read since the bands to clear four points of
hit-rate edge on the validation quarter.

**`ha_deviation`** is kept on 1h only: 2.85 / 2.66 / 4.90 at 54.1% hit, 3/3
horizons, q 0.004. On 4h its train edge is flat (−0.23), so it fails the old
rule there even though validation and out of sample are strong.

**`streak_extension`** is kept on both boards, and it is thin: 1.01 / 0.07 / 0.63
on 4h (q 0.046, 2/3 horizons) and 1.95 / 1.29 / 0.55 on 1h (q 0.004, 3/3). It is
the first vote that reads the coin's own run-length history, so it is new
information rather than another band; it goes in at the weight its edge earned.

## The scanner tables, rebuilt again

| TF | Votes | Engine train / val / OOS | Hit (base) | Net / trade |
| --- | ---: | --- | --- | ---: |
| 1h | 31 | **3.57 / 2.27 / 2.25** (was 3.42 / 2.11 / 2.13) | 54.1% (50.0%) | −0.666% |
| 4h | 26 | **3.00 / 1.86 / 4.27** (was 3.03 / 1.79 / 4.19) | 53.2% (50.0%) | −0.798% |

p 0.001 and horizons +++ on both boards. The 1h table is better on every edge;
4h gives back 0.03 of train for 0.07 of validation and 0.08 out of sample.
Still not paying: net −0.666% (1h) and −0.798% (4h) after the 68 bps round trip.
The keeper set after eleven batches: `rmi_14_4`, `half_life_bands`, `mad_bands_20`,
`vw_rsi_14`, `hilbert_resonance`, `vwap_band_revert_20`, `vsa_climax`,
`vw_median_osc_50`, `smi_14_3_3`, `liq_sweep_reject`, `stoch_zscore_50`,
`fisher_rsi_14`, `variance_ratio_20`, `seven_bar_low`, `turtle_soup_20`,
`rsi_hook_14`, `stopping_volume_retrace`, `streak_extension` and (1h only)
`ha_deviation`, plus `eqh_eql_break` as the one payer with a margin. A measured
probability is not a certainty, and not financial advice.
