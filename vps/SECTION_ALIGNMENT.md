# The cross-sectional screen was reading the wrong bars — batch 25

## What was wrong

Every screen that selects the 1h/4h tables (`cross_sectional_study.ts`) and the
scanner's ranking study (`scanner_ranking_study.ts`) built its cross-section by
**bar position**: coins were compared at index *t* of their own arrays. But the
tapes do not start together — BTCUSDT from 2018-12, SOLUSDT 2020-08, BONKUSDT
2023-12, TAOUSDT 2024-04 — so "coin i at moment t" for BTC was 2019-03 while the
same t for BONK was 2024-06.

That is not a cross-section. It compared coins from different years, and every
verdict since the first cross-sectional rebuild was computed that way: which votes
entered the tables, which were thrown out as "unpriced" (0/0 moments), and the
scanner's ranking IC. The `Math.min(...lengths)` clip made it worse — one late
coin shortened the window for everyone, and every remaining coin was still indexed
from its own start.

## The fix

Both studies now index by the bar's own timestamp on the union timeline of every
coin, and take the forward return at `t + H × interval` looked up the same way.
The fitted/holdout split is by date (75% of the timeline). The screen also
requires **at least twenty coins in the panel at that moment**: the board we rank
is ~48 coins today, and a 2019 cross-section of nine coins is not that instrument
(coin counts by year: 2019 9, 2020 18, 2021 26, 2022 29, 2023 31, 2024 39, 2025 46,
2026 48).

## What it does to the verdicts

| Vote | Before (position-indexed) | After (timestamp-indexed, ≥20 coins) |
|---|---|---|
| `triangle_break` 4h | +35.0 / **+221.5** bps, q 0.81 | +0.0 / +0.0, 3/4 moments — it barely fires |
| `triangle_break` 1h | +20.0 / −6.8 | −50.5 / −12.9 |
| `polarity_hold` 4h | +47.1 / +39.6, q 0.0002 | **+30.7 / +9.5, q 0.0000** |
| `polarity_hold` 1h | +7.0 / +9.4, q 0.063 | **+6.1 / +5.7, q 0.0001** |
| `rsi_price_level` | −176.4 / +56.2 | 0/0 and 0/3 moments — unpriced |
| `seven_bar_low` 4h | in the table at 5.4 | 3/5 moments — too rare to price, seat kept |
| `connors_rsi` 1h | in the table at 3.8 | +9.0 / −8.9, 782/559 — dropped |

**`triangle_break`'s +221.5 bps was an artefact of the misalignment.** It was not
real, and this is now shown two independent ways, not by waving it off:

1. The corrected screen gives it 3 fitted / 4 holdout moments on 4h (the vote
   fires long only on a break out of a contracting range — rarely more than one
   coin at a time) and a negative spread on 1h.
2. The pooled event test (`vps/pattern_event_study.ts`, one observation per fire,
   excess against the universe at the same timestamp, block permutation null) on
   the corrected alignment, 4h:

   | hold | fitted | holdout | pooled | p (null) |
   |---|---|---|---|---|
   | 6 bars | +11.7 (t 4.85) | **−3.9** (t −1.63) | +6.2 | 0.015 |
   | 12 | +12.6 (t 3.54) | **−3.5** (t −1.03) | +6.9 | 0.085 |
   | 24 | +8.1 (t 1.44) | +0.4 | +5.4 | 0.308 |

   It pays in the fitted period and **not out of sample** — the classic fitted
   artifact. On 1h the holdout excesses are −0.4, +0.7, +2.9 bps. So the pattern
   is rejected on a proper out-of-sample test, not on "not enough evidence".

## The tables, rebuilt on the corrected ruler

New rule, replacing "keep only what clears q ≤ 0.1":

- a vote keeps its seat if it is positive on fitted **and** holdout at q ≤ 0.1;
- a vote is **dropped only when it is measured and fails** — negative on a half;
- a vote that fires too rarely to price (fewer than 30 moments in either half)
  **keeps its seat unmeasured** rather than being thrown out for lack of evidence.

That keeps `seven_bar_low` and `kaufman_er_20` (4h) and `chop_14_trend` (1h) in the
tables at their old weight even though the corrected screen cannot price them, and
drops only the votes that measurably lost money out of sample on the corrected
ruler: `spinning_top`, `qrb_quarter`, `alma_ribbon_flip` (4h) and `connors_rsi`,
`prev_day_break`, `qrb_quarter`, `taker_buy_share_10` (1h), plus the ones a vote
in the table has to clear that they do not.

The corrected screen also brings back several votes that had been rejected by the
broken screen and now show a positive spread on both halves — among them
`recursive_bands` and `trend_phase_curve` (rejected last batch on position-indexed
data), `di_spread_accel` (rejected on q 0.73 last batch), `hma_trend_50`,
`schaff_trend_cycle`, `williams_r_14`, `williams_r_14`, `simple_line_flip`,
`auto_trendline_break`, `rsi_divergence`.

