# TradingView page 3 — four more votes on the wide tape

Source read: tradingview.com/scripts/technicalanalysis/page-3/ (2026-12-19). Four
scripts proposed a read not already in the 84-vote pool and computable from OHLCV:

- **nw_regression_slope_50** (Nadaraya-Watson Regression Liquidity Sweeps) — the
  slope of a Gaussian-kernel regression of the closes (50 bars, bandwidth 25): the
  vote follows the slope.
- **vw_median_osc_50** (Volume Weighted Median Oscillator) — the close's distance
  from the volume-weighted median of the typical price over 50 bars, in ATR units:
  ±1 ATR away is faded back.
- **hma_trend_50** (White Core Trend) — the Hull average: WMA(50) and its 25-bar
  half, doubled and differenced, then WMA(7); the vote is the close's side of it.
- **wedge_break** (Wedge Reversal Detector / Flag Breakout Forecasts) — a wedge
  from three descending (or ascending) highs and lows whose range narrows; a close
  through its floor (rising wedge) votes short, through its ceiling long.

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 88 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Net %/trade | p(return) | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| **vw_median_osc_50** | 1h | yes | **2.67** | **1.70** | **1.72** | 0.001 | 0.005 | −0.678 | 0.500 | no |
| | 4h | yes | 1.16 | 0.93 | **2.41** | 0.001 | 0.005 | −0.797 | 1.000 | no |
| wedge_break | 1h | no | −3.73 | −3.09 | −0.05 | 1.000 | 1.000 | −0.818 | 1.000 | no |
| | 4h | no | −2.16 | 2.38 | −0.11 | 0.711 | 1.000 | −0.673 | 0.453 | no |
| nw_regression_slope_50 | 1h | no | −1.67 | −1.17 | −1.48 | 1.000 | 1.000 | −0.669 | 0.001 | no |
| | 4h | no | −0.60 | −1.01 | −1.63 | 1.000 | 1.000 | −0.585 | 0.001 | no |
| hma_trend_50 | 1h | no | −0.92 | −0.63 | −0.90 | 1.000 | 1.000 | −0.670 | 0.001 | no |
| | 4h | no | −1.02 | −0.23 | −1.95 | 1.000 | 1.000 | −0.635 | 0.001 | no |

## The boards after page 3 (88 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 17 | 17 | 2 (`three_white_soldiers` +0.013%, `eqh_eql_break` +0.265%) |
| 1h | 17 | 17 | 0 |

The composed engine is unchanged: −0.765% (4h), −0.658% (1h), p 0.001, q 0.005,
pays false.

## What was kept

**`vw_median_osc_50`** — the one keeper of the batch, and the strongest pair of
hit-rate edges yet: 1h 2.67 / 1.70 / 1.72 and 4h 1.16 / 0.93 / 2.41, uniform, p
0.001, q 0.005 on both boards, with both out-of-sample edges positive. It fails
the return ruler anyway (gross +0.02% on 1h against 0.68% cost: net −0.678%).
`wedge_break`, `nw_regression_slope_50` and `hma_trend_50` are negative on train
on both boards and are dropped.

The three hit-rate keepers of page 2 and 3 — `vwap_band_revert_20` (1h 4.37 / 2.88
/ 2.73), `vw_median_osc_50` (both), `liq_sweep_reject` (both) — together with
SMI (both) are the modest-gain set the wide tape has found so far: direction
edges, all sub-cost on the bare hold. A measured probability is not a certainty,
and not financial advice.
