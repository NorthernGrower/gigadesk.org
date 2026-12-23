# TradingView, batch 22 — trend analysis, page 3

The trend-analysis category, page 3 (24 scripts). Four of them are a mechanism one
coin's OHLCV can reproduce; the rest are composites, regime dashboards, cross-asset
tables or instruments we do not trade. All four were priced on both rulers on the
wide tape (50 coins, 68 bps round trip), and the tables were rebuilt from the run.

`deno run --allow-read --allow-write vps/cross_sectional_study.ts --symbols <50> --timeframes 4h,1h --hold 6 --step 6`
`deno run --allow-net --allow-read --allow-write vps/significance_study.ts --symbols <50> --timeframes 4h,1h`

## The four votes

| Vote | Source | What it is |
|---|---|---|
| `ribbon_stress` | AG Pro Moving Average Ribbon Stress Meter (AGProLabs) | a six-EMA ribbon (8/13/21/34/55/89) read by its internal order, not by price: the side is taken only when all five neighbouring pairs are stacked one way and the 8-89 gap is inside six ATR, and given up when fewer than four still agree |
| `theil_sen_slope` | Theil-Sen Line Filter (BackQuant) | the baseline advances by the **median** of the last twenty per-bar slopes, so one spike cannot drag it; the side is the sign of that median once it clears 0.05 ATR a bar |
| `di_spread_accel` | Momentum Lifecycle Detector (BullByte) | the DI spread (DI+ minus DI−) and whether it is still opening: positive and widening over five bars is an early long, the mirror short |
| `edge_fade_rank` | Quant Labs Edge Filter (Community Edition) | the contrarian read as its author states it — near the top of the 20-bar range the edge is short, near the bottom long, and in between there is no edge and nothing is voted |

## Hit-rate ruler (the old one)

| Vote | 4h train / val / oos | 4h hit | 4h q | 1h train / val / oos | 1h hit | 1h q |
|---|---|---|---|---|---|---|
| `edge_fade_rank` | **+2.48 / +0.72 / +3.55** | 52.4% | **0.006** | **+4.48 / +2.54 / +2.81** | 55.1% | **0.004** |
| `ribbon_stress` | −0.45 / −1.38 / −1.54 | 49.3% | 1.000 | −1.50 / −1.32 / −1.80 | 48.9% | 1.000 |
| `theil_sen_slope` | −1.16 / −0.99 / −2.32 | 48.8% | 1.000 | −1.66 / −1.13 / −1.46 | 48.3% | 1.000 |
| `di_spread_accel` | −2.33 / −2.09 / −2.37 | 47.6% | 1.000 | −2.84 / −1.97 / −1.71 | 47.0% | 1.000 |

Only `edge_fade_rank` is kept, on both boards, and it is the strongest hit-rate
result in a long run — 52.4% on 4h and 55.1% on 1h, positive in all three segments.
It still does not pay: net −0.82% a trade on 4h and −0.64% on 1h after the round
trip. The three trend-following votes are uniformly negative on this ruler — a vote
that is right on its own coin's direction about as often as a coin flip.

Boards after the run: 4h 183 candidates, 42 kept by the old rule, 41 pass FDR, 2
pay; 1h 183, 47 kept, 46 pass FDR, 0 pay.

## Cross-sectional ruler (the one the tables use)

| Vote | 4h fit / hold (bps) | 4h q | 1h fit / hold (bps) | 1h q | Enters |
|---|---|---|---|---|---|
| `ribbon_stress` | **+78.3 / +80.9** | **0.000** | **+18.5 / +27.3** | **0.0005** | 4h and 1h |
| `theil_sen_slope` | **+28.7 / +20.8** | **0.029** | **+6.9 / +9.1** | **0.063** | 4h and 1h |
| `di_spread_accel` | +8.6 / +42.6 | 0.726 | −5.3 / +0.7 | 1.000 | no — q far over the line on 4h, negative fitted on 1h |
| `edge_fade_rank` | +21.9 / **−127.1** | 0.776 | +22.6 / +4.6 | 0.148 | no — backwards on the holdout, which is the exact trap the ruler exists to catch |

