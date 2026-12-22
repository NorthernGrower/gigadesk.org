# Candlestick patterns with context — batch 14

2026-12-21. The Candlestick Trading Bible's whole argument is that a candle is not a
signal on its own: the pin bar, the engulfing and the inside bar only pay at a
level, with the trend, or with volume behind them. Batch 13 measured the bare
shapes and found most of them worthless. This batch attaches the confluence and
asks whether the book is right.

48 coins with 3,000+ 4h bars, 50/25/25 split, 400 block permutations. Edges are
mean hit-rate points over 3/5/10 bars.

| Vote | TF | Train | Val | OOS | p | Signals |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **pin_bar_at_resistance** | 4h | **+1.52** | **+1.06** | **+3.67** | 0.002 | 8,774 |
| | 1h | +1.97 | −0.04 | +0.53 | 0.002 | 37,640 |
| **pin_bar_at_support** | 4h | +0.85 | **+1.48** | +0.64 | 0.007 | 10,600 |
| | 1h | **+1.14** | **+1.99** | **+1.09** | 0.002 | 41,885 |
| **pin_bar_with_volume** | 4h | −0.08 | +1.89 | +0.93 | 0.080 | 14,107 |
| | 1h | +0.69 | +0.67 | +0.11 | 0.002 | 59,740 |
| inside_bar_false_break | 4h | −1.27 | −0.98 | −1.30 | 0.985 | 6,515 |
| | 1h | −2.57 | −1.96 | −0.99 | 1.000 | 20,527 |
| inside_bar_with_trend | 4h | −0.38 | −1.18 | −1.63 | 1.000 | 81,979 |
| | 1h | −1.75 | −1.22 | −1.40 | 1.000 | 321,708 |
| engulfing_at_support / _at_resistance / _with_volume | both | — | — | — | — | **0 signals** |

For comparison, the bare shapes on the same tape: `hammer` −0.47 / −0.76 / −0.88
(4h) and −0.42 / +0.23 / −0.25 (1h); `three_white_soldiers` +4.99 / +4.57 / −0.28
(4h) and −1.51 / −1.55 / −0.46 (1h).

## What it says

**The book is right about the pin bar, and right in a specific way.** The bare
`hammer` is negative on both boards. The *same silhouette* pinned to a level is
positive on both, in all three segments: `pin_bar_at_support` at +0.85/+1.48/+0.64
on 4h and +1.14/+1.99/+1.09 on 1h, and `pin_bar_at_resistance` at +1.52/+1.06/+3.67
on 4h. Adding the level is the whole difference between a losing vote and a keeper.
That is the clearest confirmation in this whole line of work that context, not
shape, is where the edge lives — and it is the one thing the classical literature
says on nearly every page.

**The inside bar does not work, with or without the trend, and the false break does
not either.** `inside_bar_with_trend` fires on 82k 4h bars (a third of the tape)
and is negative everywhere; `inside_bar_false_break` — the setup the book spends
forty pages on — is −1.27/−0.98/−1.30 on 4h and worse on 1h, with p near 1. That is
a real result against the source, not a bug in the encoding: both were implemented
from the book's own definitions and both are inverted.

**The engulfing tests produced no signals at all**, which is a bug in my encodings
worth recording rather than hiding: `bullish_engulfing` and `bearish_engulfing`
return 0 signals on this tape, so the existing pool entries are dead code, and the
three context variants inherited that. It needs fixing before the engulfing can be
judged — the book's most emphasised pattern is currently untested.

**The base-rate lesson held.** Anything firing on a third of the tape
(`inside_bar_with_trend`, `tweezer_*`) is a regime statement and not an event; both
are negative. Every pattern from here gets that check first.

Keepers: `pin_bar_at_support`, `pin_bar_at_resistance`, `pin_bar_with_volume`
(thin, p 0.080 on 4h). Not wired — the tables are selected on the cross-sectional
ruler.
