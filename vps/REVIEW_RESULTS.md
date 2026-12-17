# The review batch: eight borrowed indicators, priced on our own tape

Run: `deno run --allow-net --allow-read --allow-write vps/replay_backtest.ts`
(and `deno run --allow-read vps/review_composed.ts` for the composed check;
`deno run --allow-read vps/review_selftest.ts` pins the definitions).
Tape: Binance public klines, no keys, no orders. 2018-12-01 to 2026-12-16.
Daily / 4h / 1h bars per symbol: BTC, ETH, BNB, XRP 2,938 / 17,623 / 70,453
(SOL 2,319 / 13,913 / 55,631). Pool: 64 live indicators plus the eight bought
here, 72 in all, with the three engine rows ranked alongside (75 rows). Same tape
and harness as `CRYPTOSIGNAL_RESULTS.md` and `TALIPP_RESULTS.md`.

Source: https://github.com/nazmiefearmutcu/Dive-into-Crypto (MIT),
`engine/indicators/` — `fisher_transform.py`, `cmo.py`, `cmf.py`,
`coppock_curve.py`, `connors_rsi.py`, `schaff_trend_cycle.py`, `wavetrend.py`
(their periods and thresholds); https://github.com/Bitvested/ta.js (MIT),
`oscillators/fisher.js` and `oscillators/mom-osc.js`; the taker-flow vote is
Sunflow-Cryptobot's taker buy ratio gate (buy share at 55%) applied to Binance's
own kline field (taker-buy base volume, 10-bar share). What was taken is each
definition, not its code. EMA seeding follows the pool's `emaSeries` (SMA seed),
the sources seed from the first value — the difference decays inside the warm-up.
The vote is the source's BUY/SELL reading as ±1, NEUTRAL as 0.

The bar every idea must clear, unchanged: positive hit-rate edge over base rate
on train **and** validation with enough signals, then one frozen read out of
sample. 50/25/25 by bar.

All eight are in `shared/ranking_indicators.ts` as causal votes and self-tested
in `vps/review_selftest.ts` (assertions pass). Nothing is wired into the bot,
and no weight in `direction.ts` changed.

## 1. Verdict in one line each

| Indicator | 1d | 4h | 1h | Result |
|---|---|---|---|---|
| **Connors RSI** (`connors_rsi`, RSI3 + RSI2 of the streak + percent rank of the 1-bar return, <20 / >80) | dropped | **kept, rank 1, w 12.7** | **kept, rank 1, w 11.8** | the one keeper: top of both intraday boards, uniform on 5/5 |
| **Fisher Transform** (`fisher_9`, Ehlers hl2/9, ±1.5 extreme / ±2.5 strong, zero cross) | dropped | **kept, rank 11, w 4.4** | **kept, rank 15, w 2.2** | kept on both intraday boards, thin and mixed |
| **Chande Momentum Oscillator** (`cmo_14`, ±15) | **kept, rank 9, w 3.5** | dropped | dropped | kept on daily only |
| **Schaff Trend Cycle** (`schaff_trend_cycle`, MACD 23/50, double 10-bar stochastic, vote = slope) | **kept, rank 10, w 2.3** | dropped | dropped | kept on daily only |
| **Chaikin Money Flow** (`cmf_20`, ±0.05) | dropped | dropped | dropped | rejected — daily Run 5 trap (+2.41 → −0.003) |
| **Coppock Curve** (`coppock_curve`, WMA10 of ROC14 + ROC11, turn below / above zero) | dropped | dropped | dropped | rejected |
| **WaveTrend** (`wavetrend_10_21`, LazyBear WT1/WT2 cross, zones ±60 / ±53) | dropped | dropped | dropped | rejected |
| **Taker buy share** (`taker_buy_share_10`, 10-bar taker-buy share ≥ 0.55 / ≤ 0.45) | dropped | dropped | dropped | rejected |

## 2. The numbers

Edge = hit-rate edge over base rate, mean of N=3/5/10 (percentage points). Net =
OOS forward return after 68 bps round trip. Kept = train and validation both
positive with ≥30 train and ≥15 validation signals.

