# Do the fitted winners hold up on the untouched tape?

Every board in this folder keeps what is positive on train AND validation. This pass
prices the same candidates on the quarter after that, at the holds the daily board
was found to pay at. A candidate whose fitted column is positive and whose holdout
column is not was fitted to the part it was chosen on.

Generated 2026-12-18 · BTCUSDT, ETHUSDT, BNBUSDT, XRPUSDT, SOLUSDT · Binance public
klines from the shared cache, no keys, no orders · cost 68 bps a round trip · fitted
part the first 75% of bars, holdout the rest. Reproduce with
`deno run --allow-read --allow-write vps/significance_holdout.ts --timeframes 1d,4h,1h`.

Four candidates never fire at these holds and are not counted.

These counts are **raw**: a candidate pays here if its net over the window is
above zero after 68 bps. They are not FDR-controlled. `SIGNIFICANCE_RESULTS.md`
controls the same figures across the board with Benjamini-Hochberg, where 1 of the
4h payers survives (q 0.057). So "3 of 69" on 4h below is not a contradiction
of the study's "1 pays" — it is the same 3 candidates before the control.

---

## The headline

| TF | Fired | Pay on the fitted part (10 bars) | Still pay out of sample | Beat their own fitted figure |
| --- | ---: | ---: | ---: | ---: |
| 1d | 69 | 46 | **29 of 46** | 2 |
| 4h | 69 | 3 | 0 of 3 | 0 |
| 1h | 69 | 0 | — | — |

Two readings, and they disagree:

1. **The daily board generalises far better than its search width deserves.** 29 of
   46 fitted positives keep paying on a quarter no weight saw. For a pool this wide
   that is not luck.
2. **But 46 of 69 paying on the fitted part is the more important number.** Two
   thirds of a mixed pool of indicators showing a positive net on eight years of
   daily bars says the tape was easy, not that the candidates are good. And almost
   every survivor loses most of its margin: only 2 of 46 beat their fitted figure.

So the daily *board* is real and the individual daily *candidates* are not
distinguishable — which is an argument for the composed engine, not for picking a
winner off this table.

---

## 1d — the fitted top 20, priced on both halves

| Candidate | Family | Fit 10 | Hold 10 | Δ 10 | Fit 20 | Hold 20 | Δ 20 | Fit 30 | Hold 30 | Δ 30 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| three_white_soldiers | pattern | +9.565% | +2.374% | −7.191% | +16.763% | +2.793% | −13.970% | +22.239% | +4.218% | −18.021% |
| chassis_pattern5 | chassis | +3.835% | −1.366% | −5.201% | +8.666% | −0.280% | −8.946% | +15.044% | −0.739% | −15.782% |
| chop_14_trend | volatility | +3.761% | +1.979% | −1.782% | +5.485% | +4.394% | −1.091% | +6.767% | +5.505% | −1.261% |
| keltner_break_20_2atr | trend | +3.631% | +3.060% | −0.571% | +6.135% | +3.650% | −2.485% | +7.292% | +4.529% | −2.763% |
| hammer | pattern | +2.991% | −0.546% | −3.537% | +5.803% | −1.943% | −7.745% | +8.746% | −1.592% | −10.337% |
| bb_breakout_20_2 | volatility | +2.882% | +0.813% | −2.069% | +3.967% | +0.440% | −3.527% | +6.441% | −0.230% | −6.671% |
| donchian_break_20 | structure | +2.866% | +0.576% | −2.290% | +4.463% | +1.552% | −2.911% | +7.067% | +0.200% | −6.867% |
| **v3_engine_1d** | engine | **+2.477%** | **+2.447%** | **−0.030%** | **+4.846%** | **+3.562%** | **−1.284%** | **+7.995%** | **+1.323%** | **−6.672%** |
| bb_squeeze_break | volatility | +2.462% | +0.497% | −1.965% | +1.205% | −0.213% | −1.418% | +5.709% | −4.145% | −9.854% |
| adx_di_14 | trend | +2.248% | +1.049% | −1.199% | +2.841% | +1.676% | −1.165% | +0.448% | +1.158% | +0.711% |
| cmf_20 | volume | +2.050% | +0.268% | −1.782% | +3.974% | +0.846% | −3.127% | +6.336% | −1.670% | −8.006% |
| morning_star | pattern | +1.839% | −0.662% | −2.501% | +3.824% | +0.374% | −3.450% | +6.799% | +0.149% | −6.650% |
| ichimoku_tenkan_kijun | trend | +1.765% | +0.483% | −1.282% | +1.551% | +0.842% | −0.709% | +2.292% | +1.021% | −1.271% |
| schaff_trend_cycle | trend | +1.659% | −0.041% | −1.700% | +2.802% | +1.197% | −1.605% | +2.809% | +4.519% | +1.710% |
| rsi_level_14 | momentum | +1.433% | +0.732% | −0.701% | +1.214% | +1.993% | +0.779% | +6.210% | −0.395% | −6.605% |
| rsi_divergence | momentum | +1.400% | −0.976% | −2.376% | +2.426% | −0.507% | −2.933% | +5.821% | +0.930% | −4.891% |
| ao_5_34 | momentum | +1.398% | +0.548% | −0.850% | +2.678% | −0.599% | −3.277% | +3.326% | −1.771% | −5.097% |
| trix_15 | trend | +1.366% | +0.183% | −1.182% | +2.056% | −1.752% | −3.808% | +2.908% | −0.369% | −3.277% |
| obv_slope_10 | volume | +1.349% | −0.180% | −1.529% | +3.092% | +0.113% | −2.978% | +4.777% | −0.271% | −5.048% |
| chassis_flow | chassis | +1.349% | −0.180% | −1.529% | +3.092% | +0.113% | −2.978% | +4.777% | −0.271% | −5.048% |

