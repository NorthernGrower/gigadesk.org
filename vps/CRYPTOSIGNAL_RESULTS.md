# The three CryptoSignal indicators, priced on our own tape

Run: `deno run --allow-net --allow-read --allow-write vps/replay_backtest.ts`
Tape: Binance public klines, no keys, no orders. 2018-12-01 to 2026-12-14.
Daily and 4h: 2,936 bars per symbol (SOL from 2020-08-11, 2,317). 1h: 70,425 bars
per symbol (SOL 55,603). BTC, ETH, BNB, XRP, SOL. Pool: the 58 live indicators
plus the three borrowed here.

Source: https://github.com/CryptoSignal/Crypto-Signal (MIT, last code commit
2022-08), `app/analyzers/indicators/stoch_rsi.py`, `app/analyzers/informants/vwap.py`,
`app/analyzers/indicators/ichimoku.py`. What was taken is the *idea* in each, not
the code: theirs maps to `hot: 20 / cold: 80` on the last bar and never displaces
the Ichimoku spans, and its VWAP uses `(h+l)/2`. Ours are causal per-bar votes in
`shared/ranking_indicators.ts`, so the same replay that ranks 58 incumbents can
rank them.

The bar every idea must clear (unchanged from `BACKTEST_RESULTS.md`): positive
hit-rate edge vs base rate on train **and** validation with enough signals, then
one frozen read out of sample. 50/25/25 by bar.

## 1. Verdict in one line each

| Indicator | 1d | 4h | 1h | Result |
|---|---|---|---|---|
| **Stochastic RSI** | dropped | **kept, w 12.5** | **kept, w 6.5** | earns a seat intraday, **but adds nothing to the engine** |
| **Price vs VWAP** | dropped | dropped | dropped | rejected; the score's hand-set bonus is unsupported |
| **Ichimoku cloud** | dropped (54/61) | dropped | dropped | rejected |

## 2. Stochastic RSI — kept on both intraday boards, inert composed

| TF | Kept | Weight | Train | Val | OOS | Train n | Val n | Stability | Rank |
|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| 1d | no | 0 | −0.16 | +0.93 | −0.61 | 3,507 | 1,755 | mixed (3/5) | 29 / 61 |
| **4h** | **yes** | **12.5** | **+2.25** | **+1.43** | **+2.23** | 21,531 | 10,632 | **uniform** | **3 / 61** |
| **1h** | **yes** | **6.5** | **+2.13** | **+1.94** | +0.88 | 81,825 | 40,633 | **uniform** | **8 / 61** |

Edges in percentage points of hit rate over base rate, mean of N=3/5/10.

It is a real, independent read, not a duplicate wearing another name. Agreement
with the votes we already own, on bars where both make a claim:

| Pair | 1h agreement | 4h | 1d |
|---|---:|---:|---:|
| stochRSI vs `stoch_overbought_meanrev` (price stochastic) | 40.5% | 41.5% | 41.1% |
| stochRSI vs `rsi_level_14` | 7.9% | 8.6% | 9.6% |

Coin-flip agreement is what an independent signal looks like. It fires on 49% of
1h bars, where the price stochastic is silent on a coin that grinds inside its own
range — the exact case it was borrowed for.

**And it still buys nothing.** Appending it to the kept set at its own measured
weight and re-scoring the composed engine over the same bars:

| TF | Variant | Train | Val | OOS |
|---|---|---:|---:|---:|
| 1h | current engine | +2.80 | +2.93 | +1.65 |
| 1h | + stoch_rsi | +2.89 | +2.84 | +1.65 |
| 4h | current engine | +1.67 | +1.60 | +4.04 |
| 4h | + stoch_rsi | +1.62 | +1.56 | +3.81 |

+0.09 on 1h train, −0.09 on its validation, identical out of sample; worse on all
three 4h windows. That is noise at best. The honest conclusion is that the
intraday engine already extracts what a stochastic oscillator knows, through
`stoch_overbought_meanrev` (the top-ranked vote on both boards) and
`mfi_14_extreme`. A vote can be individually real and collectively redundant.

## 3. Price vs VWAP — rejected, and the live score is the thing that suffers

| TF | Train | Val | OOS | Stability |
|---|---:|---:|---:|---|
| 1d | +1.41 | −0.27 | −0.77 | mixed (3/5) |
| 4h | −1.10 | −1.93 | −3.29 | carried, **0/5 positive** |
| 1h | −2.30 | −2.94 | −1.56 | carried, **0/5 positive** |

Daily is the Run 5 trap exactly: positive on train, negative on validation. Both
intraday timeframes are negative in every window and on every symbol.

This matters more than a rejected indicator normally would, because
`shared/strategy.ts` already pays for the idea by hand and always has:

- line 319: `+10` to **volume** whenever price is on the trade's side of its VWAP;
- line 376: `+14` to **location**, plus `+1` confluence, when price is within 1% of it inside a trend.

On the two timeframes the desk actually scans, the side test is wrong-signed and
uniformly so. The `+10`/`+14` are not huge against a score built from four
categories, but they are unsupported, and the ±1% "testing its VWAP" branch is the
only part the pool never priced. This is the one finding with a live consequence:
the two numbers should go, or the idea should be re-derived. That is a change to
the score, so it is yours to call, not mine to make.

## 4. Ichimoku cloud — rejected outright

| TF | Train | Val | OOS | Stability | Rank |
|---|---:|---:|---:|---|---:|
| 1d | +0.57 | −3.17 | −1.51 | carried, 0/5 | 54 / 61 |
| 4h | −0.41 | −1.83 | −2.19 | carried, 1/5 | 45 / 61 |
| 1h | −1.48 | −1.38 | −2.83 | carried, 0/5 | 34 / 61 |

Negative on eight of nine cells. The chop filter it was borrowed for does not pay
on any timeframe — which is worth knowing, because chop is this desk's documented
weakness and the cloud was the most promising of the three on that reasoning. The
incumbent `ichimoku_tenkan_kijun` was dropped on daily too (+3.06 train, −0.71
validation, 2,863 signals), so the Ichimoku family has now failed twice on our
tape, once properly implemented.

## 5. What this leaves

Nothing goes live. StochRSI is a legitimate pool member on 4h and 1h and is
recorded as such in the ledger, to be re-read if the intraday kept set ever loses
`stoch_overbought_meanrev` or `mfi_14_extreme` — the case where a redundant signal
stops being redundant. The VWAP finding is the only actionable item, and it points
at code we did not borrow: two hand-set bonuses in `strategy.ts`.

Two lessons for the harness, both already suspected and now confirmed on a
different source: an indicator can pass the pool test on its own and still add
nothing once composed (§2), and a widely-taught level can be uniformly wrong on
the timeframes this desk trades while looking fine on daily (§3).
