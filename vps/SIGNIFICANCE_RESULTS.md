# Significance — is any of it real, and does any of it pay?

Two rulers over the whole indicator pool: a block-permutation null on the hit rate
(the old ruler), and a second null on what a desk would actually *collect*.

Research only. No desk reads anything here; nothing is wired in.

---

## Why a second ruler

Every board in this folder ranks ~65 candidates by **hit rate** — was the vote
right more often than chance. The first run of this harness showed that is not the
same question as "did it pay":

| TF | Significant on hit rate | Of those, positive gross return |
| --- | ---: | ---: |
| 1d | 0 | 0 |
| 4h | 8 | 3 |
| 1h | 6 | 1 |

A mean-reversion read is right small and wrong big. It can hold a solid hit-rate
edge and lose money on every clean measurement, and the hit-rate ruler cannot see
it. So the fix was to price the same votes: one position at a time, entered on the
vote's bar, held for a horizon, paying 68 bps a round trip — then put the same
block-permutation null behind *that* number, so a vote has to clear chance and pay.

---

## What the fix found

**Almost nothing pays.** After cost, across all three timeframes, **one candidate
out of 65 does**: `three_white_soldiers` on 4h (+0.08% per trade, p = 0.002,
q = 0.01). Everything else that is statistically significant is losing money.

The engine is the clearest case. On 1h and 4h it is *significantly* better than
chance on direction (p = 0.001) and *significantly* unable to pay (net −0.70% and
−0.78% per trade, p = 0.92 and 1.000 — it beats chance in the wrong direction).

### Does a longer hold fix it?

The obvious objection is that a 3-bar hold is too short to clear a 0.68% cost. On
1h a 3-bar move averages 0.74% — thinner than the fee. So the scan was run holding
the engine's own votes for 3 to 100 bars:

| TF | Hold | Trades | Gross / trade | Net / trade |
| --- | ---: | ---: | ---: | ---: |
| 1d | 3 | 218 | +0.583% | −0.097% |
| 1d | 5 | 196 | +1.254% | +0.574% |
| **1d** | **10** | **155** | **+3.168%** | **+2.488%** |
| **1d** | **20** | **111** | **+4.865%** | **+4.185%** |
| **1d** | **30** | **92** | **+6.071%** | **+5.391%** |
| 1d | 50 | 64 | −0.914% | −1.594% |
| 1d | 100 | 37 | −13.019% | −13.699% |
| 4h | 3 | 14,675 | −0.099% | −0.779% |
| 4h | 10 | 5,400 | −0.303% | −0.983% |
| 4h | 30 | 1,989 | −0.146% | −0.826% |
| 4h | 100 | 625 | −2.870% | −3.550% |
| 1h | 3 | 13,296 | −0.018% | −0.698% |
| 1h | 10 | 5,026 | −0.051% | −0.731% |
| 1h | 30 | 1,896 | −0.132% | −0.812% |
| 1h | 100 | 601 | +0.130% | −0.550% |

The answer splits cleanly, and it is not the answer the hit-rate table gave:

- **1h and 4h never pay, at any hold.** Gross per trade stays at or below zero
  from 3 bars to 100. This is not a fee problem — lengthening the hold does not
  rescue it, because the gross edge is itself ~zero. On intraday, the engine's
  direction edge does not translate into payoff at all.
- **Daily pays, and only in a band.** +2.5% to +5.4% net per trade from a 10 to a
  30-bar hold, then it goes badly negative by 50-100 bars. Note the trade-off: 155
  trades at the 10-bar hold, 92 at 30.

That is the reverse of what the hit-rate boards said. Daily had **zero** candidates
survive FDR on hit rate — and it is the only timeframe whose votes pay. Its edge is
small in hit-rate terms and large in payoff terms, which is exactly the blind spot
the first ruler has.

---

## The two rulers disagree, and that is the result

| | Hit-rate verdict | Return verdict |
| --- | --- | --- |
| 1d | nothing significant | **the engine pays +2.5 to +5.4% net per trade at a 10-30 bar hold** |
| 4h | 8 significant | 1 pays (`three_white_soldiers`), engine loses |
| 1h | 6 significant | none pays, engine loses |

Neither ruler is wrong. They measure different things, and the folder has only ever
had the first one. A candidate should now have to clear both before it reaches a
desk — and on this tape almost nothing does.

---

## How the tests work

Both nulls permute **blocks of consecutive bars**, not individual bars, so each
vote keeps its own clustering and the tape keeps its autocorrelation. Blocks are at
least the longest horizon, so overlapping signals cannot be pulled apart. p is
one-sided: how often re-pairing the vote's blocks with other stretches of the same
tape matched or beat the real result. Benjamini-Hochberg then controls the false
discovery rate across the whole board.

One trap is worth recording because it cost a debugging round: permuting blocks and
summing per-block products gives the **same total for every permutation** — it
reports p = 1 for a perfect forecast and p = 0 for noise. Both nulls have to be
cross-block re-pairings (a Gram matrix of vote block × outcome block).

`vps/significance_selftest.ts` pins all of it — 52 assertions, including 200 random
walks whose p-values must be uniform (mean 0.5), a planted edge that must be
caught, a forecaster that must clear the return null while noise must not, and the
identity permutation reproducing the real P&L exactly.

---

## Limits, stated plainly

- **Two of the three tapes are short.** The 1h cache holds 1.9 years (from
  2025-02-04), daily 3 years (from 2023-11-29); only 4h reaches 2018. Each board was
  judged on the tape it was built on rather than backfilling a longer one — a
  verdict about a different dataset would be worse than a thin verdict. The daily
  band above rests on 3 years and 92-155 trades; that is the number to re-run first.
- **The return sample is smaller than a full replay's.** A trade that crosses a
  block boundary cannot survive a permutation, so it is dropped. Trade counts are
  reported on every row for this reason.
- **80 blocks per segment.** The null expresses alignment at a scale of weeks, not
  regimes. A vote whose edge comes from one slowly drifting trend is the one thing
  it cannot separate from skill.
- **One horizon for the return null** (3 bars, the shortest). The horizon scan covers
  the rest.
- **No stops, no sizing, no slots.** The return ruler is a bare hold to horizon,
  which is deliberately simpler than the desk. A candidate that fails here would not
  be rescued by the desk's exits; one that passes still has to clear the desk's own
  exit simulation.

---

## What I would do with this

1. Nothing in the desk changes. This is measurement.
2. **The daily engine is the only thing here with a real payoff edge**, and it is the
   one the hit-rate ruler rejected. That contradiction is worth resolving before
   anything else is built.
3. Re-run with a full-length daily cache. 3 years and ~100 trades is thin for a
   band that swings from +5% to −14% per trade.
4. The intraday read needs its gross edge fixed, not its fees reduced. No hold
   length rescues it.
5. Any candidate still standing should go through the desk's own exit simulation
   next. Neither of these rulers models a stop.

A measured probability is not a certainty, and not financial advice. This harness
places no orders and holds no keys.