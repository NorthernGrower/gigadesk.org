# TradingView batch 26 — Support & Resistance, page 4

Source page: [Support & Resistance, page 4](https://www.tradingview.com/scripts/supportandresistance/page-4/) (reviewed 2026-12-31; 24 publications). One distinct, explicit OHLCV signal rule was priced in both directions. No bot logic or live orders changed.

## What was tested

[Support Resistance Breakout + Volume [Masoodkhan1]](https://www.tradingview.com/script/vdeAi788-Support-Resistance-Breakout-Volume-Masoodkhan1/) keeps the latest confirmed pivot high and low (10 bars on each side by default) and marks a close crossing above resistance or below support when volume is at least 1.2 times its 20-bar average. The volume gate is on by default. The source is an indicator, not a full strategy: it specifies no stop, target, or position sizing.

The OHLCV port updates levels after a pivot's 10-bar confirmation delay; ties are rejected conservatively. It uses the close cross and a 20-bar volume SMA including the signal bar. These are documented translation choices, not a Pine-engine bar-for-bar parity claim. Since the publication specifies no exit, this is a fixed-horizon signal study rather than a claim to reproduce the author's trading performance: entry at the next bar's open, exit at the close after 6 bars (24 hours) or 24 bars (4 days), one position at a time per symbol and horizon. A trade crossing a train/validation/holdout boundary is omitted.

## Screened out

- Auto Trendline Breakout and Auto Cup & Handle were already tested in [batch 9](freemilk://file?path=vps/TV_RESULTS_9.md); the page-4 Auto Fibonacci Probability Zones overlaps the Fibonacci reaction test in [batch 25](freemilk://file?path=vps/TV_RESULTS_21.md).
- Ricochet Zones, equal-high/low pools, The Furnace, order blocks, and supply/demand zones overlap the existing swing-zone, liquidity-sweep, and retest families. Volume profiles, weekly/session levels, and prior-period level dashboards are maps or statistics rather than standalone entries; session methods are not testable on this 4h tape.
- Support and Resistance Scorecard measures zone hold rates but does not specify an entry strategy. Adaptive Counterflow Continuity Trend has a distinct adaptive-defense idea, but its description does not fully specify the state-machine transitions needed for a faithful port; it was left unpriced rather than approximated. Ichimoku/FVG tools and the remaining composites overlap existing votes or provide no new standalone OHLCV entry rule.
- The tested pivot/volume breakout is related to the repository's other volume-breakout reads, but is not the same rule: it uses the latest 10/10 pivot and the published 1.2x volume gate, without a 20-bar-range or EMA-regime condition. It remains research-only.

## Data and method

The VPS tape contains 12 Kraken USD pairs and 223,017 4-hour candles, from 2013-10-06 20:00 UTC through 2026-09-30 20:00 UTC, with 1,880 4-hour discontinuities. Every file passed timestamp alignment, ordering, duplicate, OHLC, and volume checks. Indicator state resets at each gap. Per-market counts and SHA-256 digests are in the [data manifest](freemilk://file?path=vps/TV_BATCH26_DATA.csv).

Chronological split: train before 2023-01-01; validation through 2024-12-31; holdout from 2025-01-01 onward. No holdout tuning. Returns are per trade on notional, not a portfolio simulation. The 0.68% and 1.30% round-trip costs are sensitivity assumptions, not verified Kraken fee tiers or slippage. Short borrow/funding costs are not modeled. The monthly-block bootstrap interval is descriptive and does not remove cross-coin correlation.

## Results

Net means are percent per trade at the 0.68% assumed cost. Holdout gross/win-rate and both cost assumptions are shown separately.

| Horizon | Side | Train n / net | Validation n / net | Holdout n | Holdout gross mean | Gross win rate | Holdout net @68 bps | Holdout net @130 bps | Monthly-block 95% CI @68 bps |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 6 bars | Long | 1,296 / +0.527% | 583 / +0.022% | 453 | +0.120% | 47.2% | −0.560% | −1.180% | [−1.222%, +0.102%] |
| 6 bars | Short | 1,205 / −0.550% | 515 / −0.813% | 530 | −0.053% | 47.2% | −0.733% | −1.353% | [−1.251%, −0.104%] |
| 24 bars | Long | 1,003 / +1.983% | 455 / +0.777% | 335 | +0.714% | 45.1% | +0.034% | −0.586% | [−1.635%, +1.973%] |
| 24 bars | Short | 941 / −0.776% | 385 / −0.858% | 400 | +0.067% | 54.0% | −0.613% | −1.233% | [−2.503%, +1.422%] |

Holdout signal counts before non-overlap and boundary exclusions were 487 long and 566 short. The 24-bar long's +0.034% mean barely clears the lower assumed cost and has a wide interval spanning losses; it is not robust or a live-money candidate. Both 6-bar sides and the 24-bar short lose at the 0.68% assumption, and every side loses at 1.30%.

## Reproduction

Source: [research harness](freemilk://file?path=vps/tv_batch26.py). On the research VPS: `python3 -m py_compile /root/tvcheck/batch26/study.py`, `python3 /root/tvcheck/batch26/study.py --self-test`, then `python3 /root/tvcheck/batch26/study.py`. Compilation and self-tests passed; a second full run produced byte-identical trade and data-manifest CSVs. The 8,101 trade rows are in `/root/tvcheck/batch26/trades.csv` (8,102 CSV lines including the header). The holdout summary is in the [holdout CSV](freemilk://file?path=vps/TV_BATCH26_HOLDOUT.csv). Harness SHA-256: `1cd8e46981983a337a41f52c38464b3b49acf6539e561244ba60659eecb376b5`; trade CSV SHA-256: `4c3340b7501df1a3613229a9eea4d9fd5a7b7ecb15ec60bc57d37fe8c9330504`; data manifest SHA-256: `c647f8b7cd294a7b94f3f6f748381345c382dc74b41ca11ef46547796265a828`.
