# Combined short engine and the screener's short side — Hyperliquid

Two runs of `vps/short_combined_study.ts`, on coin sets the rules were never chosen
on, plus the screener's own short-side ingredients measured the same way. Nothing
here changes the desk.

- **Second set** (ranks 31-60): `deno run --allow-net --allow-write --allow-read vps/short_combined_study.ts --bars 800`
- **Fourth set** (ranks 61-90): the same with `--fresh-from 60`

Each run: discovery ranks 1-30 (where every component was chosen, so in-sample and not
evidence), the fresh set above, 800 daily bars, a 2xATR stop, 10 and 30-bar horizons,
net of 4.5 bps a side plus the funding received over each hold. Controls:
`always_short` (every bar) and `trend_short` (every bar under the 50-EMA under the
200-EMA). A rule clears only on the fresh set: 40+ trades, 10+ coins, positive, above
both controls, and positive in both halves.

## The fourth set (ranks 61-90), 30-bar horizon

| Rule | Trades | Net a trade | First half | Second half | Clears |
| --- | --- | --- | --- | --- | --- |
| `death_cross` (Scanz) | 40 | +13.27% | +7.02% | +18.39% | — |
| `v2_structure` (V2 checks) | 349 | +4.56% | +3.56% | +5.16% | — |
| `rejection_50` (Scanz) | 328 | +3.62% | +1.05% | +5.04% | — |
| `obv_down` | 581 | +3.38% | +4.10% | +3.05% | — |
| `vol_confirm` | 634 | +3.19% | +2.88% | +3.33% | — |
| **`any` (1+ component)** | 496 | **+3.05%** | +0.45% | +4.48% | **yes** |
| `screener4` (4 of 7 bearish) | 535 | +2.84% | +1.11% | +3.75% | just |
| `rsi_bear` | 552 | +2.77% | +1.66% | +3.34% | — |
| `stoch_bear` | 610 | +2.55% | +1.03% | +3.32% | — |
| `macd_bear` | 499 | +2.05% | -0.11% | +3.18% | — |
| **`two` (2+ components)** | 238 | **+2.01%** | -0.61% | +3.36% | **no** |
| `trend_down` | 680 | +1.84% | +2.16% | +1.67% | — |
| `bb_lower_break` | 267 | +0.72% | -2.13% | +2.24% | — |
| `keltner_down` | 142 | +0.29% | -5.98% | +3.29% | — |
| `vol_break` | 173 | -0.16% | -5.86% | +2.49% | — |
| `breakdown_55` | 188 | -0.73% | -7.52% | +2.30% | — |
| `always_short` (control) | 768 | +2.81% | +3.60% | +2.39% | — |
| `trend_short` (control) | 727 | +2.11% | +3.26% | +1.52% | — |

At 10 bars the fourth set cleared only `any` (+1.53% against a +1.49% control).

## What survived across both independent sets (30 bars)

| Rule | Set 2 (31-60) | Set 4 (61-90) | Read |
| --- | --- | --- | --- |
| `death_cross` | +8.96% (49 trades) | +13.27% (40) | consistent, thin sample |
| `rejection_50` | +3.12% (267) | +3.62% (328) | consistent, real sample |
| `v2_structure` | +2.09% (306) | +4.56% (349) | consistent, real sample |
| `keltner_down` | +5.51% (117) | +0.29% (142) | did not hold |
| `breakdown_55` | +4.36% (146) | -0.73% (188) | did not hold |
| `vol_break` | +2.61% (129) | -0.16% (173) | did not hold |
| `two` (combined) | +3.13% (206) | +2.01% (238) | failed one set |
| `any` (combined) | +2.33% (407) | +3.05% (496) | marginal in both |

**Verdict: the combination did not survive.** `two` cleared on one set and failed on
the next; `any` cleared both but only just beats the always-short control (+3.05%
against +2.81%). Counting components adds trades, not edge. The rules that held on
both untouched sets are the two Scanz setups — a rejection at the 50-day average and
the death cross with RSI under 50 — plus V2's directional structure read. That is a
consistent story: **short a bounce at the 50-day while the trend is down**, not a
breakdown in free fall.

## The screener's short side, measured

The screener scores both directions with the same five weighted categories — trend
0.30, momentum 0.22, volume 0.19, location 0.19, volatility 0.10 — and takes the
higher score (`analyzeCoin`, `shared/strategy.ts`). Its ingredients, measured alone on
the fourth set at 30 bars:

| Ingredient | Fourth set | Against control | Read |
| --- | --- | --- | --- |
| `obv_down` (volume) | +3.38% | above | helps |
| `vol_confirm` (volume) | +3.19% | above | helps |
| `rsi_bear` (momentum) | +2.77% | about equal | neutral |
| `stoch_bear` (momentum) | +2.55% | below | neutral |
| `macd_bear` (momentum) | +2.05% | below | neutral |
| `trend_down` (trend, 0.30 weight) | +1.84% | below | does not add |
| `bb_lower_break` (location) | +0.72% | well below | hurts |
| 4-of-7 composite (`screener4`) | +2.84% | about equal | no edge |

At 10 bars the composite was +1.08% against a +1.49% control: worse than shorting
everything.

So the screener's short side is, in effect, "short when the trend is down", which is
what shorting everything already does. Its trend category carries the largest weight
and adds nothing on its own; its location read (a lower Bollinger break) is the one
ingredient that actively loses; the two that add are volume and OBV, which the
screener weights only 0.19 between them.

That points at a concrete change to examine later: down-weight `location` and `trend`
for the short side, weight volume and OBV up, and add the 50-day rejection as its own
signal rather than leaving it inside a weighted sum. It also explains why the screener
finds shorts well in a falling market and less well at the turn: a weighted sum turns
bullish inputs into half-strength short scores.

## What none of this says

- Every figure is one daily-bar window; the fourth set is 30 coins, 28 tradeable.
- Stops fill at their own price across a gap, and a short's stop is a buy-stop, the
  fill most likely to be worse than modelled. Nothing is net of slippage.
- `death_cross` is the strongest number and the thinnest sample (40 trades over 24
  coins): do not size on it.
- Days with no funding record count as zero.
- No order path exists: `placeMarketOrder` refuses perp orders by name, so none of
  this can trade until the signing module and a testnet round trip exist.

## Next, if it is worth it

Test the two held rules as a pair — 50-day rejection **or** death cross at 30 bars —
on ranks 91-120. A fifth set that has never been touched is the only way to tell a
survivor from a coincidence.