**The composed engine is the one row with no decay at the shortest hold**: +2.477%
fitted, +2.447% out of sample. Every single-indicator row above it loses margin, and
the two most spectacular fitted figures — `three_white_soldiers` at +9.57% and
`chassis_pattern5` at +3.84% — are the two worst out of sample at the longest hold
(−18.0 and −15.8 points). Those are fitted patterns.

Note `chassis_pattern5` and `three_white_soldiers` also do badly on 4h (below), so
neither should be promoted anywhere on the strength of these numbers.

---

## 4h — only three ever pay on the fitted part, and none survive

| Candidate | Family | Fit 10 | Hold 10 | Δ 10 | Fit 20 | Hold 20 | Δ 20 | Fit 30 | Hold 30 | Δ 30 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| three_white_soldiers | pattern | +0.823% | −0.581% | −1.404% | +1.813% | −0.763% | −2.576% | +2.394% | −1.625% | −4.019% |
| chop_14_trend | volatility | +0.192% | −0.787% | −0.980% | +0.493% | −0.716% | −1.209% | +0.828% | −0.187% | −1.015% |
| keltner_break_20_2atr | trend | +0.067% | −0.487% | −0.554% | +0.144% | −0.559% | −0.702% | +0.178% | −0.097% | −0.274% |
| volume_surge_dir | volume | −0.155% | −0.495% | −0.340% | +0.059% | −0.301% | −0.359% | −0.329% | −0.071% | +0.258% |
| chassis_pattern5 | chassis | −0.175% | −0.630% | −0.456% | +0.587% | −0.798% | −1.385% | +1.028% | −0.766% | −1.794% |
| morning_star | pattern | −0.177% | −1.193% | −1.016% | +0.097% | −1.198% | −1.296% | +0.513% | −1.117% | −1.630% |
| bb_breakout_20_2 | volatility | −0.205% | −0.596% | −0.391% | −0.163% | −0.900% | −0.736% | −0.270% | −0.644% | −0.374% |
| marubozu_dir | pattern | −0.241% | −0.634% | −0.393% | +0.253% | −1.005% | −1.259% | +0.780% | −0.565% | −1.345% |
| donchian_break_20 | structure | −0.267% | −0.735% | −0.468% | −0.153% | −0.919% | −0.766% | −0.199% | −0.710% | −0.511% |
| price_vs_sma200 | trend | −0.289% | −0.433% | −0.144% | +0.038% | −0.172% | −0.209% | +0.410% | −0.039% | −0.449% |

`three_white_soldiers` is the 4h row that cleared both rulers on the three-year tape
and was the one candidate worth considering last night. On the full tape it pays
+0.82% on the fitted part and **loses on the holdout at every hold**. It should not
be promoted.

---

## 1h — nothing pays on either half

Zero of 69 candidates that fired pay after cost on the fitted part at a 10-bar hold,
so there is no holdout question to ask. The 13 candidates that clear the hit-rate
FDR on 1h all have a negative net — the same mean-reversion blind spot, at a
timeframe whose moves are too small to pay a 68 bps round trip.

---

## How this is measured

- `Fit` is net per trade on train + validation (the first 75% of bars), after 68 bps:
  the part every board in this folder is chosen on.
- `Hold` is the same vote on the last 25% of bars, which no weight saw.
- `Δ` is `Hold − Fit`. A large negative Δ on a candidate that looked strong is the
  signature of a fitted edge, and the count of them is the honest answer to "does
  this board generalise".
- One position at a time, entered on the vote's bar, held the stated number of bars,
  the round trip paid once. A vote that never fired has no P&L, not a P&L of zero,
  and is excluded from both the counts and the table.

This is measurement, not a signal. It places no orders and holds no keys.
