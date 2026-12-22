# TradingView batch 14 — mean reversion, page 5

Source read: tradingview.com/scripts/meanreversion/page-5/ (2026-12-22). Of the 24
scripts on the page, three proposed a mechanism the pool did not have and
computable from one coin's OHLCV:

- **fracdiff_momentum** (Fractional-Diff Momentum Oscillator, Market_Logic_India) —
  log price differenced by the fixed-width fractional weights
  `w(k) = −w(k−1)(d−k+1)/k` (d 0.4, truncated under 1e-4, up to 100 terms), then
  z-scored over 200 bars. Above zero is net up-momentum; the vote is the side of
  zero.
- **aedo_revert** (Adaptive Equilibrium Deviation Oscillator, Market_Logic_India) —
  price's distance from an EMA(50) equilibrium in units of its own deviation; the
  signal is the oscillator turning back inside a band that scales with ATR against
  its average, taken only when ADX says the market is ranging.
- **sr_retest_break** (Support and Resistance Retest Breakout Signals, AlgoAlpha) —
  two swing highs (lows) inside a volatility tolerance (one standard deviation of
  the close over 50 bars) make a resistance (support) zone; a close beyond the
  zone, then a return that touches it, then a close back beyond it is the retest
  signal, in the direction of the break.

Skipped: the multi-timeframe and regime-calibrated composites (`Multi-Timeframe
Momentum Divergence`, `Regression-Slope Divergence`, `Trend Persistence
Oscillator` (Hurst), `Multi-Factor Divergence Matrix`, `Adaptive Ichimoku`,
`Adaptive Stochastic`, `Adaptive Bollinger Bands`, `Regression Trend Reversal`,
`Value-Distribution Oscillator` — a regime or location, not a vote); the anchored
profile and VWAP tools; the Rolling VWAP suite (overlaps `vwap_*`); `Median Point
of Control`; `Reversion Setup` (BB + RSI, overlaps `rsi_bb_revert`); `Sentiment
Divergence` (two assets); `Guppy MMA` (overlaps `ema_stack` and the CVD votes);
`Bollinger Band [scoopup]` (no signal); and `Confluence Matrix` (multi-timeframe).

Same harness: 50 coins (the full wide tape), 4h and 1h, 1000 block permutations,
seed 20261218, 68 bps round trip, FDR 0.1, 170 candidates a board.

## The hit-rate ruler — none is kept

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **fracdiff_momentum** | 4h | no | −1.05 | −1.14 | −1.87 | 1.000 | 1.000 | 48.7% (50.0%) | −0.615 | no |
| | 1h | no | −2.04 | −1.39 | −1.57 | 1.000 | 1.000 | 47.9% (50.0%) | −0.683 | no |
| **aedo_revert** | 4h | no | −2.58 | −3.16 | +1.27 | 0.971 | 1.000 | 47.4% (50.1%) | −1.317 | no |
| | 1h | no | −2.88 | −0.68 | +0.98 | 1.000 | 1.000 | 48.3% (50.1%) | −0.830 | no |
| **sr_retest_break** | 4h | no | −0.29 | −0.23 | −0.34 | 1.000 | 1.000 | 49.4% (50.0%) | −0.660 | no |
| | 1h | no | −1.30 | −1.08 | −0.92 | 1.000 | 1.000 | 48.4% (50.0%) | −0.704 | no |

All three lose on train, validation and the untouched quarter on both boards. The
boards after the run: 4h 39 kept, 39 pass FDR, 2 pay (`three_white_soldiers`
+0.003%, `eqh_eql_break` +0.273%); 1h 44 kept, 44 pass FDR, 0 pay.

## The cross-sectional ruler — one enters

On the same tape, at the same moments, at the 6-bar hold:

| Vote | TF | Spread fit | Spread hold | q (fit) | moments |
| --- | --- | ---: | ---: | ---: | ---: |
| **fracdiff_momentum** | 4h | +25.2 | +51.0 | 0.076 | 382/154 |
| | 1h | +4.5 | +6.9 | 0.244 | 1319/466 |
| sr_retest_break | 4h | +1.8 | +6.9 | 1.000 | 382/154 |
| | 1h | −3.3 | −10.7 | 1.000 | 1319/466 |
| aedo_revert | 4h | — | — | 1.000 | 0/0 |
| | 1h | — | — | 1.000 | 0/0 |

**`fracdiff_momentum` is the one keeper**: positive fitted and holdout, q 0.076 on
4h, so it enters the 4h table. Its 1h seat misses the screen (q 0.244).

**`sr_retest_break` is priced and flat-to-positive on 4h** (+1.8 / +6.9) but far
from the FDR; on 1h it is negative on both halves.

**`aedo_revert` cannot be priced on this ruler at all**: the ADX-ranging gate
makes it fire on too few coins at one moment for a long-short spread to form
(0/0 moments, the same wall the pin bars hit). It stays in the pool, unwired.

## The tables rebuilt

| TF | Votes | Was | Change |
| --- | ---: | ---: | --- |
| 4h | 42 | 41 | `fracdiff_momentum` 1.8 enters; everything re-weighted |
| 1h | 41 | 40 | `coppock_curve` 1.4 re-enters; everything re-weighted |

`measured_selftest`, `tv_selftest` and `rules_selftest` pass with the new tables.
The ranking IC has not been re-measured on the new table yet.

A measured probability is not a certainty, and not financial advice.
