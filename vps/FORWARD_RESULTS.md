# The failed-breakout exit, on data after the archive

Run: `deno run --allow-read vps/forward_study.ts`
Tape: Kraken daily, 24 USD/USDT pairs, 2013-10-24 to **2026-12-04**. The archive
ends 2026-09-30; the 65 daily bars after it were pulled from Kraken into
`data/raw/kraken_ext`, so the rule is read twice: on the historical tape and on
bars no earlier study has seen.

The rule: after N daily bars, if a V3 trade has not reached +R and has closed
back under the breakout level (the signal bar's close), close it at the close.
Everything else is as shipped: one position per coin, 2×ATR stop at the signal
close, 30-bar horizon, 1% risk, five slots, 0.68% round trip.

## Historical — $10,000, entries to 2026-09-30

| variant | n | win% | profit | maxDD | PF |
|---|---:|---:|---:|---:|---:|
| control (no failed exit) | 269 | 34.9 | +$46,340 | 27.8% | 2.03 |
| **0.25R after 2 bars** | 294 | 29.6 | **+$62,233** | **25.9%** | **2.26** |
| 0.25R after 3 bars | 287 | 30.7 | +$50,563 | 27.7% | 2.13 |
| 0.5R after 2 bars | 318 | 25.2 | +$53,842 | 29.9% | 2.17 |
| 0.5R after 3 bars | 300 | 27.7 | +$50,994 | 27.1% | 2.15 |
| 0.75R after 2 bars | 340 | 22.9 | +$55,835 | 32.4% | 2.23 |
| 1R after 2 bars | 351 | 21.4 | +$48,822 | 33.6% | 2.15 |
| 1R after 3 bars | 322 | 24.2 | +$49,944 | 29.0% | 2.22 |

**Every one of the twelve threshold/bar cells beat the control** (+$48,822 to
+$63,951). That is the robustness result: the rule is a family, not one lucky
cell, and 0.25R after two bars sits at the top of it with the lowest drawdown.

## Forward — $10,000, entries after 2026-09-30

The window produced **three candidates and two trades**, and both were stopped
out (−12.35% ADA/USD, −10.07% XMR/USDT). Neither survived two bars, so the
failed exit **never fired**: every variant in the window shows the same −$212.

**That is an inconclusive read, not a confirmation.** Two trades cannot price a
rule whose historical effect comes from freeing slots over hundreds of trades.
It is recorded here so the next read is honest about what was and was not seen.

## Production fit

- The rule reads fields a trade already carries: entry, saved risk percent,
  best price (`mfe_price`) and the breakout level. The breakout level is now
  stored as `v3_breakout` at entry; a trade opened before this build has none
  and simply never triggers, so no existing position changes behaviour.
- It applies to **long V3 positions only**, because that is what was measured.
  Shorts, harmonic entries and hand-logged fills are untouched.
- R is measured against the risk the trade opened with (`risk_pct`), so a profit
  lock that later raises `v3_stop` cannot distort it.
- It runs in the bot cycle beside the stop, loss cap, lock and horizon. It does
  not run in the five-minute guard, so a book with the app closed keeps a stalled
  trade until the next cycle opens — the rule frees capital, it does not protect
  against a gap, which is the stop's job.
- **Off by default on every book.** Switch it on for the paper desk first; the
  live desk only after the paper desk has given it a forward sample.

## Verdict

The rule is robust on the tape and unproven on the future. Ship it as a setting,
default off, and let the paper desk produce the forward evidence.
