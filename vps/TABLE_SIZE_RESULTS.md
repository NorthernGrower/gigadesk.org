# How many votes should the composed read hold? (4h, 6-bar hold)

2026-12-20, `vps/table_size_study.ts`, 47 coins, 381 fitted / 153 holdout moments,
68 bps a round trip. Tables built from the N strongest votes, ranked by the weaker
of their two halves, weighted by their mean spread. IC is the rank correlation
between the composed read and the forward return; the spread is what a long-short
read built on the composed score would have made, charged both legs.

| Votes | Segment | IC | Spread / trade | Moments |
| ---: | --- | ---: | ---: | ---: |
| 4 | fitted | 0.002 | −76.1 bps | 381 |
| | holdout | **0.015** | −61.5 bps | 153 |
| 6 | fitted | −0.003 | −82.3 bps | 381 |
| | holdout | 0.022 | −68.9 bps | 153 |
| 8 | fitted | 0.004 | −78.1 bps | 381 |
| | holdout | **0.025** | −54.6 bps | 153 |
| 12 | fitted | 0.004 | −85.0 bps | 381 |
| | holdout | 0.023 | −68.9 bps | 153 |
| 20 | fitted | −0.001 | −88.0 bps | 381 |
| | holdout | 0.021 | −76.2 bps | 153 |
| 34 | fitted | −0.008 | −88.2 bps | 381 |
| | holdout | 0.016 | −79.9 bps | 153 |

## What it says

**Size is not the problem, and a smaller table does not fix it.** Every size from
4 to 34 votes produces an IC between −0.01 and +0.03 — indistinguishable from
noise — on both halves. The holdout IC is slightly *higher* than the fitted one at
every size, which is the signature of noise rather than of a fitted signal that
decays. Nothing here is a ranking.

The spread does improve slightly as the table shrinks (−88 bps at 34 votes to
−55/−62 at 4–8), which says the extra votes add noise rather than information —
but no size gets the spread above zero, because the pair pays two round trips and
the gross spread is only tens of bps.

**This closes the composition route.** The composed read cannot rank this tape at
any weight, any size, or on either ruler. That is now three independent tests
agreeing: hit rate (0 of 26 1h votes clear 20 bps), cross-sectional IC (≈0), and
table size (≈0 at every N).

## What that leaves

The votes themselves do carry a cross-sectional spread — `seven_bar_low` +82/+64,
`vp_value_accept_100` +77/+96, `kaufman_er_20` +73/+129, `ichimoku_cloud` +65/+65
bps on 4h. The information exists in the individual votes; it is destroyed by
composing them into one number. A ranking that keeps it would have to score each
coin by the spread of the votes that *fire on it* — a conditional estimate, not a
weighted average — and that is a different model from anything in the app.

Until that is built and measured, the honest position on the scanner's 1h/4h score
is that it does not rank. The desk's own record (the daily V3 gates) is unchanged
and unaffected by any of this.
