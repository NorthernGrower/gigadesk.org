# The widened-tape holdout — does the 4h payer hold its quarter?

Run: `deno run --allow-read --allow-write vps/significance_holdout.ts --timeframes 4h --holds 3,5,10,20 --top 30 --symbols <50>`
Tape: the 50-coin wide tape, 2018-12 → 2026-12 · cost 68 bps a round trip · fitted part 0–75%, holdout the last quarter.
Same pass and rules as `SIGNIFICANCE_HOLDOUT.md`, on the same tape the wide
significance run used (`SIGNIFICANCE_WIDE_RESULTS.md`).

## The headline

**1 of 77 candidates that fired pay after cost on the fitted part at 3 bars; 0 of those 1 still pay on the untouched quarter, and 0 beat their own fitted figure.**

The one was `eqh_eql_break` — the only new payer from the TradingView batch.
It decays at every hold:

| Candidate | Fit 3 | Hold 3 | Δ 3 | Fit 5 | Hold 5 | Fit 10 | Hold 10 | Fit 20 | Hold 20 | Δ 20 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **eqh_eql_break** | +0.278% | **−0.285%** | −0.563% | +0.521% | −0.400% | +0.830% | −0.218% | +1.247% | **−0.781%** | −2.028% |
| three_white_soldiers | −0.004% | −0.678% | −0.673% | +0.363% | −0.565% | +0.719% | +0.155% | +1.613% | +0.018% | −1.595% |
| bb_squeeze_break | −0.390% | −0.623% | −0.233% | −0.307% | −0.620% | −0.250% | −0.416% | −0.610% | −1.056% | −0.446% |
| linreg_midline_50 | −0.514% | −0.689% | −0.175% | −0.434% | −0.712% | −0.259% | −0.744% | −0.115% | −0.818% | −0.702% |
| vp_value_accept_100 | −0.515% | −0.641% | −0.126% | −0.426% | −0.655% | −0.189% | −0.555% | +0.160% | −0.745% | −0.905% |
| double_top_bottom | −0.552% | −0.577% | −0.026% | −0.599% | −0.590% | −0.431% | −0.433% | −0.713% | −0.463% | +0.249% |

(Full table: `vps/output/significance_holdout.json`; the 5-major holdout it
replaces is kept in git history — `SIGNIFICANCE_HOLDOUT.md` at `799c640`.)

## What this settles

1. **Nothing from the TradingView batch is wired.** `eqh_eql_break`'s 4h edge
   (+0.298% a trade on the fitted part) is gone on the untouched quarter
   (−0.285% at 3 bars), and it never pays there at any hold. The 1h board had no
   payer to price.
2. **SMI stays in the pool as a hit-rate vote** — significant on both boards and
   failing the return ruler exactly like the other thirteen. Not wired.
3. The scanner is untouched: a term measured only on the fitted part would not be
   kept, and the holdout says this one was fitted.

A measured probability is not a certainty, and not financial advice.
