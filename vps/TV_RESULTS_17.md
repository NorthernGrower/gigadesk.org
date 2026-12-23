# TradingView batch 17 — mean reversion, page 7

Source read: tradingview.com/scripts/meanreversion/page-7/ (2026-12-22). Of the 24
scripts on the page, three proposed a mechanism the pool did not have and
computable from one coin's OHLCV:

- **ibs_revert** (IBS Internal Bar Strength, imhurtin) — IBS = (close − low) /
  (high − low); the bounce is the cross back above 0.3, the fade the cross back
  below 0.7.
- **dmmo_fade** (Dynamic Median Momentum Oscillator [AlgoAlpha]) — price's
  distance from the rolling median of HLC3 (20 bars), in units of the EMA(14) of
  the bar range and scaled to 100; the reversion marker is the oscillator
  coming back inside ±300.
- **vwapz_fade** (VWAP Z-Score & Exhaustion Matrix [AlgoPoint]) — the close's
  z-score against the rolling VWAP (20 bars) using the volume-weighted
  standard deviation; a fade short is z above 2.5 with the bar's volume under
  its 20-bar average and the bar's delta proxy negative (close in the lower
  part of the range); a fade long is the mirror.

Skipped: `Daily Deviation Range and Gap Stats` (a session-range statistics
panel), `Descriptive Statistics` and `Strategic MA Deviation Targets` (a
description, not a signal), `Anchored Regression Oracle`, `Cadence Veil`,
`Harmonic Resonance Field`, `Adaptive Bollinger Bands` (regimes and channels,
no vote), `Possible Reversal Zone Detector` (an EMA channel with an RSI and
volume filter — overlaps the band votes), `VWAP Mean Reversion Strategy` and
`RVWAP Mean Reversion Strategy` (overlap `vwap_band_revert_20`), `Volatility
Z-Score` (volatility context, not a direction), `Flag Breakout Forecasts`
(overlaps the wedge and trendline breaks), `A1 Value Turn` (52-week high,
sector and IV rank data), `Gold Oil Ratio` (two assets), `Gravity Reactor` (a
stack-distance regime), `DKJ H/L Levels`, `Nadaraya-Watson Dynamic
Envelopes`, `Statistical Reversion Engine`, `Crowd Trap Engine` (band and
exhaustion composites), `Risk Calculation Mean Reversion`, `VWAP First Return
Stats Table`.

Same harness: 50 coins (the full wide tape), 4h and 1h, 1000 block
permutations, seed 20261218, 68 bps round trip, FDR 0.1, 179 candidates a
board.

## The hit-rate ruler — vwapz_fade is kept, on a thin sample

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **vwapz_fade** | 4h | **yes** | +0.57 | +3.38 | −2.84 | 0.310 | 1.000 | 50.9% (49.6%) | −1.082 | no |
| | 1h | **yes** | +2.77 | +1.24 | +2.24 | 0.056 | 0.218 | 52.9% (49.9%) | −0.680 | no |
| dmmo_fade | 4h | no | −0.26 | +0.39 | +6.30 | 0.495 | 1.000 | 50.2% (50.1%) | −0.916 | no |
| | 1h | no | −1.33 | −0.51 | +0.91 | 1.000 | 1.000 | 49.3% (50.0%) | −0.800 | no |
| ibs_revert | 4h | no | −0.18 | −0.38 | +0.04 | 0.997 | 1.000 | 49.3% (50.0%) | −0.796 | no |
| | 1h | no | +0.01 | −0.11 | +0.05 | 0.484 | 1.000 | 49.9% (50.0%) | −0.686 | no |

`vwapz_fade` is kept on both boards, but on a thin sample — 191 fitted / 82
holdout signals on 4h, 594 / 342 on 1h — and its q is 1.000 / 0.218. Its 4h
out-of-sample is negative (−2.84) and its hit is only 50.9% against a 49.6%
base; the 1h board is the stronger read (52.9%, q 0.218, p 0.056). `dmmo_fade`
and `ibs_revert` fail the ruler. Boards after the run: 4h 41 kept, 40 pass FDR,
1 pay (`eqh_eql_break`, +0.297%); 1h 46 kept, 45 pass FDR, 0 pay.

## The cross-sectional ruler — two cannot be priced, one fails

| Vote | TF | Spread fit | Spread hold | q (fit) | moments |
| --- | --- | ---: | ---: | ---: | ---: |
| ibs_revert | 4h | +15.5 | −48.6 | 0.541 | 380/154 |
| | 1h | −3.6 | +3.3 | 1.000 | 1314/464 |
| dmmo_fade | 4h | — | — | 1.000 | 0/0 |
| | 1h | — | — | 1.000 | 0/0 |
| vwapz_fade | 4h | — | — | 1.000 | 0/0 |
| | 1h | — | — | 1.000 | 0/0 |

`dmmo_fade` and `vwapz_fade` form no moments at all (0/0, the firing-rate wall
the pin bars hit) — their signals fire on too few coins at one moment for a
long-short spread to be measured. `ibs_revert` is priced and fails: +15.5 on
the fitted part but −48.6 on the holdout on 4h, and negative on the fitted
part on 1h.

## The tables rebuilt

Nothing enters from this batch. Three votes drop out of 1h by a hair:

| TF | Votes | Was | Change |
| --- | ---: | ---: | --- |
| 4h | 46 | 46 | membership unchanged; everything re-weighted |
| 1h | 40 | 43 | `coppock_curve`, `iakf_trend`, `tvp_trend` drop out at q 0.1026 (just over the 0.1 line; they were 0.0924 on the previous tape); everything re-weighted |

`measured_selftest`, `tv_selftest` and `rules_selftest` pass with the new tables.
The ranking IC has not been re-measured on the new table yet.

A measured probability is not a certainty, and not financial advice.
