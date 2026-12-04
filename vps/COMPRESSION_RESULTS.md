# Compression and the range stop, priced on V3

Run: `deno run --allow-read vps/compression_study.ts`
Tape: Kraken daily, 24 USD and USDT pairs. 2,005 V3 candidates (loose profile,
real BTC 200-day gate). Cost 0.68% round trip, entry at the next open, 30-bar
horizon, split 50/25/25 by bar time. $10,000, 1% risk a trade, five slots.

## 1. Volatility compression — a consistency filter, not an edge

| percentile of ATR% (own last 100 bars) | n | mean | t | train | valid | OOS |
|---|---:|---:|---:|---:|---:|---:|
| quietest quarter | 732 | +4.16% | 3.34 | +3.7 | +6.1 | **+3.9** |
| second quarter | 406 | +1.68% | 0.92 | −2.4 | +10.5 | −0.9 |
| third quarter | 337 | +3.95% | 1.68 | +5.5 | +3.4 | −0.4 |
| loudest quarter | 493 | **+7.44%** | 3.95 | +0.5 | +12.3 | **−12.2** |

The quietest quarter is the only bucket positive in all three segments. The
loudest quarter has the best average and the worst out of sample. That is a
consistency finding, not a return finding.

Two measures of the same idea disagree, which is the reason to distrust it:

- ATR14/ATR50: contracting +8.55% (n=175), flat +6.19% (706), expanding +2.63% (1,087).
- Bollinger width percentile: quietest **−1.08%** (n=161), next +5.41%, then +6.80%, widest +4.22%.

If "quiet tape is good" were real, both normalisations would say so. They point
opposite ways at the quiet end, on samples that must overlap.

## 2. The range floor as a stop — neutral

Same candidates, risk held at 1% of equity so every stop is on equal risk.

| stop | n | win% | mean | mean R |
|---|---:|---:|---:|---:|
| 2xATR (today) | 1968 | 32.8 | +4.44% | 0.45 |
| range floor + 0.5ATR | 1967 | 33.0 | +4.50% | 0.44 |
| 1.5xATR | 1976 | 25.9 | +4.05% | 0.53 |
| 1xATR | 1993 | 17.4 | +2.91% | 0.59 |

The range level adds 0.06 points a trade and 0.2 points of win rate. That is
nothing. The controls are more interesting than the idea: a tighter stop lifts
the R per trade (0.45 → 0.59) while cutting the win rate 33% → 17%, so the
per-trade *edge* in R improves and the money does not.

## 3. The $10,000 portfolio

| variant | n | win% | mean | equity | maxDD | PF |
|---|---:|---:|---:|---:|---:|---:|
| V3 only (baseline) | 294 | 33.0 | 7.22 | **$43,951** | 34.7% | 1.83 |
| quietest third only | 182 | 36.3 | 6.04 | $25,793 | 23.5% | 1.77 |
| quietest tenth only | 150 | 36.0 | 5.67 | $21,811 | 25.6% | 1.74 |
| loudest third only | 114 | 33.3 | 9.10 | $18,791 | 26.4% | 1.98 |
| range stop | 290 | 33.4 | 7.48 | $43,682 | 36.4% | 1.86 |
| quietest third + range stop | 182 | 36.3 | 5.94 | $24,817 | 23.7% | 1.75 |
| 1.5xATR stop (control) | 327 | 26.0 | 5.04 | $49,188 | 43.3% | 1.64 |
| 1xATR stop (control) | 412 | 16.7 | 3.24 | $46,055 | **61.8%** | 1.53 |

Compression filter: drawdown 34.7% → 23.5%, win rate 33% → 36.3%, and $18,158
of the ending balance given up. Return per unit of drawdown is flat to slightly
worse (12.7x against 11.0x), so the filter does not pay for itself.

Range stop: $43,682 against $43,951. Noise.

The controls say where the real constraint is. Tightening the stop *lowers* the
per-trade edge and *raises* the ending balance, because it frees slots and takes
412 trades instead of 294 — at 62% maximum drawdown. Slot occupancy, not
per-trade edge, is what moves the $10k number.

## Verdict

Both rejected. Compression is a consistency effect that does not survive a
second normalisation of itself; the range floor is worth 0.06 points a trade.
Nothing is wired into a desk.

The one durable observation: **the desk's binding constraint is that it runs out
of slots, not that it picks badly.** Five slots over 24 pairs means 294 of 2,005
candidates are ever taken, and a faster exit — even a worse one — earns more
money. That is where the next question should go, and it is a sizing and exit
question rather than a filter question.
