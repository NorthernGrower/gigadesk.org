# TradingView batch 15 — mean reversion, page 6

Source read: tradingview.com/scripts/meanreversion/page-6/ (2026-12-22). Of the 24
scripts on the page, three proposed a mechanism the pool did not have and
computable from one coin's OHLCV:

- **knn_reversion** (KNN Machine Learning Mean Reversion Probability, Dots3Red) —
  a KNN (K 10, lookback 300, Euclidean) over five z-scored features (MA distance,
  Bollinger band position, RSI deviation, body compression, volume fade) predicts
  whether an extension past 1.5 ATR from the EMA(20) touches the basis within 10
  bars; past analogs are same-side labels only. The vote is the side of the
  reversion when the probability is at or above 0.65.
- **aft_cci** (Adaptive Fourier Transform CCI [QuantAlgo]) — the close is
  high-passed (48) and SuperSmoothed (10); a DFT over candidate periods 10..40
  (32 samples) picks the dominant cycle, an EMA smooths it (0.2), and the CCI is
  measured over that adaptive length (5..100); the vote is the side of zero.
- **kas_vwap_revert** (KAS VWAP Engine v4.2, Knecht_Alpha_Signals) — an
  auto-anchored VWAP (hlc3 × volume) that resets on a new high or low over the
  prior 50 bars; inner and outer ATR(14) bands against the ATR's 100-bar average;
  an outer-band touch arms the reversion, a close back inside the inner band
  fires it, with a 5-bar cooldown and the ATR z-score gate under −1. The vote is
  the side of the reversion.

Skipped: `Nadaraya-Watson Regression Liquidity Sweeps` (overlaps
`nw_regression_slope_50`); `Generalized Fisher Transform` (overlaps the Fisher
votes); `Anchored VWAP Bands Strategy` (anchored to a fixed event, left for
another batch); the regime and profile tools (`Probabilistic Regime Tensor`,
`Hurst Fractal Regime Atlas`, `Simple MA TPO`, `Cloud Institutional Bands`,
`Sigma Structure`); the z-score and MA-stack variants (`Z-Score Probability Pro
KAMA`, `Trend Master Bundle`, `Z-Score Mean Reversion Pro`, `M15 v2`,
`Deviation Lens`, `Luminous Mean Reversion Channels`, `Fibonacci MA Trend Gap
V1`); `Volume Weighted Median Oscillator` (the pool's `vw_median_osc_50`);
`Premium & Discount Zones` (higher-timeframe structure); `Aegis DTC` (ribbon and
zones); `Macro TWAP` (levels); `P3 Power` (a filter, not a vote).

Same harness: 50 coins (the full wide tape), 4h and 1h, 1000 block permutations,
seed 20261218, 68 bps round trip, FDR 0.1, 173 candidates a board.

## The hit-rate ruler — knn_reversion is the keeper

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **knn_reversion** | 4h | **yes** | **+3.02** | **+1.79** | **+2.43** | 0.001 | 0.006 | 53.4% (50.1%) | −0.778 | no |
| | 1h | **yes** | **+3.58** | **+2.46** | **+2.55** | 0.001 | 0.004 | 54.3% (50.1%) | −0.662 | no |
| aft_cci | 4h | no | −0.50 | −0.77 | −2.21 | 1.000 | 1.000 | 49.3% (50.0%) | −0.568 | no |
| | 1h | no | −1.82 | −1.03 | −1.17 | 1.000 | 1.000 | 48.3% (50.0%) | −0.670 | no |
| kas_vwap_revert | 4h | no | −0.48 | +0.06 | −0.42 | 0.723 | 1.000 | 49.0% (49.8%) | −0.699 | no |
| | 1h | no | −1.31 | −2.05 | −1.63 | 1.000 | 1.000 | 48.3% (49.9%) | −0.710 | no |

**`knn_reversion` is the first strong hit-rate keeper in a while**: positive on
train, validation and the untouched quarter on both boards, 53.4% / 54.3% hit
against a 50% base, q 0.006 / 0.004. It still does not pay after the 68 bps
round trip (net −0.78% / −0.66%). `aft_cci` and `kas_vwap_revert` fail the
ruler on both boards. Boards after the run: 4h 40 kept, 2 pay
(`three_white_soldiers`, `eqh_eql_break`); 1h 45 kept, 0 pay.

## The cross-sectional ruler — aft_cci enters, the keeper is inverted

On the same tape, at the same moments, at the 6-bar hold:

| Vote | TF | Spread fit | Spread hold | q (fit) | moments |
| --- | --- | ---: | ---: | ---: | ---: |
| **aft_cci** | 4h | +55.1 | +40.6 | 0.0001 | 382/154 |
| | 1h | +8.9 | +14.0 | 0.015 | 1319/466 |
| knn_reversion | 4h | −114.1 | −54.7 | 1.000 | 85/27 |
| | 1h | −18.0 | −21.8 | 1.000 | 282/106 |
| kas_vwap_revert | 4h | — | — | 1.000 | 1/0 |
| | 1h | — | — | 1.000 | 1/0 |

**`aft_cci` passes on both boards** (+55.1 / +40.6 bps on 4h, q 0.0001; +8.9 /
+14.0 on 1h, q 0.015) and enters both tables — the same split as before: it
loses the hit-rate ruler and wins the ranking one.

**`knn_reversion` is inverted on the ranking ruler**: the coin it votes against
beats the coin it votes for (−114.1 / −54.7 bps on 4h), so it stays out of the
tables even though it is the hit-rate keeper. Direction over time and ordering
across coins are different questions, and this vote answers only the first.

**`kas_vwap_revert` cannot be priced on the ranking ruler**: 1 fitted and 0
holdout moments, the same firing-rate wall the pin bars hit.

## The tables rebuilt

| TF | Votes | Was | Change |
| --- | ---: | ---: | --- |
| 4h | 43 | 42 | `aft_cci` 2.2 enters; everything re-weighted |
| 1h | 42 | 41 | `aft_cci` 1.8 enters; everything re-weighted |

`measured_selftest`, `tv_selftest` and `rules_selftest` pass with the new tables.
The ranking IC has not been re-measured on the new table yet.

A measured probability is not a certainty, and not financial advice.
