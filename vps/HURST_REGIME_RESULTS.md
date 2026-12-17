# Hurst regime study — Hyperliquid

Read 2026-12-16T18:40:13.658Z · ranks 146-175 by open interest (never used in an earlier study) · 30 coins with daily bars, 30 with 4h, 30 with 1h · up to 800 daily / 1500 4h / 1500 1h bars a coin · 30-day Hurst window on daily, 42-bar (7 days) on 4h, 168-bar (7 days) on 1h · 68 bps round trip · no keys, no orders

Coins: 2Z, AXS, UMA, YGG, MOODENG, MOVE, ME, SUSHI, MANTA, GAS, BOME, SUPER, ANIME, NOT, ORDI, SKR, GMT, LAYER, RSR, NXPC, BRETT, PEOPLE, ACE, XAI, AIXBT, BANANA, PROVE, TURBO, WCT, TNSR

The Hurst estimate is the Anis-Lloyd corrected rescaled range on the window's log returns: 0.5 on a random walk, above it persistent, below it mean-reverting. The live table's votes are split by what each does, read from its code in ranking_indicators.ts: trend = follows the move (breakout, momentum, continuation pattern); mean-revert = fades an extreme or leans on a level (overbought/oversold, support/resistance, reversal pattern). A vote not in the mean-revert list is a trend vote.

## 1. The premise — does H > 0.5 see a trendier tape?

Forward efficiency ratio over the next 10 bars: |c[i+10]/c[i] - 1| over the sum of the ten absolute bar moves after bar i — higher is a straighter move. A Hurst read worth switching on must first see a straighter tape ahead.

| TF | Window | Median H | Bars H > 0.5 | Forward ER, H > 0.5 | Forward ER, H <= 0.5 | First-half diff | Second-half diff |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1d | 30 bars (30 days) | 0.47 | 39% | 0.299 | 0.308 | -0.017 | -0.008 |
| 4h | 42 bars (7 days) | 0.47 | 32% | 0.305 | 0.308 | -0.003 | -0.005 |
| 1h | 168 bars (7 days) | 0.49 | 38% | 0.303 | 0.316 | -0.013 | -0.016 |

Forward-ER bars, H > 0.5 against H <= 0.5: 1d 5,871 / 9,233; 4h 12,197 / 25,903; 1h 14,548 / 23,552.

## 2. The live table's votes, by regime

Each vote in WEIGHTS_BY_TF at the replay's ruler: hit-rate edge against the base rate, averaged over N=3/5/10 bars forward (the edge), and the mean of those three horizons' forward returns after 68 bps a round trip (net). Cells read signals (at N=10) / edge / net.

### 1d

| Vote | Weight | Camp | H > 0.5: n / edge / net | H <= 0.5: n / edge / net |
| --- | ---: | --- | --- | --- |
| three_white_soldiers | 39.7 | trend | 19 / -19.5pp / -6.06% | 38 / -6.7pp / -3.70% |
| hanging_man | 20.0 | mr | 16 / -2.9pp / +2.52% | 29 / +6.5pp / +3.83% |
| bb_squeeze_break | 16.8 | trend | 203 / -10.4pp / -2.70% | 427 / -5.2pp / -1.78% |
| donchian_break_20 | 6.1 | trend | 542 / -10.3pp / -2.24% | 806 / -10.9pp / -2.04% |
| keltner_break_20_2atr | 5.3 | trend | 493 / -12.6pp / -2.69% | 783 / -11.0pp / -2.12% |
| bb_breakout_20_2 | 4.5 | trend | 581 / -12.0pp / -3.31% | 1054 / -10.4pp / -2.94% |
| macd_line_vs_signal | 1.7 | trend | 5871 / -2.0pp / -0.49% | 9233 / -0.8pp / -0.97% |
| macd_hist_sign | 1.7 | trend | 5871 / -2.0pp / -0.49% | 9233 / -0.8pp / -0.97% |
| chassis_momentum | 1.4 | trend | 5871 / -2.1pp / -0.46% | 9232 / -0.9pp / -0.95% |
| obv_slope_10 | 1.4 | trend | 5786 / -4.3pp / -1.39% | 9070 / -3.1pp / -1.20% |

### 4h

| Vote | Weight | Camp | H > 0.5: n / edge / net | H <= 0.5: n / edge / net |
| --- | ---: | --- | --- | --- |
| stoch_overbought_meanrev | 27.6 | mr | 4745 / +2.8pp / -0.75% | 9309 / +4.6pp / -0.60% |
| hanging_man | 21.5 | mr | 78 / -1.3pp / -1.00% | 121 / +12.5pp / +0.72% |
| sr_pressure_2atr | 35.4 | mr | 6077 / +2.1pp / -0.71% | 12202 / +3.6pp / -0.62% |
| obv_price_divergence | 15.5 | mr | 2858 / +1.3pp / -0.61% | 6239 / +1.5pp / -0.49% |

### 1h

