# AlgoStorm on ICT/SMC entry models — what we can take, and what we already tested

Source: algostorm.com/ict-smc-entry-models/ (AlgoStorm, updated 2026-12-20). Read
2026-12-21. It is the most useful thing read in this whole line of work, and not
because it teaches a method — because it does the opposite: it writes the
subjectivity down as rules and counts what happens.

## What the article actually contributes

**1. It quantifies the subjectivity, and that is directly usable.** The author fixes
each vague word as a rule and counts on 4,685 ES sessions (2008–2026, 5-minute
bars): a swing beats the three bars either side; displacement is a bar at least
twice the average range of the twenty before it, closing in its outer quarter.
Then Model 1 finds **707 setups at 1.5× displacement, 294 at 2×, 69 at 3×**. The
count moves by a factor of ten on one word. That is exactly the failure mode this
project has been measuring from the other end: our own votes are all threshold
choices, and we have never once swept a threshold to see how much of an "edge" is
the choice of the line.

**2. It prices the five models as sequences, not shapes.** The core ICT pattern is
`HTF point of interest → failed break → market-structure shift with displacement →
entry on the retrace into the gap`. Our pool has every piece *separately*
(`sr_pressure_2atr`, `liq_sweep_reject`, `swing_structure`, `fvg_3bar`,
`ifvg_flip`) and has never priced the **sequence**. That is a real gap and it is
cheap to close.

**3. Its two strongest claims are testable against us, and we have the data:**

| Claim | How to test it on our tape |
| --- | --- |
| "Sweeps happen as often near any level as at the prior day's high/low" — i.e. the level is not special | count `liq_sweep_reject` hits by distance from the prior day's high/low; if the hit rate is flat in distance, the level adds nothing |
| "Fair value gaps are filled as often as any zone that close to price; order blocks hold as often as random zones" | we already have `fvg_3bar` and `ob_zscore_retest` (both rejected) — the article's null is the explanation why, and the correct control is a **random zone at the same distance** |
| "Round-number levels have natural limit-order clustering" | untested in our pool, and the article lists it as one of the few things institutions actually do care about |

**4. It gives the reason our ICT results came out the way they did.** We priced
sweep (`liq_sweep_reject`: keeper on hit rate, no ranking), IFVG (`ifvg_flip`:
rejected), FVG (`fvg_3bar`: rejected), the z-reversal (`liq_z_reversal`: rejected),
and every one of them landed negative or non-ranking. The article's thesis — these
are classical support/resistance and failed-breakout patterns wearing a narrative —
predicts exactly that: once you strip the story, you have the same false-breakout
and pullback trades we already price, with no extra edge.

## What to do with it

Three things, in order of how much they would settle:

1. **The sequence vote.** Build `ict_sequence`: a higher-timeframe level nearby, a
   failed break of a swing within N bars, then a displacement bar (≥2× average
   range, closing in its outer quarter) that breaks structure, then a vote on the
   retrace. That is Model 1 written as one causal rule, and it is the one thing in
   the article we have never tested — our pieces were always priced alone.
2. **The threshold sweep.** Take the votes already in the tables and re-price each at
   three settings of its own key parameter (the article's 1.5×/2×/3× lesson). A vote
   whose edge survives all three is a vote; one that lives at one setting is a
   coincidence. This has never been done here and it is the cheapest credibility
   test available.
3. **The round-number vote.** Untested, absent from the pool, listed by the article
   as a level institutions actually cluster orders at: a close through a round
   number (whole dollars, or 0.5% grid on higher-priced coins) is a level break.

## What not to take

The Fibonacci OTE zone (62–79%) has no mechanism behind it and the article says so;
the killzone timings cannot be reproduced on a 24/7 crypto tape in the way the
article means them; and the 5-minute structure needs lower-timeframe data we do not
hold.

## Status

Written up, not implemented. The sequence vote is the next batch.
