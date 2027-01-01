# Batch 37 — maker fills, and longer holds

Both threads from the last report: can maker execution rescue the scalps, and do strategies with
larger gross moves (5%+) carry a real edge once cost is no longer the dominant term.

Harness `/root/tvcheck/batch35/t2.py` (compiles and runs clean; reuses batch 31 samples and the
batch 35 signal code). Cost 0.61% is the measured taker round trip (0.0865% spread + 2 × 0.26%);
0.46% is maker entry plus taker exit plus half the spread.

## A. Maker entry on the 1:1 scalp

Limit posted at the signal bar close, filled only if the next bar trades through it; exits
unchanged; one position per market.

| Sample | Side | Signals | Fills | Fill rate | Mean net % | Total |
|---|---|---:|---:|---:|---:|---:|
| USDT | long | 7,739 | 6,915 | 89.4% | −0.71 | −96.8% |
| USDT | short | 8,334 | 7,568 | 90.8% | −0.65 | −97.6% |
| AVAX/XMR | long | 870 | 754 | 86.7% | −0.48 | −77.3% |
| AVAX/XMR | short | 1,009 | 912 | 90.4% | −0.46 | −88.7% |
| Q4 USD | long | 585 | 567 | 96.9% | −0.67 | −27.8% |
| Q4 USD | short | 356 | 350 | 98.3% | −0.27 | −7.7% |

Maker entry saves 0.15 points per trade and the deficit is 0.3–0.7 points. Fill rates of 87–98%
also mean the limit rarely protects us: price almost always wobbles through the signal close, so
we get filled on the trades we would rather have missed. Maker execution is not the fix.

## B. Longer holds: 24 bars (4 days) vs 60 bars (10 days), long breakouts

Batch 26 entries, long only, 0.61% cost, R = shallow retest filter.

| Sample | Hold | Filter | Trades | Mean net % | Median net % | Win % | Total |
|---|---:|---|---:|---:|---:|---:|---:|
| USDT | 24 | base | 1,068 | +0.67 | −0.77 | 46.3 | +53.7% |
| USDT | 60 | base | 796 | +1.38 | −0.53 | 48.2 | +72.8% |
| USDT | 24 | R | 305 | +1.07 | −0.54 | 48.5 | +21.6% |
| USDT | 60 | R | 220 | +2.37 | +0.81 | 53.6 | +41.3% |
| AVAX/XMR | 24 | base | 112 | −0.58 | −1.62 | 41.1 | −30.4% |
| AVAX/XMR | 60 | base | 81 | +0.83 | −0.86 | 42.0 | +93.6% |
| AVAX/XMR | 60 | R | 20 | +1.48 | −2.25 | 40.0 | +0.3% |
| Q4 USD | 24 | base | 48 | −1.27 | −3.16 | 37.5 | −4.4% |
| Q4 USD | 60 | base | 40 | −4.32 | −7.97 | 35.0 | −14.7% |

The 60-bar hold roughly doubles the average gross move (USDT 24-bar +1.28% gross vs 60-bar
+1.99% base, +2.98% with R), so the fee falls from about a third of the gross win to a fifth.
That is enough to change the sign of the median: USDT 60-bar with R has a median of +0.81% and a
53.6% win rate over 220 trades on 12 markets — the first configuration in this thread with
positive mean and positive median after costs on a non-trivial sample.

Q4 still loses over three months; AVAX/XMR is two markets and noise either way.

## Reading

Maker execution: no. The cost gap is 0.3–0.7 points per trade and maker saves 0.15.
Longer holds: yes, directionally. Holding 10 days instead of 4 doubles the gross move and
cuts the fee fraction, and with the shallow-retest filter the long book turns positive on the
largest sample. Fewer trades, but each one worth more than the fee.

## Caveats

The 60-bar hold was chosen after seeing that 1-day and 4-day holds were marginal, so it is a
selection, not a blind test; 220 trades on a reused sample with a 10-day hold is also only ~3
trades per market-year. Total figures are the mean of per-market compounded equity from
sequential single-position books, not a capital-weighted portfolio.

## Next

Run the 60-bar long book with the R filter as a proper portfolio with volatility sizing, then
check it on the batch 31 fresh-dates window as it extends, and compare it with the 24-bar book
on the same footing. If it holds, that is the first candidate worth taking forward.