| Vote | Weight | Camp | H > 0.5: n / edge / net | H <= 0.5: n / edge / net |
| --- | ---: | --- | --- | --- |
| stoch_overbought_meanrev | 17.0 | mr | 6005 / +2.1pp / -0.76% | 9749 / +3.3pp / -0.70% |
| mfi_14_extreme | 13.9 | mr | 1683 / +3.5pp / -0.79% | 3156 / +3.8pp / -0.62% |
| sr_pressure_2atr | 22.4 | mr | 7808 / +3.5pp / -0.64% | 13150 / +2.4pp / -0.66% |
| hanging_man | 10.0 | mr | 114 / +2.2pp / -0.55% | 132 / -0.1pp / -0.37% |
| obv_price_divergence | 7.8 | mr | 3703 / -0.1pp / -0.72% | 6062 / +2.7pp / -0.61% |
| piercing_line | 7.5 | mr | 182 / +3.5pp / -0.92% | 252 / -0.9pp / -0.99% |
| gravestone_doji | 7.4 | mr | 178 / +0.3pp / -0.41% | 252 / -3.8pp / -0.47% |
| matching_high | 6.7 | mr | 1126 / +4.4pp / -0.36% | 1884 / +1.9pp / -0.44% |
| harami_reversal | 3.9 | mr | 1159 / +0.1pp / -0.68% | 1871 / +1.6pp / -0.60% |
| shooting_star | 3.3 | mr | 780 / -0.0pp / -0.39% | 1231 / -2.0pp / -0.41% |

## 3. The engine and the switch

The live engine is WEIGHTS_BY_TF[tf] at the ±20 thresholds (as directionSeries reads it). The switch keeps a vote only while its camp owns the regime — trend while H > 0.5, mean-revert while H <= 0.5 — rescales the kept weights to 100 and keeps the ±20 thresholds. First and second half show net a trade and the signal count.

| TF | Rule | Signals | Edge | Net a trade | Coins | First half | Second half | Clears |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| 1d | engine (the live table, all votes) | 995 | -10.2pp | -3.10% | 30 | -3.99% (n=289) | -2.73% (n=706) | — |
| 1d | switch (each vote only in its own regime) | 602 | -11.9pp | -2.57% | 30 | -5.40% (n=123) | -1.84% (n=479) | no |
| 1d | trend votes, ungated | 1514 | -11.6pp | -2.91% | 30 | -4.94% (n=416) | -2.14% (n=1098) | — |
| 1d | trend votes, H > 0.5 | 573 | -13.0pp | -2.89% | 30 | -7.04% (n=110) | -1.91% (n=463) | — |
| 1d | mean-revert votes, ungated | 45 | +3.1pp | +3.36% | 22 | +8.55% (n=19) | -0.43% (n=26) | — |
| 1d | mean-revert votes, H <= 0.5 | 29 | +6.5pp | +3.83% | 16 | +8.48% (n=13) | +0.04% (n=16) | — |
| 4h | engine (the live table, all votes) | 21934 | +3.3pp | -0.64% | 30 | -0.63% (n=8965) | -0.64% (n=12969) | — |
| 4h | switch (each vote only in its own regime) | 14649 | +3.7pp | -0.61% | 30 | -0.62% (n=6233) | -0.60% (n=8416) | no |
| 4h | trend votes, ungated | 0 | — | — | 0 | — | — | — |
| 4h | trend votes, H > 0.5 | 0 | — | — | 0 | — | — | — |
| 4h | mean-revert votes, ungated | 21934 | +3.3pp | -0.64% | 30 | -0.63% (n=8965) | -0.64% (n=12969) | — |
| 4h | mean-revert votes, H <= 0.5 | 14649 | +3.7pp | -0.61% | 30 | -0.62% (n=6233) | -0.60% (n=8416) | — |
| 1h | engine (the live table, all votes) | 21039 | +2.9pp | -0.66% | 30 | -0.64% (n=8777) | -0.68% (n=12262) | — |
| 1h | switch (each vote only in its own regime) | 13151 | +2.7pp | -0.66% | 30 | -0.65% (n=4803) | -0.66% (n=8348) | no |
| 1h | trend votes, ungated | 0 | — | — | 0 | — | — | — |
| 1h | trend votes, H > 0.5 | 0 | — | — | 0 | — | — | — |
| 1h | mean-revert votes, ungated | 21039 | +2.9pp | -0.66% | 30 | -0.64% (n=8777) | -0.68% (n=12262) | — |
| 1h | mean-revert votes, H <= 0.5 | 13151 | +2.7pp | -0.66% | 30 | -0.65% (n=4803) | -0.66% (n=8348) | — |

## The test

The switch clears the bar on a timeframe only if it beats the ungated engine on BOTH the edge and the net a trade, keeps 30+ signals over 10+ coins, and is above zero on both measures in the first and in the second half of the tape.

**Verdict.** No timeframe's switch clears the bar.

## What it does not say

- One coin set, one tape: ranks 146-175 are newer, thinner perps, and a set that moved one way can flatter any regime read. There is no second set here.
- The Hurst estimate repairs the small-sample bias (Anis-Lloyd), but a 42-bar window is still noisy: the median H and the share of bars above 0.5 are printed so the coarseness of the split is in view.
- The live weights were fitted on 8 years of Binance klines (replay_backtest.ts); this reads Hyperliquid's tape and never re-fits them.
- The trend and mean-revert camps are read by hand from each vote's code in ranking_indicators.ts. On 4h and 1h the live table holds no trend vote at all, so the switch there is the live engine switched off while H > 0.5; on 1d the table is nine trend votes and one mean-revert vote (hanging_man), so the switch there is the trend votes while H > 0.5 and hanging_man while H <= 0.5.
- Every bar a vote fires is counted, consecutive bars included: there is no position, stop, cooldown or funding here. The ruler is the replay's hit-rate edge, not a trade simulation; the edge is cost-free and the net a trade is the mean over N=3/5/10 of the forward return after 68 bps round trip.
