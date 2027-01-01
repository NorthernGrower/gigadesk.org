# Batch 33 — drop or gate the shorts; benchmark the long book

Follow-up to batch 32. Two questions: does a regime gate rescue the short book, and how does the
long book compare with simply holding the market with a trend filter?

Harness `/root/tvcheck/batch33/study.py` (SHA256
`05832011273a84e88fcac0c7c661ddfb10c5a802adca8041511a57c58c8f093d`). Books use batch 32's
simulator unchanged: 24-bar holds, one position per market, max 12, 1/12 equity each, 0.68% cost
(1.30% stress in batch 32). Gate: short entries allowed only when XBTUSD closed below its EMA200
on 4-hour bars at entry (2,545 of 4,731 days were above, so the gate is not rare).

## Shorts, ungated vs gated

| Book | Full | Train | Validation | Holdout | Max DD full |
|---|---:|---:|---:|---:|---:|
| short base, ungated | −74.0% | −54.5% | −26.5% | −22.2% | 74.1% |
| short base, BTC-down gate | −17.7% | −11.5% | +1.6% | −8.5% | 41.4% |
| short R, ungated | −10.9% | −11.1% | −7.1% | +7.9% | 20.7% |
| short R, BTC-down gate | +2.8% | +0.6% | −2.3% | +4.5% | 14.8% |

The gate removes most of the loss — short base improves by 56 points, short R turns from −10.9%
to +2.8% over eleven years — but +2.8% total is a CAGR of 0.26%. It is not worth the capital or
the operational risk; the honest move is to drop shorts rather than gate them.

## Benchmarks, same period, 0.68% cost

Buy-and-hold is equal-weight, bought once and held (batch 32 numbers). Trend B&H holds each
market at 1/12 while its 4-hour close is above EMA200, cash otherwise, rebalanced daily, with
0.34% charged per unit of turnover. On average it held 2.5 of 12 markets, so roughly 21%
exposure.

| Strategy | Full total | CAGR | Max DD | CAGR/DD | Holdout total | Holdout CAGR | Holdout DD |
|---|---:|---:|---:|---:|---:|---:|---:|
| Buy & hold, 12 markets | +13,528% | 45.93% | 90.4% | 0.51 | −46.2% | −29.9% | 72.2% |
| Trend B & H (EMA200 4h) | +1,691% | 24.94% | 60.3% | 0.41 | −31.7% | −19.6% | 50.3% |
| Breakout long, base | +454% | 14.36% | 44.7% | 0.32 | −2.3% | −1.32% | 20.8% |
| Breakout long, R | +96.6% | 6.44% | 9.4% | 0.68 | +0.30% | 0.17% | 7.1% |

Training and validation for the breakout books are in batch 32's CSV; trend B&H made +1,167% in
training, +107% in validation, but −31.7% in the holdout.

## Reading

Absolute return: trend B&H earns 25% CAGR against 6% for long-R and 14% for unfiltered longs, and
it beat the breakout books in training and validation too. It also loses less than buy-and-hold
in the holdout (−31.7% vs −46.2%) but is still deeply negative there.

Risk-adjusted: on CAGR per unit of max drawdown, long-R is the best of the four (0.68 vs 0.51
for buy-and-hold, 0.41 for trend B&H, 0.32 for unfiltered longs). The catch is that this comes
from holding a small book that makes almost nothing — 6.4% a year is not a business, and in the
holdout it returns 0.30%.

So the benchmark answers the question the other way round: the breakout family does not beat
holding the market with a trend filter on return, and its one advantage is drawdown. If the goal
is profit, trend-following buy-and-hold is the more promising line; the breakout research has
value only as a low-exposure overlay.

## Limits

Trend B&H uses daily rebalancing to fixed 1/12 weights, charges a flat 0.34% per unit of
turnover, ignores funding, and its "time in market" figure is the average number of markets held
(2.5 of 12), not percentage of days. The BTC gate and this benchmark were both chosen after
looking at the same data, so neither is a fresh out-of-sample result. No slippage beyond the
flat fee, no intrabar marking.

## Next

If the goal is profit, test trend-following buy-and-hold properly: different EMA lengths are a
search, so fix one in advance, add a volatility-scaled position size, and check it on the fresh
samples from batch 31 rather than the original holdout. Otherwise the breakout thread has
reached its honest end.
