# Batch 36 — measured spreads and the 2:1 payoff

Two follow-ups from batch 35: what a round trip actually costs right now, and whether an
asymmetric payoff fixes the arithmetic.

## Measured spread, Kraken public ticker, 12 USDT pairs

Bid/ask captured live: mean **0.0865%**, median 0.077%, worst 0.224% (BCHUSDT), tightest 0.025%
(XBTUSDT). Round-trip cost for market orders is spread plus two fees, so the fee is 6–7× the
spread. At the base taker tier (0.26% each side) that is ~0.61%; as a maker it is ~0.32% plus
fill risk. Our long-standing 0.68% assumption is therefore close to taker reality and pessimistic
for maker execution. Nothing here was measured against actual fills.

## 2:1 payoff — 2 ATR target, 1 ATR stop, same entries

Harness `/root/tvcheck/batch35/u.py`, identical to `t.py` except the target multiple. Positions
otherwise unchanged: sequential, one per market, 12-bar time stop, next-open entry.

| Sample | Side | Trades | Per pair-yr | Win % | Needed win % | Mean net % | Avg win / loss | Total | DD |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| USDT | long | 6,727 | 108 | 34.1 | 43.6 | −0.67 | 3.97 / 3.07 | −93.0% | 94.9% |
| USDT | short | 7,265 | 117 | 34.0 | 45.1 | −0.70 | 3.48 / 2.86 | −97.7% | 97.8% |
| AVAX/XMR | long | 732 | 98 | 39.3 | 45.0 | −0.38 | 3.74 / 3.06 | −68.2% | 74.0% |
| AVAX/XMR | short | 850 | 114 | 33.3 | 45.6 | −0.76 | 3.37 / 2.82 | −96.9% | 97.2% |
| Q4 USD | long | 494 | 149 | 32.6 | 43.9 | −0.75 | 3.73 / 2.91 | −26.7% | 38.0% |
| Q4 USD | short | 247 | 74 | 51.4 | 48.4 | +0.19 | 3.23 / 3.02 | +4.0% | 13.3% |
| Q4 USD 2.0SD | short | 145 | 44 | 57.9 | 49.4 | +0.55 | 3.26 / 3.19 | +7.1% | 9.0% |

At 0.32% cost the picture barely changes: AVAX longs +10.0%, Q4 shorts +11.9%, everything else
still negative (USDT long −75.1%, USDT short −88.4%, AVAX short −85.4%, Q4 long −15.1%).

## What this settles

Doubling the target did what it should to the break-even requirement — it fell from ~62% to
~44% — but the realised hit rate fell from ~47% to ~34%, so the gap stayed at about ten points.
That gap is the fee: at 0.68% per round trip the cost is roughly a fifth of the average gross
win, and no combination of target, stop or band tested removes it.

Nine of the twelve 1:1 cells and eleven of the twelve 2:1 cells compound to losses. The
exceptions are recent-window, small-sample short books.

## The rule that follows

A strategy built from many small trades needs its average gross win to be several times the
round-trip cost. At taker fees the gross win has to clear roughly 0.6% before it starts, which
means ATR-scaled scalps on 4-hour bars are the wrong shape. The pivot-breakout family tested
earlier had 2–3% average moves over 4-day holds, where the fee is ~25% of the gross win rather
than the 60–100% it is here — and its problem was edge decay, not cost.

## Next

Stop testing scalps at assumed costs. Either (a) restrict to maker execution and verify fill
rates, and only then re-run the best cells, or (b) go back to strategies whose typical gross move
is 5%+, where cost is a rounding error, and work on the edge rather than the cost.
