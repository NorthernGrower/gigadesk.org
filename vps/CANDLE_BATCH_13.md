# Candlestick patterns — batch 13, the Nison vocabulary

2026-12-21. Seventeen patterns added to the pool, priced on the wide tape (48 coins
with 3,000+ bars), 50/25/25 split, 400 block permutations for the p shown here (the
full 1,000-permutation board with FDR is the batch-13 significance run). Edges are
mean hit-rate points over 3/5/10 bars; `p` is against the block-permutation null.

`three_white_soldiers` was the best find of the script batches, so the whole
classical vocabulary is being priced. What follows is the first seventeen.

## The ones that work

| Pattern | TF | Train | Val | OOS | p | Signals |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **inverted_hammer** | 1h | **+2.35** | **+2.76** | **+3.48** | 0.002 | 25,936 |
| | 4h | −0.60 | +0.15 | +0.27 | 0.584 | 5,687 |
| **advance_block** | 1h | **+2.35** | **+1.50** | **+1.06** | 0.002 | 25,117 |
| | 4h | −0.10 | +0.44 | −2.23 | 0.486 | 6,751 |
| **long_legged_doji** | 4h | **+0.72** | **+0.76** | **+2.00** | 0.005 | 17,546 |
| | 1h | **+1.49** | **+0.88** | **+1.40** | 0.002 | 63,823 |
| **spinning_top** | 4h | **+1.17** | +0.30 | +0.56 | 0.002 | 76,724 |
| | 1h | **+1.36** | **+0.93** | +0.63 | 0.002 | 272,865 |
| belt_hold_bullish | 4h | +0.34 | **+1.87** | −0.28 | 0.002 | 13,630 |
| | 1h | −1.92 | −1.53 | −1.01 | 1.000 | 69,230 |

## The ones that do not

| Pattern | TF | Train | Val | OOS | Verdict |
| --- | --- | ---: | ---: | ---: | --- |
| kicking_bullish / kicking_bearish | both | — | — | — | 0 signals on 4h, 4 and 6 on 1h: too rare to price |
| rising_three_methods | both | −6.73 | −7.58 | −11.29 | strongly inverted on both boards |
| falling_three_methods | both | −4.38 | −6.90 | −8.36 | same |
| three_inside_up | both | −2.09 | −0.27 | −2.17 | negative everywhere |
| three_inside_down | both | −1.43 | +0.36 | +0.12 | flat |
| tweezer_bottom | both | −1.04 | −1.25 | −0.62 | negative, and it fires on 79k 4h bars / 319k 1h: nearly every bar |
| tweezer_top | both | −0.08 | −0.34 | −0.11 | flat, fires on almost every bar |
| hikkake | both | −2.09 | −2.04 | −1.35 | negative on both |
| two_crows | 4h | +3.13 | −12.64 | −6.91 | 171 signals: fitted nonsense |
| belt_hold_bearish | both | −2.38 | −1.84 | −1.79 | negative on both |
| dragonfly_doji | both | −0.36 | +1.47 | −2.85 | negative out of sample |
| inverted_hammer | 4h | −0.60 | +0.15 | +0.27 | 1h only |

## What the batch says

**Four keepers, and the pattern context matters more than the silhouette.** The two
clearest — `inverted_hammer` and `advance_block` — work on 1h and not 4h, while
`long_legged_doji` and `spinning_top` work on both. The shapes that are *most*
cited in the literature (kicking, three inside, the three methods) are either too
rare to measure or inverted here, which is worth remembering when the rest of the
vocabulary is priced.

**The two patterns that fire on nearly every bar are worthless by construction.**
`tweezer_bottom` and `tweezer_top` matched 79k and 84k bars on 4h and 319k on 1h —
the "equal high/low within a tenth of an ATR" test is not a test on a tape that
gaps. They are negative on both boards. Any future pattern needs a base rate check
before its edge means anything: a vote that fires on 40% of bars is a regime
statement, not an event.

**`advance_block` is the find.** It was written as a bearish reversal (three rising
white candles with shrinking bodies) and it works — +2.35 / +1.50 / +1.06 on 1h with
p 0.002 — which is the same family as `three_white_soldiers` but reading the
*weakening* of it. That is the most encouraging sign yet that the candle vocabulary
has more in it: the book's own framing (a pattern is the psychology of a fight, not
a shape) is what is being measured.

These four are in the pool. Nothing is wired into the tables yet — the full
significance run with FDR and the cross-sectional screen comes before that, and the
tables are currently selected on the cross-sectional ruler
(`CROSS_SECTIONAL_REBUILD.md`), not on hit rate.
