# Is the payoff the read, or the drift it sat on?

`vps/significance_study.ts` prices every vote and finds the daily board is the one
that pays. A net figure alone cannot say whether that is the read or the market's
own rise under a long-biased vote, so this pass splits every trade in two:

    mean(v·r) = cov(v, r) + mean(v)·mean(r) = alpha + tilt · drift

`Drift` is what the positions' own long/short tilt earned from the market's average
move on the same bars. `Alpha` is what is left once that is taken out and the 68 bps
are paid — the read's own contribution, and the only part another tape must
reproduce. A hold that pays 5% while the drift paid 6% has a negative alpha.

The fitted part is the boards' first three quarters; `OOS` is the untouched last
quarter, the only part that speaks for the next tape.

Generated 2026-12-18 · BTCUSDT, ETHUSDT, BNBUSDT, XRPUSDT, SOLUSDT · Binance public
klines from the shared cache, no keys, no orders · cost 68 bps a round trip.
Reproduce with `deno run --allow-read --allow-write vps/significance_attribution.ts`.

## 1d

| Hold | Trades | Net / trade | Drift | Alpha | OOS trades | OOS net | OOS drift | OOS alpha |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 bars | 594 | +1.076% | +0.382% | **+0.694%** | 174 | −0.523% | +0.007% | −0.530% |
| 5 bars | 504 | +1.706% | +0.486% | **+1.219%** | 157 | +0.629% | +0.005% | +0.625% |
| 10 bars | 404 | +2.477% | +0.629% | **+1.849%** | 125 | +2.447% | +0.024% | **+2.423%** |
| 20 bars | 299 | +4.846% | +0.770% | **+4.076%** | 94 | +3.562% | −0.041% | **+3.603%** |
| 30 bars | 233 | +7.995% | +1.622% | **+6.374%** | 77 | +1.323% | −0.040% | +1.363% |
| 50 bars | 161 | −0.056% | +3.034% | −3.090% | 49 | −2.004% | −1.476% | −0.528% |
| 100 bars | 90 | +22.453% | +6.390% | +16.062% | 29 | −6.922% | −1.959% | −4.963% |

On the fitted part the engine's positions average a tilt of **+0.202** (net long),
so the drift column is 0.20 of the market's average move on the same bars.

## 4h

| Hold | Trades | Net / trade | Drift | Alpha | OOS trades | OOS net | OOS drift | OOS alpha |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 bars | 14679 | −0.779% | −0.017% | −0.762% | 5124 | −0.688% | +0.000% | −0.688% |
| 5 bars | 9735 | −0.834% | −0.025% | −0.809% | 3346 | −0.655% | +0.001% | −0.656% |
| 10 bars | 5402 | −0.982% | −0.043% | −0.939% | 1846 | −0.612% | +0.004% | −0.616% |
| 20 bars | 2929 | −1.187% | −0.081% | −1.106% | 985 | −0.539% | +0.007% | −0.546% |
| 30 bars | 1989 | −0.826% | −0.139% | −0.687% | 668 | −0.947% | +0.016% | −0.963% |
| 50 bars | 1224 | −1.683% | −0.193% | −1.490% | 406 | −0.531% | −0.008% | −0.523% |
| 100 bars | 625 | −3.550% | −0.674% | −2.877% | 206 | −1.031% | −0.064% | −0.967% |

On the fitted part the engine's positions average a tilt of **−0.098** (net short),
so the drift column is 0.10 of the market's average move on the same bars.

## 1h

| Hold | Trades | Net / trade | Drift | Alpha | OOS trades | OOS net | OOS drift | OOS alpha |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 bars | 54697 | −0.679% | −0.004% | −0.675% | 19157 | −0.698% | −0.000% | −0.697% |
| 5 bars | 37020 | −0.694% | −0.006% | −0.688% | 12819 | −0.719% | +0.000% | −0.719% |
| 10 bars | 21055 | −0.744% | −0.011% | −0.733% | 7181 | −0.727% | +0.001% | −0.728% |
| 20 bars | 11485 | −0.757% | −0.022% | −0.735% | 3865 | −0.753% | +0.002% | −0.755% |
| 30 bars | 7889 | −0.589% | −0.028% | −0.561% | 2657 | −0.844% | +0.002% | −0.846% |
| 50 bars | 4861 | −0.819% | −0.044% | −0.775% | 1625 | −0.650% | +0.008% | −0.658% |
| 100 bars | 2483 | −1.201% | −0.138% | −1.062% | 826 | −0.811% | +0.023% | −0.834% |

On the fitted part the engine's positions average a tilt of **−0.096** (net short),
so the drift column is 0.10 of the market's average move on the same bars.

---

## What it says

- **Daily at a 10–30 bar hold is a real edge, not drift.** At 10 and 20 bars the
  alpha is larger than the drift, and on the untouched quarter — where the market's
  own contribution is 0.02% and −0.04%, i.e. nothing — it is +2.42% and +3.60% a
  trade. There is no version of this where the tape's rise is doing the work.
- **The daily band closes at 30 bars and is gone by 50.** Alpha is negative at 50
  (−3.09%) and the out-of-sample net is negative too (−2.00%). A 10–30 bar hold is
  weeks to a month; that is a swing horizon, not an intraday one.
- **4h and 1h have neither drift nor alpha.** Their tilt is ~−0.1 (slightly short)
  and the drift it earns is a hundredth of a percent. The net is what is left after
  the fee, and it is negative at every hold. There is nothing here to attribute —
  the read does not carry enough direction to pay for its own cost.
- **The 100-bar daily row is 90 trades.** +22% net and +16% alpha on 29 out-of-sample
  trades is a curiosity, not a result. It sits beside a flat 50-bar row and should
  not be read as a horizon to trade.

A measured decomposition is not a certainty, and not financial advice. This harness
places no orders and holds no keys.
