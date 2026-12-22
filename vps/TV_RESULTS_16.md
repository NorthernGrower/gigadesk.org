# TradingView batch 16 — trend analysis, page 2

Source read: tradingview.com/scripts/trendanalysis/page-2/ (2026-12-22). Of the 24
scripts on the page, three proposed a mechanism the pool did not have and
computable from one coin's OHLCV:

- **dir_occupancy** (Directional Activity Occupancy Map [Pineify]) — each bar's
  step is counted (occupancy: up bars minus down bars over the active bars) and
  weighted (contribution: up distance minus down distance over the path) in one
  20-bar window, with a dead zone of 0.25 of the prior ATR; the vote is the side
  when both agree past 0.3, held until either falls under 0.15.
- **cold_ribbon_structure** (Cold Ribbon Auto, its default Structure mode,
  thelimabeanman) — the edges are EMA 12 and 25 and the swing is a three-ATR
  closing trail; the band switches when the swing agrees with price and both
  EMAs lined up, a close at least one ATR beyond the slow EMA, or a
  close-to-close move of three ATR, and holds through a pullback until the
  trail is broken.
- **tvp_trend** (Trend Volume Profile & Reversal Signals [AlgoAlpha]) — a
  rolling VWAP (20 bars) above an EMA(9) of itself is a bullish trend, below a
  bearish one; the trend is a state kept until the VWAP crosses its signal line.

Skipped: `Structural SuperTrend` (anchored VWAP plus structure, overlaps the
auto-anchored VWAP vote just priced); `Impulse Anatomy` (needs footprint and
open interest data beyond one coin's OHLCV); `AV*` v1/v2 (the 365-bar eighths
and Keltner layers are a chart reading, not a vote); `Nambou Dip Buyer` (a daily
200-day setup, not the 4h/1h boards); `POE-Candle` (overlaps the candlestick
votes); `Supply & Demand Master Pro`, `FVG Zone Engine MTF`, `MSP Master
Suite` (overlap the FVG and structure votes); `Gold FVG Fill Stats`,
`Key Level Odds`, `Auto Fibonacci`, `VWAP First Return Stats`, `Rally RS vs
Index`, `QuantVerge Market Radar`, `Bitcoin Power Law` (two assets or only
BTC, statistics or tables); `Volume: Above-Average Highlight` (a readout);
`BUY SELL Signal + TP SL Zones` (an EMA cross with an RSI filter);
`Asian Range Sweeps` (session timing, overlaps `session_asia_break`);
`AI-Scalping 15-Min` (a 15-minute strategy).

Same harness: 50 coins (the full wide tape), 4h and 1h, 1000 block permutations,
seed 20261218, 68 bps round trip, FDR 0.1, 176 candidates a board.

## The hit-rate ruler — none is kept

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **dir_occupancy** | 4h | no | −1.46 | −2.46 | −3.98 | 1.000 | 1.000 | 48.1% (50.0%) | −0.564 | no |
| | 1h | no | −2.66 | −1.88 | −1.88 | 1.000 | 1.000 | 47.7% (50.0%) | −0.673 | no |
| **cold_ribbon_structure** | 4h | no | −0.69 | −1.17 | −1.79 | 1.000 | 1.000 | 49.1% (50.0%) | −0.608 | no |
| | 1h | no | −1.55 | −0.98 | −1.11 | 1.000 | 1.000 | 48.7% (50.0%) | −0.671 | no |
| **tvp_trend** | 4h | no | −0.75 | −1.04 | −1.88 | 1.000 | 1.000 | 49.3% (50.0%) | −0.591 | no |
| | 1h | no | −1.72 | −1.48 | −1.58 | 1.000 | 1.000 | 48.7% (50.0%) | −0.667 | no |

All three lose on train, validation and the untouched quarter on both boards.
The boards after the run: 4h 40 kept, 2 pay (`three_white_soldiers`,
`eqh_eql_break`); 1h 45 kept, 0 pay.

## The cross-sectional ruler — all three enter 4h, tvp_trend enters 1h

On the same tape, at the same moments, at the 6-bar hold:

| Vote | TF | Spread fit | Spread hold | q (fit) | moments |
| --- | --- | ---: | ---: | ---: | ---: |
| **dir_occupancy** | 4h | +58.2 | +68.8 | 0.034 | 347/133 |
| | 1h | +0.8 | +19.3 | 1.000 | 1165/415 |
| **cold_ribbon_structure** | 4h | +45.8 | +63.9 | 0.0006 | 382/154 |
| | 1h | +4.7 | +12.6 | 0.242 | 1319/467 |
| **tvp_trend** | 4h | +38.0 | +62.5 | 0.0047 | 382/154 |
| | 1h | +6.5 | +8.4 | 0.092 | 1319/467 |

All three pass on 4h (spread positive on the fitted part AND the untouched
quarter, q ≤ 0.1) and enter the 4h table. On 1h only `tvp_trend` clears the
screen (+6.5 / +8.4 bps, q 0.092) and enters; `dir_occupancy`'s fitted spread
is +0.8 at q 1.0 and `cold_ribbon_structure`'s is +4.7 at q 0.24.

Again the two rulers disagree: all three fail the hit-rate screen and all three
order the coins on 4h — the ranking ruler is the one the tables are selected on.

## The tables rebuilt

| TF | Votes | Was | Change |
| --- | ---: | ---: | --- |
| 4h | 46 | 43 | `dir_occupancy` 2.7, `cold_ribbon_structure` 2.3, `tvp_trend` 2.1 enter; everything re-weighted |
| 1h | 43 | 42 | `tvp_trend` 1.2 enters; everything re-weighted |

`measured_selftest`, `tv_selftest` and `rules_selftest` pass with the new tables.
The ranking IC has not been re-measured on the new table yet.

A measured probability is not a certainty, and not financial advice.
