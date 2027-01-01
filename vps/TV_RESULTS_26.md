# Batch 30 — confluence-filter ablation on the 4-hour pivot/volume breakout

Asks one question: does an added filter improve the batch 26 breakout trades, and does the
effect hold in all three periods? Batch 29 showed the shallow retest helping on the holdout;
this batch tests that filter against alternatives on the identical trade set instead of scoring
each signal alone.

Harness on the VPS: `/root/tvcheck/batch30/study.py` (SHA256
`2e41ec49992490f88bcac6987335687925e87c3060e5b027a3b292f579c5ffc6`). Outputs `flags.csv`,
`summary.csv`, `results.txt` in the same folder.

## Design

Trade set: batch 26's 8,101 non-overlapping breakout trades (confirmed 10/10 pivot cross,
close beyond the pivot, volume ≥ 1.2× the 20-bar mean), 12 Kraken USD markets, 4-hour bars.
Holds 6 bars (1 day) and 24 bars (4 days), entry at the next open, exit at the hold's close.
Splits: train < 2023-01-01, validation 2023–2024, holdout ≥ 2025-01-01.

Four filters, each computed only from bars up to and including the signal bar:

| Code | Rule |
|---|---|
| R | same-side shallow first retest of a batch 27 supply/demand zone within the prior 24 bars |
| D | same-side deep first retest, same window (alternative inside the retest family) |
| T | signal close aligned with EMA(200) of the 4-hour run (long above, short below) |
| P | signal close within big_step/8 of a big or half round level (batch 28 lattice) |

Cells: each filter alone, R+T, R+P, T+P, R+T+P, against the unfiltered base. No entries are
added or replaced; filters only remove trades. Lift = cell mean net minus base mean net in the
same period, side and hold. Intervals are 95% market-cluster bootstraps (2,000 draws, 12
markets resampled), which is coarse and still ignores within-market time correlation.
Costs are assumed flat 0.68% and 1.30% round trip; all figures are per trade, not portfolio
returns.

## Holdout, 24-bar holds (net % after 0.68% cost)

| Side | Cell | n | net68 | win % | net130 | train lift | val lift | holdout lift | lift CI | markets + |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|
| long | base | 335 | 0.034 | 41.5 | −0.586 | – | – | – | – | 7/12 |
| long | R | 107 | 0.085 | 43.9 | −0.535 | +0.634 | +0.198 | +0.051 | −1.123…+1.302 | 7/12 |
| long | T | 236 | 0.265 | 43.2 | −0.355 | +0.689 | +0.090 | +0.232 | −0.315…+0.731 | 6/12 |
| long | R+T | 77 | 0.704 | 48.1 | +0.084 | +1.494 | +0.124 | +0.670 | −0.568…+1.935 | 8/12 |
| long | T+P | 108 | 0.786 | 47.2 | +0.166 | +0.028 | +0.452 | +0.753 | −0.888…+2.543 | 6/12 |
| long | P | 156 | 0.335 | 43.6 | −0.285 | −0.266 | +0.545 | +0.301 | −0.727…+1.340 | 7/12 |
| long | R+P | 50 | 1.456 | 52.0 | +0.836 | +0.386 | −0.489 | +1.422 | +0.284…+2.423 | 8/12 |
| long | R+T+P | 35 | 3.015 | 57.1 | +2.395 | +0.957 | −1.053 | +2.981 | +0.622…+6.174 | 8/12 |
| long | D | 34 | −0.826 | 26.5 | −1.446 | +1.142 | +1.764 | −0.859 | −3.811…+2.593 | 2/10 |
| short | base | 400 | −0.613 | 47.8 | −1.233 | – | – | – | – | 3/12 |
| short | R | 118 | 0.826 | 51.7 | +0.206 | +0.320 | +0.049 | +1.439 | −0.086…+2.682 | 7/12 |
| short | T | 322 | −0.685 | 46.9 | −1.305 | +0.253 | −0.125 | −0.072 | −0.326…+0.197 | 2/12 |
| short | R+T | 94 | 0.893 | 47.9 | +0.273 | +0.208 | +0.041 | +1.505 | −0.336…+2.883 | 7/12 |
| short | P | 175 | −0.160 | 51.4 | −0.780 | −0.070 | −0.897 | +0.453 | −0.709…+1.588 | 7/12 |
| short | R+P | 49 | 1.107 | 51.0 | +0.487 | −0.395 | −1.353 | +1.719 | +0.192…+2.767 | 8/12 |
| short | T+P | 150 | −0.174 | 51.3 | −0.794 | +0.242 | −1.026 | +0.438 | −0.745…+1.780 | 7/12 |
| short | R+T+P | 44 | 1.429 | 50.0 | +0.809 | −0.766 | −0.328 | +2.041 | +0.299…+3.362 | 9/12 |
| short | D | 43 | −0.306 | 51.2 | −0.926 | −0.089 | +0.244 | +0.306 | −1.965…+2.000 | 7/12 |

