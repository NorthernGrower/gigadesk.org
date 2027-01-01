# Batch 39 — B38-v1 rechecked with R recomputed, and a dual-horizon combine

Harness `/root/tvcheck/batch35/w.py` (compiles, runs clean). Same samples, same 0.61% cost, same
entry and R/T definitions, but the retest flag is now recomputed from the batch 27 zone engine
for every 60-bar signal instead of being looked up from the batch 31 flag tables, which only held
signals that survived the 6- and 24-bar ledgers.

| Sample | Horizons | Sizing | Markets | Trades | Total (mean per market) | Max DD |
|---|---|---|---:|---:|---:|---:|
| USDT | 60 only | fixed | 11 | 151 | +42.0% | 29.8% |
| USDT | 60 only | vol | 11 | 151 | +27.9% | 16.0% |
| USDT | 24 only | fixed | 12 | 218 | +7.7% | 25.4% |
| USDT | 24 only | vol | 12 | 218 | +2.9% | 14.0% |
| USDT | 24 + 60 | fixed | 12 | 218 | +8.3% | 25.4% |
| AVAX/XMR | 60 only | fixed | 2 | 10 | +28.7% | 9.9% |
| AVAX/XMR | 24 only | fixed | 2 | 13 | −9.6% | 19.6% |
| Q4 USD | 60 only | fixed | 2 | 2 | −10.2% | 10.2% |

## B38-v1 survives the cleaner recompute

Recomputing R adds two trades to the USDT book (149 → 151) and moves the fixed total from +38.9%
to +42.0% per market, drawdown unchanged at 29.8%; vol-sized from +26.8% to +27.9% at 16.0%
drawdown. The retained baseline gets slightly better, not worse, and its flags are now on a
complete signal set rather than one filtered by shorter-horizon overlap rules.

## The dual-horizon combine does not help

Stacking 24-bar and 60-bar entries in one book with one position per market is degenerate: the
24-bar trade exits first and the next signal re-enters, so the 60-bar trades are almost never
taken (218 trades, identical to the 24-bar book). Run as separate half-capital sleeves instead,
the blend would be roughly the average of +42.0% and +7.7% — the 24-bar sleeve is the weak one
and drags the good one down. Neither ordering of the combine improves on the 60-bar book alone.

The same holds on AVAX/XMR (+28.7% for 60 bars against −9.6% for 24 bars) and the Q4 window has
two trades in either horizon.

## What is left in the pool

Everything else tested earlier is already behind the retained book: shorts lose at portfolio
level, mean reversion loses to the fee at every target/stop ratio, deep retests and round-level
proximity failed in the multi-period test, and maker execution saves 0.15 points against a
0.3–0.7 point deficit. The combination that did work — shallow retest plus EMA200 agreement on a
10-day hold — is already in B38-v1 and is the only component set worth running.

## Next

Keep B38-v1 as is: 60-bar long, R+T, both sizing variants. The useful work now is not another
filter but a longer independent sample: the fresh-dates window has two trades, and the USDT
instrument set is the only non-trivial out-of-sample check with 151 trades. Re-run the same code
on new data as it accumulates and leave the rules frozen.
