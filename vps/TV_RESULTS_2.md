# TradingView page 2 — three more votes on the wide tape

Source read: tradingview.com/scripts/technicalanalysis/page-2/ (2026-12-19). Three
scripts proposed a read not already in the 80-vote pool and computable from OHLCV:

- **liq_sweep_reject** (Smart Money Liquidation Exploits / Liquidity Sweep Hunter) —
  a wick through a confirmed swing high with the close back under it votes short
  (long on a swept low). One level per sweep, spent when swept.
- **vwap_band_revert_20** (VWAP Reversal Probability Signals) — a close outside
  two volume-weighted deviations of the 20-bar VWAP fades back to the VWAP.
- **sa_supertrend_10** (Self-Adaptive Trend Signals) — the SuperTrend with its
  multiplier learned: the mean excursion off the 20-EMA, in ATR units, over 50 bars,
  clamped 1–6, instead of a fixed 3.

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 84 candidates per board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Net %/trade | p(return) | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| **vwap_band_revert_20** | 1h | yes | **4.37** | **2.88** | **2.73** | 0.001 | 0.005 | −0.632 | 0.001 | no |
| | 4h | no | 1.38 | −0.22 | 2.81 | 0.001 | 0.006 | −0.920 | 1.000 | no |
| **liq_sweep_reject** | 1h | yes | 1.52 | 0.66 | 0.50 | 0.001 | 0.005 | −0.681 | 0.613 | no |
| | 4h | yes | 1.28 | 0.58 | 0.86 | 0.001 | 0.006 | −0.778 | 1.000 | no |
| sa_supertrend_10 | 1h | no | −1.66 | −0.99 | −1.23 | 1.000 | 1.000 | −0.672 | 0.001 | no |
| | 4h | no | −0.82 | −0.69 | −2.28 | 1.000 | 1.000 | −0.612 | 0.001 | no |

## The boards after batch 2 (84 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 16 | 16 | 2 (`three_white_soldiers` +0.021%, `eqh_eql_break` +0.298%) |
| 1h | 16 | 16 | 0 |

The composed engine is unchanged — its votes were not touched: −0.764% (4h), −0.658%
(1h), p 0.001, q 0.006 / 0.005, pays false. `significance.json` is the raw run.

## What was kept

- **`vwap_band_revert_20` is the strongest hit-rate keeper this chat has found on
  1h**: 4.37 train / 2.88 validation / 2.73 out of sample, uniform, p 0.001, q 0.005 —
  a fade at ±2σ of the volume-weighted VWAP. It fails the return ruler anyway:
  gross +0.05% against a 0.68% round trip (net −0.632%, p(return) 0.001).
- **`liq_sweep_reject` is significant on hit rate on both boards** (p 0.001, q
  0.005 / 0.006) — train 1.52 / 1.28, validation 0.66 / 0.58 — and fails the return
  (−0.681% / −0.778%).
- `sa_supertrend_10` fails on both boards (negative on train, validation and out of
  sample); dropped.

Both keepers are in the pool as votes. Nothing from the batch pays after 68 bps, so
nothing goes into the scanner; the earlier holdout (`SIGNIFICANCE_HOLDOUT_WIDE.md`)
already showed the batch-1 payer was fitted.

A measured probability is not a certainty, and not financial advice.
