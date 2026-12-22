# What went into the tables, and what did not

2026-12-21. The batch-15 run (161 candidates) rebuilt both tables on the
cross-sectional screen — positive long-short spread on the fitted part *and* the
untouched quarter, q ≤ 0.1, weighted by the mean spread.

## In

- **4h: 35 votes.** `spinning_top` enters at 4.2 — the first candlestick from the
  whole candle programme to pass the ranking ruler (fit +72.4 bps, hold +78.1, q
  0.057). Everything else re-weighted as the pool grew.
- **1h: 37 votes.** No new entry; `coppock_curve` dropped out, `taker_buy_share_10`
  stayed in at 2.8, weights re-scaled.

## Out, and why

**`taker_divergence` does not rank.** It was the best hit-rate find of batch 15 —
positive on train, validation and the holdout on both boards at p 0.002 with 586k
signals on 1h — and it fails the cross-sectional screen decisively: fit −11.6 bps,
hold **−68.8 bps** on 4h, and −8.1 / −9.9 on 1h. The coins it likes do not beat the
coins it dislikes at the same moment, which means it cannot improve a board sorted
by rank. It is a *timing* signal, not a ranking one; wiring it into a ranked table
would make the board worse, not better.

That is the same split the whole project keeps hitting: a 54% hit rate is a
statement about direction over time, and a table sorted by score needs a statement
about ordering across coins. `taker_divergence` has the first and not the second.

**The rest of the taker batch** — delta slope, imbalance, absorption, flow z-score,
RVOL breakout, trend persistence — fail one or both rulers, and several are inverted.

**The pin bars** cannot be tested on this ruler at all: an event that fires on one
or two coins per moment has no cross-sectional spread to measure. They remain the
strongest hit-rate find in the candle work and remain unwired, because there is no
table they can go into.

## The scanner effect

The 4h table gained one vote worth 4.2 of 100; the honest expectation is a small
change, not a jump. The last table-level change that mattered was the swap to the
cross-sectional ruler itself (4h hit 45.85% → 48.20%). This rebuild is a
re-weighting plus one new vote.

`measured_selftest`, `tv_selftest` and `rules_selftest` pass with the new tables.
Publish from the Base44 dashboard to deploy.
