# Taker flow — batch 15, the input the cache has held unused

2026-12-22. Every vote in the pool up to now reads price and *total* volume, which
says how much traded but not who was taking. Binance klines carry the base volume
the taker bought (column 9, stored as `tb` since the first pull), so `2·tb − v` is
the signed net taker flow of a bar and `(2·tb − v)/v` its imbalance. That is the
"volume inflow" a discretionary trader reads, and it needed no new data.

One vote was made for this and lost on this tape (`taker_buy_share_10`), but it was
the crude version: a ten-bar share with a 55% line. These seven are the ways a
volume reader actually uses the flow.

48 coins, 50/25/25 split, 400 block permutations.

| Vote | TF | Train | Val | OOS | p | Signals |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **taker_divergence** | 4h | **+0.78** | **+1.27** | **+2.77** | 0.002 | 157,631 |
| | 1h | **+1.38** | **+1.35** | **+1.22** | 0.002 | 585,994 |
| taker_absorption | 4h | −3.97 | **+3.06** | **+1.68** | 0.788 | 496 |
| | 1h | −1.34 | +0.57 | −1.28 | 0.945 | 6,176 |
| taker_imbalance_14 | 4h | −1.22 | **+1.17** | **+2.19** | 0.743 | 3,036 |
| | 1h | −0.02 | −1.07 | +0.19 | 0.516 | 33,696 |
| taker_delta_slope_20 | 4h | −0.26 | −0.19 | −0.27 | 1.000 | 427,212 |
| taker_flow_zscore | 4h | −0.81 | −1.24 | −2.54 | 0.988 | 11,125 |
| rvol_breakout | 4h | +0.12 | −2.49 | −4.70 | 0.963 | 13,790 |
| trend_persistence_20 | 4h | −1.93 | −1.36 | −2.68 | 1.000 | 82,655 |
| for reference: `cvd_slope_10` | 4h | −0.88 | −0.72 | −1.54 | 1.000 | 427,740 |
| `taker_buy_share_10` | 4h | +1.18 | −0.31 | −0.38 | 0.217 | 23,997 |
| `volume_surge_dir` | 4h | +0.02 | −1.11 | −1.49 | 0.903 | 31,120 |

## What it says

**One clear winner: `taker_divergence`.** Price up while cumulative taker flow is
down (and the mirror) is positive on train, validation *and* the untouched quarter
on **both** boards, at p 0.002, with the largest sample of anything in this batch
(586k signals on 1h). It is also the one form the owner described — following the
money rather than the price. It is the strongest single vote found since
`pin_bar_at_support`, and unlike the pin bar it fires often enough to rank.

**The rest of taker flow does not work, and two of them are inverted.** The raw
delta slope is flat-to-negative with 427k signals (it is nearly a coin flip), the
flow z-score is negative on all three segments, and `rvol_breakout` —
twice-normal volume through a 20-bar range, the most textbook read in the batch —
is −3.37/−3.38/−3.51 on 1h and −2.49/−4.70 out of sample on 4h. `trend_persistence_20`
is negative everywhere too.

**`taker_absorption` and `taker_imbalance_14` are unstable, not keepers.** Both look
good out of sample (+1.68 and +2.19 on 4h) but are *negative on train* (−3.97 and
−1.22), with 496 and 3,036 signals. A pattern that loses on the fitted part and wins
on the quarter is the shape of luck, not of an edge.

**What this says about the "humans beat this" question.** Volume inflow is a real
signal, but only in its divergence form: the flow disagreeing with the price. The
raw level of the flow, its slope, its z-score and its breakouts carry nothing on
this tape. So the part of the human edge that is "reading the volume" is not that
they *see* the flow — we can see it too — it is that they only act when it
contradicts the tape.

Not wired. `taker_divergence` needs to go through the cross-sectional screen before
it could enter a table, because the tables are ranked, not timed.
