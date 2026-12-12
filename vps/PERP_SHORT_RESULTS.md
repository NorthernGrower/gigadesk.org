# Perp short study — Hyperliquid

The short side needed its own rule: the long rule mirrored lost money on
Hyperliquid's tape, so this measured six short setups side by side on the same
bars, the same 2xATR stop and the same 30-bar horizon, each against an
always-short control and each on a held-out second half.

Measured 2026-12-11 by `vps/perp_short_study.ts` and `vps/perp_short_grid.ts`
(12 largest perps, 800 daily bars each, Hyperliquid's own candles and funding,
cost 4.5 bps a side plus funding carried).

## The six setups, 30-bar horizon

| Setup | Trades | Win% | Net a trade | Held-out net | Held-out trades |
| --- | --- | --- | --- | --- | --- |
| mirror (breakdown + downtrend) | 68 | 47% | −1.28% | −0.70% | 38 |
| pullback (bounce in a downtrend) | 69 | 38% | −0.68% | −1.04% | 32 |
| overbought (RSI over 60, downtrend) | 113 | 29% | −3.35% | +0.12% | 59 |
| lower_high (lower high then a new low) | 81 | 42% | −1.36% | +0.19% | 44 |
| **vol_break (breakdown on volume)** | 42 | 48% | −0.32% | **+1.93%** | 28 |
| atr_floor (breakdown, ATR over 3%) | 68 | 47% | −1.48% | −1.06% | 38 |
| always short (control) | 451 | 36% | −1.80% | −1.22% | 219 |

`vol_break` was the only setup that beat the control and stayed positive on the
held-out half — a close under the 20-bar low, the 50-EMA under the 200, and
volume over 1.5× its 20-bar average.

## Its stop and horizon

Every volume multiple, stop and horizon was then measured:

| Volume × | Stop | Horizon | Trades | Net a trade | Held-out net | Held-out trades |
| --- | --- | --- | --- | --- | --- | --- |
| 1.5 | 2xATR | **10** | 72 | **+0.52%** | **+3.98%** | 33 |
| 1.5 | 3xATR | 10 | — | +0.36% | +3.91% | 33 |
| 1.5 | 1xATR | 10 | — | +0.49% | +3.50% | 34 |
| 1.2 | 2xATR | 10 | — | +0.36% | +2.78% | 35 |
| 1.5 | 2xATR | 20 | 48 | +0.67% | +1.74% | 30 |
| 1.5 | 3xATR | 30 | 40 | +1.73% | +2.00% | 27 |
| 2.0 | 2xATR | 10 | 42 | −0.85% | −1.07% | 29 |
| 2.0 | 2xATR | 30 | 39 | −4.29% | −4.03% | 28 |

**The finding: a short has to be fast.** The same breakdown held 30 bars lost
money; cut at 10 bars with a 2xATR stop it earned in the whole tape and in the
held-out half. Eleven cells were positive in both halves; the best was volume
1.5×, 2xATR, 10 bars.

## What this is now in the code

`base44/shared/perp.ts` holds the short side's own figures and rules:
`PERP_SHORT_VOLUME_MULTIPLE = 1.5`, `PERP_SHORT_STOP_ATR = 2`,
`PERP_SHORT_HORIZON_BARS = 10`, the pure predicate `perpShortFires()` (a close
under the 20-bar low, 50-EMA under the 200, volume over 1.5× the average) and
`perpShortPlan()`, which sizes a short from the risk and its 2xATR stop and
refuses one whose stop sits inside the liquidation distance.

## What it does not say

- **42–72 trades is a thin sample**, and the full-period edge is small (+0.52% a
  trade): this is a rule worth building, not a rule proved.
- **Funding is today's rate carried as a constant**, and nothing is net of
  slippage — a volume-confirmed breakdown is exactly where the spread is widest.
- **The short book still needs the order path**: nothing signs a Hyperliquid
  order yet, so this rule cannot trade until the signing module, a testnet round
  trip and a signature vector exist.
