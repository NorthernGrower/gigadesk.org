# Downtrend regime as a short gate — Hyperliquid

The desk already reads an uptrend with the daily SMA200/SMA50 gates (V3's
`btcTrendUp`, the `regime_daily_*` specs). This mirrors exactly those, and adds
the state the owner asked about: **entering** a downtrend, not merely being in one.

Read 2026-12-11 by `vps/short_regime_study.ts` on ranks 91–120 by open interest
(the untouched fifth set), 30 coins, 800 daily bars, a 2xATR stop, a 30-bar horizon,
net of 4.5 bps a side plus the funding received.

| Rule | Trades | Net a trade | Win% | Stopped% | Coins | First half | Second half |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rejection_50 (Scanz) | 333 | +2.45% | 49% | 44% | 30 | −0.89% | +4.31% |
| death_cross (Scanz) | 38 | +9.87% | 71% | 24% | 23 | +12.21% | +9.15% |
| pair, ungated | 352 | +2.66% | 49% | 44% | 30 | −0.65% | +4.42% |
| pair + under SMA200 | 321 | +2.79% | 48% | 44% | 30 | −0.80% | +4.69% |
| pair + coin and BTC under SMA200 | 197 | +3.52% | 54% | 42% | 30 | +0.93% | +3.85% |
| **pair + in the 10 bars after the close crossed under SMA200** | 73 | **+7.82%** | 62% | 34% | 30 | +3.32% | +9.89% |
| pair + in the 10 bars after SMA50 crossed under SMA200 | 37 | +10.16% | 70% | 24% | 22 | +12.08% | +9.63% |
| short every bar under SMA200 (regime control) | 666 | +0.88% | 44% | 52% | 30 | −0.29% | +1.42% |
| short every bar (control) | 796 | +1.43% | 43% | 53% | 30 | +0.13% | +2.06% |

**Verdict.** Yes — the same tools work on the other side, and the *entering*
state is the one that pays: `pair + entered the downtrend` returns +7.82% a trade
over 73 trades, positive in both halves, and is stopped out 34% of the time against
52% for shorting every bar under the SMA200.

## What the numbers say

- **Being under the SMA200 is not a bearish regime on this tape.** Shorting every
  bar under it returned +0.88% a trade, *worse* than shorting every bar anywhere
  (+1.43%) and with more stop-outs (52% against 53%). Gating the pair by it moved
  +2.66% to +2.79%, which is noise.
- **The transition is where the edge is.** In the ten bars after the close crosses
  under its SMA200, the same pair returns +7.82%, with a third fewer stop-outs. The
  SMA50 crossing under the SMA200 is stronger still (+10.16%), but on 37 trades.
- **BTC's own gate helps.** Requiring BTC under its SMA200 as well lifted the pair to
  +3.52% on 197 trades, positive in both halves. That is the mirror of the
  `regime_daily_sma50_btcgate` spec and the first gate in these studies to improve
  a short without shrinking the sample to nothing.
- **The two Scanz setups still hold.** Rejection at the 50-day +2.45% (first half
  −0.89%, so it rides on the second half) and the death cross +9.87% on 38 trades.

So the short engine's regime rule is: **a fresh break under the daily SMA200, with
BTC under its own SMA200 as the confirmation** — not "the coin is in a downtrend".

## What it does not say

- One coin set, one tape, 30 coins. The regime share per coin was printed in the
  run's log and is not in this table: a set that fell hard flatters any short gate.
- `entered_*` holds only the 10 bars after a cross, so 37–73 trades is a thin
  sample and the noisiest number here.
- Stops fill at their own price, and a short's stop is a buy-stop: nothing is net of
  slippage.
- `direction.ts` scores both directions from its own weighted indicators; that tool was
  not used here. The mirror used is the SMA200/SMA50 regime gate, which is the one
  the uptrend tooling actually is.

## Next

Test `pair + entered the downtrend + BTC under its SMA200` together (the two gates
that each worked) on a sixth, still-unused set, and check the regime share it fires
in. Nothing reaches the desk before that — there is no perp order path yet.


## The sixth set (ranks 121–145), 25 coins

The two gates that earned on ranks 91–120 were then tested on a set that had never
been touched, with the combined gate added:

| Rule | Trades | Net a trade | Win% | Stopped% | Coins | First half | Second half |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pair, ungated | 253 | +6.43% | 60% | 36% | 25 | +1.21% | +9.07% |
| pair + under SMA200 | 241 | +5.95% | 58% | 37% | 25 | +0.69% | +8.66% |
| **pair + coin and BTC under SMA200** | 141 | **+7.38%** | 60% | 35% | 25 | +3.05% | +7.90% |
| **pair + in the 10 bars after crossing under SMA200** | 60 | **+7.27%** | 62% | 32% | 20 | +1.16% | +15.82% |
| pair + entered + BTC under SMA200 | 13 | +8.96% | 69% | 31% | 9 | +10.92% | +8.09% |
| pair + in the 10 bars after the SMA50 crossed | 33 | +12.40% | 79% | 18% | 19 | +9.64% | +14.70% |
| short every bar under SMA200 (regime control) | 544 | +2.81% | 47% | 47% | 25 | −1.00% | +4.79% |
| short every bar (control) | 611 | +3.03% | 46% | 47% | 25 | +0.93% | +4.06% |

Two gates cleared the bar (40+ trades, 10+ coins, above the ungated pair, above the
regime control, positive in both halves): **`pair_gated_btc`** and **`pair_entered`**.

### What two independent sets now say

| Gate | Ranks 91–120 | Ranks 121–145 | Read |
| --- | --- | --- | --- |
| coin + BTC under SMA200 | +3.52% (197 trades) | +7.38% (141) | **holds, twice** |
| the 10 bars after crossing under SMA200 | +7.82% (73) | +7.27% (60) | **holds, twice** |
| both gates together | not measured | +8.96% (13) | too few trades to judge |
| coin under SMA200 (the state) | +2.79% vs +2.66% ungated | +5.95% vs +6.43% ungated | **adds nothing, twice** |

So: `pair_gated_btc` is the one gate that held on both untouched sets with a real
sample, and `pair_entered` is the one whose *edge per trade* is largest (about +7.3%
both times). The combined gate looked best (+8.96%) but produced 13 trades, so it can
only be judged on a seventh set with a longer window.

`PERP_REGIME_ENTERED_BARS` and `perpDownRegime` / `perpShortGate` are now in
`shared/perp.ts`, with seven assertions in `vps/perp_selftest.ts` (123 pass). The
combined gate still has no code: it is only in the study.

### Honest limits

- Ranks 121–145 are thin, newer coins: 25 read, and a few had under 250 bars. The
  regime share per coin is in the run's log.
- `pair_entered` is a 10-bar window: 60–73 trades, the noisiest numbers here.
- The two sets shared one tape (the same 800 days): they are independent coins, not
  independent time. A 2022 or 2023 window could invert any of this.
- Nothing is net of slippage, and a short's stop is a buy-stop.
