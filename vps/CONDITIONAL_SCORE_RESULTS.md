# A conditional score — research only, nothing wired

2026-12-20. `vps/conditional_score_study.ts`, 4h, 47 coins, 68 bps, fitted 0-75% of
bars and the untouched quarter after it. No live code was changed for this.

## The model

The live score is a fixed weighted sum: `score = Σ weightᵥ · voteᵥ`, with the
weights fitted once on the whole tape. Three tests say that composition cannot rank
this tape at any weight or size, while the individual votes do carry a
cross-sectional spread of +50 to +130 bps.

So this model scores a coin by what the votes **firing on it** have actually
earned:

```
score(coin) = mean over votes firing on that coin of ( side × that vote's trailing
              cross-sectional spread )
```

Two differences from the live score. A vote that says nothing about a coin neither
helps nor dilutes it — no zero-vote drag — and each vote's worth is its own trailing
long-short spread taken from **closed** moments only, so a vote that has stopped
ordering the coins stops counting without anyone deciding that in advance.

## Results

| Hold | Segment | IC | Top 5 / trade | Bottom 5 | Universe |
| --- | --- | ---: | ---: | ---: | ---: |
| 6 bars | fitted | −0.010 | +0.015% | −0.524% | −0.458% |
| | holdout | 0.009 | **+0.921%** | −0.866% | −0.421% |
| 18 bars | fitted | 0.014 | +1.909% | −0.690% | +0.001% |
| | holdout | **0.047** | **+1.530%** | −1.353% | +0.055% |

Live composition, same tape: IC 0.036 fitted / −0.003 holdout; top 5 +0.000% fitted
/ −0.363% holdout; universe −0.354% / −0.357%.

## Robustness

The trailing window was varied on the 18-bar 4h test — the result does not sit on
one choice:

| Trailing window | Fitted IC | Holdout IC | Top 5 fitted | Top 5 holdout |
| ---: | ---: | ---: | ---: | ---: |
| 100 moments | 0.015 | 0.046 | +1.794% | **+1.615%** |
| 300 moments | 0.014 | 0.047 | +1.909% | +1.530% |
| 600 moments | 0.014 | 0.046 | +2.007% | +1.214% |

All three land within 0.001 of each other on the holdout IC. That is the strongest
sign so far that this is a property of the model rather than of a fitted setting.

**It does not carry to 1h.** The same model on the 1h board at a 36-bar hold
(mirroring three days): IC −0.010 fitted / **0.009** holdout, top five +0.292% /
+0.435% against a universe of −0.208% / −0.514%. Positive on the holdout, but an
order of magnitude weaker, and flat on the fitted part. So this is a 4h read; the
1h board would need its own horizon and its own test.

## What it says

**The conditional score is the first model here whose ranking survives the
holdout.** At the 18-bar hold the IC is 0.047 on the untouched quarter — the first
positive out-of-sample rank correlation in any test run so far, against the live
score's −0.003 — and the top five made **+1.530%** a trade where the universe made
+0.055%. The bottom five lost 1.353%, so the ordering runs the right way at both
ends, which is what a ranking is supposed to look like.

At the 6-bar hold it is weaker and mixed: the holdout IC is 0.009 and the top five
+0.921%, but the fitted IC is −0.010 and the fitted top five only +0.015%. So the
read needs room — about three days on the 4h board — before the ordering shows.

**Three caveats, and they matter.** The IC of 0.047 is still weak (a useful ranking
is 0.10). The 18-bar hold was the second one tried — the 6-bar result came first,
so this is not a clean pre-registration, though the window sweep above is. And the
top-five numbers come from 151 holdout moments, which is enough to be interesting
and not enough to be certain. It does not reproduce on 1h (IC 0.009).

**What it is worth doing next**, in this order: run the same model on a second coin
set (the Hyperliquid ranks 91-120 the other studies used, whose caches are not on
this box) to see whether it reproduces off this tape; test the 1h board at other
horizons to find whether it has one; and only then consider whether the scanner
could carry a conditional score alongside the desks. Nothing is wired, and the
desk's own gates are untouched.
