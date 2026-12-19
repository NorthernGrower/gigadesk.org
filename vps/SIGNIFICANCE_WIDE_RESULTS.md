# Widened tape — the pool priced on 50 coins, not five

Run: `deno run --allow-net --allow-read --allow-write vps/significance_study.ts --symbols <50> --timeframes 1d,4h,1h`
Tape: Binance public klines, 2018-12-01 to 2026-12-19 · 1000 block permutations · seed 20261218 · 68 bps round trip · FDR 0.1
Coins (50, the top of the USDT board by 24h volume, stables and stock tokens out): BTC, ETH, SOL, XRP, ZEC, BNB, HYPE, PEPE, NEAR, ENA, DOGE, UNI, TRX, WLD, STRK, LISTA, LINK, ADA, SUI, LTC, AVAX, FLOKI, TAO, FIL, PUMP, TRUMP, XLM, AAVE, HBAR, ONDO, FET, PNUT, BCH, EGLD, GALA, ALGO, STX, ARB, OP, DOT, RENDER, TIA, APT, SEI, JUP, ETC, ATOM, ICP, SHIB, BONK.
Bars: 1d 97,029 over 49 coins (HYPE has 86 daily bars and is skipped); 4h 17,600 and 1h 70,500 on a full-history coin.

Every rule is `SIGNIFICANCE_RESULTS.md`'s, unchanged — the same null, the same
horizons, the same cost. Only the coin set is wider, because the scanner ranks
up to 90 coins and its top of the board is not the five majors.

## 1. What the wider tape changes — nothing on the intraday boards

| TF | Kept (old rule) | Hit-rate FDR (wide) | Pay after cost (wide) | Engine net (wide) | Engine pays | five majors: FDR / pays / net |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| **1d** | 16 | 3 | **11** | **+0.934%** | **yes** (p 0.001, q 0.002) | 0 / 10 / +1.10% |
| 4h | 13 | 13 | 1 | −0.764% | no | 9 / 1 / −0.78% |
| 1h | 13 | 13 | 0 | −0.658% | no | 13 / 0 / −0.68% |

The engine, per board: 1d hit rate 0.87 train / −1.06 validation / −1.82 out of
sample (p 0.520) and **+0.934% a trade over 3,072 trades** (p 0.001, q 0.002);
4h hit rate p 0.001, q 0.006 and −0.764% a trade over 98,913 trades (p 1.000);
1h hit rate p 0.001, q 0.006 and −0.658% a trade over 380,142 trades (p 0.001,
q 0.003).

## 2. The 1d board still pays, and it pays on the return ruler alone

Eleven candidates pay after cost on the wide daily tape, the engine among them:

| Candidate | Family | Train | Val | OOS | Net %/trade | p(return) | q | Trades |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v3_engine_1d | engine | 0.87 | −1.06 | −1.82 | +0.934 | 0.001 | 0.002 | 3,072 |
| three_white_soldiers | pattern | 7.04 | −0.63 | 1.24 | +1.489 | 0.013 | 0.022 | 304 |
| keltner_break_20_2atr | trend | −0.98 | −1.04 | −3.05 | +0.864 | 0.001 | 0.002 | 3,064 |
| morning_star | pattern | 4.70 | −0.12 | 0.73 | +0.829 | 0.013 | 0.022 | 932 |
| donchian_break_20 | structure | 0.18 | −0.91 | −5.26 | +0.617 | 0.001 | 0.002 | 3,698 |
| bb_breakout_20_2 | volatility | 0.36 | −1.27 | −4.11 | +0.563 | 0.001 | 0.002 | 4,108 |
| bb_squeeze_break | volatility | 2.21 | 2.31 | 0.30 | +0.467 | 0.001 | 0.002 | 1,404 |
| chop_14_trend | volatility | −0.43 | −1.61 | −3.98 | +0.362 | 0.001 | 0.002 | 2,819 |
| rsi_level_14 | momentum | 1.58 | −0.26 | −0.14 | +0.056 | 0.001 | 0.002 | 16,676 |
| macd_cross_event | trend | 0.93 | −0.20 | −3.65 | +0.015 | 0.001 | 0.002 | 3,520 |
| cmo_14 | momentum | 0.93 | −0.20 | 0.11 | +0.012 | 0.001 | 0.002 | 16,447 |

Only three of the 73 pass FDR on hit rate on the wide daily tape —
`wavetrend_10_21` (p 0.001), `connors_rsi` (0.001), `morning_star` (0.003) — and
none of those three pays. The daily board pays the same way it did on five
majors: small wins, big losses, mean reversion right small and wrong big. The
engine's own hit-rate edge is lost on the wider tape (p 0.520) while its return
ruler pays (p 0.001, q 0.002).

## 3. The intraday boards: the same shape, ten times the tape

Thirteen of 73 pass FDR on hit rate on both 4h and 1h — the same names as
before (`connors_rsi`, `stoch_overbought_meanrev`, `mfi_14_extreme`,
`stoch_rsi_14_extreme`, `sr_pressure_2atr`, `chassis_location`, `hanging_man`,
`fisher_9`, `matching_high`, `v3_engine_4h/1h`, …) — and their net per trade is
**−0.62% to −0.72%** on both boards. None pays.

One candidate pays on 4h: `three_white_soldiers` at **+0.022% a trade**
(train 5.03 / validation 4.46 / OOS −0.63, 2,190 trades). That is the fee being
paid, not an edge — and it is the same candidate `SIGNIFICANCE_HOLDOUT.md`
showed giving back 7 points out of sample and 18 at 30 bars.

## 4. Does a longer hold pay? (wide tape, train+validation)

| TF | 3 | 5 | 10 | 20 | 30 | 50 | 100 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **1d** | +0.806% | +1.387% | +2.031% | +2.767% | **+5.011%** | +4.840% | +5.654% |
| 4h | −0.759% | −0.813% | −0.966% | −1.016% | −1.184% | −1.153% | −2.181% |
| 1h | −0.658% | −0.666% | −0.699% | −0.712% | −0.665% | −0.793% | −0.956% |

The 1h gross is +0.022% at 3 bars and +0.014% at 5 – the signal pays nothing
before cost at every hold. The 4h gross is at or below zero at every hold. The
daily band is positive at every hold on the wide tape (weaker than the five
majors: 20 bars +2.77 against +4.85, 30 bars +5.01 against +8.00).

## 5. What this settles

1. **Widening the tape does not rescue the 1h or 4h boards.** Fifty coins, eight
   years and 380,000 1h trades reach the same verdict as five: gross at or below
   zero at every hold, no payer after 68 bps. It is a signal problem, not a
   width, a fee or a horizon problem.
2. **The daily board still pays, on the return ruler alone:** the composed
   engine, +0.934% a trade over 3,072 trades, p 0.001, q 0.002. It survives the
   wider tape; its hit-rate ruler does not.
3. **Thirty extra coins change no candidate's verdict.** The same names pass the
   hit-rate FDR on 1h/4h and the same names lose after cost.
4. Nothing is wired in. The raw run is `vps/output/significance.json`; the
   five-major pass is `SIGNIFICANCE_RESULTS.md`.

A measured probability is not a certainty, and not financial advice.
