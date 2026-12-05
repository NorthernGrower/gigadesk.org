# Ranking V3's queue, and freeing slots from stalled trades

Run: `deno run --allow-read vps/ranking_study.ts`
Tape: Kraken daily, 24 USD/USDT pairs, 2013-10-24 to 2026-12-04, 2,008 V3 candidates.
Harness is `vps/leg_study.ts`: V3 loose profile with the real BTC gate, next-open
entry, 2xATR stop at the signal close, 30-bar hold, one position per coin, 1% risk,
five slots, 0.68% round trip, $10,000. Split 50/25/25 by candidate time. Every
feature is read from bars up to and including the signal bar.

The bar a ranking had to clear: beat the live leg queue in train, validation **and**
out of sample, then hold at 1.8x cost. Scanner score is not tested: the tape does not
carry the live scan's inputs.

## 1. Ranking matters, and how much

On the control book (no queue order) **695 of 2,005 candidates (35%) were skipped
because the slots were full**; 418 bars had more than one setup and 353 had more
setups than free slots. That is the room a queue order has to work in.

## 2. Queue orders, $10,000, entries to 2026-09-30

| variant | n | win% | profit | maxDD | PF | train | valid | oos |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| control (no order) | 269 | 34.9 | +$46,340 | 27.8% | 2.03 | +$17,935 | +$1,816 | +$4,855 |
| **leg queue (live)** | 268 | 34.3 | **+$57,842** | 28.5% | 2.13 | +$18,363 | +$2,459 | +$5,770 |
| extension over prior high, low first | 267 | 34.8 | +$60,616 | 27.7% | 2.14 | +$18,934 | +$2,792 | +$5,656 |
| extension, high first (reverse) | 275 | 33.5 | +$44,440 | 31.6% | 1.94 | +$14,824 | +$1,941 | +$4,889 |
| blend: extension + volume | 266 | 35.0 | +$60,119 | 27.2% | 2.15 | +$19,245 | +$2,797 | +$5,390 |
| breakout-bar volume, high first | 272 | 34.6 | +$55,570 | 27.9% | 2.08 | +$19,138 | +$2,333 | +$5,318 |
| 20d dollar volume, high first | 266 | 34.2 | +$55,143 | 28.0% | 2.09 | +$17,184 | +$2,930 | +$4,871 |
| 20d return vs BTC, high first | 274 | 34.3 | +$54,944 | 27.2% | 2.04 | +$17,850 | +$2,406 | +$5,479 |
| bars since last setup, high first | 267 | 35.6 | +$51,431 | 27.7% | 2.13 | +$21,866 | +$1,399 | +$5,571 |
| ATR % of price, high first | 271 | 34.3 | +$52,675 | 26.8% | 2.03 | +$17,271 | +$2,348 | +$5,582 |
| leg percentile, reverse | 270 | 34.1 | +$45,706 | 28.0% | 2.02 | +$18,686 | +$1,323 | +$4,956 |

(The other directions of each feature are in the run output; all but extension
low-first, which is in the table, are below the live queue.)

**No feature clears the bar.** The two closest are extension (low first) and the
extension + volume blend: both beat the live queue in train and validation and
lose to it out of sample (−$114 and −$380). Their gain over the live queue is
+$2,774 (+4.8%) and +$2,277, picked as the best of fourteen orders, which is inside
what picking a winner from fourteen produces by chance.

**The reverse loses for the leg percentile and for extension**, so those two are
real orderings. Extension and the leg percentile both measure how far the move has
already run, which is why one adds so little to the other. For every other feature
the "high first" order beats the control but not the live queue, and none of them
is ahead of the live queue in more than one window.

The combination was chosen from train and validation only (extension + volume) and
is the one row above.

## 3. Freeing a slot from a stalled trade

When the slots are full and a setup in the first half of its leg distribution is
waiting, close the weakest open trade at the next open, only if it is stalled (two
bars old, under +0.25R at yesterday's peak).

| variant | n | profit | maxDD | PF | train | valid | oos | 1.8x cost |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| leg queue | 268 | +$57,842 | 28.5% | 2.13 | +$18,363 | +$2,459 | +$5,770 | +$49,733 |
| leg queue + rotate stalled | 274 | **+$64,969** | 28.8% | 2.22 | +$21,980 | +$2,397 | +$5,697 | +$55,791 |
| leg queue + failed exit 0.25R | 296 | +$55,715 | 27.0% | 2.18 | +$22,961 | +$2,339 | +$3,843 | +$47,118 |
| leg queue + failed + rotate | 296 | +$55,715 | 27.0% | 2.18 | +$22,961 | +$2,339 | +$3,843 | +$47,118 |

Rotation adds +$7,127 (+12%) and still leads at 1.8x cost, but it fired **9 times
in 12.9 years**, the gain is all in train (+$3,617 in the train window against −$62 in validation and
−$73 out of sample; the full-window +$7,127 compounds on top of that), and 2021
alone carries +$1,578 of it. Nine events and one
window is not something to put on a desk. It is on the bench.

## 4. The finding that matters more: the failed-breakout exit does not add to the leg queue

On the control book the failed exit made +$16k (the combined study). On top of the
live leg queue it **loses $2,127** and its out-of-sample figure falls from +$5,770 to
+$3,843. The queue already routes slots to early-leg setups, so a stalled trade is
less often blocking a better one, and the exit's remaining effect is cutting trades
that would have recovered.

Caveat on the comparison: this harness closes a stalled trade when its close is
under the **entry**, as `leg_study.ts` does; the shipped rule closes it under the
**breakout level**. They are close but not identical, so this is a strong hint, not
a measurement of the shipped code.

## Verdict

- **Live leg queue stays.** Nothing beat it in all three windows.
- **Extension over the prior high** is the only candidate worth a forward read: its
  reverse loses by $16k and it leads in train and validation. Not shipped.
- **Rotation of stalled trades**: bench, nine events.
- **The failed-breakout exit stays off.** It was already off by default; this says it
  should not be switched on while the leg queue runs, until a forward read says so.
- No code changed. The per-book ranking switch was only to be built if a ranker passed.

## Differences from the live queue to know about

A candidate with no readable leg percentile is placed last here; `leg_study.ts`
treated it as 0.5 and the shipped comparator leaves it in score order. That is the
likely reason the live queue reads +$57,842 here against +$58,868 in
`LEG_RESULTS.md`; I did not isolate it.
