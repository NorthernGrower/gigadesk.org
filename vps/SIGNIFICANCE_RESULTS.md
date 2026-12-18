# Significance — is any of it real, and does any of it pay?

Two rulers over the whole indicator pool: a block-permutation null on the hit rate
(the old ruler), and a second null on what a desk would actually *collect*.

Research only. No desk reads anything here; nothing is wired in.

---

## What changed since the first run

The first pass was judged on whatever tape the cache happened to hold, and two of
the three were short: 1h held 1.9 years, daily 3 years, only 4h reached 2018. The
daily verdict in particular — "nothing is significant, and the engine does not pay"
— rested on 1,114 bars. The study now tops a short cache up backwards on request
rather than trusting it, so this run is on **2018-12-01 → 2026-12-17** for all three
boards (2,939 daily bars, 17,629 4h, 70,477 1h; SOL starts 2020-08-11 as Binance has
no earlier tape). The candidate pool also grew to 73 with the review batch.

That re-run **reverses the daily headline**, which is the main result below.

---

## The two rulers on the full tape

| TF | Candidates | Pay after cost (FDR 0.1) | Significant on hit rate | The engine |
| --- | ---: | ---: | ---: | --- |
| 1d | 73 | **10** | 0 | pays **+1.10%/trade**, p 0.001, q 0.003 |
| 4h | 73 | 1 | 9 | loses −0.78%/trade, p 0.999 |
| 1h | 73 | 0 | 13 | loses −0.68%/trade, p 0.274 |

The daily board pays and still fails on hit rate. FDR-controlled. That is exactly
the blind spot the first run identified — mean reversion is right small and wrong
big — except now it lands on **daily**, not on 4h/1h.

### Daily: what pays

Ten candidates clear the return null after 68 bps, all read at the shortest (3-bar)
horizon, all with gross positive:

| Candidate | Net / trade | Gross / trade | p(return) | q(return) | Trades |
| --- | ---: | ---: | ---: | ---: | ---: |
| `v3_engine_1d` | +1.097% | +1.777% | 0.001 | 0.003 | 521 |
| `keltner_break_20_2atr` | +0.888% | +1.568% | 0.001 | 0.003 | 556 |
| `bb_breakout_20_2` | +0.867% | +1.547% | 0.001 | 0.003 | 643 |
| `donchian_break_20` | +0.850% | +1.530% | 0.001 | 0.003 | 613 |
| `chop_14_trend` | +0.830% | +1.510% | 0.002 | 0.005 | 467 |
| `bb_squeeze_break` | +0.692% | +1.372% | 0.008 | 0.019 | 208 |
| `cmf_20` | +0.267% | +0.947% | 0.001 | 0.003 | 2,490 |
| `ultimate_osc_7_14_28` | +0.184% | +0.864% | 0.001 | 0.003 | 3,105 |
| `ema_stack_9_21_50` | +0.051% | +0.731% | 0.001 | 0.003 | 2,485 |
| `schaff_trend_cycle` | +0.012% | +0.692% | 0.001 | 0.003 | 3,038 |

The last two clear the null but net almost nothing: they are a hair above their own
cost, and should be read as "the fee is paid", not as an edge. `three_white_soldiers`
— which was the one candidate worth considering on the three-year tape — does not
survive here (p 0.097, q 0.177, 58 trades), and `vps/SIGNIFICANCE_HOLDOUT.md` shows
it decaying badly out of sample.

### The horizon scan, on the full tape

Holding the composed engine's own votes, one position at a time, net of 68 bps:

| TF | 3 bars | 10 bars | 20 bars | 30 bars | 50 bars | 100 bars |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **1d** | +1.08% | +2.48% | +4.85% | **+8.00%** | −0.06% | +22.45% |
| 4h | −0.78% | −0.98% | −1.19% | −0.83% | −1.68% | −3.55% |
| 1h | −0.68% | −0.74% | −0.76% | −0.59% | −0.82% | −1.20% |

The 3-year tape gave +2.49 / +4.19 / +5.39 at 10 / 20 / 30 bars. The 8-year tape
gives **+2.48 / +4.85 / +8.00** — the band is not a small-sample artifact, it is
larger with more data. The 100-bar figure of +22% is 90 trades and should not be
read as a signal; at 50 bars the same read is flat to negative.

---

## Attribution: is the daily payoff the read, or the drift?

`vps/significance_attribution.ts` splits every trade exactly:

    mean(v·r) = cov(v, r) + mean(v)·mean(r) = alpha + tilt · drift

On the fitted part (first three quarters) the engine's positions carry a tilt of
**+0.202** — net long — so part of any daily net is the market's own rise. The split:

| TF | Hold | Net | Drift | **Alpha** | OOS trades | OOS net | OOS alpha |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1d | 10 | +2.48% | +0.63% | **+1.85%** | 125 | +2.45% | **+2.42%** |
| 1d | 20 | +4.85% | +0.77% | **+4.08%** | 94 | +3.56% | **+3.60%** |
| 1d | 30 | +8.00% | +1.62% | **+6.37%** | 77 | +1.32% | +1.36% |
| 1d | 50 | −0.06% | +3.03% | −3.09% | 49 | −2.00% | −0.53% |
| 4h | 10 | −0.98% | −0.04% | −0.94% | 1,846 | −0.61% | −0.62% |
| 1h | 10 | −0.74% | −0.01% | −0.73% | 7,181 | −0.73% | −0.73% |

