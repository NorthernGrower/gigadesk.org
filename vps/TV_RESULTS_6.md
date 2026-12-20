# TradingView page 6 — four more votes on the wide tape

Source read: tradingview.com/scripts/technicalanalysis/page-6/ (2026-12-20). The
page held 24 scripts; four proposed a read not already in the 100-vote pool and
computable from one coin's OHLCV:

- **stoch_zscore_50** (Stochastic Z-Score) — the close's z-score against its own
  50-bar mean and deviation, then stochastically normalised over that z-score's
  own 50-bar range, so the oscillator reads the same on a quiet coin as on a
  violent one. Above 0.8 fades, below 0.2 buys.
- **key_level_cluster** (Machine Learning Key Levels) — confirmed swing highs and
  lows are grouped; a price within one ATR of at least three of the last eight
  swings is a level the tape has actually reacted at. A close through it votes
  with the break.
- **prev_day_break** (Previous Day High/Low Levels) — yesterday's high and low
  projected over today; a close outside that range votes with the break.
- **avq_quality_band_20** (Volatility Quality) — the 20-bar Bollinger band scaled
  by the recent share of each bar's range that its body fills: a breakout on
  wick-heavy bars has to travel further before it counts.

Two more on the page were priced elsewhere and skipped rather than re-tested: the
Hurst adaptive filter's regime logic (`vps/HURST_REGIME_RESULTS.md`, no timeframe's
switch cleared the bar) and AlgoAlpha's Equal High/Low detector (already
`eqh_eql_break`). The rest were duplicates of votes in the pool (SuperTrend
variants, HH/HL structure, FVG zones, double tops, adaptive MACD) or not
computable from one coin's OHLCV (Opening Range Breakout needs 1-minute bars, the
TCP money-management and IBD/Heikin-Ashi scripts are chart presentation).

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 100 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Hit (base) | Net %/trade | p(return) | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |
| **stoch_zscore_50** | 1h | yes | **2.16** | **1.06** | **1.02** | 0.001 | 0.005 | 52.6% (50.0%) | −0.671 | 0.009 | no |
| | 4h | no | 0.93 | −0.28 | 1.34 | 0.009 | 0.050 | 51.0% (50.0%) | −0.808 | 1.000 | no |
| prev_day_break | 1h | no | −2.63 | −1.80 | −2.60 | 1.000 | 1.000 | 47.6% (50.0%) | −0.675 | 0.095 | no |
| | 4h | no | −2.71 | −1.21 | −2.38 | 1.000 | 1.000 | 47.5% (50.0%) | −0.656 | 0.059 | no |
| key_level_cluster | 1h | no | −3.05 | −2.85 | −2.23 | 1.000 | 1.000 | 46.3% (50.0%) | −0.703 | 0.999 | no |
| | 4h | no | −0.92 | −0.42 | −2.08 | 0.999 | 1.000 | 49.0% (50.0%) | −0.550 | 0.001 | no |
| avq_quality_band_20 | 1h | no | −4.10 | −3.16 | −3.12 | 1.000 | 1.000 | 45.2% (50.0%) | −0.717 | 1.000 | no |
| | 4h | no | −2.36 | −1.61 | −3.64 | 1.000 | 1.000 | 48.0% (50.0%) | −0.515 | 0.001 | no |

## The boards after page 6 (100 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 18 | 19 | 1 (`eqh_eql_break` +0.258%) |
| 1h | 20 | 20 | 0 |

The composed engine is unchanged: 4h 1.63 / 0.24 / 2.54 at −0.759% a trade; 1h
2.75 / 1.54 / 1.73 at −0.664%; p 0.001, q 0.005–0.006, pays false on both.

## What was kept

**`stoch_zscore_50`** — the keeper, on 1h only: 2.16 / 1.06 / 1.02 with 3/3
horizons positive, a 52.6% hit rate against a 50.0% base, p 0.001 and q 0.005.
Its 4h board is the reason it is 1h-only: train +0.93 then validation −0.28, so
it fails the old rule there even though its out-of-sample read is +1.34. On 1h it
also clears the return ruler's direction (p(return) 0.009, q 0.023) but still
loses to the 68 bps round trip (−0.671% net) — a direction edge, like the rest of
the keeper set.

The other three are negative on train, validation and out of sample on both
boards, all 0/3 horizons. `avq_quality_band_20` and `key_level_cluster` even have
significantly *positive* gross before cost (p(return) 0.001) and lose it all and
more to the round trip, which says their gross edge is real but far smaller than
the cost of trading it. `prev_day_break` is the clearest rejection of the batch:
the widest sample of the four (204k 1h trades) and 47.6% on it.

## The keeper set after six pages

Pages 1–6 have put 27 new votes through this harness and kept six:
`vwap_band_revert_20` (1h), `vsa_climax` (both), `vw_median_osc_50` (both),
`smi_14_3_3` (both), `liq_sweep_reject` (both) and now `stoch_zscore_50` (1h) —
plus `eqh_eql_break`, the one payer, on 4h. Every one is sub-cost on a bare hold;
none is wired into the desk. A measured probability is not a certainty, and not
financial advice.
