# Does the scanner's score order the payoff?

Measured 2026-12-20 with `vps/scanner_ranking_study.ts` on the 50-coin wide tape.
The score is what `analyzeCoin` returns and what `scan.ts` and `pickTopPicks` sort
the board by (`rows.sort((a, b) => b.score - a.score)`); the trade is the row's own
side, so "signed" is what the desk would have collected. Cost 68 bps a round trip.

IC is the Spearman rank correlation between the score and the signed forward
return, averaged across moments — the standard measure of whether a ranking means
anything. The top-5 column is a desk taking the five highest-scoring rows at each
moment; the universe column is the same desk taking every coin.

## 4h — 50 coins, every 24 bars, 71 fitted / 29 holdout moments

| Hold | Segment | IC | IC vs raw | top 5 / trade | bottom 5 | universe | top-5 hit |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 6 bars | fitted | 0.026 | −0.007 | **+0.149%** | −0.915% | −0.363% | 45.6% |
| | holdout | −0.012 | 0.013 | **+0.077%** | −0.294% | −0.339% | 46.9% |
| 18 bars | fitted | 0.011 | 0.020 | **+0.686%** | −0.886% | +0.144% | 45.4% |
| | holdout | −0.009 | 0.033 | **+1.116%** | −0.572% | −0.176% | 52.1% |

## 1h — 50 coins, every 96 bars, 13 fitted / 5 holdout moments

| Hold | Segment | IC | IC vs raw | top 5 / trade | bottom 5 | universe | top-5 hit |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 12 bars | fitted | 0.042 | −0.008 | −0.038% | −0.455% | −0.640% | 52.3% |
| | holdout | −0.003 | −0.144 | +0.826% | −0.324% | −0.580% | 44.0% |
| 36 bars | fitted | 0.002 | −0.011 | +0.259% | **+2.415%** | −0.097% | 49.2% |
| | holdout | −0.085 | −0.168 | +0.458% | **+3.096%** | −0.630% | 56.0% |

## What it says

**The score does not rank the payoff.** Its cross-sectional IC is 0.00–0.04 on the
fitted part — noise — and it goes negative on the untouched quarter on every hold
and both boards. A ranking worth sorting a board by needs a positive IC that stays
positive out of sample; +0.05 would be weak but real. Nothing here reaches that.

**Top 5 beating the universe is mostly avoidance, not selection.** At 4h the top
five make money where the universe loses, which looks like skill until the bottom
five is read next to it: the spread is a top-versus-bottom effect in a cross-section
whose middle is noise, which is exactly what an IC of ~0 looks like. And on 1h at
the 36-bar hold the ordering **inverts** — the bottom five by score returned +2.4%
fitted and +3.1% on the holdout against +0.3% and +0.5% for the top five. Whatever
the score is sorting on, over a longer hold it is the wrong end of the tape.

**Why adding votes never moved it.** Every vote in the tables was selected by a
**time-series** ruler: its own hit rate on its own coin's next few bars. That
measures a different thing from a **cross-sectional** ranking, which asks at one
moment whether coin A is a better trade than coin B. A vote can be right 54% of the
time on every coin and still rank the coins in an order with no payoff difference —
and 40-odd of them have now been priced, and added, without moving the ranking IC.

**What would actually improve the ranking.** Select votes on the ruler the board is
judged by: each vote's cross-sectional IC against forward signed return, averaged
over moments and coins, kept when it is positive on train and validation and again
on the holdout. That is a new harness — `scanner_ranking_study.ts` is its first
half — and it would re-price the 130-odd votes in the pool on the question that
matters to the board rather than the one that has been asked so far.

The 1h numbers rest on 5 holdout moments and should be read as a direction, not a
figure. The 4h table has 29.