The daily edge survives the attribution: at a 10- and 20-bar hold the alpha is
**larger than the drift**, and it holds on the untouched quarter (+2.42% alpha at 10
bars, +3.60% at 20) where the market's own move contributed essentially nothing
(0.02% and −0.04%). Drift is not what is paying.

At 4h and 1h there is no drift to attribute to and no alpha either: the read is
worth about what the fee costs, at every horizon.

---

## Do the fitted winners survive the untouched quarter?

`vps/significance_holdout.ts` prices every candidate on the fitted part and on the
last quarter, side by side:

| TF | Fired | Pay on the fitted part (10 bars) | Still pay out of sample | Beat their fitted figure |
| --- | ---: | ---: | ---: | ---: |
| 1d | 69 | 46 | **29 of 46** | 2 |
| 4h | 69 | 3 | 0 of 3 | 0 |
| 1h | 69 | 0 | — | — |

Four candidates never fire at a 10-bar hold and are excluded from both the counts
and the tables.

Two things fall out of this, and they point in opposite directions:

- **The daily board generalises better than its search width deserves.** 29 of 46
  fitted positives keep paying out of sample. For a pool this wide that is a
  real signal, not luck.
- **But almost every one of them loses most of its margin, and 46 of 69 paying on
  the fitted part is the more telling number.** A tape that hands a positive result
  to two thirds of a mixed candidate pool is an easy tape, not a pool of good reads.
  The daily edge is real; the individual candidates are not distinguishable.

The one clean exception is the composed engine: fitted +2.48%, out of sample
+2.45% at 10 bars — no decay at all. `three_white_soldiers` is the opposite: fitted
+9.57%, out of sample +2.37% (−7.2 points), and at 30 bars it gives back 18 points,
while on 4h it loses on the holdout at every hold. That is the signature of a
fitted pattern, and it settles what to do with the three-year tape's 4h winner.

---

## What this means for the desk

1. **Nothing is wired in and nothing changes today.** This is measurement.
2. **The daily read is the one with a measurable payoff**, and it is the composed
   engine, not any single candidate. Its alpha survives the drift attribution and
   does not decay out of sample. That makes the daily table — the one the hit-rate
   ruler rejected — the place to look for the next real edge.
3. **The 4h/1h boards are still measurable on direction and still cannot pay.** The
   8-year tape does not change that: gross per trade stays at or below zero at every
   horizon. It is a signal problem, not a fee problem.
4. **`three_white_soldiers` should not be promoted** on the strength of the 4h
   result — it does not clear the return ruler on the full tape (q 0.177), decays
   7 points out of sample on daily, and loses on the 4h holdout at every hold.
5. **The daily band is 10 to 30 bars.** At 50 the read is flat and at 100 it rests
   on 90 trades. A desk rule derived from this should hold ~10–30 daily bars, which
   is a swing horizon, not the desk's current one.

---

## How the tests work

Both nulls permute **blocks of consecutive bars**, not individual bars, so each
vote keeps its own clustering and the tape keeps its autocorrelation. Blocks are at
least the longest horizon, so overlapping signals cannot be pulled apart. p is
one-sided: how often re-pairing the vote's blocks with other stretches of the same
tape matched or beat the real result. Benjamini-Hochberg then controls the false
discovery rate across the whole board.

The null also preserves each vote's long/short mix, which is why the drift
attribution is a separate question and not something a p-value settles.

One trap is worth recording because it cost a debugging round: permuting blocks and
summing per-block products gives the **same total for every permutation** — it
reports p = 1 for a perfect forecast and p = 0 for noise. Both nulls have to be
cross-block re-pairings (a Gram matrix of vote block × outcome block).

`vps/significance_selftest.ts` pins all of it — 52 assertions, including 200 random
walks whose p-values must be uniform (mean 0.5), a planted edge that must be caught,
a forecaster that must clear the return null while noise must not, and the identity
permutation reproducing the real P&L exactly.

---

## Limits, stated plainly

- **The untouched quarter is one quarter.** 29 of 46 surviving is a good sign on one
  188-day stretch, not a second independent tape. The next step is a rolling
  walk-forward, not a bigger claim.
- **The return sample is smaller than a full replay's.** A trade that crosses a
  block boundary cannot survive a permutation, so it is dropped. Trade counts are
  reported on every row for this reason.
- **80 blocks per segment.** The null expresses alignment at a scale of weeks, not
  regimes. A vote whose edge comes from one slowly drifting trend is the one thing
  it cannot separate from skill.
- **One horizon for the return null** (3 bars, the shortest). The horizon scan and
  the attribution pass cover the rest.
- **No stops, no sizing, no slots.** The return ruler is a bare hold to horizon,
  deliberately simpler than the desk. A candidate that fails here would not be
  rescued by the desk's exits; one that passes still has to clear the desk's own
  exit simulation.
- **Nothing here is net of funding**, which matters for any perp expression of a
  10–30 bar hold.

---

## What I would do next

1. Walk the daily engine forward in rolling windows instead of one 75/25 split.
   That is the only way to turn 29-of-46 into a number worth acting on.
2. Run the daily 10–30 bar read through the desk's own exit simulation — stops,
   slots, the loss cap — before it goes anywhere near a rule.
3. Leave 4h and 1h alone until the gross edge is fixed. No hold length rescues them.
4. Do not promote `three_white_soldiers`, on either timeframe.

A measured probability is not a certainty, and not financial advice. This harness
places no orders and holds no keys.
