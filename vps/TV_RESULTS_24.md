# TradingView batch 28 — Support & Resistance, page 6

Source page: [Support & Resistance, page 6](https://www.tradingview.com/scripts/supportandresistance/page-6/) (reviewed 2027-01-05; 24 publications). This batch tests whether psychological round-number levels hold more often than an equally spaced off-round control grid. It is a component study, not a trade-P&L test; no bot logic or live orders changed.

## What was tested

[Round Numbers, Psychological Levels & Reaction Stats — LunqFX](https://www.tradingview.com/script/eaFWbyBE-Round-Numbers-Psychological-Levels-Reaction-Stats-LunqFX/) compares three round-level tiers—big/00, half/50, and quarter/25—with ordinary levels at the same spacing. The source has no entry, stop, target, or position sizing.

On each continuous 4-hour run, the translation builds UTC daily bars from six complete 4-hour candles. The big step is the power of ten nearest the prior complete day's ATR(14); levels at the step, half-step, and quarter-step form the three round tiers. For the ordinary control, the same quarter-step grid is shifted by half a quarter-step, keeping its density off the round prices. The source does not specify the exact offset, so this is an explicit reproducible translation choice.

A touch requires the 4-hour candle to intersect a level, with the previous close on one side. Reaction distance is one 4-hour ATR(14), frozen at the touch. A close at least that distance back on the approach side is held; a close at least that distance through the level is broke. The touch close and next 60 closes are observed; unresolved cases are excluded. To avoid guessing the order of intrabar highs and lows, both outcomes use closes. Only one unsettled observation per grid/price level is allowed at a time. These are documented port choices, not Pine-engine parity claims.

## Data and validation

The run used the same 12 Kraken USD pairs and 223,017 4-hour candles as the previous batch, from 2013-10-06 20:00 UTC through 2026-09-30 20:00 UTC, with 1,880 discontinuities. Every input passed timestamp alignment, ordering, duplicate, OHLC, and volume checks. Daily ATR and event state reset at data gaps. Per-market counts and SHA-256 digests are in the [data manifest](freemilk://file?path=vps/TV_BATCH28_DATA.csv).

Chronological split: train before 2023-01-01; validation before 2025-01-01; holdout from 2025-01-01 onward. On the full tape, 131,356 completed round-grid events and 131,896 completed control-grid events were scored. Timeouts and split-boundary observations were excluded. The bootstrap resamples UTC months; its intervals are descriptive and do not remove cross-coin correlation. Many events can arise from one 4-hour candle crossing several neighboring grid levels, so rows are not independent trades.

## All-tier results

Held percentage is out of settled held/broke events. Difference is round-grid held rate minus the control-grid rate, in percentage points (pp); intervals are 95% monthly-block bootstrap intervals for that difference.

| Period | Round N | Round held / broke | Round held % | Control N | Control held % | Difference (95% CI) |
|---|---:|---:|---:|---:|---:|---:|
| Train | 70,219 | 37,710 / 32,509 | 53.703% | 70,623 | 53.720% | −0.017 pp (−0.200, +0.169) |
| Validation | 33,576 | 17,770 / 15,806 | 52.925% | 33,618 | 53.064% | −0.139 pp (−0.421, +0.171) |
| Holdout | 27,561 | 14,284 / 13,277 | 51.827% | 27,655 | 51.897% | −0.070 pp (−0.398, +0.249) |

| Holdout tier | N | Held / broke | Held % | Difference vs control (95% CI) |
|---|---:|---:|---:|---:|
| Big / 00 | 6,861 | 3,552 / 3,309 | 51.771% | −0.126 pp (−0.771, +0.489) |
| Half / 50 | 6,851 | 3,542 / 3,309 | 51.700% | −0.196 pp (−0.870, +0.475) |
| Quarter / 25 | 13,849 | 7,190 / 6,659 | 51.917% | +0.021 pp (−0.577, +0.610) |

The aggregate difference is near zero in train, validation, and holdout. The quarter tier was slightly above control in train (+0.352 pp) but not in validation (+0.052 pp) or holdout (+0.021 pp). The holdout intervals include zero for every tier. On this test, round numbers did not show an unconditional advantage over the matched-density control grid. That does not rule out conditional value when combined with other signals; this batch did not test ensemble lift or profitability.

## Reproduction

Source: [research harness](freemilk://file?path=vps/tv_batch28.py). On the research VPS: `python3 -m py_compile /root/tvcheck/batch28/study.py`, `python3 /root/tvcheck/batch28/study.py --self-test`, then `python3 /root/tvcheck/batch28/study.py`. Compilation and self-tests passed, including a synthetic end-to-end touch. Two full runs produced byte-identical event and data-manifest CSVs. The 263,252 completed event rows are in `/root/tvcheck/batch28/events.csv`; holdout details are in the [holdout CSV](freemilk://file?path=vps/TV_BATCH28_HOLDOUT.csv). VPS SHA-256: harness `c83467f1787fbc3b4dc415a6aa67949fe6d65b9c54f8854be54f64dff3468c11`, event ledger `daa3cf0cc07d18f203fe05553b1e026fc145f6853089616b35177cdf21111f13`, data manifest `c647f8b7cd294a7b94f3f6f748381345c382dc74b41ca11ef46547796265a828`.
