# TradingView batch 13 — the editors' picks page

Source read: tradingview.com/scripts/editors-picks/ (2026-12-22). Of the 24 scripts
on the page, three proposed a mechanism the pool did not have and computable from
one coin's OHLCV:

- **alma_ribbon_flip** (Trend Target Ribbon, BOSWaves) — an ALMA(34, 0.85, 6)
  baseline: the ALMA's change over 5 bars, divided by ATR, must point the way, and
  the close must be outside 0.65 standard deviations around the baseline at the
  same bar. A flip is a state, kept until the opposite flip, as the script's
  trend state is.
- **vacci_20** (RedK DualTF Volume-Accelerated CCI) — the CCI channel with each
  bar's typical price weighted by its volume, in the average and in the mean
  deviation around it (price-only where a bar has no volume). The vote is the
  side of zero the volume-weighted CCI is on.
- **iakf_trend** (Innovation Adaptive Kalman Filter Oscillator, jdehorty) — the
  pool's random-walk Kalman (Q 0.01, R 0.5) with measurement noise that rises by
  0.05× the squared error when a prediction error is past 2.05× its usual size
  (after taking out the average error); the line's colour holds until a 0.25 ATR
  pullback.

Skipped: wrappers, libraries and dashboards (`RedK i-Amp`, `PineTunnel`, `Market
Matrix`); cross-sectional or multi-asset tools (`Bullish Percent Index`,
`Relative Strength Screener`, `TASC 2026.10 ETF`, `Vol-Control Fund
Positioning`); tools with no signal (`Measured Move Projections`, `Confluence
Profile`, `Level Radar`, `Shock Butterfly`, `Volume Profile Anatomies`); the
trailing-stop exit (`RedK MMTStop`); and votes overlapping the pool
(`Round Number Levels` → `qrb_quarter` / `round_number_break`; the
`Volume Profile & Delta Heatmap` value-area breakout → `vp_value_accept_100`;
the Wyckoff spring → `liq_sweep_reject` / `turtle_soup_20` /
`sweep_level_quality`).

Same harness: 50 coins (the full wide tape — PEPE and HYPE were not in the 48
symbols the last two significance passes ran on), 4h and 1h, 1000 block
permutations, seed 20261218, 68 bps round trip, FDR 0.1, 167 candidates a board.

## The hit-rate ruler — none is kept

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **iakf_trend** | 4h | no | −0.73 | −0.90 | −2.30 | 1.000 | 1.000 | 49.1% (50.0%) | −0.584 | no |
| | 1h | no | −1.60 | −1.01 | −1.27 | 1.000 | 1.000 | 48.6% (50.0%) | −0.667 | no |
| **vacci_20** | 4h | no | −1.00 | −0.54 | −2.45 | 1.000 | 1.000 | 49.0% (50.0%) | −0.598 | no |
| | 1h | no | −1.58 | −0.88 | −1.03 | 1.000 | 1.000 | 48.3% (50.0%) | −0.668 | no |
| **alma_ribbon_flip** | 4h | no | −0.83 | −1.24 | −2.37 | 1.000 | 1.000 | 49.0% (50.0%) | −0.600 | no |
| | 1h | no | −1.38 | −0.93 | −1.14 | 1.000 | 1.000 | 48.8% (50.0%) | −0.661 | no |

All three are the trend-state kind, and on the hit-rate ruler they lose on train,
validation and the untouched quarter on both boards — 48.3–49.1% hit against a
50% base. On this ruler they are the same story as the trend votes before them
(`ema_stack`, `price_vs_sma200`, `supertrend`, `adx`): a trend state taken after
the move is right less than half the time. The boards after the run: 4h 39 kept,
39 pass FDR, 1 pays (`eqh_eql_break`, +0.268%); 1h 44 kept, 44 pass FDR, 0 pay.

## The cross-sectional ruler — all three are kept

The scanner's board is a ranking, and that is the ruler the 4h/1h tables are
selected on. On the same tape, at the same moments, the coins each of these
votes likes beat the coins it dislikes:

| Vote | TF | Spread fit | Spread hold | q (fit) | moments |
| --- | --- | ---: | ---: | ---: | ---: |
| **iakf_trend** | 4h | +52.9 | +39.5 | 0.000 | 382/154 |
| | 1h | +6.4 | +18.8 | 0.092 | 1317/466 |
| **vacci_20** | 4h | +31.5 | +26.1 | 0.018 | 382/154 |
| | 1h | +9.7 | +13.5 | 0.009 | 1317/466 |
| **alma_ribbon_flip** | 4h | +43.3 | +18.0 | 0.001 | 382/154 |
| | 1h | +9.9 | +23.9 | 0.009 | 1317/466 |

All three pass on both boards: spread positive on the fitted part AND the
untouched quarter, q ≤ 0.1. `iakf_trend` is the strongest of them on 4h (+52.9 /
+39.5 bps, q 0.000); its 1h seat is the weakest (q 0.092, nearly at the line).

## The tables rebuilt

4h and 1h were rebuilt on the cross-sectional screen (164 candidates became 167;
nothing left, all three entered, everything re-weighted):

| TF | Votes | Was | Composed read on the previous table (fit / hold) |
| --- | ---: | ---: | --- |
| 4h | 41 | 38 | +62.2 / +68.2 bps, q 0.000 |
| 1h | 40 | 37 | +12.5 / +21.7 bps, q 0.004 |

The 4h table gains `iakf_trend` 2.2, `alma_ribbon_flip` 1.5 and `vacci_20` 1.4;
the 1h table gains `alma_ribbon_flip` 2.6, `iakf_trend` 1.9 and `vacci_20` 1.8.
`measured_selftest`, `tv_selftest` and `rules_selftest` pass with the new
tables. The ranking IC has not been re-measured on the new table yet.

The same split the project keeps seeing, now from the other side: three votes
that fail the hit-rate ruler are kept by the ranking ruler. A hit rate is a
statement about direction over time; a table sorted by score needs a statement
about ordering across coins, and these three make the second one.

A measured probability is not a certainty, and not financial advice.
