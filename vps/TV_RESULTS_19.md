# TradingView, batch 23 — trend analysis, page 4

The trend-analysis category, page 4 (24 scripts). Three were a mechanism one coin's
OHLCV can reproduce and that the pool does not already hold; all three were priced
on both rulers on the wide tape (50 coins, 68 bps round trip). Nothing entered, and
the tables are unchanged at 48 votes on 4h and 42 on 1h.

## The three votes

| Vote | Source | What it is |
|---|---|---|
| `recursive_bands` | Extended Recursive Bands [alexgrover, via Adulari] | bands that are recursive rather than volatility scaled: the upper line sits at the last high and decays by one increment a bar (increment = (highest − lowest) / length) until the next high resets it, the lower mirrored. The side is which extreme last reset its band |
| `trend_phase_curve` | Trend Identifier [spacekadet17] | the four-stage cycle off the first and second derivative of a 20-bar regression baseline: rising and accelerating is the bull leg, falling and accelerating the bear leg, and the two turning stages vote nothing |
| `crab_harmonic` | Crab Harmonic Pattern [TradingFinder] | the five-point XA-BC-D structure with the book's ratios (B 0.382–0.618 of XA, C 0.382–0.886 of AB, D 1.618–3.618 of XA, which is the deep overshoot that defines a Crab), confirmed three bars after D so it is causal |

## Hit-rate ruler

| Vote | 4h train / val / oos | 4h hit | 4h n | 1h train / val / oos | 1h hit | 1h n |
|---|---|---|---|---|---|---|
| `recursive_bands` | −0.96 / −0.35 / −1.51 | 49.1% | 288,892 | −1.61 / −0.99 / −0.89 | 48.2% | 1,158,152 |
| `trend_phase_curve` | −1.58 / −0.33 / −1.73 | 48.3% | 163,329 | −2.36 / −1.55 / −1.34 | 47.0% | 657,018 |
| `crab_harmonic` | −7.24 / −2.24 / **−11.99** | 40.0% | 45 | +0.12 / −1.84 / +3.61 | 50.7% | 146 |

None is kept. The Crab is the interesting failure: on 4h it fires 90 times in eight
years and is right 40% of the time — its deep-overshoot reversals are the worst
sample in the pool; on 1h it fires 279 times and is a coin flip. Whatever the
harmonic family adds, it is not this pattern on this tape.

Boards after the run: 4h 186 candidates, 42 kept by the old rule, 41 pass FDR, 2
pay after cost; 1h 186, 47 kept, 46 pass FDR, 0 pay.

## Cross-sectional ruler

| Vote | 4h fit / hold (bps) | 4h q | 1h fit / hold (bps) | 1h q |
|---|---|---|---|---|
| `recursive_bands` | +16.8 / +24.7 | 0.231 | +2.9 / +6.8 | 0.551 |
| `trend_phase_curve` | −6.8 / +15.2 | 1.000 | −5.4 / −1.4 | 1.000 |
| `crab_harmonic` | 0 / 0 (no moments) | — | 0 / 0 | — |

All three are positive on at least one half and none clears the screen: the
recursive band is the closest miss of the batch (+17 fitted, +25 holdout, but q
0.23 at 383 fitted moments is not a spread the null cannot produce), the derivative
cycle is negative fitted and positive on the holdout — the sign flip that usually
means noise — and the Crab fires on too few coins at any one moment to form a
spread at all, the same wall the pin bars and the pin-bar family hit.

The composed read on this tape is unchanged and healthy: **+63.1 bps fitted / +62.5
bps holdout** on 4h, +12.1 / +21.1 on 1h.

## Not priced, and why

- **DSL Trend Analysis [ChartPrime]** — the Discontinued Signal Lines are a
  recursive band whose reset rule I could not reproduce faithfully from the
  description alone, and every faithful variant I could write is ATR-trailing
  behaviour the tables already hold twice (`supertrend_10_3`,
  `sa_supertrend_10`). Left out rather than approximated.
- **Hybrid EMA AlgoLearner** — a k-weighted short EMA; `knn_reversion` already
  prices the k-nearest-distance idea in the pool, and this variant's only
  difference is a smoothing choice.
- **Six Pillars** — trend, momentum, directional movement, stochastic, fractal and
  OBV in a table; every pillar is already a vote here.
- **Supertrend + LSMA, OrderBlock [kyleAlgo], MSFusion** — confluences of votes the
  tables already hold.
- **Triad Macro Gauge, Bitcoin vs Coin MTF, Statistical and Financial Metrics,
  Luxy sector RS** — cross-asset or macro tables, not one coin's bars.
- **Relative Bi-Directional Volatility Range, Consolidation Ranges, Colored
  Volume** — a volatility read, a range visualiser and a volume display; none
  produces a direction vote.
- **Candle close on high time frame, Dual SMA/EMA Bands, Krowns 10-pack, 3EMA,
  The Block** — overlays and level plots with no state to price.

## Verdict

Third page in a row with nothing that beats what the tables already hold. The
batch is not empty, though: it confirms that the recursive/reversal-band family
(`recursive_bands` at q 0.23) sits just under the line, and that harmonic patterns
are the weakest new family tried so far. Nothing here touches V3 or V2, and nothing
reaches the scanner's tables.
