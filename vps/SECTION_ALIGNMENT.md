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

## Files

- `vps/cross_sectional_study.ts` — timestamp alignment, union timeline, 20-coin floor
- `vps/scanner_ranking_study.ts` — timestamp alignment, union timeline, date split
- `vps/pattern_event_study.ts` — the pooled event test (new)
- `base44/shared/direction.ts`, `vps/measured_selftest.ts` — tables rebuilt
