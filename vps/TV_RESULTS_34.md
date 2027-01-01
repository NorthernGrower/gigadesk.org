# Batch 38 — 10-day long book: volatility sizing and combining R with T

Harness `/root/tvcheck/batch35/v.py` (compiles, runs clean, 55 s). Same samples and cost as
before: 0.61% measured taker round trip, 12 USDT pairs, AVAX/XMR, and the Oct–Dec 2026 window.
Long breakout entries, 60-bar (10-day) hold, sequential one-position per market, per-market
equity compounded then averaged. Vol sizing: weight = min(1, 0.40 / 120-bar annualised return
volatility) fixed at entry. T = close above EMA200 at the signal bar.

| Sample | Cell | Sizing | Trades | Mean net % | Median % | Win % | Total | Max DD |
|---|---|---|---:|---:|---:|---:|---:|---:|
| USDT | base | fixed | 796 | +1.45 | −0.46 | 48.5 | +81.2% | 67.8% |
| USDT | base | vol | 796 | +0.89 | −0.30 | 48.5 | +69.6% | 43.4% |
| USDT | R | fixed | 220 | +2.44 | +0.88 | 53.6 | +43.1% | 36.6% |
| USDT | R | vol | 220 | +1.53 | +0.58 | 53.6 | +30.0% | 20.5% |
| USDT | T | fixed | 503 | +1.67 | −0.10 | 49.7 | +53.1% | 62.2% |
| USDT | R+T | fixed | 149 | +2.71 | +1.63 | 57.7 | +38.9% | 29.8% |
| USDT | R+T | vol | 149 | +1.83 | +1.05 | 57.7 | +26.8% | 16.0% |
| AVAX/XMR | R+T | fixed | 10 | +6.85 | −0.04 | 50.0 | +28.7% | 9.9% |
| AVAX/XMR | R+T | vol | 10 | +4.78 | +0.11 | 50.0 | +23.0% | 4.1% |
| Q4 USD | base | fixed | 27 | −11.29 | −11.84 | 14.8 | −23.3% | 24.4% |
| Q4 USD | R+T | vol | 2 | −4.45 | −4.45 | 0.0 | −4.4% | 4.4% |

## What the run says

Combining helps. Adding the trend filter to the retest filter raises the USDT 10-day book from
+2.44% mean / +0.88% median / 53.6% wins (R alone) to +2.71% / +1.63% / 57.7% (R+T), and cuts
the count from 220 to 149. The median more than doubles, which is the first time in this thread
that the typical trade is clearly better than the fee. AVAX/XMR agrees in sign on both mean and
median, on only 10 trades.

Volatility sizing is risk control, not return. On every USDT cell it cuts drawdown by 40–45%
(R+T: 29.8% → 16.0%, R: 36.6% → 20.5%) and cuts total return by a similar fraction of the
mean, because it also shrinks position size on the volatile trades that pay.

Fresh dates still disagree: Oct–Dec 2026 is negative through every cell, on 2–27 trades. That
window is too short to settle anything, but it is the one sample not used to choose the rules,
and it is not confirming.

Annualised, the USDT R+T fixed book earns roughly 4.8% a year per market with 30% drawdown;
vol-sized, 3.5% with 16%. That is thin, and it rests on 149 trades selected after seeing the
earlier batches.

## Next

Keep R+T for the 10-day long book as the leading candidate, but it needs a sample it was not
chosen on: extend the fresh-dates window as more data arrives, and run the same book on the
USDT instruments as a second independent market set. Do not add more filters until then.
