# What went into the tables, and what did not (batch 16)

2026-12-22. The cross-sectional screen was re-run on the full fifty-coin tape.
The batch-15 screen had been run on a 48-symbol list; the wide tape holds
50 coins, and with the 3,000-bar floor that is 48 coins on 4h and 49 on 1h
(HYPEUSDT and PUMPUSDT are too young for 4h, HYPEUSDT for 1h). 164 candidates a
board. A vote is in when its long-short spread is positive on the fitted part
*and* on the untouched quarter, and it clears that study's FDR (q ≤ 0.1); weight
= mean of the two spreads, rescaled to 100.

## In

- **4h: 38 votes** (was 35). Nothing left. Three that sat just above q 0.1 on
  the 48-symbol list now pass on the full tape:
  - `qrb_quarter` — fit +52.1 bps, hold +100.1, q 0.055 (the strongest of the
    three, and the only one of them already in a table — the 1h one).
  - `smvi_20` — fit +37.2 bps, hold +53.4, q 0.068.
  - `force_index_13` — fit +24.1 bps, hold +33.7, q 0.097. It is the one at the
    edge of the screen; treat its seat as weak.
- **1h: 37 votes.** Membership unchanged, weights re-scaled as the spreads moved
  on the fuller tape (`chop_14_trend` 6.9 → 7.9, `seven_bar_low` 9.8 → 9.1).

## Out, and why

**`sweep_level_quality` cannot be priced on this ruler.** It was the batch-16
keeper on hit rate, but it only votes on a handful of coins at any one moment:
on 4h the spread forms on 4 fitted and 2 holdout moments, on 1h on 1 and 0 —
fewer than the eight minimum. It is the same wall the pin bars hit: an event
that fires on one or two coins per moment has no cross-sectional spread to
measure. It remains a hit-rate keeper and stays unwired.

**`ict_sequence` makes no side at all** — 0 moments on both boards, so no spread.

**`round_number_break` is priced on 4h and inverted**: fit −55.3 bps, hold
−133.2 (q 1.000, 89/25 moments); on 1h it forms 4/1 moments and no spread.
The batch-16 hit-rate read was the sign of things to come: it fails here.

**The pin bars and the candle keepers** — `pin_bar_at_support`,
`pin_bar_at_resistance`, `pin_bar_with_volume`, `engulfing_at_*`,
`engulfing_with_volume`, `inside_bar_false_break`, `three_white_soldiers`,
`eqh_eql_break` — still form almost no moments (0/0 to 1/1) and stay without a
spread. `inside_bar_with_trend` is priced on 4h (+55.6 / +59.2) but at q 0.152
it misses the screen.

**`taker_divergence` confirms batch 15**: 4h −14.8 / −67.8, 1h −7.8 / −10.1; a
timing signal, not a ranking one.

## The scanner effect

The 4h table gained three votes worth 3.8 + 2.3 + 1.5 = 7.6 of 100 and the rest
re-weighted; 1h is a re-weighting only. The honest expectation is a small
change, not a jump. The composed read printed above (+62.9 / +72.8 bps on 4h, q
0.000) is the batch-15 table's; the new table has not been priced yet.

`measured_selftest`, `tv_selftest` and `rules_selftest` pass with the new
tables. Publish from the Base44 dashboard to deploy.
