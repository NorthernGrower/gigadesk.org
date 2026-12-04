# The combined rule — dedupe plus the failed-breakout exit

Run: `deno run --allow-read vps/combined_study.ts`
Tape: Kraken daily, 24 USD/USDT pairs, **2013-10-24 to 2026-09-30**. $10,000,
one account, five slots, 1% risk a trade, 2xATR stop at the signal close,
30-bar horizon, 0.68% round trip.

Only two things earned a place in the last run: one position per coin, and the
failed-breakout exit (after two bars, if the trade never reached +0.5R and has
closed back under the breakout level, close it). This carries both and
stress-tests the pair.

| variant | trades | win% | mean | profit | return | maxDD | PF |
|---|---:|---:|---:|---:|---:|---:|---:|
| one position per coin (control) | 269 | 34.9 | 8.70 | +$46,340 | +463% | 27.8% | 2.03 |
| combined, exit at 0.5R | 326 | 24.2 | 7.65 | +$53,020 | +530% | 32.3% | 2.17 |
| **combined, exit at 0.25R** | 300 | 28.7 | 9.03 | **+$63,628** | **+636%** | **25.7%** | **2.28** |
| combined, exit at 1R | 354 | 21.2 | 6.83 | +$48,499 | +485% | 33.6% | 2.14 |
| combined + staged entry | 312 | 29.8 | 9.77 | +$35,710 | +357% | 21.5% | 2.65 |
| combined at 1.8x cost | 330 | 23.6 | 6.97 | +$43,703 | +437% | 36.2% | 2.01 |

The 0.25R version is the best of the three thresholds: **$17,288 more than the
control** (+37%), with **2.1 points less drawdown** and a better profit factor,
on 31 more trades. The trade it cuts — never reached a quarter of a risk unit
and lost the breakout level — is dead weight.

## Year by year, each year starting from $10,000

| year | control | combined |
|---|---:|---:|
| 2017 | +$9,692 | +$10,126 |
| 2018 | −$240 | −$240 |
| 2019 | −$762 | −$279 |
| 2020 | +$3,616 | +$3,737 |
| 2021 | +$1,924 | +$4,376 |
| 2023 | +$3,163 | +$2,811 |
| 2024 | +$1,948 | +$3,098 |
| 2025 | +$483 | −$196 |
| 2026 | +$2,068 | +$2,083 |

Positive years: **control 7 of 9, combined 6 of 9.** No trades before 2017 —
the coin history V3 needs does not exist earlier. The combined rule makes more
in five years, less in two, and turns 2025 negative. Its edge is not smoother
year to year; it is better in the big years.

## Segments, each starting at $10,000

| variant | train | validate | out of sample |
|---|---:|---:|---:|
| one position per coin | +$18,091 | +$2,132 | +$6,854 |
| combined, 0.5R | +$21,459 | +$2,892 | +$4,894 |
| combined, 0.25R | +$27,258 | +$2,609 | +$5,809 |
| combined + staged | +$20,517 | +$1,174 | +$3,747 |
| combined at 1.8x cost | +$18,152 | +$2,610 | +$4,443 |

The gain is train-heavy and the out-of-sample column is **below** the control:
$5,809 against $6,854 on a handful of trades. Same story as before, and the
honest reading is that the combination improves the *sample*, not necessarily
the *future*.

## What this cannot claim

- **The 0.25R threshold was chosen after seeing 0.5R on the same data.** That is
  one more look at a window already read three times. The out-of-sample column
  is spent; more tuning here would be fitting, not measuring.
- **Per-trade edge is unchanged**: 9.03% against 8.70%. The $17,288 comes from
  taking 31 more trades and holding less drawdown, not from a better signal.
- **No execution model.** 0.68% round trip, stop filled at its level, no gaps
  through it, no downtime. At 1.8x cost the combination still beats the control
  ($43,703 against $39,608) but gives up 31% of its profit.
- **Nine years of trades, 24 pairs, 11-14 real assets quoted three ways.**

## Verdict

The combination works on this tape and is the best result measured so far:
**dedupe on the base asset, then exit a trade after two bars if it has not
reached +0.25R and has lost the breakout level.** It is worth promoting to the
paper desk only after one forward read on data the study has never seen — bars
after 2026-09-30 — with no threshold changes.

Until then: dedupe is free and safe; the exit stays on the bench.
