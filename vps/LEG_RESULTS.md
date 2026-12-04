# Swing-leg statistics — chasing and horizon

Run: `deno run --allow-read vps/leg_study.ts 4`
Tape: Kraken daily, 24 USD/USDT pairs, 2013-10-24 to 2026-12-04 (the archive plus
the 65 bars pulled after 2026-09-30). 2,008 V3 candidates, $10,000, one position
per coin, 2×ATR stop, 30-bar horizon, 0.68% round trip.

Method: alternate legs from a zigzag confirmed on closed bars, reversal at
**4 ATR** (1.5 ATR was tested first — it produces a leg every few days and says
nothing). Leg size in ATR at its starting pivot, duration in bars. The leg in
progress is ranked against completed legs **of the same direction confirmed
before the signal bar**, so nothing looks ahead.

## Yes: where the breakout sits in its own leg distribution matters

| leg percentile | n | mean net | t | train | validate | OOS |
|---|---:|---:|---:|---:|---:|---:|
| first quarter | 337 | **+10.04%** | 4.37 | +7.4 | +15.1 | +7.8 |
| second quarter | 381 | +5.72% | 2.67 | +2.1 | +13.9 | +4.1 |
| third quarter | 474 | +1.55% | 1.23 | −3.5 | +8.5 | +0.8 |
| last quarter | 93 | **−3.50%** | −1.48 | −4.3 | +4.3 | −5.7 |

Monotonic in the total **and in the out-of-sample column**, correlation −0.128
over 1,285 candidates with a percentile. The static gate the desk uses is not a
substitute: **1,996 of 2,008 candidates sit more than 5% above their 20 EMA**, so
a 5% stretch rule would block essentially every V3 entry.

Threshold sensitivity, honestly: at 1.5 ATR the relationship disappears
(2.87 / 2.98 / 4.35 / 5.23, correlation +0.037); at 6 ATR it is weak and thin
(8.46 / 0.89 / 1.72 / 4.58, only 508 candidates with a sample). 4 ATR is the
scale at which a daily "swing" exists, and the direction of the effect is the
same at 6.

## The usable form is a queue priority, not a filter

Filtering out the late-leg candidates changes nothing: the book takes 269 trades
either way (+$42,336 skipping above the 75th percentile, +$46,340 skipping above
the 90th). The bad tail is rarely the trade that gets a slot, so removing it
removes nothing. But when several setups fire on the same bar and there are
fewer slots than setups, **the order they are considered in is the decision**:

| variant | n | win% | profit | maxDD | PF |
|---|---:|---:|---:|---:|---:|
| control (30-bar hold) | 269 | 34.9 | +$46,340 | 27.8% | 2.03 |
| **queue: earliest leg first** | 268 | 34.3 | **+$58,868** | 27.7% | 2.13 |
| queue: latest leg first | 273 | 34.4 | +$44,843 | 28.6% | 1.98 |

+$12,528 (+27%) on the same trade count, with drawdown unchanged and a better
profit factor. The opposite ordering lands slightly *below* control, so the sign
is the mechanism, not noise in the ordering itself.

**It holds in all three segments:** train +$18,803 (control +$17,935), validate
+$2,591 (+$1,816), out of sample +$5,771 (+$4,855). By year it is concentrated in
2021 (+$2,348 against +$1,924) and 2024 (+$4,485 against +$1,948), and it gives
back in 2023 (+$2,294 against +$3,163). Not uniform, but the direction is
consistent where it has room to act.

## No: leg duration as the hold

A typical leg at 4 ATR is 9 daily bars; at 6 ATR, 5. Holding for the typical leg
instead of 30 bars makes less money (+$33,455 at 4 ATR, +$43,105 at 6 ATR,
against +$46,340), with more drawdown. The 30-bar hold is not the wrong length —
the leg statistic is simply not a hold-length estimator on this timeframe.

## Forward window

Three candidates after 2026-09-30, two trades, both stopped before the queue
could matter. Nothing to read. The forward column of the bucket table shows
−10.1 and −12.4 for the first two quarters: two losing trades, not a reversal of
the historical shape.

## Verdict

- **Shipped, always on:** between two V3 setups competing for the same slot, the
  one earlier in its own leg distribution goes first. It costs one cheap series
  per coin (`shared/legs.ts`), and changes no stop, size, filter or exit. Setups
  that are not V3 keep their score order, so the change is confined to the
  comparison that was measured.
- **Rejected:** the percentile as a hard filter (it removes almost nothing), and
  leg duration as a per-coin horizon (it loses money).
- **Not proven forward**: two trades in the extension window say nothing.

Nothing is wired in. The archive is untouched; the extension is a separate
folder.
