# TradingView page 5 — four more votes on the wide tape

Source read: tradingview.com/scripts/technicalanalysis/page-5/ (2026-12-20). The
page held 24 scripts; four proposed a read not already in the 96-vote pool and
computable from one coin's OHLCV:

- **ifvg_flip** (Inversion Fair Value Gap Signals) — a three-bar fair-value gap
  of at least 0.5 ATR opens a zone; the first close inside it flips the zone's
  polarity (bullish gap becomes resistance, bearish gap support); the first
  close back out votes with the side it broke toward.
- **liq_z_reversal** (Liquidation Reversal Signals) — an up-volume (or
  down-volume) bar that is a 3σ outlier against the prior 50 bars is a forced
  liquidation print; a SuperTrend(10, 3) flip within 20 bars of that print
  votes with the flip.
- **simple_line_flip** (Simple Line) — a brick filter: the trend flips when the
  close moves 2 ATR off the run's extreme; it votes its state on every bar.
- **ob_zscore_retest** (Orderblock Footprints / High Probability Order Blocks)
  — two same-side bodies whose sum is a z-score outlier (≥ 2.5) against the
  prior 50 bars' |body| mark the last opposite candle (up to 3 back) as the
  order block; a later bar that wicks into the block and closes back out of it
  votes with the block and spends it.

The rest of the page was skipped as duplicates of votes already in the pool
(Supertrend variants, EMA stack, session break, support/resistance touches,
stochastic suites) or as not computable from one coin's OHLCV (Crypto Breadth
Engine needs 40 coins' cross-section, EMA Heatmap needs a higher timeframe).

Same harness: 50 coins, 2018-12 → 2026-12 (caches topped up to 2026-12-20
01:00 UTC on this run), 1000 block permutations, seed 20261218, 68 bps round
trip, FDR 0.1, 4h and 1h, 96 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Net %/trade | p(return) | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| ob_zscore_retest | 1h | yes | 0.48 | 0.07 | −0.73 | 0.017 | 0.086 | −0.669 | 0.162 | no |
| | 4h | no | 0.21 | −0.12 | −0.42 | 0.472 | 1.000 | −0.657 | 0.393 | no |
| liq_z_reversal | 1h | no | −4.42 | −3.73 | −1.87 | 1.000 | 1.000 | −0.803 | 1.000 | no |
| | 4h | no | −2.12 | 0.44 | −2.44 | 0.963 | 1.000 | −0.674 | 0.469 | no |
| ifvg_flip | 1h | no | −2.16 | −1.86 | −1.34 | 1.000 | 1.000 | −0.711 | 0.997 | no |
| | 4h | no | −0.63 | −1.85 | −1.90 | 0.998 | 1.000 | −0.685 | 0.572 | no |
| simple_line_flip | 1h | no | −1.41 | −0.47 | −0.84 | 1.000 | 1.000 | −0.682 | 0.878 | no |
| | 4h | no | −1.20 | −0.17 | −2.17 | 1.000 | 1.000 | −0.639 | 0.001 | no |

## The boards after page 5 (96 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 18 | 18 | 1 (`eqh_eql_break` +0.258%) |
| 1h | 19 | 19 | 0 |

`three_white_soldiers` no longer clears the return ruler on 4h after the top-up
(net −0.002%, gross +0.678% — it was +0.013%); `eqh_eql_break` still pays
(+0.258%, q 0.002) and is the only payer left on either board.

The composed engine: 4h 1.63 / 0.24 / 2.54, −0.759% a trade; 1h 2.75 / 1.54 /
1.73, −0.658% a trade; p 0.001, q 0.006 / 0.005, pays false on both.

## What was kept

Nothing joined the keeper set. `ob_zscore_retest` is the only one that even
survives the old train+validation rule, and on 1h only: validation is +0.07 —
noise — and the untouched quarter is −0.73, with 1 of 3 horizons positive. On
4h it is negative on validation and out of sample. `liq_z_reversal`,
`ifvg_flip` and `simple_line_flip` are red on train and validation on both
boards; `simple_line_flip`'s 4h returns are significant the wrong way
(p(return) 0.001, net −0.639%). All four are dropped from consideration, left
in the pool for the record.

The page-5 read is the same as pages 3 and 4: the wide tape has stop finding
payers in new price-action patterns. The keeper set stands at SMI (both),
`vwap_band_revert_20` (1h), `vw_median_osc_50` (both), `liq_sweep_reject`
(both) and `vsa_climax` (both) — direction edges, all sub-cost on the bare
hold. A measured probability is not a certainty, and not financial advice.
