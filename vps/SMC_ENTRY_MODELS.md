# SMC entry models — what the idea says, and what we can test

Source: tradingview.com/chart/GBPUSD/PzRpdAWA-Types-of-Entry-Models-in-SMC-Concepts/
(arjTradingofficial, Jul 2024). Read 2026-12-21.

## The idea

Three ways SMC traders take an entry after a liquidity sweep, differing only in
*where* they enter once the move has been identified:

1. **Aggressive** — market order during the sweep itself, at a killzone, stacked
   from the 1-minute chart. Earliest, worst price, most false starts.
2. **Actual** — limit order at a valid supply/demand or flip zone the price is
   expected to reach after the sweep.
3. **Order flow** — limit order at unmitigated order flow (a level where size has
   not been absorbed), placed after a confirmation candle.

The common structure is AMD: **accumulation → manipulation (the sweep) →
distribution (the real move)**. The entry model is a choice about how much
confirmation to wait for, and the trade-off is the same one every desk faces: the
earlier the entry the better the price and the more often it is wrong.

## What we already have that overlaps

| SMC concept | Our vote / rule | Verdict so far |
| --- | --- | --- |
| Liquidity sweep (manipulation) | `liq_sweep_reject` (wick through a swing, close back inside) | keeper on both boards, hit-rate only |
| Sweep + trend flip | `liq_z_reversal` | rejected (−4.42 train on 1h) |
| Supply/demand zones, flip zones | `sr_pressure_2atr`, `ob_zscore_retest`, `key_level_cluster` | `ob_zscore_retest` marginal, `key_level_cluster` rejected |
| Unmitigated flow / imbalance | `fvg_3bar`, `ifvg_flip` | both rejected |
| Equal highs/lows as liquidity | `eqh_eql_break` | **the one 4h payer** (+0.285% a trade) |
| Killzones (session windows) | `session_asia_break`, `prev_day_break` | asia mixed, prev-day rejected |
| Failed breakout (manipulation that fails) | `turtle_soup_20` | keeper on both boards |

So most of the SMC vocabulary is already priced. What the article adds is not a new
pattern but a **claim about entry timing**: given the same setup, entering earlier
(worse price, more false starts) versus later (better confirmation, worse fill).

## The testable idea

The one thing here we have never measured is exactly that trade-off, and it is
measurable on what we already have. For a sweep event (`liq_sweep_reject` or
`turtle_soup_20` firing), we can price three entries:

- **Aggressive**: at the close of the signal bar.
- **Actual**: at a limit 0.5 ATR back inside the range, filled only if the next bars
  trade there.
- **Order flow**: at the close of the first bar after the signal that closes back in
  the signal's direction (one bar of confirmation).

If the aggressive entry is better, the desk should not wait for confirmation; if
the confirmed one is better, the desk is currently entering too early. That is a
direct question about the desk's own entry, and the harness for it is the same
block-permutation split used everywhere in this folder.

Also worth pricing, and cheap: the **killzone** idea. `session_asia_break` was
tested as a breakout vote; the article uses sessions as a *filter on when a sweep
counts*. That is a different vote: `liq_sweep_in_session` — the sweep vote with the
signal bar's hour restricted to a window. If sweeps only pay at certain hours, the
desk should only trade them then.

## What is not testable here

The 1-minute stacking and the "confirmation candle" on a lower timeframe both need
sub-hour bars; our cache is 1h/4h/1d, and the scanner's coin universe is scored on
1h. The 15m/1m detail in the article cannot be reproduced without fetching
lower-timeframe history for 50 coins, which is a new data pull rather than a new
vote.

## Status

Not implemented. The entry-timing test is the next thing worth building; it needs
no new data and answers a question about the desk's own entries rather than about
another indicator.
