# The conditional score with momentum stripped out

2026-12-20, 4h, 47 coins, 18-bar hold, window 300, 68 bps. The conditional score
(`CONDITIONAL_SCORE_RESULTS.md`) beat the universe but plain momentum was close
behind it (+1.292% against +1.530% in the top five on the holdout). This test asks
the question that decides it: does the model rank what the coin's own past move
does *not* already explain?

Each moment's forward returns are regressed on the same coins' past 18-bar moves,
and the residual — what is left after that fit — becomes the target. A model that
only ranks momentum must score ~0 against it. The momentum baseline is run against
the same residual target as the control.

| Model | Segment | IC vs residual | Top 5 | Bottom 5 |
| --- | --- | ---: | ---: | ---: |
| Conditional (votes) | fitted | −0.001 | +1.257% | −0.391% |
| | **holdout** | **0.023** | **+0.936%** | **−1.030%** |
| Plain momentum | fitted | −0.029 | +0.529% | +0.635% |
| | holdout | −0.013 | +0.442% | +0.592% |

## What it says

**The votes carry something momentum does not.** Against the residual target — by
construction the part momentum cannot rank — the conditional model still holds an
IC of 0.023 on the untouched quarter and its top five still earn +0.936% of excess
return, while its bottom five give back −1.030%. Momentum, ranked against the same
target, collapses: IC −0.013 on the holdout and a bottom five that *gains* 0.592%,
which is exactly what a signal with no residual information should look like.

So the earlier result was not momentum in a long coat. Of the model's 0.047 holdout
IC against raw returns, roughly half survives once the past move is removed — the
remainder was momentum of the coins it picked.

**The caveats stand.** IC 0.023 is weak; the fitted half is flat (−0.001), so the
read is coming from the holdout rather than from both halves, which is the opposite
of what a fitted artefact looks like but also not the same as a result confirmed on
two independent periods. And the two half-tape runs earlier were weaker on one half
(0.013) than the other (0.064), so the ordering edge is thin even where it appears.

**Where this leaves the model.** It is the only ranking tried here that (a) beats
the universe, (b) replicates on two disjoint coin halves, (c) is stable across
trailing windows, and (d) survives having momentum regressed out. That is four
checks no other candidate in this research has passed. It is still not strong enough
to wire: an IC of 0.023–0.047 is a nudge, not an edge, and the scanner's score
already moves a side by up to 20 points on a 53–55% hit-rate read that does not pay.

The next step, if this is pursued, is a second tape entirely — the Hyperliquid ranks
91-120 coin set the other studies used, whose caches are not on this box — because
every result above comes from the same 47 Binance coins. Nothing is wired into the
app and the desk's own gates are untouched.
