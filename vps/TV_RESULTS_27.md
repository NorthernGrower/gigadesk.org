# Batch 31 — out-of-sample test of the batch 30 filters

Batch 30 selected R (shallow retest), D (deep retest), T (EMA200 trend), P (round-level
proximity) and their stacks on 12 markets whose 2025+ holdout had already been looked at
many times. This batch freezes those rules exactly and applies them where they were not
chosen: unseen markets, unseen dates, and unseen instruments. Nothing is re-tuned.

Harness: `/root/tvcheck/batch31/study.py` (SHA256
`d9e3881f1c95ba509e8821cfde7bb175dbde310958daefb765e64b7fbcdd0870`), with `fetch_fresh.py`
for the Kraken pull.

## Three fresh samples

| Sample | What is new | What is not | Bars | Trades |
|---|---|---|---:|---:|
| `new_markets` | AVAXUSDT and XMRUSDT, never in batches 26–30 | same period as the original data | 17,262 | 462 |
| `new_dates` | 12 USD markets, signals 2026-10-01 → 2026-12-30 | the assets, and the price history used for warm-up | 8,016 (668 × 12) | 246 |
| `new_instruments` | 12 USDT-quoted pairs, never used | same assets and dates as the originals | 144,293 | 4,436 |

Independence runs strongest to weakest in that order. USDT pairs are the same coins against a
different quote currency, so they are a weaker test than genuinely new assets; the new-dates
sample is pure new time but only three months long.

Rules are the batch 26 signals and holds, batch 27 zone engine, batch 28 round grid and batch 30
filters, imported rather than reimplemented: 10/10 pivot cross, volume ≥ 1.2× the 20-bar mean,
entry at the next open, exit at the hold's close, 6 and 24 bars, costs 0.68% and 1.30% assumed
round trip. R = shallow first retest within the prior 24 bars, D = deep, T = EMA200 alignment,
P = within big_step/8 of a big or half round level.

## Data and verification

- Kraken public OHLC (interval 240) for Oct–Dec 2026. On the 2,076 bars where the API overlaps
  the local archive, open/high/low/close match exactly; volume and trade count match on 2,072,
  with four low-volume bars off by up to 2.1e-4 relative.
- One trade dropped: ALGOUSD long 6 bars signalled 2026-12-30T04:00Z, whose exit bar had not
  closed when the data was pulled.
- Re-running the pipeline on the original 12 markets reproduces batch 26's 8,101-trade ledger
  exactly and all 36 batch 30 holdout cell sizes exactly, so the frozen rules are the same code.
- `py_compile`, self-test, and two full runs with byte-identical summary and flag files.

## Sample A — unseen markets, 24-bar holds (net % after 0.68%)

| Cell | long n | long net | long lift | short n | short net | short lift |
|---|---:|---:|---:|---:|---:|---:|
| base | 108 | −0.446 | – | 94 | −1.337 | – |
| R | 24 | −0.606 | −0.159 | 22 | −1.178 | +0.159 |
| D | 20 | −0.002 | +0.445 | 12 | −0.043 | +1.293 |
| T | 70 | −0.438 | +0.008 | 62 | −2.206 | −0.869 |
| P | 52 | −1.254 | −0.808 | 38 | −1.938 | −0.602 |
| R+T | 13 | −1.222 | −0.775 | 13 | −2.640 | −1.304 |
| R+P | 15 | +1.667 | +2.113 | 10 | −2.183 | −0.847 |
| T+P | 33 | −1.177 | −0.730 | 31 | −1.953 | −0.616 |
| R+T+P | 6 | +4.521 | +4.967 | 8 | −3.535 | −2.199 |

At 6 bars the base is also negative on both sides (−1.191 long on 129 trades, −0.596 short on
131); R gives −0.529 long and +0.390 short; R+T+P gives +0.320 long on 7 trades and −0.204
short on 11.

## Sample C — unseen instruments, 24-bar holds

