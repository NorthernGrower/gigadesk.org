# Structure study — a swing-based range on V3's own candidates

Run: `deno run --allow-read vps/structure_study.ts` · reader: `vps/structure_core.ts`
Tape: Kraken daily, 24 USD and USDT pairs, 57,843 bars. Cost 0.68% round trip.
Entry at the next open, 2xATR stop, 30-bar horizon. Split 50/25/25 by bar time.

## The reader works

| | ranges per 1000 bars |
|---|---:|
| `shared/wyckoff.ts` (range resolved the bar after the climax) | 339.2 |
| `structure_core.ts` (confirmed swings, real reaction, tests, invalidation) | **14.3** |

A range every ~70 bars is physically possible; one every three bars was wick
noise. The 17-check self-test pins the difference: the reaction is found over a
window, not on the next bar, and 5 internal swings are counted as tests.

## Nothing about the range separates V3's trades

2,005 V3 candidates. **1,689 of them (84%) had no range open at all** and that
bucket carries the edge on its own.

| bucket | n | mean net | t | train | valid | OOS |
|---|---:|---:|---:|---:|---:|---:|
| no range | 1689 | +3.89% | 4.31 | +1.2 | +9.0 | +1.7 |
| distribution, lower half | 23 | +3.03% | 0.63 | +0.1 | +13.6 | – |
| distribution, upper half | 195 | +9.09% | 2.54 | +6.9 | +14.1 | **−2.1** |
| accumulation, young | 20 | −0.70% | −0.17 | −2.8 | +8.9 | −17.0 |
| accumulation, mature, at support | **0** | – | – | – | – | – |
| accumulation, mature, at resistance | 41 | +8.04% | 1.52 | +40.3 | +3.1 | −8.6 |

The empty row is the finding. **V3 enters on breakouts, so it is never at the
bottom of a mature accumulation range** — the one place Wyckoff says to buy. The
two ideas are structurally opposite, and the bucket that would justify the
support boost cannot exist.

Volume score is inverted (0–1: +8.82%, n=239 · 2: −2.62%, n=29 · 3: +1.23%,
n=6). A failed distribution is worse than the rest (733 candidates, +3.52%
against +4.98%). Mature upthrust: 21 candidates, +0.19%, t 0.03.

## The $10,000 portfolio

1% risk a trade, five slots, one position per symbol, long only.

| variant | n | win% | mean% | equity | maxDD | PF |
|---|---:|---:|---:|---:|---:|---:|
| V3 only (baseline) | 294 | 33.0 | 7.22 | **$43,951** | 34.7% | 1.83 |
| no distribution ranges | 292 | 32.9 | 7.44 | $45,575 | 34.3% | 1.85 |
| mature accumulation only | 265 | 32.5 | 6.31 | $35,712 | 31.2% | 1.70 |
| structure sized, same trades | 294 | 33.0 | 7.22 | $41,912 | 35.6% | 1.83 |
| after a failed distribution | 294 | 33.0 | 7.22 | $44,349 | 40.3% | 1.83 |
| volume score sized | 294 | 33.0 | 7.22 | $42,470 | 32.5% | 1.83 |

The best variant beats the baseline by $1,624 — 3.7%, on two fewer trades. That
is noise, not an edge. Every variant that shrinks the book loses money, and the
one that adds size after a failed distribution pays for it in drawdown (40.3%).

Baseline by segment: train +10.50% (165 trades), validate +2.42% (93), out of
sample **+4.58% (36)**. The edge is weaker on this wider universe than the +8.42%
on 63 trades that V3 was promoted on, and front-loaded.

## Verdict

Rejected as a V3 qualifier. The schematic gave us a better *description* of
structure, and the description does not predict V3's outcomes: the buckets that
looked good on train and validation faded out of sample, the one bucket worth
having has no trades in it, and the $10k difference is inside noise.

Kept: `structure_core.ts` as the reader (14.3 ranges per 1000 bars is a usable
description of a chart), and the by-distance discipline. Nothing is wired in.

## What the numbers suggest testing next, if anything

- **The 84%.** V3's edge lives entirely in candidates with no range open. That is
  a statement about breakouts from quiet tape, and it is testable as a filter on
  volatility compression rather than on Wyckoff labels — a different, cheaper idea.
- **Stop levels from the range** (`upgrade.ts:structureStop`) were never priced
  here, because the bucket evidence argues against the labels first. If a range's
  edge is worth anything it is as a place to put a stop, and that needs its own
  measurement against the 2xATR stop.
