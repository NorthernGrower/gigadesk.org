# TradingView, batch 24 — support and resistance, page 2

Two reading orders changed this batch. Trend analysis ends at page 4 — page 5
returns page 4's list unchanged, so that category is exhausted after batches 20,
22 and 23. Mean reversion also ends at page 7. The next unread page is therefore
the support-and-resistance category's **page 2** (24 scripts), read here.

Four mechanisms are new and computable from one coin's OHLCV. One enters both
tables.

## The votes

| Vote | Source | What it is |
|---|---|---|
| `polarity_hold` | Adaptive Structure S&R [william_wq] | pivots merged into zones within half an ATR, and only a zone touched three times counts. A close through such a resistance turns it into support and the state goes long; it flips when the close gives the level back by half an ATR. Broken support acting as resistance is the mirror |
| `rsi_price_level` | RSI Levels & Regime Map [Market_Logic_India] | Wilder's averages solved **backwards for price**: the exact next close that would print RSI 70 (and 30) is a price level, so the read is a price band instead of an oscillator value. Above yesterday's 70-line is overbought, below the 30-line oversold |
| `triangle_break` | Pattern Atlas : Geometric [AxeAlgo] | two descending pivot highs and two ascending pivot lows at once is a triangle by definition; the side is taken by the close that resolves it, out of the last high or the last low |
| (considered, not priced) | Advanced S/R Zones, S/R Zones [NJ], Confluence Zones, Heat Seeker, Liquidity Vault, Friction Map, Potential Well Map, Dynamic Gravity Attractor, Order Blocks with Volume, Bedaiwi's Smart Pivots, Market Compass | each is a level *map*, a cluster-into-zones visualiser, or a composite of votes already in the pool (`sr_pressure_2atr`, `sweep_level_quality`, `eqh_eql_break`, `swing_structure`) |

## Cross-sectional ruler (the one the tables use)

| Vote | 4h fit / hold (bps) | 4h q | 1h fit / hold (bps) | 1h q | Enters |
|---|---|---|---|---|---|
| `polarity_hold` | **+47.1 / +39.6** | **0.0002** | **+7.0 / +9.4** | **0.063** | 4h and 1h |
| `triangle_break` | +35.0 / **+221.5** | 0.805 | +20.0 / −6.8 | 0.575 | no |
| `rsi_price_level` | −176.4 / +56.2 | 1.000 | +6.0 / −16.4 | 1.000 | no |

`polarity_hold` is the first vote to enter both boards since the ribbon-stress
read (batch 22), and it is the first entrant built on *levels* rather than on a
price transform: 383 fitted moments on 4h and 1,320 on 1h, positive on both halves
on both boards. It is also a genuinely different input from everything else in the
tables — it needs three separate touches of the same price before it will speak.

`triangle_break` produced the largest holdout spread this pool has ever shown
(+221.5 bps) and fails anyway: 21 holdout moments at q 0.81, on a pattern that fires
only 79 times in eight years, is exactly the sort of number a null produces
routinely. It is recorded rather than used.

## Hit-rate ruler

| Vote | 4h train / val / oos | 4h hit | 4h q | 1h train / val / oos | 1h hit | 1h q |
|---|---|---|---|---|---|---|
| `rsi_price_level` | **+3.84 / +2.60 / +5.27** | 53.9% | **0.006** | **+3.53 / +2.75 / +3.66** | 54.0% | **0.004** |
| `polarity_hold` | −0.67 / −0.97 / −1.64 | 49.1% | 1.000 | −1.54 / −1.11 / −1.24 | 48.5% | 1.000 |
| `triangle_break` | −2.44 / −2.22 / −3.17 | 47.9% | 1.000 | −3.18 / −1.30 / −2.07 | 46.4% | 1.000 |

The split again: `rsi_price_level` is the hit-rate keeper (positive in all six
cells, 54% on both boards — the best hit-rate read since `knn_reversion`) and is
backwards on the ranking ruler; `polarity_hold` is the ranking entrant and loses
the hit rate. Neither pays after the round trip (−0.81% / −0.65% for the RSI price
band).

Boards after the run: 4h 189 candidates, 43 kept by the old rule, 42 pass FDR, 2
pay; 1h 189, 48 kept, 47 pass FDR, 0 pay.

## Tables rebuilt

4h goes 48 → 49 votes, 1h 42 → 43; nothing leaves; weights = mean spread, rescaled,
one decimal each (`shared/direction.ts`). The composed read is unchanged on 4h
(+63.1 fitted / +62.5 holdout) and +12.1 / +21.1 on 1h — the newcomer's 1.8 and 1.3
of 100 are too small to move it, which is the point of the dilution.

`vps/measured_selftest.ts` and `vps/tv_selftest.ts` updated and passing;
`vps/rules_selftest.ts` and `vps/review_selftest.ts` pass unchanged.

## Verdict

Nothing here is a V3 or V2 change. The one entrant is a 1h/4h read inside the
scanner's measured category; V3's daily gates and V2's row fields are untouched.

## Reading order after this batch

- technical analysis: exhausted (13 pages).
- editors' picks: one page, exhausted.
- trend analysis: exhausted (4 pages).
- mean reversion: exhausted (7 pages).
- support and resistance: page 2 read; pages 3+ remain.
- oscillators, moving averages, volume, volatility, cycles: page 1 only; pages 2+
  remain.
