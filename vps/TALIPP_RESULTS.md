# The six talipp indicators, priced on our own tape

Run: `deno run --allow-net --allow-read --allow-write vps/replay_backtest.ts`
Tape: Binance public klines, no keys, no orders. 2018-12-01 to 2026-12-14.
Daily and 4h 2,936 bars per symbol (SOL 2,317), 1h 70,425 (SOL 55,604).
BTC, ETH, BNB, XRP, SOL. Pool: 61 live indicators plus the six borrowed here,
67 in all. Same tape and harness as `CRYPTOSIGNAL_RESULTS.md`, so the two runs
are directly comparable.

Source: https://github.com/nardew/talipp (MIT), `talipp/indicators/`. What was
taken is each definition, not its code: `CHOP.py`, `AO.py`, `TSI.py`, `VTX.py`,
`KST.py`, `ForceIndex.py`. A Python library cannot run in this Deno backend, and
where it differs from the usual convention the convention won — see §5.

The bar every idea must clear, unchanged: positive hit-rate edge over base rate
on train **and** validation with enough signals, then one frozen read out of
sample. 50/25/25 by bar.

## 1. Verdict in one line each

| Indicator | 1d | 4h | 1h | Result |
|---|---|---|---|---|
| **Choppiness Index** | **kept, w 8.7** | dropped | dropped | the only keeper; **but it makes the engine worse** |
| **Awesome Oscillator** | dropped | dropped | dropped | rejected |
| **True Strength Index** | dropped | dropped | dropped | rejected |
| **Vortex** | dropped | dropped | dropped | rejected |
| **Know Sure Thing** | dropped | dropped | dropped | rejected |
| **Force Index** | dropped | dropped | dropped | rejected |

Five of six fail on both intraday boards and on daily. The pattern is exactly
the Run 5 trap for four of them: daily train-positive, validation-negative
(ao_5_34 +3.39/−0.23, tsi_25_13 +3.00/−0.81, vortex_14 +2.02/−0.17,
kst_confirm +2.39/−1.93, force_index_13 +2.38/−0.64).

## 2. Choppiness — kept on daily, rank 4 of 67

| TF | Kept | Weight | Train | Val | OOS | Rank | Stability |
|---|---|---:|---:|---:|---:|---:|---|
| **1d** | **yes** | **8.7** | **+2.45** | **+4.64** | +0.66 | **4 / 67** | mixed (4/5) |
| 4h | no | 0 | −0.18 | −0.13 | −5.29 | 22 / 67 | mixed (3/5) |
| 1h | no | 0 | +1.29 | −0.83 | −2.78 | 16 / 67 | mixed (4/5) |

It is the strongest validation edge on the daily board (+4.64) and it is
naturally a daily read — the index measures whether the last 14 bars covered
their own range efficiently, which is a regime statement, not a timing one. As
built it votes only when the tape is trending (CHOP < 38.2) and then follows the
14-bar move, so it says "this is a trend, lean with it" rather than making a
direction up from nothing.

## 3. But it does not improve the composed engine

Appending each candidate to the kept set at weight 8 and re-scoring the same
bars. This is the test that matters, because a vote that duplicates information
already in the engine scores well alone and adds nothing together.

| TF | Variant | Train | Val | OOS |
|---|---|---:|---:|---:|
| 1d | current engine | **+4.37** | **+1.63** | +2.41 |
| 1d | + chop_14_trend | 4.08 | 1.30 | 2.52 |
| 1d | + kst_confirm | 5.04 | 2.16 | 1.95 |
| 4h | current engine | **+1.67** | **+1.60** | +4.04 |
| 4h | + chop_14_trend | 1.59 | 1.61 | 3.99 |
| 1h | current engine | +2.80 | +2.93 | 1.65 |
| 1h | + force_index_13 | 3.06 | 2.78 | 2.04 |

Choppiness makes the **daily engine worse in both segments** it was kept on
(+4.37→4.08 train, +1.63→1.30 validation) and is flat on 4h and 1h. The daily
engine already knows about chop through `bb_squeeze_break` and
`chassis_structure`; a direct regime read adds nothing on top.

Two candidates lift the *daily* engine and were rejected anyway:
`kst_confirm` (+5.04/+2.16 against +4.37/+1.63) and `ao_5_34` (+5.00/+1.74).
They fail the pool test on their own — negative on daily validation — so the
gain is a weighting artefact of an unproven vote, not a signal. That is the
exact shape of a mistake this harness exists to catch, so they stay out. On 1h,
`force_index_13` also lifts (+2.80/+2.93 → 3.06/2.78), and it too is negative
on both windows alone.

## 4. What is now in the pool

All six are in `shared/ranking_indicators.ts` as causal votes and self-tested in
`vps/talipp_selftest.ts`. Nothing is wired into the bot, and no weight in
`direction.ts` changed. They are there so the next pass re-reads them rather than
re-arguing them.

## 5. Two places I did not follow the library

- **Choppiness** is a log10 ratio of summed true range to the period's high–low
  span. Written as published, a *trending* market gives a small number, a ranging
  one a large number. The vote only fires below 38.2 and takes the 14-bar move's
  sign, so the index is used as a trend-existence test rather than inverted into
  a direction — an inverted reading would have claimed "short" on a trend.
- **Awesome Oscillator** uses (high+low)/2 medians of 5 and 34 bars, matching the
  library. Old charting packages used (high+low)/2 too; the newer (h+l+c)/3
  variant is a different indicator, so the library's definition is kept.
- **Vortex** sums true range over the same window as the two movement legs, as
  the library does. Some texts normalise by `ATR × period` instead, which is the
  same quantity; ours divides by the summed true range directly.
- **TSI and Force Index** chain an EMA over a sparse series, which the file's
  `emaOfSparse` already does (warm-up bars stay empty rather than silently
  starting from zero, which is what a naive double EMA does).

## 6. The two lessons, again

Both studies now agree on something worth writing down: **a real, individually
measurable signal can add nothing once composed** (stochRSI last time, the
choppiness index now), and **a candidate that lifts the composed engine can
still be worthless** if it is lifting it from an unproven place (KST, AO, Force
Index on 1h). Only a vote that passes on its own *and* improves the engine
together is worth a desk's weight.
