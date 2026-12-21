# The pool on the cross-sectional ruler (4h, 6-bar hold)

Measured 2026-12-20 with `vps/cross_sectional_study.ts` on the wide tape, 45 coins
with 3,000+ 4h bars (the recently-listed ones would clip every other coin's
window). 381 fitted moments, 153 on the untouched quarter.

The question: at one moment, across coins, do the coins a vote likes beat the ones
it dislikes? That is the spread a ranking built on that vote would earn a trade —
gross, before cost. One round trip is 68 bps; a dollar-neutral pair pays two.

## The headline

| | Spread fitted | Spread holdout |
| --- | ---: | ---: |
| The composed 4h read (`v3_engine_4h`) — **what the scanner sorts by** | **−42.4 bps** | **−30.8 bps** |

**The table the board is sorted by orders the coins the wrong way round.** It was
composed by weighting votes on their *time-series* hit rate, and that weighting
produced a read whose cross-sectional spread is negative on both halves. This is
the direct explanation of the ranking IC of ~0 measured in
`SCANNER_RANKING_RESULTS.md`: it is not that the score is noise, it is that the
composition is inverted.

## What does order the coins

**34 of 129 candidates** have a positive gross spread on the fitted part *and* on
the holdout. They are almost all trend votes — the family the keeplist has been
rejecting for weeks:

| Vote | Spread fit | Spread hold | Net 1× fit | q (fit) | moments |
| --- | ---: | ---: | ---: | ---: | ---: |
| `keltner_break_20_2atr` | +113.3 | +120.7 | **+45.3** | 0.345 | 58/23 |
| `ema_stack_9_21_50` | +58.5 | +70.1 | −9.5 | 0.000 | 381/153 |
| `price_vs_sma200` | +54.1 | +81.2 | −13.9 | 0.000 | 381/153 |
| `ema50_above_200` | +53.0 | +76.1 | −15.0 | 0.000 | 381/153 |
| `supertrend_10_3` | +41.2 | +55.8 | −26.8 | 0.003 | 381/153 |
| `rsi_level_14` | +38.2 | +65.6 | −29.8 | 0.024 | 381/153 |
| `adx_di_14` | +30.5 | +64.5 | −37.5 | 0.079 | 381/153 |
| `bb_breakout_20_2` | +37.4 | +404.7 | −30.6 | 0.643 | 105/40 |

The four MA/trend votes are the strongest and most reliable rows in the whole
study: positive on both halves, q at or near zero, 381 fitted moments. Their gross
spread is 50-80 bps a trade against a 68 bps round trip — so they order the coins
correctly and *almost* pay. `keltner_break_20_2atr` is the only one that clears the
round trip on one leg (+45 bps net fitted, +53 net on the holdout), but it rests on
58 fitted moments and is not significant (q 0.345).

## What this changes

The keeplist and the ranking want different things, and the last ten batches
optimised the wrong one. Every vote that survived the hit-rate filter is a
mean-reversion fade — and the fades are what the composed read is mostly made of,
which is why adding more of them moved the ranking IC nowhere. Meanwhile the trend
votes the fades displaced are the ones that order the coins.

The rebuild this points to: select the 4h and 1h tables on the cross-sectional
screen (positive spread fitted *and* holdout, q ≤ 0.1), weight by that spread
rather than by hit rate, and re-run `scanner_ranking_study.ts` to confirm the IC
turns positive. `keltner_break_20_2atr`, `ema_stack_9_21_50`, `price_vs_sma200`,
`ema50_above_200`, `supertrend_10_3`, `rsi_level_14` and `adx_di_14` are the
starting set on 4h.

Caveats: the moments overlap in time, so the t-statistic (and q) overstate their
own precision — read q as a screen and the holdout as the check. 45 coins, one
tape, one horizon. Nothing here places an order.