## What the periods say

A filter that merely looks good on the holdout is not a finding; the holdout has now been
inspected repeatedly across earlier batches. Consistency across train, validation and holdout is the
discriminator, and it separates the cells sharply.

| Filter | Behaviour across periods | Reading |
|---|---|---|
| R | positive lift in all three periods on both 24-bar sides; positive in 6 of 8 period cells | the only filter with consistent lift |
| T | 24-bar long lift positive in all three periods; 24-bar short lift positive in train but negative in validation and holdout | regime filter that helps longs only |
| D | strong for longs in train and validation, sharply negative in the holdout; shorts mixed throughout | a real effect that decayed, not a durable edge |
| P | negative in 6 of 8 train/validation cells, positive in all 4 holdout cells | holdout-only; no supporting precedent |
| R+P | negative in 6 of 8 train/validation cells, positive in 4 of 4 holdout cells | holdout-only; same pattern as P |
| R+T+P | negative in 7 of 8 train/validation cells, best holdout numbers of any cell | overfit signature; do not adopt |

The triple stack (R+T+P) is exactly the trap this design exists to catch: +3.015% per long
trade on 35 holdout trades, with a lift CI excluding zero, yet it lost to the base in three of
four train cells and all four validation cells. Small-n cells on a reused holdout produce
intervals that look convincing and are not.

Six-bar holds are weaker throughout. On the holdout most long cells stay negative; the three
exceptions (R+P, T+P, R+T+P) are positive there but were flat or negative in train. Among
holdout short cells only R+T (+0.008), R+P (+0.495) and R+T+P (+0.647) are positive, on 123,
62 and 55 trades respectively, and all three were negative in validation.

Breadth agrees with the consistency test. For 24-bar shorts only 3 of 12 markets were positive
unfiltered; the R filter lifts that to 7 of 12, and R+T to 7 of 12. For 24-bar longs the base
already had 7 of 12 and R keeps 7 of 12. No cell reaches 10 of 12, so no filter turns this into
a broad-market effect.

## Verification performed

- `python3 -m py_compile` and `--self-test` pass (EMA seeding and history requirement, round
  band, cell predicates, bootstrap returning a zero-covering interval for identical samples,
  aggregation totals).
- Raw OHLCV SHA256 checked against the batch 27 manifest for all 12 markets.
- All 8,101 batch 26 trades re-derived from raw bars: entry index `i+1`, exit index `i+h`,
  timestamps matched, and recomputed net matched the stored `net_68bps_pct` within 1e-8.
- Zone contacts recomputed with outcome scoring disabled: 10,211, the batch 29 count exactly.
- The R flag reproduced batch 29's `keep` column on all 8,101 rows (asserted, not assumed).
- Two full runs produced byte-identical `flags.csv` and `summary.csv`; analysis output
  identical line for line.

## Limits

Per-trade means, not capital-weighted returns: position sizing, overlap replacement, funding
and borrow costs, and holding capital across concurrent signals are all outside this test.
Costs are assumed, not measured from fills. The 12 market clusters are too few for tight
intervals, and the same 2025+ holdout has been used repeatedly, so the holdout is no longer
clean confirmation for anything selected after seeing it. No multiple-comparison correction is
applied to the 32 holdout filter cells; 12 showed positive lift intervals, well above the ~1.6
independent null cells would give, but the cells overlap heavily and share trades, so the
count is not a calibrated error rate.

## Verdict

The shallow retest (R) is the one component worth carrying forward: it adds lift in every
period, on both sides, on 24-bar holds, and it widens market breadth on shorts from 3/12 to
7/12. Its holdout lift interval still includes zero, so it is a candidate, not an established
edge. The trend filter adds nothing reliable on top of R. Deep retests and round-level
proximity do not survive the multi-period test, and the best-looking triple stack is the least
trustworthy cell in the table.

## Next

Two things are now worth more than another filter sweep. First, a genuine out-of-sample check
of the R rule: markets or a date range not used in selection, or a walk-forward where the filter
is fixed before each window. Second, a costed portfolio backtest of the 24-bar short R rule with
explicit sizing and concurrent-position limits, because per-trade means cannot show whether the
combination survives as a strategy that actually compounds.

`TV_BATCH30_SUMMARY.csv` carries all 36 cells with period-by-period lifts and intervals;
`TV_BATCH30_DATA.csv` carries per-market bars, gaps, hashes and trade counts.
