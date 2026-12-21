# Does the 4h read improve V3's own entries?

2026-12-20, `vps/v3_gate_study.ts`, 47 coins, V3's real gates replayed on daily
bars at the measured plan (2xATR stop, 30-bar horizon), 68 bps. Each entry is split
by the composed 4h read as it stood when the daily bar closed — the last 4h bar
that had already closed, so nothing looks forward.

| Group | Entries | Mean net / trade | Hit rate |
| --- | ---: | ---: | ---: |
| read up (≥ +20) | 5,515 | **+7.82%** | 35.6% |
| read neutral | 172 | +2.89% | 33.7% |
| read down (≤ −20) | 105 | **−3.00%** | 26.7% |
| all with a read | 5,792 | +7.48% | 35.4% |

## What it says, and what it doesn't

**The direction is right.** V3 entries taken while the 4h read was negative lost
3.00% a trade and hit only 26.7% of the time, against 35.6% and +7.82% for the ones
taken while it was positive. As a free filter — no extra round trip, because the
trade is placed anyway — it removes the worst 1.8% of entries and lifts the mean
from +7.48% to +7.82%.

**But the base is not credible and the sample is thin.** +7.48% mean per trade over
5,792 entries is not a real strategy: this replay has no position sizing, no slot
limit and no capital constraint, so it books every overlapping entry on 47 coins
including micro-caps whose 30-day moves dominate the average. The +7.82% is an
artefact of that. And the read was positive on 95% of entries, so the filter is
discriminating on 105 trades — enough to be interesting, not enough to be a result.

**The honest verdict.** This is the first test where the 4h read does something
useful at no cost — it identifies entries that go wrong, which is exactly the shape
a filter should have, and it agrees with the market-timing result (the read knows
direction). It does not yet establish that filtering V3 by it improves the desk's
real record, because the replay's baseline is not the desk's baseline. To settle it
the replay needs the desk's own constraints: one position per coin, the slot count,
the leg queue, and the equity curve rather than a per-trade average.

Not wired. The desk's gates are unchanged.
