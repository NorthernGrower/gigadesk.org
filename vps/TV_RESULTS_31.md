# Batch 35 — mean reversion, small targets, high frequency

The goal here is not to beat buy-and-hold but to earn many small net gains. This batch tests a
standard high-frequency shape: buy dips, sell rips, take a small profit, cut a small loss, repeat
often, and see whether the fees leave anything.

Harness `/root/tvcheck/batch35/t.py` (SHA256 `5bbcbf2b9deb68b876ed41388114089ad8e734b2c6ffd1de558192a95a0d81d0`),
helpers in `s.py`. Compile, deterministic repeat run, and per-market aggregation checked.

## Rule, fixed in advance

Entry: 4-hour close beyond 1.5 or 2.0 standard deviations of its 20-bar mean (below = long,
above = short), executed at the next open. Exit: target and stop both 1.0 ATR(14) from entry,
whichever the bar hits first, else the close 12 bars (2 days) later. If a bar contains both
levels it is counted as the stop. One position per market at a time, sequential compounding,
cost deducted once per round trip.

Samples are batch 31's fresh ones: 12 USDT pairs (7 years), AVAX/XMR (4 years), and the 12 USD
pairs over Oct–Dec 2026. Not blind.

## Results at 0.68% cost

| Sample | Band | Side | Trades | Per pair-yr | Win % | Needed win % | Mean net % | Avg win / avg loss | Total | Max DD |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| USDT | 1.5 | long | 7,381 | 118.7 | 46.7 | 60.8 | −0.73 | 2.03 / 3.14 | −96.2% | 96.4% |
| USDT | 1.5 | short | 8,049 | 129.4 | 48.6 | 64.0 | −0.70 | 1.64 / 2.91 | −98.2% | 98.3% |
| USDT | 2.0 | long | 4,084 | 65.7 | 44.5 | 60.1 | −0.82 | 2.09 / 3.16 | −91.2% | 92.1% |
| AVAX/XMR | 1.5 | long | 835 | 112.2 | 54.1 | 62.0 | −0.40 | 1.90 / 3.11 | −76.5% | 80.5% |
| AVAX/XMR | 1.5 | short | 978 | 131.4 | 51.8 | 64.4 | −0.56 | 1.60 / 2.89 | −93.9% | 94.2% |
| Q4 USD | 1.5 | long | 551 | 165.8 | 44.8 | 62.7 | −0.85 | 1.78 / 2.98 | −32.9% | 37.2% |
| Q4 USD | 1.5 | short | 279 | 83.9 | 61.3 | 65.2 | −0.19 | 1.63 / 3.06 | −4.5% | 12.2% |
| Q4 USD | 2.0 | short | 151 | 45.4 | 69.5 | 65.1 | +0.21 | 1.66 / 3.10 | +2.7% | 7.0% |

Frequency is not the problem: this fires 66–166 times per pair per year, 7,000–8,000 trades on
the USDT set alone. The problem is the shape. With a 1:1 target and stop, the cost sits on both
sides of the equation: it shaves the average win and pads the average loss, so break-even needs a
roughly 61–65% hit rate while the rule delivers 45–52% in every sample except one.

Eleven of the twelve cells compound to losses between −4% and −98%; the single positive cell
(Q4 shorts at the wider band) is 151 trades over three months.

## Cost sensitivity, 1.5 band

| Cost | USDT long | USDT short | AVAX long | AVAX short | Q4 long | Q4 short |
|---|---:|---:|---:|---:|---:|---:|
| 0.20% | −76.2% | −80.2% | +61.9% | −35.0% | −16.4% | +6.8% |
| 0.30% | −85.2% | −88.9% | +8.3% | −60.3% | −20.2% | +4.3% |
| 0.40% | −90.3% | −93.5% | −27.6% | −75.7% | −23.7% | +1.9% |
| 0.68% | −96.2% | −98.2% | −76.5% | −93.9% | −32.9% | −4.5% |

Even at 0.20% only two cells are positive, and one of them (AVAX longs) collapses to +8.3% at
0.30%. The 0.68% figure is our long-standing conservative all-in assumption; real Kraken fills
could be nearer 0.30–0.50% for taker or maker routing, which would help, but nothing here has
been measured against actual fills.

## Reading

The "many small gains" idea fails here for a structural reason, not a matter of finding the right
band or the right market. A scalp that risks one unit to make one unit needs a hit rate above the
cost-adjusted break-even, and this rule's hit rate is below it everywhere. Adding trades makes
that worse, not better: at −0.5% per trade, 8,000 trades is −98%, not compounding small gains.

What would change the arithmetic: a lower real cost (needs measurement, not more testing), an
asymmetric payoff (target 2 ATR against a 1 ATR stop needs a lower hit rate but pays the cost once
per round trip), or a hit-rate lift from a filter that does not also cut the number of trades.

## Next

Three concrete tests, in order of expected value: measure actual round-trip cost from live
spreads and fee tiers before any more backtesting at an assumed number; test the asymmetric
payoff variant (2 ATR target, 1 ATR stop, same entries) to see whether the cost burden per trade
falls enough; and test whether requiring trend agreement (long only above EMA200) raises the hit
rate above break-even without cutting frequency too far.
