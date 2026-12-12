# Short engine study — Hyperliquid

Question: do the desk's existing algorithms (V2 structure, V3's breakout and
Keltner rules, and the perp short rule) find short setups on Hyperliquid's tape?

Measured by `vps/short_engine_study.ts` on 2026-12-11 (`deno run --allow-net
--allow-write --allow-read vps/short_engine_study.ts --bars 800`). Development:
the 12 largest perps by open interest, the set the perp short rule was chosen on.
Confirmation: the next 18 perps, never used to choose anything. 800 daily bars,
2xATR stop, 4.5 bps a side, today's funding carried as a constant.

## Results

| Rule | Horizon | Dev trades | Dev net a trade | Dev held-out net | Confirm trades | Confirm net a trade | Confirm win% | Clears all four |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| always short (control) | 10 | 699 | -0.93% | -0.43% | 1072 | +0.69% | 54% | — |
| vol_break | 10 | 43 | +2.55% | +2.56% | 117 | +0.76% | 53% | yes |
| v3_keltner_down | 10 | 54 | +1.82% | +4.17% | 116 | +1.40% | 53% | yes |
| v3_breakdown_55 | 10 | 63 | +3.67% | +4.28% | 147 | +0.93% | 49% | yes |
| v3_breakdown_20 | 10 | 142 | -0.82% | +0.40% | 274 | -0.86% | 46% | no |
| v2_structure | 10 | 236 | +1.36% | +2.73% | 383 | +2.47% | 58% | yes |
| btc_regime_vol_break | 10 | 36 | +2.63% | +2.37% | 93 | +1.64% | 57% | yes |
| v2_vol_break | 10 | 2 | +3.98% | +3.98% | 3 | -1.32% | 33% | no |
| always short (control) | 30 | 351 | -2.41% | -1.48% | 490 | +0.96% | 44% | — |
| vol_break | 30 | 33 | +1.58% | +1.96% | 92 | +2.91% | 51% | yes |
| v3_keltner_down | 30 | 41 | +4.09% | +7.23% | 80 | +6.58% | 64% | yes |
| v3_breakdown_55 | 30 | 52 | +2.65% | +4.18% | 104 | +3.05% | 53% | yes |
| v3_breakdown_20 | 30 | 101 | +0.18% | +1.41% | 182 | +2.76% | 52% | yes |
| v2_structure | 30 | 142 | +1.56% | +3.63% | 231 | +2.84% | 51% | yes |
| btc_regime_vol_break | 30 | 28 | +2.75% | +1.94% | 74 | +3.54% | 54% | yes |
| v2_vol_break | 30 | 2 | +6.46% | +6.46% | 3 | -2.41% | 33% | no |

A rule clears only if it (1) beats the always-short control on development, (2)
stays positive on development's held-out half, (3) beats the control on the
confirmation coins, and (4) has at least 20 confirmation trades and is positive
there.

## The rules

- `vol_break` — the perp short rule: close under the 20-bar low, 50-EMA under the 200, volume over 1.5x.
- `v3_keltner_down` — V3's Keltner thrust mirrored: a close 2xATR under the 20-EMA on above-average volume.
- `v3_breakdown_55` — V3's 55-bar breakout mirrored: a close under the prior 55-bar low.
- `v3_breakdown_20` — V3's loose-profile 20-bar breakout mirrored: a close under the prior 20-bar low.
- `v2_structure` — V2's short checks as a filter: ADX 15+, -DI over +DI, price no more than 5% under its 20-EMA.
- `btc_regime_vol_break` — the perp short rule, only while BTC closes under its 200-day average.
- `v2_vol_break` — the perp short rule, only where V2's short checks also hold.

## What the table does and does not show

- The strongest candidates are `v3_keltner_down` at 30 bars (+4.09% development,
  +6.58% confirmation, 64% won) and `v3_breakdown_55` at 10 and 30 bars. Each beats
  its control on both sets. `v2_structure` is the broadest (383 confirmation trades).
- The always-short control was positive on the confirmation coins (+0.69% at 10
  bars, +0.96% at 30) and negative on development. The two sets sat in different
  price regimes over this window. A rule that beats a down-drifting baseline is
  not yet proof that it shorts well in a rising market.
- The earlier perp short result (`PERP_SHORT_RESULTS.md`: `vol_break` at +0.52% a
  trade, 10 bars) does not reproduce at this size (+2.55% on development). The
  two runs differ in coin set (open interest moves day to day), in EMA seeding,
  and in the warm-up before the first trade. That gap is itself a sign the
  per-rule figures are sensitive to detail; treat any single number as rough.
- Trade counts are 30–150 per cell. Small, and overlapping setups on the same
  coin are counted separately.
- `v2_vol_break` has 2–3 trades and says nothing.

## What it does not say

- Funding is today's rate carried as a constant, not each coin's history.
- A stop fills at its own price even when a day gaps through it, and nothing is
  net of slippage. A short's stop is a buy-stop, and that fill is the one most
  likely to be worse than modelled.
- V2's confluence count and higher-timeframe check need the scanner's inputs, so
  V2 is tested on its structure checks only.
- Development's held-out half is not clean: the perp short rule was chosen on it.
  The confirmation column carries the weight, and 18 coins is a small set.
- Seven rules at two horizons is fourteen looks. The confirmation set is the
  guard against picking the luckiest, not a full correction.

## Next before any of this is trusted

1. Split the tape by time (before and after a regime change) and report each
   half, so a result cannot hide in one falling stretch.
2. Re-run with a pessimistic fill on the short stop (a gap-through at the open).
3. Test combinations of the two strongest (`v3_keltner_down` with the BTC regime
   gate) on the confirmation set only, once, before any further tuning.
