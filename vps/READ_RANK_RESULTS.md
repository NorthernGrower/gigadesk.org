# Three ways to sort the scanner's board — quick test

`vps/read_rank_study.ts`, 50 coins on the timestamp-aligned tape, step 96 bars,
holds 6/12/24 bars, 68 bps charged. Three sort keys per coin-moment, from one
`analyzeCoin` call:

- **full** — the live row score and side (five desks + measured read + pattern nudge)
- **desks** — the five desks without the read (`max(long_score, short_score)`)
- **read** — the measured read's side and |score| alone; silent coins are left out

## 4h (fitted 134 moments, holdout 46)

| Key | hold | IC fitted | IC holdout | top 5 holdout | universe holdout |
|---|---|---|---|---|---|
| full | 6 | −0.003 | **−0.093** | −0.692% | −0.202% |
| desks | 6 | −0.008 | −0.092 | −0.605% | −0.226% |
| read | 6 | +0.006 | **−0.056** | −0.267% | −0.223% |
| full | 12 | −0.021 | −0.059 | −1.308% | −0.775% |
| desks | 12 | −0.028 | −0.046 | −1.155% | −0.747% |
| read | 12 | −0.011 | **−0.027** | **−0.722%** | −0.864% |
| full | 24 | −0.024 | −0.058 | −1.626% | −1.002% |
| desks | 24 | −0.031 | −0.036 | −1.390% | −0.989% |
| read | 24 | −0.003 | **−0.015** | **−0.702%** | −1.165% |

## 1h (fitted 547 moments, holdout 184)

| Key | hold | IC fitted | IC holdout | top 5 holdout | universe holdout |
|---|---|---|---|---|---|
| full | 6 | −0.037 | +0.003 | −0.271% | −0.243% |
| desks | 6 | −0.022 | +0.003 | −0.305% | −0.256% |
| read | 6 | −0.036 | **+0.011** | **−0.133%** | −0.239% |
| full | 12 | −0.021 | +0.003 | −0.046% | −0.163% |
| desks | 12 | −0.013 | +0.003 | −0.090% | −0.185% |
| read | 12 | −0.030 | −0.007 | **+0.057%** | −0.113% |
| full | 24 | −0.006 | −0.004 | −0.237% | −0.227% |
| desks | 24 | +0.005 | −0.007 | −0.342% | −0.254% |
| read | 24 | −0.008 | −0.020 | −0.186% | −0.170% |

## What it says

1. **The read alone is the least bad ordering, and the full score is the worst.**
   On the 4h holdout the read's IC is −0.056 / −0.027 / −0.015 at 6/12/24 bars
   against the full score's −0.093 / −0.059 / −0.058, and its top five beat the
   universe at 12 and 24 bars (−0.722% against −0.864%, −0.702% against −1.165%)
   where the full score's top five lose 1.31% and 1.63% a trade.
2. **The desks are what damage the ordering.** Desk-only sits between the two on
   every 4h holdout row, and adding the read to them (the live 0.2 weight) makes
   it worse at every horizon — i.e. the current composition is not the blend, it
   is worse than either part.
3. **None of the three ranks positively out of sample.** The best (read, 4h, 24
   bars) is still −0.015 IC. The board pays less than holding every coin at these
   horizons in this sample; the fix is about what to stop doing, not a winner.
4. 1h is flat for all three keys; the read edges the others at 6 and 12 bars.

Caveat: step 96 leaves 46 holdout moments on 4h — directionally clear (all three
agree in ordering), but the 24-bar cells are thin.

## Health check

`vps/measured_selftest.ts`, `vps/rules_selftest.ts` (232 checks) both pass on the
current tables (4h 51 votes, 1h 54).