| Indicator | TF | Kept | Train | Val | OOS | Net | Train / Val / OOS n | Stability |
|---|---|---:|---:|---:|---:|---:|---|---|
| connors_rsi | 1d | no | −0.23 | +0.75 | +3.37 | −0.53% | 2,429 / 1,256 / 1,410 | mixed (3/5) |
| connors_rsi | 4h | **yes** | **+1.66** | **+2.84** | **+1.31** | −0.78% | 15,105 / 7,731 / 8,092 | uniform |
| connors_rsi | 1h | **yes** | **+4.00** | **+4.52** | **+2.50** | −0.67% | 60,930 / 29,996 / 32,137 | uniform |
| fisher_9 | 1d | no | −1.57 | +0.86 | −1.71 | −1.35% | 2,364 / 1,163 / 1,031 | carried (2/5) |
| fisher_9 | 4h | **yes** | **+1.30** | **+0.26** | **+3.68** | −0.55% | 13,054 / 6,409 / 6,777 | mixed (4/5) |
| fisher_9 | 1h | **yes** | **+0.76** | **+0.81** | **+1.27** | −0.71% | 49,581 / 24,839 / 26,928 | mixed (4/5) |
| cmo_14 | 1d | **yes** | **+2.37** | **+0.56** | **+0.52** | +0.11% | 4,906 / 2,362 / 2,357 | uniform |
| cmo_14 | 4h | no | −1.21 | −1.78 | −3.90 | −0.73% | 28,689 / 14,137 / 14,299 | carried (0/5) |
| cmo_14 | 1h | no | −1.99 | −2.61 | −1.83 | −0.64% | 111,366 / 55,022 / 56,779 | carried (0/5) |
| schaff_trend_cycle | 1d | **yes** | **+1.41** | **+0.52** | **+1.72** | −0.24% | 6,671 / 3,520 / 3,459 | mixed (4/5) |
| schaff_trend_cycle | 4h | no | −1.16 | −1.18 | −1.92 | −0.67% | 41,796 / 21,087 / 21,031 | carried (1/5) |
| schaff_trend_cycle | 1h | no | −1.69 | −1.87 | −1.05 | −0.67% | 168,266 / 84,290 / 84,222 | carried (0/5) |
| cmf_20 | 1d | no | +2.41 | −0.003 | +2.15 | −0.36% | 5,129 / 2,416 / 2,264 | mixed (3/5) |
| cmf_20 | 4h | no | −0.69 | −0.76 | −2.37 | −0.74% | 29,514 / 14,681 / 14,748 | carried (0/5) |
| cmf_20 | 1h | no | −0.81 | −2.42 | −1.09 | −0.65% | 119,109 / 58,644 / 61,072 | carried (0/5) |
| coppock_curve | 1d | no | +2.12 | −0.82 | +0.62 | −0.21% | 4,279 / 2,180 / 2,185 | mixed (3/5) |
| coppock_curve | 4h | no | −1.87 | −1.43 | −2.56 | −0.67% | 25,856 / 13,038 / 13,014 | carried (0/5) |
| coppock_curve | 1h | no | −1.64 | −2.16 | −1.37 | −0.66% | 104,937 / 52,924 / 52,434 | carried (0/5) |
| wavetrend_10_21 | 1d | no | +1.97 | −1.33 | +1.45 | −0.49% | 1,299 / 655 / 628 | mixed (4/5) |
| wavetrend_10_21 | 4h | no | +1.14 | −0.59 | +1.22 | −0.57% | 7,518 / 3,873 / 3,696 | mixed (3/5) |
| wavetrend_10_21 | 1h | no | −0.84 | −0.50 | +0.60 | −0.69% | 31,070 / 15,373 / 14,905 | carried (2/5) |
| taker_buy_share_10 | 1d | no | −4.21 | 0.00 | +8.80 | −2.90% | 118 / 0 / 24 | mixed (3/5) |
| taker_buy_share_10 | 4h | no | +3.43 | −2.39 | −2.72 | −0.65% | 1,783 / 285 / 1,242 | mixed (4/5) |
| taker_buy_share_10 | 1h | no | +0.42 | −1.25 | −0.81 | −0.66% | 15,991 / 6,607 / 15,309 | carried (1/5) |

## 3. The composed engine — weight 8

Appending each kept candidate to the live table (`direction.ts`, ±20 thresholds
unchanged) at weight 8 and re-scoring the same bars (`vps/review_composed.ts`):

| TF | Rule | Train | Val | OOS | Train / Val n |
|---|---|---:|---:|---:|---|
| 1d | engine | +4.37 | +1.62 | +2.43 | 610 / 317 |
| 1d | engine + `cmo_14` @8 | +3.78 | +1.05 | +1.52 | 1,022 / 515 |
| 1d | engine + `schaff_trend_cycle` @8 | +3.64 | +1.24 | +1.37 | 1,011 / 520 |
| 4h | engine | +1.69 | +1.56 | +3.98 | 23,826 / 11,785 |
| 4h | engine + `fisher_9` @8 | +1.68 | +1.63 | +4.07 | 24,369 / 12,015 |
| 4h | engine + `connors_rsi` @8 | +1.73 | +1.56 | +3.88 | 24,488 / 12,153 |
| 1h | engine | +2.80 | +2.94 | +1.65 | 78,217 / 39,623 |
| 1h | engine + `fisher_9` @8 | +2.77 | +2.82 | +1.71 | 79,414 / 40,109 |
| 1h | engine + `connors_rsi` @8 | **+3.18** | **+3.33** | **+1.84** | 81,561 / 41,255 |

