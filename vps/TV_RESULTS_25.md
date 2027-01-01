# Batch 29 — shallow first touch + pivot volume breakout

VPS /root/tvcheck/batch29: study.py, flags.csv, results. Run python3 study.py from that directory. Flags SHA256 e7b0e72e7851511e0d071a38ea37761be3a29b62a84c3c7ed3b4bf898b79c323. Compilation and repeat comparisons passed for flags and summary. Raw hashes checked against batch 27; batch 26 and 27 manifests matched. Recalculated timing and net returns for 8,101 rows and checked two equivalent lookback implementations.

Filter batch 26's already non-overlapping trades; no replacement entries. Require same-market shallow demand (long) or supply (short) first contact within 24 continuous 4h bars including signal. No requirement zone remains live. Recomputed batch 27 with zero follow-up and outcome scoring disabled (10,211 contacts, including 61 previously excluded). Next open to last held close. All figures per trade, not portfolio returns. Reused holdout; correlated markets, no fresh confirmation or borrow model.

Period side bars baselineN keptN netWins baselineMean filteredMean liftPP stressedMean median meanWithoutBest. Percent at 0.68% cost except stressed at 1.30%.

```
holdout long 6 453 147 63 -0.56 -0.364 0.196 -0.984 -0.754 -0.448
holdout long 24 335 107 47 0.034 0.085 0.051 -0.535 -0.705 -0.086
holdout short 6 530 154 70 -0.733 -0.09 0.644 -0.71 -0.311 -0.233
holdout short 24 400 118 61 -0.613 0.826 1.439 0.206 0.347 0.577
train long 6 1296 359 163 0.527 0.243 -0.284 -0.377 -0.665 0.085
train long 24 1003 278 139 1.983 2.618 0.634 1.998 0.013 2.392
train short 6 1205 328 135 -0.55 -0.494 0.055 -1.114 -0.972 -0.589
train short 24 941 249 111 -0.776 -0.457 0.32 -1.077 -1.07 -0.624
validation long 6 583 163 72 0.022 0.203 0.181 -0.417 -0.596 0.012
validation long 24 455 118 53 0.777 0.975 0.198 0.355 -0.366 0.533
validation short 6 515 143 53 -0.813 -1.06 -0.247 -1.68 -1.073 -1.172
validation short 24 385 104 50 -0.858 -0.809 0.049 -1.429 -0.394 -0.945
```