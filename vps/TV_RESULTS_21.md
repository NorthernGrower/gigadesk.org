# TradingView batch 25 — Support & Resistance, page 3

Source page: [Support & Resistance, page 3](https://www.tradingview.com/scripts/supportandresistance/page-3/) (reviewed 2026-12-31; 24 publications). Two distinct, OHLCV-computable mechanisms were tested in both directions. No bot logic or live orders were changed.

## What was tested

| Candidate | Published defaults reproduced | Signal and outcome |
|---|---|---|
| Market Structure with Graded BOS and CHoCH [vincinhovic](https://www.tradingview.com/script/lL1q5Cq8-Market-Structure-with-Graded-BOS-and-CHoCH/) | 8 bars on each pivot side; strong break body ≥ 1 ATR(14); symmetric 1.5 ATR continuation/adverse thresholds | Close through the latest confirmed unbroken swing; classify as BOS or CHoCH from the prior trend and as strong or weak from candle body. The source event test checks the next bars' highs/lows; if both thresholds hit in one candle, it counts against the break. |
| Auto Fibonacci - Retracement Reaction Profile [PSL](https://www.tradingview.com/script/Tl7h2xfX-Auto-Fibonacci-Retracement-Reaction-Profile-PSL/) | 5/5 confirmed pivots; 120-bar max leg; 50–61.8% retracement; 15-close event window; failure buffer 10% of leg range | First close back inside the retracement band after an up/down leg; one signal per leg. The source event study uses closes to classify return to the leg endpoint, failure beyond the origin, or timeout. |

The executable trade version enters at the next bar's open, uses the published level as target and failure threshold, and does not overlap positions within a symbol and candidate. Brackets use OHLC touches and pessimistically choose the stop when both are touched in one bar; a gap through a stop fills at the worse open. Fibonacci trades expire after the source's 15 closes, exiting at the following open. Structure trades run until a barrier is reached. Entries already beyond a barrier at the next open are skipped.

The Python port conservatively rejects tied pivot extremes. TradingView's built-in pivot tie behavior may differ, so this is a source-rule port with a small tie-handling divergence, not a bar-for-bar parity claim against TradingView's chart engine.

## Screened out as duplicates or not testable on this tape

- Support & Resistance Flip Zones overlaps the existing `polarity_hold` / `sr_retest_break` break-and-retest family; liquidity sweeps and 4H fakeouts overlap `liq_sweep_reject` / `sweep_level_quality`.
- Double Top Reversal, Auto Wedges, FVG Breakout, Volume Profile and VWAP maps overlap existing pattern/structure/volume votes or are visual maps rather than a distinct entry rule.
- Session/opening-range scripts need intraday session windows below 4h; that resolution is not in the long-history tape. Historical Gap Fill Statistics is session/equity-oriented, not a comparable crypto setup.
- Viprasol Price Reaction Matrix describes its score as non-predictive and supplies no directional entry rule; it was not promoted to a strategy test.

## Data and validation

The verified long-history source available on the VPS is Kraken spot OHLCV: 12 USD pairs, 223,017 4-hour candles, earliest 2013-10-06 and latest 2026-09-30 20:00 UTC. Each file passed timestamp alignment, ordering, duplicate, OHLC and volume checks. There are 1,880 discontinuities from the expected 4-hour cadence; the harness resets indicator state at each discontinuity and never carries an event or trade across one. The exact per-file counts and SHA-256 digests are in [the data manifest](freemilk://file?path=vps/TV_BATCH25_DATA.csv).

A long-history 1-hour sample was not available: the Kraken 1-hour files contain only 721 candles per pair over 30 days, and the project's separate Binance cache has 10 symbols beginning in 2025. Those do not support the same train/validation/holdout comparison, so this batch is 4h only. This run does not validate older reports claiming a 50-coin, 1h/4h universe.

Chronological split, frozen before running: train through 2022-12-31; validation 2023-01-01 through 2024-12-31; holdout from 2025-01-01 through the available data end. No parameters were tuned against the holdout. The all-in round-trip costs of 0.68% and 1.30% are explicit sensitivity assumptions, not verified Kraken fee tiers or slippage; borrow/funding and liquidation costs for shorts are absent. Returns are per trade on notional, not a portfolio simulation.

## Source-style event outcomes on the holdout

These are the indicators' published event tests, not simulated trade P&L. Events can overlap.

| Candidate / side | Signals | Goal | Failure | Time | Pending at data end | Goal among resolved |
|---|---:|---:|---:|---:|---:|---:|
| Fibonacci up-leg / long | 514 | 124 | 148 | 235 | 7 | 45.6% |
| Fibonacci down-leg / short | 433 | 119 | 108 | 202 | 4 | 52.4% |
| Graded structure / long, all four groups | 644 | 321 | 323 | — | 0 | 49.8% |
| Graded structure / short, all four groups | 732 | 382 | 347 | — | 3 | 52.4% |

## Non-overlapping holdout trades

| Candidate | Side | Trades | Gross mean / trade | Gross win rate | Net at 68 bps | Net at 130 bps | Monthly-block 95% CI at 68 bps |
|---|---|---:|---:|---:|---:|---:|---:|
| Fibonacci reaction | Long | 440 | −0.401% | 45.5% | −1.081% | −1.701% | [−1.529%, −0.699%] |
| Fibonacci reaction | Short | 379 | +0.171% | 49.3% | −0.509% | −1.129% | [−0.935%, −0.149%] |
| Graded structure, all signals | Long | 631 | −0.122% | 49.9% | −0.802% | −1.422% | [−1.135%, −0.486%] |
| Graded structure, all signals | Short | 716 | +0.173% | 52.2% | −0.507% | −1.127% | [−0.809%, −0.230%] |

The four structure subgroups were also run separately as diagnostics; none is positive net at the 68-bps assumption on the holdout. The full table, including train and validation, is reproducible from the source. Bootstrap intervals resample UTC entry months; they are descriptive uncertainty ranges, not significance tests, and do not remove cross-coin correlation.

## Verdict

Neither source yields a cost-paying 4h strategy on the available holdout under these frozen rules. The small positive gross short means do not cover even the 0.68% assumed round trip, before funding or borrow. Nothing from this page is a live-money candidate.

## Reproduction

Source: [research harness](freemilk://file?path=vps/tv_batch25.py). On the research VPS, run `python3 /root/tvcheck/batch25/study.py --self-test`, then `python3 /root/tvcheck/batch25/study.py`. Python byte-compilation and self-tests passed; a second full run produced a byte-identical ledger with 16,816 trade rows (16,817 CSV lines including the header). The ledger SHA-256 is `160b1ae1d58b3a47f505efa5e6b732b0850e69fba1be3bfae292ceb0378f796ec4`; it includes the combined structure strategy plus separate diagnostic subgroup ledgers, so subgroup rows must not be summed as one book. Harness SHA-256: `897abe9a3b4bce3a4b9748f8682e63d12431bd52290cb5e9f96ae4d882e41ea5`.
