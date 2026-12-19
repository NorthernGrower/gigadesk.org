# TradingView page 4 — four more votes on the wide tape

Source read: tradingview.com/scripts/technicalanalysis/page-4/ (2026-12-19). Four
scripts proposed a read not already in the 88-vote pool and computable from OHLCV:

- **vsa_climax** (Volume Climax / Volume Spread Analysis) — a bar whose range is
  at least 1.5 ATR, whose volume is at least twice the 20-bar average, at the end
  of a 20-bar run of at least 3 ATR: the move is spent, so the vote goes against
  the bar's close.
- **smvi_20** (Smoothed Money Flow Index) — over the last 20 bars, the returns
  on rising volume against the returns on falling volume:
  `(upSum − dnSum) / (upAbs + dnAbs)`; ±0.2 votes with the side that carries
  the money.
- **inside_bar_break** (Inside Bar Breakout) — an inside bar sets its high and
  low as the compression; the first close outside that range within ten bars
  votes with the break and spends the level.
- **entropy_trend_50** (Entropy Trend) — Shannon entropy of the last 50 bars'
  return signs, as a share of the maximum; when the tape is one-sided
  (entropy ≤ 0.9) the vote follows the 20-bar average.

Same harness: 50 coins, 2018-12 → 2026-12, 1000 block permutations, seed
20261218, 68 bps round trip, FDR 0.1, 4h and 1h, 92 candidates a board.

| Vote | TF | Kept | Train | Val | OOS | p(train+val) | q | Net %/trade | p(return) | Pays |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| **vsa_climax** | 1h | yes | **3.32** | **2.89** | **3.53** | 0.001 | 0.005 | −0.648 | 0.007 | no |
| | 4h | yes | 0.80 | **2.84** | **2.06** | 0.001 | 0.005 | −0.967 | 1.000 | no |
| smvi_20 | 1h | no | −2.04 | −2.43 | −2.01 | 1.000 | 1.000 | −0.678 | 0.177 | no |
| | 4h | no | −1.32 | −2.34 | −1.91 | 1.000 | 1.000 | −0.631 | 0.001 | no |
| inside_bar_break | 1h | no | −3.65 | −2.70 | −1.62 | 1.000 | 1.000 | −0.769 | 1.000 | no |
| | 4h | no | −1.94 | −0.72 | −1.01 | 1.000 | 1.000 | −0.691 | 0.697 | no |
| entropy_trend_50 | 1h | no | −0.99 | −2.10 | −2.04 | 1.000 | 1.000 | −0.696 | 0.579 | no |
| | 4h | no | 0.42 | −4.53 | −6.23 | 0.906 | 1.000 | −0.424 | 0.065 | no |

## The boards after page 4 (92 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost |
| --- | ---: | ---: | ---: |
| 4h | 18 | 18 | 2 (`three_white_soldiers` +0.013%, `eqh_eql_break` +0.265%) |
| 1h | 18 | 18 | 0 |

The composed engine is unchanged: −0.765% (4h), −0.658% (1h), p 0.001, q 0.005,
pays false.

## What was kept

**`vsa_climax`** — the one keeper of the batch, and it holds on both boards
(3/3 horizons on each): 1h 3.32 / 2.89 / 3.53 with a 54.2% hit rate against a
50.0% base, and 4h 0.80 / 2.84 / 2.06 with a 51.4% hit rate against 50.1% (the
4h train read is the soft one, p 0.082; the validation and the untouched
quarter carry it). p 0.001 and q 0.005 on both boards, out-of-sample edge
positive on both, and a volume–price exhaustion bar is a mechanism a tape has no
replacement for. It fails the return ruler anyway: gross +0.03% on 1h and −0.29%
on 4h against the 68 bps round trip (net −0.648% / −0.967%).

`smvi_20`, `inside_bar_break` and `entropy_trend_50` are negative on validation
on both boards (and on train everywhere but `entropy_trend_50`'s 4h, whose
+0.42 then loses −4.53 out of sample) and are dropped. `smvi_20`'s returns are
even significant the wrong way on 4h (p(return) 0.001, net −0.631%).

The hit-rate keepers of pages 1–4 — SMI (both), `vwap_band_revert_20` (1h),
`vw_median_osc_50` (both), `liq_sweep_reject` (both) and now `vsa_climax`
(both) — are the modest-gain set the wide tape has found so far: direction
edges, all sub-cost on the bare hold. A measured probability is not a certainty,
and not financial advice.
