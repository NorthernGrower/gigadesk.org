# Trend under pressure — efficiency, pullback, break exit

Run: `deno run --allow-read vps/pressure_study.ts`
Tape: Kraken daily, 24 USD/USDT pairs, 2013-10-24 to 2026-12-04 (archive plus the
65 bars pulled after 2026-09-30). 2,008 V3 candidates, $10,000, one position per
coin, 2×ATR stop, 30-bar hold, 0.68% round trip.

Benchmark: the queue the desk runs now — V3 setups ordered by where their move
sits in the coin's own leg distribution (vps/LEG_RESULTS.md), which made $58,183
on this tape against $46,340 in series order.

## Efficiency does not separate the outcomes

| efficiency over 20 bars | n | mean | t | train | validate | OOS |
|---|---:|---:|---:|---:|---:|---:|
| under 0.15 | 62 | +1.25% | 0.39 | −5.1 | +17.0 | +5.0 |
| 0.15–0.25 | 165 | **+7.33%** | 2.31 | +5.2 | +18.2 | **−4.5** |
| 0.25–0.40 | 433 | +3.60% | 1.84 | +3.2 | +8.4 | −1.7 |
| over 0.40 | 1345 | +4.16% | 4.11 | +1.7 | +10.2 | +3.5 |

No monotonic shape, and the best bucket is negative out of sample. The script's
sideways call (under 0.25) covers only 227 of 2,008 candidates, and those two
buckets disagree with each other.

## Pullback depth separates a little, speed contradicts it

Depth of the pullback before the impulse, ranked against the coin's own
pullbacks: **shallow +7.56%** (n=437), middle +3.72% (653), deep +1.93% (587).
Direction as expected. But speed — the script's other pressure axis — runs the
other way: slow +3.91%, middle +2.41%, **fast +8.39%**. A "slow recovery is
weakness" rule would have cut the best third.

## In the portfolio, none of it improves the queue

| variant | n | profit | maxDD | PF |
|---|---:|---:|---:|---:|
| **leg queue (live now)** | 268 | **+$58,183** | 27.7% | 2.13 |
| leg queue + shallow pullback | 269 | +$57,427 | 28.5% | 2.12 |
| shallow pullback first | 268 | +$56,085 | 27.6% | 2.09 |
| efficiency first | 273 | +$54,174 | 27.9% | 2.03 |
| leg queue + efficiency | 269 | +$52,722 | 28.5% | 2.06 |
| skip efficiency under 0.25 | 235 | +$48,093 | 25.9% | 2.18 |
| trend-break exit (last swing low) | 268 | +$58,555 | 27.7% | 2.14 |
| no ranking (series order) | 269 | +$46,340 | 27.8% | 2.03 |

Every re-ranking is worse than the leg queue alone. The efficiency filter costs
$10,090 for a 1.8-point drawdown saving. The trend-break exit is **+$372** —
noise, with identical out-of-sample and validation figures.

By segment, leg queue +$18,801 / +$2,591 / +$5,615; trend-break +$18,958 /
+$2,591 / +$5,615. It changes almost nothing because a close under the last
swing low rarely arrives before the 2×ATR stop does.

Forward window: 3 candidates, 2 trades, both stopped, every variant identical.
Nothing to read.

## Verdict

**Nothing from this script is worth keeping.** Its three measurable ideas are
either non-monotonic (efficiency), internally contradictory (pullback depth vs
speed), or indistinguishable from the current rule in the portfolio (trend-break
exit). The desk keeps the leg queue it already runs.

The one reusable lesson: a per-trade bucket can look ordered and still not be
usable — depth's +7.56 / +3.72 / +1.93 became a *worse* portfolio when used as a
queue. The portfolio test is the one that decides.

Nothing is wired in.