| Cell | long n | long net | long lift | short n | short net | short lift |
|---|---:|---:|---:|---:|---:|---:|
| base | 981 | +0.818 | – | 942 | −1.064 | – |
| R | 287 | +1.238 | +0.420 | 289 | −0.804 | +0.259 |
| D | 105 | +0.049 | −0.769 | 97 | −0.925 | +0.138 |
| T | 662 | +0.562 | −0.256 | 671 | −1.092 | −0.028 |
| P | 449 | +0.623 | −0.195 | 408 | −0.876 | +0.187 |
| R+T | 204 | +0.667 | −0.151 | 213 | −0.201 | +0.863 |
| R+P | 143 | −0.106 | −0.924 | 113 | −0.590 | +0.473 |
| T+P | 324 | +0.506 | −0.312 | 298 | −0.950 | +0.114 |
| R+T+P | 103 | +0.269 | −0.549 | 87 | −0.253 | +0.810 |

At 6 bars on these instruments: base −0.048 long and −0.864 short; R −0.313 (−0.266 lift) and
−0.602 (+0.261); R+T+P −0.607 (−0.559) and −0.356 (+0.508). A market-cluster bootstrap on this
sample puts R+T+P long-6 lift at −0.554 (CI −1.233…−0.048) and short-6 at +0.510 (0.069…0.916);
at 24 bars both intervals span zero.

## Sample B — unseen dates, Oct–Dec 2026

| Cell | long 6 | long 24 | short 6 | short 24 |
|---|---:|---:|---:|---:|
| base n / net | 34 / −2.366 | 25 / −5.017 | 111 / −1.256 | 76 / +0.146 |
| R n / net | 5 / −2.922 | 4 / −4.032 | 18 / +0.059 | 13 / +0.173 |
| R+T+P n / net | 1 / −6.989 | 1 / −10.627 | 6 / −1.432 | 5 / −1.957 |

Three months of data produce 246 trades and cells of one to thirteen trades. No interval is
reported because a three-month block bootstrap means nothing. This sample can only say the
batch 30 numbers did not reappear in the one quarter after the data ended.

## All fresh cells pooled

Twelve cells per filter (3 samples × 2 sides × 2 holds), lift over that sample's base:

| Filter | Cells positive | Mean lift | Median lift |
|---|---:|---:|---:|
| R | 8 of 12 | +0.192 | +0.209 |
| T | 5 of 12 | +0.891 | −0.088 |
| P | 6 of 12 | +0.074 | +0.052 |
| R+T | 4 of 12 | −0.787 | −0.240 |
| R+P | 6 of 12 | −0.115 | −0.239 |
| T+P | 7 of 12 | +1.103 | +0.020 |
| R+T+P | 4 of 12 | −0.785 | −0.376 |

The T and T+P means are skewed by a single 3-trade cell in the new-dates sample (+10.88); their
medians are the honest summary.

## Verdict

R+T+P does not transfer. On the two unseen markets its 24-bar short leg lost 3.5% per trade
over 8 trades while the base lost 1.3%; on the 4,436 new-instrument trades its lift was −0.55
long and +0.81 short at 24 bars, both intervals spanning zero, and its net return stayed
negative on shorts. It is the weakest of the three filters once the holdout is taken away,
which is what a number produced by selection looks like when selection is removed.

R alone keeps a small positive tilt (8 of 12 fresh cells, mean +0.19 pp) and it is the only
filter whose fresh-cell median is also positive. That is a weak tilt, not an edge: the bases it
improves are mostly losing, and the cells it turns profitable are 10–34 trades.

Batch 30's conclusion that R was the only component worth carrying forward survives this test
in direction but not in magnitude. The batch 30 holdout numbers — including R's +0.83% short —
were the best cells of a scan, and should be read as upper bounds.

## Limits

Sample A is two markets; sample B is three months; sample C shares assets and dates with the
original universe. Costs are assumed flat, returns are per trade rather than portfolio, and
monthly-block intervals on two markets are coarse. A small true effect would be invisible at
these sizes — this batch refutes the size of the batch 30 numbers, not the existence of any
filter effect.

## Next

Do not retune R+T+P on these samples; that would just restart the selection loop. Two things
remain worth doing: a costed portfolio backtest of the plain breakout with and without R on the
original universe, where sizing and concurrent positions are explicit; and a longer fresh window
for `new_dates` once more history exists.
