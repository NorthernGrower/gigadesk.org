# TradingView popular list — what is missing, and what the cache can already answer

Read 2026-12-22: the Popular tab of tradingview.com/scripts, pages 1–3 (72 scripts).

The owner's point is fair and worth taking seriously: a human trading this market with
these same tools does better than our measurement says they should. Two things can
explain that, and only one of them is "we implemented it wrong":

1. **We have not measured the same inputs a human uses.** The biggest gap is volume.
   Every vote in the pool is a transform of price and *total* volume. A discretionary
   trader reading volume is reading *who* traded — buy pressure versus sell pressure,
   absorption, accumulation. That is a different quantity.
2. **A human is not scored on a fixed 3/6/18-bar hold of a single coin.** They size,
   they hold until the thesis is wrong, and they trade one or two instruments they
   have watched for months. Our harness prices every coin, every bar, one size.
   Some of their edge is that and cannot appear in a per-coin IC at all.

Only the first is fixable here. The second is the reason a per-trade mean has been
the wrong scoreboard for the whole project.

## What the popular list points at

Reading the 72 titles, the mechanisms we have never priced, ranked by how much new
information they carry rather than how popular they are:

| Idea | Where it appears | Do we have it? | Can the cache answer it? |
| --- | --- | --- | --- |
| **Aggregated CVD, spot vs perp** | `CHARTIST Aggregated CVD` | no — `cvd_slope_10` uses candle direction × volume, not taker flow | **yes**: Binance klines carry `taker_buy_base` (column 9), and `loadCandles` already stores it as `tb` |
| **Order flow pressure / footprint delta** | `OrderFlow Pressure`, `Footprint` | no | **yes**, from `tb`: net taker flow = `2·tb − v` |
| **Open interest in a sweep** | `Liquidity Sweep Signals: HTF, Open Interest` | no | no — needs the futures endpoint, a new pull |
| **Absorption zones / untouched opens** | `Open Absorption Zones`, `SmartVPSA` | partly (vsa_climax, avq) | **yes**, from `tb` + range |
| **Relative volume (RVOL) as its own read** | `HWMF Relative Volume` | partly (`volume_surge_dir`) | **yes** |
| **Hollow move — distance on little volume** | `Hollow Move` | no | **yes** (we have `emv_14`, which is the same idea, and it failed on the hit-rate ruler) |
| **Measured-move odds / key-level odds** | `Measured Move Odds`, `Key Level Odds` | no — this is an empirical-probability tool | **yes**, this is exactly what our harness does; no new data |
| **Trend persistence** | `Trend Persistence Profile` | no | **yes**, cheap |
| **Sweep/stop-room in ATR terms** | `Stop Room` | no | **yes**, and it is a sizing question not a direction one |
| Elliott/DZZ, IV walls, power law | various | Elliott partly (`confluence.ts`) | no for IV; power law needs a long BTC series |

The clear first move is **taker flow**. The data has been sitting in every cache file
since the first pull and no vote uses it: `tb` is the base volume the *taker* bought,
so `2·tb − v` is the signed net taker flow of that bar, and `(2·tb − v)/v` is the
taker imbalance ratio. That is the "volume inflows" the owner is describing, and it is
the one genuinely new input available without a new data source.

## The batch this justifies

Eight votes, all from `tb`, all causal:

1. `taker_delta_slope_20` — the 20-bar sum of net taker flow, signed by its own slope.
2. `taker_imbalance_ratio_14` — `(buy−sell)/(buy+sell)` over 14 bars, faded at extremes.
3. `taker_absorption` — heavy taker sell flow with the close still up (or the mirror):
   the flow was absorbed.
4. `taker_divergence` — price higher but cumulative taker flow lower, and the mirror.
5. `taker_flow_zscore` — z-score of net taker flow against its own 50-bar history.
6. `taker_buy_extreme` — the bar's buy share in its own top/bottom decile, with the
   close's side.
7. `rvol_breakout` — close beyond the 20-bar range on relative volume ≥ 2×.
8. `trend_persistence_20` — the share of the last 20 bars that closed in the same
   direction as the 20-bar move, voting only when it is high.

That is a batch in the same shape as every other one, priced on the same rulers. If
volume inflow is where the human edge lives, it will show up here; if it does not,
that is worth knowing too, because it narrows what is left to explain.

Next: implement, selftest, price on the hit-rate board and the cross-sectional one.