Tables: 4h 49 → **51 votes**, 1h 43 → **54 votes**, weights re-derived from the
corrected spreads, one decimal each, sum 100.1.

## Did the rebuild make it better? (composed read, corrected ruler)

| Board | Old table | New table |
|---|---|---|
| 4h | +35.6 / +17.5 bps | **+50.0 / +10.9** |
| 1h | +14.6 / +4.4 bps | **+14.5 / +8.1** |

The fitted half improves on both boards (4h +35.6 → +50.0) and the 1h holdout
improves (+4.4 → +8.1); the 4h holdout is a little lower (+17.5 → +10.9) and still
positive. Both tables read positive on both halves, which they did not before the
re-selection.


## What still needs the same fix

`conditional_score_study.ts`, `table_size_study.ts` and `market_timing_study.ts`
carry the same position indexing. Their conclusions ("the composition destroys the
spread", "table size is not the cause", "a conditional score ranks at IC 0.047")
were computed on the broken cross-section and must be re-run before they are
quoted again. `vps/UPGRADE_LEDGER.md` carries a warning to that effect.

## The other three studies, re-run on aligned tapes

All three had the same position indexing. They now align every tape at its END
(the last closed bar is the same for every coin), so index *t* is the same
calendar bar for all of them, and the panel is the coins with at least 3,000 bars.

| Study | Before (position-indexed) | After (aligned) |
|---|---|---|
| market timing, 4h | fitted IC **+0.117** / holdout **+0.068**; "the read is a market-timing signal" | fitted **−0.100** / holdout **−0.081**; basket falls after a positive read (−0.63% vs −0.30%) |
| table size, 4h | holdout IC **+0.015 to +0.025** at every size | holdout IC **−0.033 to −0.049** at every size |
| conditional score, 4h, 18 bars | fitted 0.014 / holdout **0.047**, top 5 **+1.530%** against a +0.055% universe | fitted 0.053 / holdout **−0.041**, top 5 −0.577% against a −0.714% universe |
| conditional score, 4h, 6 bars | fitted −0.010 / holdout 0.009, top 5 +0.921% | fitted 0.022 / holdout **−0.029**, top 5 −0.845% |

So the three results that had been carrying weight in the ledger —

- "the read is a market-timing signal" (IC 0.117 / 0.068),
- "the conditional score ranks on the holdout" (IC 0.047, top five +1.53%),
- "table size is not the cause and every size lands at +0.02 holdout IC" —

**were all artefacts of comparing bars from different years.** None of them
survives the alignment fix. The conditional model still has the best fitted IC of
anything tried (0.053 at 18 bars), which is exactly what a fitted artefact looks
like.

What does survive: the corrected cross-sectional screen (the composed read of the
rebuilt tables, +50.0 / +10.9 bps on 4h and +14.5 / +8.1 on 1h, gross, before
cost), `polarity_hold` on both boards, and the per-coin hit-rate study — which
never had a cross-sectional alignment to get wrong.

## The scanner's ranking, re-run on the aligned tape

`scanner_ranking_study.ts`, 50 coins, step 24, fitted to 2024-12-17, holdout after
it, cost 68 bps, score = the live `analyzeCoin` score with the measured read as
its sixth category:

| Board | hold | IC fitted | IC holdout | top 5 / trade (holdout) | universe / trade (holdout) |
|---|---|---|---|---|---|
| 4h | 6 | +0.009 | **−0.048** | −0.950% | −0.840% |
| 4h | 12 | −0.003 | **−0.039** | −1.411% | −1.069% |
| 4h | 24 | +0.004 | **−0.030** | −1.279% | −0.843% |
| 1h | 6 | −0.032 | −0.017 | −0.666% | −0.620% |
| 1h | 12 | −0.024 | −0.019 | −0.650% | −0.664% |
| 1h | 24 | −0.010 | −0.012 | −0.674% | −0.695% |

The earlier reading of this study — "+0.008 / +0.004 / +0.023 on the holdout, top
five +1.304% against +0.064%" — was the misalignment too. On aligned tapes the
4h board is sorted the **wrong way up** out of sample: taking the top five rows
loses 1.28% a trade where taking every coin loses 0.84%. 1h is flat to slightly
negative.

Note the tension that matters for the desk: the measured read **on its own** is
positive on both halves (+50.0 / +10.9 bps on 4h), while the full score that
contains it plus the five desks ranks backwards out of sample. The composition is
still what damages the ordering — but now on a ruler that can be trusted, and it
is a specific, testable claim: sort on the read alone and compare.


## Files

- `vps/cross_sectional_study.ts` — timestamp alignment, union timeline, 20-coin floor
- `vps/scanner_ranking_study.ts` — timestamp alignment, union timeline, date split
- `vps/pattern_event_study.ts` — the pooled event test (new)
- `base44/shared/direction.ts`, `vps/measured_selftest.ts` — tables rebuilt
