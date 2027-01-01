# Trading research handoff for Base44

## Objective

Research profitable trading after realistic fees and execution costs. Prefer a useful trade count and small, repeatable net gains when the evidence supports them; combine components only when they add value out of sample. Buy-and-hold performance is not the objective or the strategy-selection criterion. This is research context, not an instruction to change the live bot or place orders.

## Preserve this candidate; do not promote it as proven

Keep **B38-v1 / R+T** as the priority comparison baseline, with both fixed-size and volatility-sized variants. Preserve the original version and compare any changes under new version labels, including losing periods.

The tested 4-hour setup is long-only: the batch-26 pivot/volume breakout (close crosses a confirmed 10/10 pivot; volume at least 1.2× its 20-bar mean), a same-side shallow first demand retest (R), and the close above the 4-hour EMA200 at the signal (T). Enter at the next open, hold up to 60 bars (10 days), and take no overlapping position in a market. Keep the exact original sizing implementations when reproducing the baseline; the summary labels alone are not a deployment sizing specification.

### Baseline figures and reconciliation

- Original B38-v1 run: 149 USDT-book trades; 57.7% wins; mean/median net trade +2.71%/+1.63%. Fixed-size total +38.9% with 29.8% maximum drawdown; volatility-sized total +26.8% with 16.0% drawdown.
- B39 recomputation recalculated R for every 60-bar signal instead of reusing a flag table filtered by shorter-horizon overlap. It produced 151 trades and totals of +42.0% fixed and +27.9% volatility-sized, with the same reported drawdowns (29.8% and 16.0%). Treat these as two documented versions, not a contradiction to hide: retain B38-v1 as the named baseline and use B39 as a sensitivity/recompute record.
- These totals are averages of separately compounded per-market results, not a single cross-market portfolio return. The rule was selected after inspecting earlier research; it is not a clean independent test or a live-performance claim. The fresh-date R+T sample had only two 60-bar trades and is inconclusive. The 24+60-bar combination did not improve the result; keep the 60-bar version as the comparator.

The 0.61% round-trip cost used in B38/B39 is an estimate based on a measured public spread plus assumed taker fees, not a cost measured from the strategy's actual fills. Slippage and fill behavior remain uncertain. Earlier studies also show 1.30% stress cases; report assumptions explicitly and do not present modeled returns as realized profit.

## Evidence quality and provenance

Reports `TV_RESULTS_21.md` through `TV_RESULTS_35.md` cover batches 25 through 39, respectively. They are research reports, not production validation. Batches 25–28 have their Python harnesses and supporting manifest/holdout CSVs in this repository. Some later reports have summaries or books CSVs here, but their complete harnesses and trade ledgers are not all committed; do not describe the entire series as locally reproducible.

The VPS B38 snapshot is at `/root/tvcheck/retained/b38-v1/snapshot.tgz` (SHA-256 `bac4b08f88764b965ebd68aecc3648ac7883d72da60bee05a3b8bdfe94be3fe6`). It contains the B38 `batch35/v.py`, its `vout`, earlier study scripts/data, and related flags. The archived `v.py` hash is `e8cd3f68202af0a5fc86a13a98ba410e73dc4d50a98dc93d5ad80a50a3cc2997`; the output matches the B38 figures above. The B39 recompute harness was present on the VPS at `/root/tvcheck/batch35/w.py` (SHA-256 `b5c3e28621831c8176f5b645d1bd1f3216f7e9068bfc70410fc17709c28f7317`) with output at `wout`; it is not included in the retained snapshot or this repository. These locations are provenance pointers, not a substitute for keeping a reproducible copy with future results.

Do not rely on the earlier batch-32 exposure estimates or batch-33 BTC-gate estimates: the batch-34 report explicitly flags idle gaps counted in batch 32 and use of the entry candle close in batch 33, which is unavailable at entry. Preserve the caveat alongside those reports rather than treating the suspect figures as confirmed.

## Research direction

1. Investigate 15-minute data and setups first, measuring net expectancy, actualizable trade frequency, fees/spread/slippage, and portfolio constraints. Avoid selecting on a repeatedly reused holdout; freeze rules before each evaluation window.
2. Only after establishing a viable smaller-timeframe candidate, test whether completed daily/weekly trend state can improve its confirmations and entries. Compare the filtered and unfiltered versions on the same chronological and genuinely fresh samples.

Keep every candidate, its parameters, data window, costs, raw outputs, and code version together. No new tests were run for this handoff.