# Is the read a market-timing signal?

2026-12-20, `vps/market_timing_study.ts`, 47 coins, 68 bps. The composed read
averaged across every coin at a moment — market breadth, in the read's own units —
against the basket's own forward return.

Why this test exists: twenty batches measured a 52–55% time-series hit rate and a
cross-sectional IC of ~0. Both are true at once in a market whose coins are ~80%
correlated. A hit rate is a claim about direction; an IC is a claim about ordering.
Ranking coins is a selection problem, and the reads cannot do it. But a direction
edge pays when nothing is being selected — when the basket goes in or out and the
move being captured is the basket's.

## 4h, 18-bar hold

| Segment | Moments | IC (signal vs basket) | Basket when read > 0 | Basket when read < 0 | Long-only net | Long-short net | Buy & hold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| fitted | 414 | **0.117** | +1.039% (156) | +0.671% (258) | +0.359% | −0.992% | +0.810% |
| holdout | 152 | **0.068** | +0.793% (59) | +0.693% (93) | +0.113% | −1.260% | +0.732% |

## 1h, 24-bar hold

| Segment | Moments | IC | Basket when read > 0 | Basket when read < 0 | Long-only net | Long-short net | Buy & hold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| fitted | 673 | −0.048 | +0.157% (266) | +0.386% (407) | −0.523% | −1.589% | +0.295% |
| holdout | 231 | 0.043 | +0.135% (95) | +0.102% (136) | −0.545% | −1.326% | +0.115% |

## What it says

**On 4h the read does time the market, and better than it ranks coins.** IC 0.117
on the fitted part and 0.068 on the untouched quarter — the strongest signal
measured in this whole line of work, several times the 0.023–0.047 the conditional
score managed cross-sectionally, and positive on both halves. The basket returned
+1.04% over the next 18 bars when the read was positive against +0.67% when it was
negative, and the gap holds out of sample (+0.79% against +0.69%).

So the edge is real and it is a *direction* edge. That is what a 54% hit rate looks
like when it is measured the way the edge actually pays.

**But it is small enough that the toll eats it.** Holding the basket only while the
read is positive nets +0.359% fitted but just **+0.113%** on the holdout, against
+0.732% for simply holding the basket the whole time. The read's positive periods
are not the basket's best periods, and paying a round trip to be in them costs more
than the timing adds. The long-short version — long when positive, short when
negative — loses badly (−0.99%/−1.26%), because shorting a basket that drifts up is
a losing trade whatever the signal says.

**The honest summary of the last twenty batches** is therefore not "nothing works".
It is:

1. The reads carry direction — 52–55% hit, and a 4h basket-timing IC of 0.068–0.117
   that holds out of sample.
2. The direction edge is worth roughly 0.1–1.0% per 3-day hold on the basket, and
   68 bps of round trip consumes most or all of it.
3. Nothing here can rank coins, so the scanner's board cannot be made to "pick
   better" from this pool. That was the wrong target for these signals, and chasing
   it is where the time went.
4. Where a direction edge of this size *can* pay is where it is free — a filter on
   trades the desk already takes, or a position-size tilt, rather than a new entry
   that pays its own round trip.

That fourth point is the one worth testing next against the live desk rather than
against a synthetic basket: whether the 4h read used as a **sizing or gate input on
V3's existing daily entries** improves their record, since those trades are being
placed anyway and no additional round trip is introduced.

Read-only research; nothing here is wired into the app.