`ribbon_stress` is the best entrant of any batch since `dir_occupancy`: the
strongest 4h spread in the whole pool at 78 bps fitted **and** 81 on the holdout,
and it is a genuinely different mechanism from the moving-average votes already in
there — it is the ribbon's internal order, with a stretch cap, rather than a price-
to-average comparison. `theil_sen_slope` passes thinly on both boards and is at
least independent of the least-squares fit (`linreg_midline_50`,
`nw_regression_slope_50`) that is already in the tables.

The split is the same one every batch produces: the vote that wins the hit rate
loses the ranking (`edge_fade_rank`), and the votes that win the ranking lose the
hit rate. That is why the tables are selected on the ruler, not on the hit rate.

## Tables rebuilt

Nothing leaves either table. 4h goes 46 → 48 votes, 1h 40 → 42, weights = mean
spread across both halves, rescaled, one decimal each (`shared/direction.ts`).
`vps/measured_selftest.ts`, `vps/tv_selftest.ts` and `vps/rules_selftest.ts` pass.

The composed read on this tape: 4h +60.9 bps fitted / +66.5 holdout, 1h positive
but thin. Both boards hold 49 of 183 candidates on the ruler and 43 on 1h — the
tables hold the ones with q ≤ 0.1, which is a stricter cut than "positive twice".

## The scanner's ranking, re-measured (the audit this batch owed)

`vps/scanner_ranking_study.ts`, 50 coins, step 24 bars, holds 6/12/24, on the
rebuilt tables:

| Board | hold | IC fitted | IC holdout | top 5 / trade (holdout) | universe / trade (holdout) |
|---|---|---|---|---|---|
| 4h | 6 | +0.029 | +0.008 | +0.026% | −0.402% |
| 4h | 12 | +0.022 | +0.004 | +0.454% | −0.212% |
| 4h | 24 | +0.028 | **+0.023** | **+1.304%** | +0.064% |
| 1h | 6 | −0.009 | −0.015 | −0.381% | −0.881% |
| 1h | 12 | +0.026 | +0.015 | −1.070% | −1.173% |
| 1h | 24 | +0.013 | −0.015 | −1.264% | −1.085% |

The 4h board is now ordered the right way up on the holdout at every horizon, and
at 24 bars the top five earn 1.24 points more per trade than taking every coin.
That is the first time this study has come back positive on an untouched quarter.
It is still weak — a +0.023 IC is a thin edge and 1h does not show it — but the
earlier finding ("the composition destroys the spread") no longer holds on 4h.

## Not priced, and why

The rest of the page is out of scope for a one-coin OHLCV vote: the AG Pro series'
Ichimoku equilibrium, KAMA zones, VWMA dislocation and VWAP reclaim readers
(each already represented in the pool, or an event read too sparse to form a
cross-sectional spread); Quant Market Predictor v3 and UIA TrendCompass (model
dashboards with no votes); the DkS breakout strategy and MSFusion (confluences of
what is already in the pool); Adaptive Momentum Context, Volume Channel Flow and
MSFusion (composites); HMA + Supertrend and ADX/ATR info (already in the pool as
`hma_trend_50`, `supertrend_10_3`, `adx_di_14`); LBMA gold fix times, the TICK
indicator, the opening-path selector and the Luxy sector RS table (not single-coin
crypto bars).

## Verdict for the desk

Nothing here is a V3 or V2 change. V3 reads daily bars and its gates are untouched;
V2 reads scanner row fields, and none of these four supplies one. The two entrants
are read-only votes in the 1h/4h direction tables — they move the scanner's score
and side by at most 20 points as the measured read, and by 3.3 and 1.0 of 100
inside the read itself.