## 4. What the numbers say

- **Connors RSI is the find.** Rank 1 of 75 on both intraday boards, uniform on
  all five symbols in both windows — 4h train +1.66 / val +2.84 / OOS +1.31;
  1h train +4.00 / val +4.52 / OOS +2.50. Alone at weight 8 it lifts the
  composed 1h engine in all three segments (+2.80/+2.94/+1.65 → +3.18/+3.33/+1.84).
  On 4h it is flat composed (+1.73/+1.56/+3.88) — 4h already runs the same
  mean-reversion family (`stoch_overbought_meanrev`, `stoch_rsi_14_extreme`).
  On daily it fails train (−0.23), so it is an intraday read.
- **Fisher Transform keeps, but is thin.** 4h +1.30/+0.26 with OOS +3.68 and 1h
  +0.76/+0.81 with OOS +1.27, mixed on 4/5 symbols; flat composed on both
  boards (4h +1.68/+1.63/+4.07, 1h +2.77/+2.82/+1.71). The stochastic family
  again: it adds nothing the engine lacks.
- **CMO and STC keep on daily only, and both make the daily engine worse in every
  segment** (+4.37/+1.62/+2.43 → cmo +3.78/+1.05/+1.52, STC +3.64/+1.24/+1.37).
  This is the `chop_14_trend` pattern from the talipp study: a real daily edge
  the daily engine already carries. On 4h and 1h both are negative.
- **CMF, Coppock and WaveTrend all fail on validation** — CMF is the Run 5 trap
  daily (+2.41 → −0.003, OOS +2.15); Coppock daily +2.12 → −0.82 and negative
  on every intraday board; WaveTrend positive on train on 1d and 4h and negative
  on validation. The intraday results are negative on all three.
- **Taker-buy share fails, and the daily board shows why**: a 10-bar taker-buy
  share almost never crosses 55% (the highest 10-day share on BTC daily is 0.536),
  so daily validation had 0 signals; on 4h train +3.43 then validation −2.39; on
  1h +0.42 then −1.25. The 55% bar comes from Sunflow's 25-second trade window;
  over ten bars the share's variance is far smaller.

## 5. What it does not say

- One tape (8 years, five majors), one ruler (close-to-close hit rate at N bars,
  cost-free) and one frozen OOS read per board; nothing here is a trade
  simulation and no stop or target is modelled.
- The pool is now 72 (64 live + 8 borrowed), and the ranks in §1 are of 75 rows
  with the three engine rows included.
- The composed check adds the vote at weight 8 with the ±20 thresholds unchanged:
  a first-order check, not a re-fit of the weights.
- EMA seeding differs from the pandas sources (pool SMA seed against a first-value
  seed) — a warm-up difference, not an edge.
- The taker-flow vote needed the kline's tenth field (`tb`, taker-buy base volume)
  added to the harness candles; a venue's candles that do not report it leave the
  vote silent, so it cannot reach a live desk until a feed carries taker size.
- Nothing else is wired: only connors_rsi was wired, and only into the direction
  engine's 1h table (see §6).

## 6. Wiring (2026-12-17)

Connors RSI is wired into the direction engine's 1h table (`shared/direction.ts`,
`WEIGHTS_BY_TF["1h"]`) at weight 8, the ten existing weights unchanged (the 1h
table sums 107.9; the read's norm stays 100). `vps/direction_scan.ts` now reads
1h and passes the daily htf score only to 4h — the 1h read takes no htf score,
which is the path the lift was measured on (`directionSeries`). The selftest pins
the weight, the sum, the absence from the 4h and 1d tables and the no-htf read
against `directionRead`.

Not wired: 4h (flat composed), 1d (train-negative), V2, V3 and the scanner's
0–100 score. The direction engine is still read by the VPS direction scan only;
no desk entry reads the table yet.

Re-run after the wiring: the 1h engine reads +3.18/+3.33/+1.84 (the check's
numbers), and Fisher on top of it at weight 8 slips to +3.05/+3.11/+1.78 — the
two do not stack.
