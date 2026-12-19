# The TradingView technical-analysis scripts, priced on our tape

Source read: tradingview.com/scripts/technicalanalysis (2026-12-19). Of the scripts
on that page, eight proposed a read that can be computed from our OHLCV tape and
was not already in the pool of 72; the rest were copies of votes we run (Bollinger
squeeze release, pivot S/R, Donchian zones, TV's ratings composite, a 3-candle
starvation of morning/evening star, a session-window filter, an anchored VWAP that
`vwap_dist_20` already failed) or libraries and statistics with no vote in them.

The eight added to `shared/ranking_indicators.ts` as causal votes, pinned by
`vps/tv_selftest.ts` (names, causality, and the branch each fires on), and priced
by the same harness as `SIGNIFICANCE_WIDE_RESULTS.md`: 50 coins, 2018-12 → 2026-12,
1000 block permutations, seed 20261218, 68 bps round trip, FDR 0.1, 4h and 1h.

| Vote | From | 4h kept / p(train+val) / net / pays | 1h kept / p(train+val) / net / pays |
| --- | --- | --- | --- |
| **smi_14_3_3** — Stochastic Momentum Index | SMI Sniper Pro | yes · **0.001** · −0.786% · no | yes · **0.001** · −0.677% · no |
| **eqh_eql_break** — equal highs/lows broken | EQH/EQL Liquidity Zones | yes · 0.156 · **+0.298%** · **yes** | no · 0.999 · −0.540% · no |
| **qrb_quarter** — prior quarter's range broken | QRB Quarterly Range Breakout | no · 0.976 · −0.519% · no | no · 0.932 · −0.641% · no |
| **vp_value_accept_100** — value-area acceptance | PARE / Dynamic Profile Key Levels | no · 1.000 · −0.512% · no | no · 1.000 · −0.660% · no |
| **fvg_3bar** — fair-value gap | Smart Money / STP trade idea | no · 1.000 · −0.520% · no | no · 1.000 · −0.711% · no |
| **double_top_bottom** — neckline broken | Edo Chart Patterns | no · 1.000 · −0.552% · no | no · 1.000 · −0.719% · no |
| **linreg_midline_50** — regression continuation | Trend Continuations | no · 1.000 · −0.509% · no | no · 1.000 · −0.654% · no |
| **session_asia_break** — Asia range broken after 08:00 UTC | Session Breakout Context / TSI | no · 1.000 · −0.623% · no | no · 1.000 · −0.668% · no |

## What the boards read now (81 candidates)

| TF | Kept (old rule) | Hit-rate FDR | Pay after cost | Engine net | Engine pays |
| --- | ---: | ---: | ---: | ---: | --- |
| 4h | 15 | 14 | **2** | −0.764% | no |
| 1h | 14 | 14 | 0 | −0.658% | no |

The 4h payers: `three_white_soldiers` +0.021% a trade (the fee paid) and the new
`eqh_eql_break` +0.298%. The 1h board still pays nothing. The composed engine is
unchanged (its votes were not touched) and still loses at both.

## The two worth a second look

**SMI is the one keeper of the batch — and the same shape as the other thirteen.**
It is significant on hit rate on both boards (4h train 1.58 / val 0.64 / OOS 2.99;
1h 2.36 / 1.07 / 1.41; p 0.001, q 0.006 on both) and it fails the return ruler
on both (4h −0.786% p 1.000, 1h −0.677% p 0.175). It goes in the pool as a vote —
nothing wired — and joins the hit-rate cohort that has never converted.

**eqh_eql_break is the only new payer, and it needs a holdout before belief.**
+0.298% a trade over 1,598 trades on 4h (p(return) 0.001, q 0.002) — but its
hit-rate edge is *not* significant (p 0.156), its validation holds only 300
signals, and its out-of-sample hit-rate edge is negative (−1.18). A return edge
with no hit-rate edge is the payoff — a few big wins — not direction, and the
untouched quarter has not been priced for it yet.

## What still holds

1. Wide tape (50 coins) and the TradingView batch both reach the same verdict on
   1h and 4h: no candidate pays on 1h, one candidate (`three_white_soldiers`) plus
   `eqh_eql_break` on 4h, and the composed engine loses at both (−0.658% and
   −0.764% a trade, no payer).
2. The horizon scan is unchanged — 4h and 1h negative at every hold from 3 to
   100 bars.
3. Nothing wired in. The raw run is `vps/output/significance.json`; the wide-tape
   run is `SIGNIFICANCE_WIDE_RESULTS.md`.

## The holdout (`SIGNIFICANCE_HOLDOUT_WIDE.md`)

`eqh_eql_break` was the only fitted payer on the wide 4h tape. On the untouched
quarter it decays at every hold — Fit 3 +0.278% → Hold 3 −0.285% (Δ −0.563%),
Fit 20 +1.247% → Hold −0.781% — and 0 of 1 still pay there. Nothing from the
batch is wired; SMI stays in the pool as a hit-rate vote.

A measured probability is not a certainty, and not financial advice.
