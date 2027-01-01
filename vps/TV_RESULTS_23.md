# TradingView batch 27 — Support & Resistance, page 5

Source page: [Support & Resistance, page 5](https://www.tradingview.com/scripts/supportandresistance/page-5/) (reviewed 2026-12-31; 24 publications). This batch measures one published first-retest event study; it does not alter bot logic or place live orders.

## What was tested

[Supply & Demand Zones — PriceStructureLab](https://www.tradingview.com/script/6RLPGwCh-Supply-Demand-Zones/) describes a chart-interval study of shallow/deep first contacts and subsequent close-based reactions, breaks, or timeouts. It explicitly says the table measures price behavior, not trading profitability.

The OHLCV translation uses the published 14-bar ATR value from the candle before departure; the longest valid preceding 1–3 candle base with a positive range no greater than 1.1 ATR; departure open inside or within 0.1 ATR; body at least 0.8 ATR; and a close at least 0.5 ATR beyond the zone in the outer quarter of the departure candle. Same-side overlapping zones are skipped in favor of the older active zone. First contact is by wick, from the next candle through bar 180; depth is split at the zone midpoint. A reaction requires a close 1 frozen ATR beyond the near edge (the source's default example); a break requires a close strictly beyond the far edge. The first qualifying close locks the outcome within the contact close plus the next ten closes. Zones with no contact expire after the first-touch window.

Both all completed first visits and the source's “unresolved at touch close” subset are reported, split by demand/long versus supply/short and shallow versus deep. Pending observations at a data-run end and observations that cross a chronological split boundary are excluded from the result rows. This is a documented rule translation, not a Pine-engine bar-for-bar parity claim.

## Screened out

- Session/liquidity methods were not priced on this 4-hour tape; lower-timeframe HTF/FVG entry methods require data the tape does not provide.
- Pivot-breakout variants repeat the family tested in batch 26; order-block/FVG/sweep composites overlap previously tested families.
- Dashboards and maps without a standalone directional rule were not turned into invented strategies. In particular, Major Range Extremes supplies wick-break markers but no continuation/fade rule, and Smart Money Map & Measured Pullback Zones is a depth map rather than a standalone entry.

## Data and method

The VPS tape contains 12 Kraken USD pairs and 223,017 4-hour candles from 2013-10-06 20:00 UTC through 2026-09-30 20:00 UTC, with 1,880 discontinuities. Every input passed timestamp alignment, ordering, duplicate, OHLC, and volume checks. Indicator and zone state resets at every discontinuity. Per-market counts and SHA-256 digests are in the [data manifest](freemilk://file?path=vps/TV_BATCH27_DATA.csv).

Chronological split: train before 2023-01-01; validation before 2025-01-01; holdout from 2025-01-01 onward. No holdout tuning. The harness created 11,363 zones; it skipped 1,873 same-side overlaps, counted 1,035 zones with no first touch by the cutoff, and left 38 observations pending at run ends. Sixteen observations crossing a split boundary were excluded. It scored 10,150 completed observations (4,468 reactions, 4,675 breaks, 1,007 timeouts). The bootstrap resamples months; its intervals are descriptive, and cross-coin correlation is not removed.

## All-depth results by period

Reaction percentage includes timeouts in the denominator. Intervals are 95% monthly-block bootstrap intervals.

| Period | Side | N | React / break / time | React % | Monthly-block 95% CI |
|---|---|---:|---:|---:|---:|
| Train | Long | 2,916 | 1,406 / 1,214 / 296 | 48.2% | 45.3–50.9% |
| Train | Short | 2,530 | 1,073 / 1,182 / 275 | 42.4% | 39.7–45.4% |
| Validation | Long | 1,301 | 606 / 579 / 116 | 46.6% | 42.5–51.3% |
| Validation | Short | 1,122 | 442 / 580 / 100 | 39.4% | 36.0–43.0% |
| Holdout | Long | 1,165 | 467 / 612 / 86 | 40.1% | 36.4–43.7% |
| Holdout | Short | 1,116 | 474 / 508 / 134 | 42.5% | 39.1–45.6% |

## Holdout results

“React %” includes timeouts in the denominator. “Resolved %” excludes timeouts. The interval is a 95% monthly-block bootstrap interval for the reaction percentage. These are event frequencies, not trade win rates or returns.

| Side | Depth | Subset | N | React / break / time | React % | Resolved % | Monthly-block 95% CI |
|---|---|---|---:|---:|---:|---:|---:|
| Long | All | All visits | 1,165 | 467 / 612 / 86 | 40.1% | 43.3% | 36.4–43.7% |
| Long | All | Unresolved only | 989 | 393 / 510 / 86 | 39.7% | 43.5% | 35.5–43.8% |
| Long | Shallow | All visits | 672 | 342 / 278 / 52 | 50.9% | 55.2% | 45.2–55.5% |
| Long | Shallow | Unresolved only | 625 | 295 / 278 / 52 | 47.2% | 51.5% | 41.8–52.0% |
| Long | Deep | All visits | 493 | 125 / 334 / 34 | 25.4% | 27.2% | 22.7–28.0% |
| Long | Deep | Unresolved only | 364 | 98 / 232 / 34 | 26.9% | 29.7% | 22.7–31.7% |
| Short | All | All visits | 1,116 | 474 / 508 / 134 | 42.5% | 48.3% | 39.1–45.6% |
| Short | All | Unresolved only | 947 | 407 / 406 / 134 | 43.0% | 50.1% | 39.3–46.3% |
| Short | Shallow | All visits | 659 | 323 / 229 / 107 | 49.0% | 58.5% | 45.0–53.0% |
| Short | Shallow | Unresolved only | 609 | 273 / 229 / 107 | 44.8% | 54.4% | 40.5–49.2% |
| Short | Deep | All visits | 457 | 151 / 279 / 27 | 33.0% | 35.1% | 27.7–38.0% |
| Short | Deep | Unresolved only | 338 | 134 / 177 / 27 | 39.6% | 43.1% | 33.2–45.9% |

Shallow first visits had higher measured reaction frequency than deep visits in both directions in this holdout; that is a statement about these source-defined event outcomes only. The source provides no entry, fill, stop, target, sizing, costs, or position management, so these percentages cannot establish a tradable edge or expected P&L.

## Reproduction

Source: [research harness](freemilk://file?path=vps/tv_batch27.py). On the research VPS: `python3 -m py_compile /root/tvcheck/batch27/study.py`, `python3 /root/tvcheck/batch27/study.py --self-test`, then `python3 /root/tvcheck/batch27/study.py`. Compilation and self-tests passed, including a no-touch expiry-count check. Two full runs produced byte-identical `events.csv` and `manifest.csv`. The 10,150 completed event rows are in `/root/tvcheck/batch27/events.csv`; the holdout breakdown is in the [holdout CSV](freemilk://file?path=vps/TV_BATCH27_HOLDOUT.csv). VPS SHA-256: harness `5ce0114055d475eec7cfba052532ddd95adc19893fbb2c54da762fee3e85df9c`, event ledger `37709aaf65007d75c88dc2b9b885c6709cda03288419b4a5b99d1873f25cd050`, data manifest `c647f8b7cd294a7b94f3f6f748381345c382dc74b41ca11ef46547796265a828`.
