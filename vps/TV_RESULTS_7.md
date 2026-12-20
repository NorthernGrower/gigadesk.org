# TradingView page 7 — four more votes on the wide tape

Source read: tradingview.com/scripts/technicalanalysis/page-7/ (2026-12-20). The
board has **13 pages** in all (page 14 redirects to 13), so pages 7–13 remain; this
is page 7. It held 24 scripts, of which four proposed a read the pool did not
have and could be computed from one coin's OHLCV:

- **rmi_14_4** (Adaptable Relative Momentum Index) — the RSI run over *momentum*
  rather than price: the change over 4 bars, then the up/down share of how that
  change itself moves over 14. It reads acceleration where the RSI reads level.
  Below 30 buys, above 70 fades.
- **kalman_trend** (Range Filtered Trend Signals) — a one-dimensional Kalman
  filter on the close (a random-walk state whose gain opens in a clean move and
  closes on noise), with the SuperTrend run on the filtered price instead of the
  raw one, so a wick that never moves the filter cannot flip the trend.
- **hilbert_resonance** (Adaptive Resonance Oscillator) — the dominant cycle by a
  period sweep (6–32 bars) over the demeaned 48-bar window, keeping the period
  whose sine and cosine projections carry the most power; the stochastic of price
  over that period is faded at its extremes. The tape's own beat, not a fixed 14.
- **diamond_pattern** (Diamond Pattern) — a range that opens out to a widest point
  and closes in again (highs and lows both spreading then contracting); a close
  through the contracting edge votes with the break.

Skipped rather than re-priced: equal high/low (already `eqh_eql_break`),
liquidity sweeps (already `liq_sweep_reject`), Hull-EMA levels (already
`hma_trend_50`), plain multiple SMAs, and the AlgoAlpha volume-profile, Fibonacci
and Heatmap scripts whose level logic the pool already carries. Not computable
from one coin's OHLCV: the seasonality calendar, the IST expiry-hour session, the
date-range high/low, the TCP money-management and IBD/Heikin-Ashi presentation
scripts.

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 104 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | p(return) | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |
| **rmi_14_4** | 1h | yes | **3.42** | **3.21** | **4.50** | 0.001 | 0.005 | **55.2%** (50.1%) | **−0.490** | 0.001 | no |
| | 4h | yes | **1.81** | **5.43** | **2.69** | 0.007 | 0.038 | 53.4% (50.3%) | −0.908 | 0.973 | no |
| **hilbert_resonance** | 1h | yes | **3.47** | **1.91** | **2.05** | 0.001 | 0.005 | 53.7% (50.0%) | −0.682 | 0.724 | no |
| | 4h | yes | **2.12** | **0.84** | **3.08** | 0.001 | 0.006 | 52.2% (50.0%) | −0.812 | 1.000 | no |
| kalman_trend | 1h | no | −0.60 | −0.94 | −1.19 | 1.000 | 1.000 | 49.6% (50.0%) | −0.661 | 0.001 | no |
| | 4h | no | 0.13 | −0.97 | −0.48 | 0.998 | 1.000 | 49.7% (50.0%) | −0.603 | 0.001 | no |
| diamond_pattern | 1h | no | −3.26 | −1.87 | −1.42 | 1.000 | 1.000 | 46.6% (50.0%) | −0.681 | 0.563 | no |
| | 4h | no | −1.32 | 1.37 | −2.64 | 0.822 | 1.000 | 49.7% (50.0%) | −0.421 | 0.001 | no |

## The boards after page 7 (104 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 20 | 21 | 2 (`eqh_eql_break` +0.260%, `three_white_soldiers` +0.003%) |
| 1h | 22 | 22 | 0 |

`three_white_soldiers` "pays" at +0.003% a trade, which is nothing: it was
−0.002% on the previous run and both are indistinguishable from zero. It crosses
the FDR line only because the board grew from 100 to 104 candidates and its rank
moved. `eqh_eql_break` remains the one payer with a margin.

## What was kept

Both new votes hold on **both** boards, and they are the strongest reads the wide
tape has produced.

**`rmi_14_4`** is the best single read in the pool: 1h at 3.42 / 3.21 / 4.50 with
3/3 horizons and a **55.2% hit rate against a 50.1% base** (p 0.001, q 0.005), and
its net of −0.490% a trade is the closest anything has come to clearing the 68
bps round trip (gross +0.190%). On 4h its validation edge is 5.43 — the largest
validation figure on any board — though the sample is thin (1,603 trades) and its
out-of-sample settles back to 2.69.

**`hilbert_resonance`** holds at 3.47 / 1.91 / 2.05 on 1h (3/3 horizons, 53.7% hit,
q 0.005) and 2.12 / 0.84 / 3.08 on 4h (2/3, q 0.006). It is the first cycle-based
read to survive: a vote whose window length comes from the tape rather than from
a constant.

`kalman_trend` is negative on validation on both boards and drops out — the
filter smooths, but the smoothed trend adds nothing the pool's other trend votes
do not already carry. `diamond_pattern` fails on train everywhere and out of
sample on both boards, though its 4h gross is significantly positive before cost
(p 0.001, +0.259%) — a real but far-too-small edge that the round trip eats.

## The scanner tables were rebuilt

Both keepers were added to `WEIGHTS_BY_TF` for 1h and 4h and the tables rebuilt
from this run (mean of train and validation edge, rescaled to 100):

| TF | Votes | Engine read train / val / OOS | Hit (base) | Net / trade |
| --- | ---: | --- | --- | ---: |
| 1h | 20 | **3.42 / 1.96 / 1.98** (was 3.23 / 1.85 / 1.91) | 53.9% (50.0%) | −0.665% |
| 4h | 17 | **2.51 / 1.47 / 3.46** (was 2.54 / 1.34 / 3.37) | 52.9% (50.0%) | −0.802% |

p 0.001 on both, and the 1h read holds 3/3 horizons. The rebuild is a small
improvement on 1h everywhere and on 4h's validation and out-of-sample; it still
does not pay its own cost.

## A cost that had to be fixed

The Hilbert sweep, written the obvious way, recomputed 27 periods × 48 bars at
every bar: **5.6 seconds** per coin at 1h, which would have made a 50-coin scan
take five minutes. It now rolls the projection forward with the sliding transform
(the same sum, one complex step a bar) and is bit-identical to the slow version on
three coins — 0 differing votes out of 8,000 bars — at **27 ms**. The whole 1h
direction read fell from 6.6 s to 0.99 s a coin.

The keeper set after seven pages stands at eight: `rmi_14_4`, `hilbert_resonance`,
`vwap_band_revert_20` (1h), `vsa_climax`, `vw_median_osc_50`, `smi_14_3_3`,
`liq_sweep_reject`, `stoch_zscore_50`, plus `eqh_eql_break` as the one payer. Every
one is sub-cost on a bare hold. A measured probability is not a certainty, and not
financial advice.
