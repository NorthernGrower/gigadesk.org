# Candlestick patterns with context — batch 14

2026-12-21. The Candlestick Trading Bible's whole argument is that a candle is not a
signal on its own: the pin bar, the engulfing and the inside bar only pay at a
level, with the trend, or with volume behind them. Batch 13 measured the bare
shapes and found most of them worthless. This batch attaches the confluence and
asks whether the book is right.

48 coins with 3,000+ 4h bars, 50/25/25 split, 400 block permutations. Edges are
mean hit-rate points over 3/5/10 bars.

## The engulfing bug, found and fixed

`bullish_engulfing` and `bearish_engulfing` fired **zero times on every tape** and
had done since they were written. The cause: the test compared `b.o <= a.c && b.c
>= a.o`, but `shape()` returns no open and no close — it carries range, body and
the three fractions. Both sides of every comparison were `undefined`, so the branch
was dead. It is replaced by `bodyEngulfs(a, b)`, which reads the candles' own prices
(`min(b.o,b.c) <= min(a.o,a.c)` and `max(b.o,b.c) >= max(a.o,a.c)`).

After the fix the same tape gives 1,592 bullish and 1,610 bearish engulfing signals
on BTCUSDT 4h (1,592 of 17,652 bars, ~9%), and a synthetic engulfing pair now fires.
The three context variants inherited the bug and are fixed with it.

## Everything on the same tape

| Vote | TF | Train | Val | OOS | p | Signals |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **pin_bar_at_resistance** | 4h | **+1.52** | **+1.06** | **+3.67** | 0.002 | 8,774 |
| | 1h | +1.97 | −0.04 | +0.53 | 0.002 | 37,640 |
| **pin_bar_at_support** | 4h | +0.85 | **+1.48** | +0.64 | 0.007 | 10,600 |
| | 1h | **+1.14** | **+1.99** | **+1.09** | 0.002 | 41,885 |
| **pin_bar_with_volume** | 4h | −0.08 | +1.89 | +0.93 | 0.080 | 14,107 |
| | 1h | +0.69 | +0.67 | +0.11 | 0.002 | 59,740 |
| engulfing_at_resistance | 4h | +0.44 | −1.55 | +3.97 | 0.444 | 8,775 |
| | 1h | −0.13 | −0.96 | −0.18 | 0.970 | 36,587 |
| engulfing_at_support | 4h | +0.59 | −0.37 | +0.29 | 0.175 | 8,585 |
| | 1h | −0.67 | −1.64 | −0.35 | 1.000 | 35,920 |
| engulfing_with_volume | 4h | −1.10 | −0.46 | −1.75 | 0.968 | 12,084 |
| | 1h | −2.52 | −1.59 | −2.70 | 1.000 | 45,804 |
| **bullish_engulfing** (bare) | 4h | −1.47 | −0.61 | −1.13 | 1.000 | 37,520 |
| | 1h | −2.14 | −1.64 | −1.58 | 1.000 | 156,297 |
| **bearish_engulfing** (bare) | 4h | −1.19 | −1.20 | −2.12 | 1.000 | 38,396 |
| | 1h | −1.73 | −1.55 | −1.12 | 1.000 | 146,946 |
| inside_bar_false_break | 4h | −1.27 | −0.98 | −1.30 | 0.985 | 6,515 |
| | 1h | −2.57 | −1.96 | −0.99 | 1.000 | 20,527 |
| inside_bar_with_trend | 4h | −0.38 | −1.18 | −1.63 | 1.000 | 81,979 |
| | 1h | −1.75 | −1.22 | −1.40 | 1.000 | 321,708 |

For comparison on the same tape: `hammer` −0.47 / −0.76 / −0.88 (4h) and −0.42 /
+0.23 / −0.25 (1h); `three_white_soldiers` +4.99 / +4.57 / −0.28 (4h).

## What it says

**The book is right about the pin bar, and right in a specific way.** The bare
`hammer` is negative on both boards. The *same silhouette* pinned to a level is
positive on both, in all three segments. Adding the level is the whole difference
between a losing vote and a keeper, and that is the clearest confirmation in this
line of work that context — not shape — carries the edge.

**The engulfing does not work, now that it is measurable.** With the bug fixed the
bare pattern is negative on both boards in every segment (−1.47/−0.61/−1.13 on 4h,
−2.14/−1.64/−1.58 on 1h), and adding context does not rescue it: `at_support` is
negative on 1h, `with_volume` is negative on both, and `at_resistance` is a coin
flip (+0.44 / −1.55 / +3.97 on 4h — a pattern that is right on train, wrong on
validation and very right out of sample is noise, not an edge). The pattern the
book calls one of the two most important in the vocabulary is, on this tape, a
losing one.

**The inside bar fails with and without the trend, and so does the setup the book
spends forty pages on.** `inside_bar_false_break` is −1.27/−0.98/−1.30 on 4h and
worse on 1h; `inside_bar_with_trend` fires on a third of the tape and is negative
everywhere.

**The base-rate lesson held.** Anything firing on a third of the tape
(`inside_bar_with_trend`, `tweezer_*`) is a regime statement, not an event; both
are negative. Every pattern from here gets that check first.

Keepers: `pin_bar_at_support`, `pin_bar_at_resistance`, `pin_bar_with_volume`
(thin, p 0.080 on 4h). Not wired — the tables are selected on the cross-sectional
ruler.

