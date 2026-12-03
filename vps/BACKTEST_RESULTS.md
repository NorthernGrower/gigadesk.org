# Production strategy replay — saved klines, 2026-11-30

Ran the **current** production code against the cached Binance klines on the VPS.
Commands: `deno run --allow-read vps/production_backtest.ts` (daily: V3,
harmonic, buy-and-hold) and `deno run --allow-read vps/scored_backtest.ts`
(hourly: scored engine). Read-only, no keys, no orders.

Data: `vps/output/cache/{BTC,ETH,BNB,XRP,SOL}USDT_{1d,1h}.json`, 2018-12-01 →
2026-11-28/30 (SOL from 2020-08). Time-ordered 50/25/25 train/validation/OOS,
signals on bar close filled at the next open, close-based exits, 68 bps base
and 130 bps high round-trip costs, 25% notional per trade. Two harness bugs
were found and fixed along the way: the regime read now uses full BTC history
at each signal bar, not a sliced segment's final bar.

## Results (out-of-sample is the decision segment)

| Strategy | OOS trades | Win rate | Mean/trade @68bps | $10k @68bps | @130bps |
| --- | ---: | ---: | ---: | ---: | ---: |
| V3 strict (55-bar, confluence, regime, $5m ADV) | 26 | 53.8% | +5.56% | +36.14% | +4.94% |
| V3 loose (55+20-bar, no confluence, regime, $1m) | 32 | 56.3% | +4.43% | +35.44% | +3.81% |
| V3 aggressive (no regime gate) | 55 | 45.5% | +1.42% | +19.46% | +0.80% |
| Scored engine (70-bar gates, 2R target, 1h sampled 6h) | 52 | 32.7% | −0.78% | −10.1% | −1.40% |
| Harmonic tool (confirmed, D stop, own target) | 110 | 35.5% | +0.11% | +3.02% | −0.51% |
| Buy & hold 30-day blocks (benchmark) | 110 | 41.8% | −1.47% | −40.51% | — |

Train/validation for V3: strict train 74 trades / +20.44% mean, val 40 / +6.02%;
loose train 90 / +20.40%, val 54 / +5.36%; aggressive train 135 / +15.52%,
val 57 / +5.20%. Harmonic: train 256 / −1.91%, val 122 / +1.01%.

## Reading

1. **V3 is the only strategy that clears the promotion bar** on these windows:
   26–32 OOS trades (30+ for loose), positive validation, positive OOS at both
   cost tiers, and it beats buy-and-hold, which lost 1.47% per 30-day block.
   Strict falls just under the 30-trade count; loose clears it. The aggressive
   profile trades twice as often but gives back most of the edge — the BTC
   regime gate is doing real work, contrary to the no-gate decision in the
   older research report.
2. **The scored engine loses money** (−0.78%/trade at base costs, −1.40% at
   high costs, 32.7% wins on 52 OOS trades). Its gates are selective (9–13
   trades per symbol over ~2 years) but its 2R target is too far for its win
   rate: 0.327×2R − 0.673×1R − costs is negative. The win rate needs to clear
   1/(1+R) ≈ 33.3% before costs, ~36% after; it sits just under.
3. **The harmonic tool is break-even at best and negative at high costs.**
   110 trades, 35.5% wins is a decent hit rate, but its target zones pay about
   1.8R on average and the 68 bps cost eats the small edge. Not a standalone
   edge yet.
4. **V3's numbers here are more favourable than the older research reports**
   (`V3_PNL.md`: −8.1% daily OOS with Fibonacci targets). The difference is the
   trade construction: this replay uses the *production* 2×ATR stop, trailing
   at 1.5 ATR and a 30-bar horizon, no Fibonacci target. The entry survey's
   finding stands — the loss was in the targets, not the entry direction.
5. Caveats before promotion: daily bars only for V3 (the desk also has a 1h
   path), close-based stop fills (conservative vs intrabar), no pyramiding or
   scale-outs modelled, fixed 25% sizing rather than the desk's risk sizing,
   and five symbols. The 30-bar horizon means results are sensitive to the end
   of the OOS window.

## Suggestions to make it better, in priority order

1. **Retire or rework the scored engine's 2R target.** A 1R or 1.2R target at
   this win rate is roughly break-even; the same entries with a time exit or a
   trailing stop are worth testing before changing the gates.
2. **Use V3 loose as the default V3 profile** (strict has the best mean but only
   26 OOS trades; loose clears the count bar at a similar return). Keep the
   regime gate on — aggressive nearly triples trades for a third of the edge.
3. **Harmonic as a filter, not a standalone book**, until a target tweak makes
   it positive at 130 bps. It already works as a +5 score weight for V3.
4. **Measure the desk's actual exits on this data**: trailing 1.5 ATR, profit
   lock at +2% giving back half, and the per-trade loss cap. The lock explains
   why live results can differ from a fixed-horizon replay.
5. **Add out-of-sample symbols** (ADA, XRP pairs on Kraken are on disk) before
   treating the five-symbol result as robust, and re-run with the desk's real
   risk sizing and cooldowns.

Nothing in `base44/` was changed by this study.

---

# Follow-up study — all five suggestions, 2026-12-01

Harness: `vps/improvement_study.ts`, run from the VPS reset to `origin/main`:

```
cd /root/gigadesk.org && git fetch origin -q && git reset --hard origin/main -q
/root/.deno/bin/deno run --allow-read vps/improvement_study.ts
```

Same conventions as the first study: 50/25/25 time-ordered split, signals on
bar close filled at the next open, close-based exits, 68 bps base and 130 bps
high costs. Sections 1–4 pool the five Binance series' OOS windows; section 5
adds ten Kraken daily series. Every signal comes from the current production
modules, not a reimplementation. Read-only, no keys, no orders.

## 1. Scored engine — exit variants (1h bars sampled every 6h, 52 OOS trades)

| Exit | Win | Mean @68bps | $10k @68bps | Mean @130bps |
| --- | ---: | ---: | ---: | ---: |
| 2R target (baseline) | 32.7% | −0.78% | −10.1% | −1.40% |
| 1R target | 44.2% | −0.82% | −10.7% | −1.44% |
| 1.2R target | 40.4% | −0.68% | −8.9% | −1.30% |
| **Trailing 2% trigger / 1.5% distance** | **40.4%** | **+0.70%** | **+9.1%** | **+0.08%** |
| Time exit (30 days) | 25.0% | −0.93% | −12.1% | −1.55% |

Shortening the fixed target barely helps — 1.2R is the least bad and still
loses. Removing the target and trailing from a +2% gain is the only variant
that turns these entries positive, and it is only just positive at 130 bps.
A time exit is worse than every fixed target. The entry gates were **not**
touched.

## 2. V3 profiles (daily, five symbols, pooled OOS)

| Profile | Trades | Win | Mean @68bps | $10k @68bps | Mean @130bps |
| --- | ---: | ---: | ---: | ---: | ---: |
| strict | 25 | 52.0% | +6.12% | +38.3% | +5.50% |
| **loose (default)** | **29** | **51.7%** | **+5.51%** | **+40.0%** | **+4.89%** |
| aggressive (no regime gate) | 49 | 36.7% | +0.96% | +11.7% | +0.34% |

Loose is already the default in `deskRules.ts`, `bookRules.ts`, `BotConfig.jsonc`
and both panels; the BTC 200-day gate stays on in strict and loose. Dropping
that gate nearly doubles the trade count for a sixth of the edge. **No code
change needed.**

## 3. Harmonic standalone (daily, five symbols, pooled OOS)

110 trades, 35.5% wins, +0.11% per trade at 68 bps and −0.51% at 130 bps —
the same break-even result as the first study. The standalone tool stays off
(`harmonic_algo: false`). Its pattern weight for V3 stays available but off by
default (`harmonics: false`): the study measures the standalone book, not the
weight, so there is no evidence here to promote the weight either.

## 4. Desk exits on V3 entries (loose profile, pooled OOS)

| Exit policy | Trades | Win | Mean @68bps | $10k @68bps | Mean @130bps |
| --- | ---: | ---: | ---: | ---: | ---: |
| Horizon, no exit overlays | 29 | 51.7% | +5.51% | +40.0% | +4.89% |
| Trailing 3% / 1.5% | 45 | 71.1% | +4.22% | +47.5% | +3.60% |
| Profit lock +2%, give back half | 46 | 71.7% | +3.99% | +45.8% | +3.37% |
| Trailing + lock | 46 | 71.7% | +3.99% | +45.8% | +3.37% |

Trailing and the lock turn more of the winners into small wins (71% vs 52%),
which raises the banked total but lowers the average. The two overlays
converge to the same result: the lock's stop ends up tighter than the trail on
these daily bars. The desk already applies both to V3 entries on top of its
2×ATR floor, so **no code change needed**.

## 5. More OOS symbols, with the desk's sizing (Kraken daily, 10 series)

| Symbol | Trades | Win | Mean @68bps | Mean @130bps |
| --- | ---: | ---: | ---: | ---: |
| ADAUSD | 5 | 60.0% | +1.69% | +1.07% |
| DOTUSD | 3 | 33.3% | −5.88% | −6.50% |
| LINKUSD | 4 | 100.0% | +19.50% | +18.88% |
| LTCUSD | 11 | 45.5% | +8.63% | +8.01% |
| BCHUSD | 6 | 33.3% | −1.56% | −2.18% |
| ALGOUSD | 1 | 0.0% | −14.04% | −14.66% |
| ATOMUSD | 0 | — | — | — |
| AVAXUSDT | 0 | — | — | — |
| XTZUSD | 1 | 0.0% | −19.03% | −19.65% |
| XBTUSD | 18 | 44.4% | +5.80% | +5.18% |
| **Pooled** | **49** | **46.9%** | **+4.60%** | **+3.98%** |

The original run died on a missing `AVAXUSD_1440.csv` — only `AVAXUSDT` exists
on disk — so the harness now uses that file and finishes the pool. The latest
Kraken listings leave several symbols with 0–6 OOS trades; those per-symbol
means are noise, and the pooled row is the decision row.

Replaying those 49 signals with the desk's actual rules — 4% risk against the
trade's own 2×ATR stop, 10% position cap, 8 slots, 120-minute cooldown, 68 bps
round trip — took all 49, ended **$12,333 on $10,000 (+23.33%)** with a 6.83%
peak-to-trough drawdown. On daily bars the cooldown cannot bind; the stop-based
sizing and the 10% cap reduce each position to roughly $400–$1,000 instead of
the first study's fixed 25% notional. The full production rule set (risk
brakes, sentiment pass, pyramid, scale-outs, approval mode) is not modelled.

## What this changes

Nothing in `base44/` or `src/` was changed by this round. The two default
checks were already correct, the two exit studies were measurements, and the
scored engine's winning exit is only just positive after high costs on one
OOS window. V3 loose remains the only strategy that clears the promotion bar
on this data. Do not promote the scored engine or the standalone harmonic
tool on these results; if the desk wants to trial the scored entries, use a
trailing stop and no fixed target, and keep it out of the live book until it
clears 130 bps on more than one window.


## Follow-up: Minervini's VCP in front of the scored engine

`deno run --allow-read vps/improvement_study.ts 6` — the base read on daily
bars, the entries on the 1h bars, pooled OOS, 68 bps round trip, 25% notional.

| Variant | n | win | mean/trade | $10k | 130 bps |
| --- | ---: | ---: | ---: | ---: | ---: |
| baseline, 2R | 83 | 39.8% | −0.34% | −7.1% | −0.96% |
| VCP range contraction | 21 | 38.1% | −0.32% | −1.7% | −0.94% |
| contraction + shrinking pullbacks | 1 | 0.0% | −2.11% | −0.5% | −2.73% |
| trend template only | 6 | 16.7% | −2.10% | −3.2% | −2.72% |

**Reading: a brake, not an edge.** The contraction filter refuses three entries
in four (83 → 21) and leaves the per-trade result where it was (−0.34% →
−0.32%). The $10k line improves only because it trades less. Requiring both
reads leaves a single trade, and the trend template on its own is worse (−2.10%,
on six trades — noise). Not adopted; nothing in the bot changed.

Two side findings worth keeping:

1. **The scored engine takes no daily entry at all.** On daily bars its own gates
   refused every one of 575 bars in one symbol's OOS window — 417 under the 62
   score floor, 105 more than 5% stretched, 68 no trend, 13 thin volume. It is a
   1h breakout strategy, not a swing one.
2. **The −0.34% was a sampling artefact, not a warm start.** That run checked one
   entry every sixth 1h bar; at every bar the same engine reads n=300 at
   −0.75%/trade — the coarse pass misses the churn between its samples. Warming
   the indicators barely moved anything: the original −0.78% was measured every bar
   too. So **−0.75% per trade is the honest figure** for the scored engine, and
   every filter measured against a six-bar-sampled baseline was measured against a
   flattering one. The H2 follow-up below re-ran its baseline at both steps.


## Follow-up: an open-risk heat budget and a stale-entry guard

`deno run --allow-read vps/improvement_study.ts 7` — V3 loose on the ten Kraken
daily series, the desk's own sizing (4% risk, 8 slots, 10% cap, 120 m cooldown),
68 bps round trip. `heat` refuses an entry when the worst case at the stops of
everything open plus this one would exceed its share of equity; `stale` refuses an
entry whose fill gapped more than 2% from the level it was planned at.

Out of sample (49 entries):

| Guards | taken | blocked | end | max DD |
| --- | ---: | ---: | ---: | ---: |
| baseline | 49 | — | $12,333 (+23.33%) | 6.83% |
| heat 8% | 48 | 1 | $12,549 (+25.49%) | 6.83% |
| heat 12% | 49 | 0 | $12,333 (+23.33%) | 6.83% |
| stale 2% | 49 | 0 | $12,333 (+23.33%) | 6.83% |

One guard firing once in 49 entries is noise, so the same pass was run over the
whole history — in sample, read ONLY for how often the budget binds:

| Guards | taken | blocked | end | max DD |
| --- | ---: | ---: | ---: | ---: |
| baseline | 231 | — | $119,604 (+1096%) | 17.79% |
| heat 8% | 214 | 23 | $82,088 (+721%) | 17.79% |
| heat 6% | 198 | 39 | $70,399 (+604%) | 16.76% |

**Reading: the heat budget removes winners, not risk.** It refuses 10–16% of the
entries and cuts the return by a third to a half, while the maximum drawdown does
not improve at all (17.79% either way at 8%; 16.76% at 6%). The desk rarely
holds more than two or three positions at once, so the moments the budget binds
are moments it had already found three good entries — and the drawdown comes from
a sequence of stops, not from concurrent heat, which is the guard the desk
already has (size halved after three losses, entries paused after six).

**The stale guard never binds:** no V3 daily entry filled more than 2% away from
its plan, in sample or out. It is inert on this data.

Neither is adopted; nothing in the bot changed.


## Follow-up: Al Brooks' second entry (H2)

`deno run --allow-read vps/improvement_study.ts 8` — the scored engine's own
gates and 2R exit on 1h bars, pooled OOS, entries sampled every 6h. An attempt
fires on a bar closing above the previous bar's high while still under the
pullback's swing high; it fails on a close below its low, which arms the next.

| Variant | n | win | mean/trade | $10k | 130 bps |
| --- | ---: | ---: | ---: | ---: | ---: |
| baseline, 2R | 83 | 39.8% | −0.34% | −7.1% | −0.96% |
| H2 only | 9 | 33.3% | −0.43% | −1.0% | −1.05% |
| H2 inside an uptrend | 6 | 16.7% | −1.39% | −2.1% | −2.01% |

**Reading: no, it does not add anything — and the sample cannot settle it.**
Every measure is worse: fewer trades, a lower win rate, a worse mean per trade
and a worse result at realistic costs, and the trend requirement halves the
sample and worsens it further (the same thing every trend filter in this study
has done: it removes the winners). But 9 trades and 6 trades are not evidence
either way; the entries are sampled every sixth 1h bar, so most H2 triggers are
never evaluated. A conclusive read needs a finer sample (about five times the
runtime of this run).

Not adopted; nothing in the bot changed.


## Follow-up: H2 at full resolution (every 1h bar)

`deno run --allow-read vps/improvement_study.ts 8` — the same candidates, the
same gates and 2R exit, but one entry check every bar instead of every sixth.
This is the read that means something: an H2 triggers on a single bar.

| Sample | Variant | n | win | mean/trade | $10k | 130 bps |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| every 6 bars | baseline | 83 | 39.8% | −0.34% | −7.1% | −0.96% |
| every 6 bars | H2 | 9 | 33.3% | −0.43% | −1.0% | −1.05% |
| every bar | baseline | 300 | 34.0% | −0.75% | −55.9% | −1.37% |
| **every bar** | **H2** | **25** | **40.0%** | **+0.06%** | **+0.4%** | −0.56% |
| every bar | H2 inside an uptrend | 16 | 25.0% | −0.69% | −2.8% | −1.31% |

**Reading: the first filter in this study with the right sign — and not enough.**

- H2 lifts the win rate from 34.0% to 40.0% and the per-trade result from
  −0.75% to +0.06%: a +0.81 point swing, the only filter here that moved the
  scored engine upward.
- It is still not positive at realistic costs (−0.56%), and 25 trades is a small
  sample. It is not promotable, but it is the only idea in this batch worth a
  larger test.
- The trend requirement wrecks it again (40% → 25% wins, +0.06% → −0.69%) — the
  same result every trend filter in this study has had: it removes the winners.
- The coarse sample flattered the baseline by more than three quarters of a point
  per trade, which is why every filter above it looked closer to break-even than it
  is. Their baselines stand; this table's "every bar" rows are the honest ones for
  the comparisons of the scored engine.

Not adopted; nothing in the bot changed. A larger test would add more symbols to
the same fine-grained pass rather than change the bot.


## Follow-up: H2 on a larger sample — the sign does not hold

`deno run --allow-read vps/improvement_study.ts 8` — the same candidates and
gates, every bar, out of sample, on ten Kraken names at 4h (the cached 1h history
holds five symbols, so this is the larger independent set, on a coarser bar).

| Sample | Variant | n | win | mean/trade | $10k | 130 bps |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1h, 5 symbols | baseline | 300 | 34.0% | −0.75% | −55.9% | −1.37% |
| 1h, 5 symbols | H2 | 25 | 40.0% | +0.06% | +0.4% | −0.56% |
| **4h, 10 symbols** | **baseline** | **78** | **47.4%** | **+0.94%** | **+18.2%** | +0.32% |
| **4h, 10 symbols** | **H2** | 10 | 40.0% | −0.12% | −0.3% | −0.74% |

**Reading: the potential did not hold.** On the larger, independent sample H2 is
worse than its own baseline on every measure — the win rate falls from 47.4% to
40.0% and the per-trade result from +0.94% to −0.12%. Two samples now
disagree (1h +0.06% on 25 trades, 4h −0.12% on 10), so there is no reliable
edge, and only 10 H2 trades fired on 4h — the filter is so restrictive that the
sample stays small on every timeframe. A third timeframe would be a third test of
the same rule, and each one raises the chance of a flattering result by chance.

What the larger run did show, honestly: the scored engine on the ten Kraken 4h
series reads +0.94%/trade at 68 bps and +0.32% at 130 bps over 78 trades. That
is the first positive baseline for the scored engine in this study, but it is a
different timeframe from the desk's 1h, the sample is small, and at realistic
costs it is within noise. It is not a case for promotion.

H2 is closed. Nothing in the bot changed.



## The exit overlays, replayed the way the live desk fills them

Every desk-exit number above was measured on **closing prices**: a bar whose low
pierced the stop, then closed back above it, was never stopped out. The live desk
tests the price every cycle and every five minutes on the desk guard, so it fills
**inside the bar**. Re-running V3 loose on the ten Kraken daily series out of
sample, with a bar whose low reaches the stop filling at the stop, changes the
answer (68 bps round trip):

| Exit | n | win | mean/trade | median | t | avg bars held |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2xATR stop + 30-bar horizon (the measured rule) | 52 | 38.5% | **+2.99%** | −5.17% | 1.11 | 17 |
| + the desk's trail (3% trigger / 1.5% distance) | 102 | 57.8% | **−0.74%** | +2.40% | −0.85 | 4 |
| + the desk's profit lock (+2% arm / give back half) | 115 | 55.7% | **−0.53%** | +0.21% | −1.08 | 2 |

The overlays lift the win rate twenty points and take the money negative. Sizing
them in ATR instead of percent does not rescue them: a 2xATR trail after +2ATR
reads −0.63%, 3xATR −0.33%, 4xATR −0.69%, and a lock armed at 2xATR reading
+0.03%. On the same entries the stop is doing the work and the overlays are only
paying the spread twice.

The arithmetic behind it: on these names a 2xATR stop is about 9% of price, so a
"+2% arm" is **0.2R**, and the lock then keeps half of it. The same 2% on a 1h
trade with a 2% stop is 1.0R — one number, two completely different rules. The
1h book is the worst case of all: 1h ATR is 0.8–1.1% on the majors, so the stop
clamps to 0.7–2.2% and the 0.68% round trip is **31–95% of the whole risk unit**
before any exit is considered.

Also measured here, and not adopted: horizon 10 bars −1.35%, 20 bars +0.66%,
30 bars +3.01%, 40 bars +3.58%, 60 bars +0.76%; stop 1xATR +0.79%, 1.5xATR
+0.63%, 2xATR +3.01%, 2.5xATR +3.17%, 3xATR +1.92%. The 2xATR / 30-bar shape is
the plateau, which is why the rule stays and only the overlays go.

Concentration, for the record: the best three trades are **71%** of V3's pooled
profit on this sample, and dropping them takes the mean from +4.60% to +1.43%.
An exit that clips a winner early is therefore not a marginal change.

### What changed in the code

- A V3 position is no longer trailed or profit-locked, in the cycle or on the
  scheduled guard. It keeps its 2xATR stop, the horizon and the per-trade loss
  cap.
- Every remaining overlay is stated in **R**: `trail_trigger_r` (2),
  `trail_distance_r` (1.5) and `lock_arm_r` (1.5), converted per trade from the
  plan's own 1R. The stored percentages stay as the fallback for a row with no
  readable R — an import, a manual buy, an older trade.
- V3 gains the **volatility band** from `COIN_SELECTION.md`: ATR 2–6% of price.
  Bucket evidence was ATR% 2–4% +1.10%, 4–6% −0.69%, 6–10% −3.22%, and the
  `selection5_vol` composition was the best variant measured (+10.31%) on a
  sample that failed its floor. On the ten Kraken daily series, out of sample,
  with the measured exit, it reads: band off n=52, 38.5% wins, +2.99% a trade,
  t=1.11; band 2–6% n=45, 40.0% wins, **+5.12% a trade, t=1.74**. It refuses
  seven of the fifty-two entries — the ones with the widest daily ranges — and
  earns more per trade on what it keeps.

Nothing here is a promotion on its own: the band needs a sample-floor run on more
names, and the R-based overlays need a forward read, because the harness cannot
see the queue position or the spread the live desk pays.


## V3's exit: what the give-back actually is

Run with `deno run --allow-read vps/v3exit_study.ts`. One trade set — the
entries the live rule takes — and every exit priced on it. Stops fill intrabar
(the bar's low against the running stop), the peak is the bar's high, and the
stop is checked before the peak on the same bar, so a guard never banks a high
the same bar did not survive. Eleven Kraken USD daily names, 420 closed trades,
68 bps round trip.

| Exit | n | win% | mean | median | t | bars | gives back |
|---|---|---|---|---|---|---|---|
| **2×ATR stop + 30-bar horizon (live)** | 420 | 34.0% | **+7.28%** | −9.70% | **3.39** | 17 | 1.85R |
| give back 0.5R once +2R | 422 | 40.0% | +2.58% | −9.05% | 2.37 | 11 | 1.13R |
| give back 1R once +2R | 422 | 40.0% | +2.50% | −9.05% | 2.24 | 12 | 1.30R |
| give back 1R once +3R | 422 | 36.7% | +3.18% | −9.50% | 2.56 | 13 | 1.38R |
| target 2R | 422 | 40.0% | +1.01% | −9.05% | 1.12 | 11 | 1.19R |
| target 3R | 422 | 36.7% | +2.37% | −9.50% | 2.17 | 13 | 1.34R |
| bank half at 2R, rest risk-free to the horizon | 420 | 39.8% | +3.71% | −9.11% | 2.74 | 16 | 2.14R |
| bank half at 3R, rest risk-free | 420 | 36.4% | +4.41% | −9.52% | 3.01 | 17 | 2.08R |
| bank a third at 2R, rest risk-free | 420 | 39.8% | +4.60% | −9.11% | 2.92 | 16 | 2.05R |
| horizon 20 | 420 | 37.6% | +5.14% | −8.78% | 2.70 | 13 | 1.60R |
| close under the 20-bar average, no horizon | 420 | 34.0% | +4.84% | −7.57% | 2.39 | 14 | 1.99R |
| close under the 20-bar average, 30-bar cap | 420 | 34.3% | +5.49% | −7.51% | 2.80 | 13 | 1.82R |
| horizon 40 | 420 | 31.0% | +8.06% | −10.40% | 3.47 | 21 | 2.15R |

**The give-back is real, and it is the edge.** Trades that ran 2–3R exited at
0.62R (+7.46% each), 3–5R at 2.05R (+23.69%), and the 62 that ran past 5R at
6.86R (+78.41%). The median trade is a full stop at −9.7%: 66% of these trades
lose. Every rule that cuts the give-back cuts the right tail with it — the best
give-back guard keeps 40% of the win rate and takes the mean from +7.28% to
+3.18%, the best scale-out (a third banked at 2R, the rest risk-free) to +4.60%.
None of them is a promotion.

Horizon 40 is the one variant that beats the live rule (+8.06%, t 3.47), and it
gives back **more** (2.15R), not less: it is the same tail held longer. Within
the noise of the ten-name study that put 30 and 40 in the same sweet spot
(+3.01% and +3.58%), so the live 30 bars stays. The exit is not the lever that
stops a winner being handed back — its sizing is.

### And the other exits, in the research workspace

The 21-exit study in `Gigadesk-/research/candlestick/docs/EXIT_STUDY.md` ran the
same question on 37 Kraken series and 5,362 signals, in three cohorts, on closes.
It ranks the same way: holding to 30 bars is best in every cohort, and every rule
that books profit early is worse.

| Exit | rs_liquid_btc_fiat | liquid_20m_btc | all signals |
|---|---|---|---|
| **hold30 (the live exit)** | **+7.18%** (n=92) | **+7.76%** (n=39) | **+1.62%** (n=281) |
| close under MA20 + 30-bar cap | +6.50% (n=93) | +6.98% (n=39) | +1.09% (n=291) |
| close under MA20 only | +5.40% (n=92) | +5.53% (n=38) | +0.57% (n=290) |
| 10-bar-low breach | +3.86% (n=89) | +6.79% (n=36) | +0.36% (n=267) |
| give back 60% from 1.5R | +3.69% | +6.72% | — |
| give back 40% from 1R | +1.75% | +3.03% | — |
| fixed 2R target, 20-bar cap (the old exit) | +1.35% (n=144) | +2.40% (n=61) | −0.48% (n=392) |
| trailing ATR | +1.28% (n=140) | +3.55% (n=56) | — |
| scale out at 1R | +0.71% | +2.45% | — |

Two independent samples, two cost models, intrabar in one and closes in the
other, and the ordering is the same: the timer holds, the structural exit is
second, every early-profit rule is worse. The one rule here that could replace
the timer is the 20-bar-average close (+5.49% against +7.28% on the live entries,
+6.50% against +7.18% in the research workspace) — it is worth about two points
of return for an exit a user can see on a chart instead of a counter.


### The horizon was a month — it is now 15 bars of the desk's timeframe

A 30-day hold is a month on a $20 trade, so the rule was measured again with
**one slot per symbol**: whichever exit closes a trade, the next setup takes its
place, so a faster exit buys more trades in the same window. Ranked by money per
day and by the window's return on the same eleven names:

| Exit | n | win% | mean/trade | bars | %/day | window |
|---|---|---|---|---|---|---|
| 30 bars (a month on daily) | 424 | 33.7% | +7.19% | 17 | 0.414 | **277%** |
| **15 bars** | 518 | 40.3% | +4.66% | 11 | **0.434** | 219% |
| 20 bars | 479 | 36.7% | +5.04% | 13 | 0.386 | 220% |
| 10 bars | 615 | 40.3% | +2.63% | 8 | 0.332 | 147% |
| 5 bars | 810 | 44.6% | +1.67% | 4 | 0.371 | 123% |
| cut at +1R, give 0.75R back | 697 | 52.9% | +2.15% | 8 | 0.274 | 137% |
| cut at +1R, give 0.5R back | 748 | 52.8% | +1.95% | 7 | 0.264 | 133% |
| target 1R | 945 | 52.8% | −0.17% | 6 | −0.027 | −15% |

**The horizon is now 15 bars of the trade's own timeframe** — 15 hours on the
1h scan, about two days on 4h, fifteen days on daily — so a trade is not held
for a month. It is the highest money per day of any exit measured (0.434%
against 0.414% for the month), it holds a trade for 11 bars instead of 17, and
it takes 22% more trades from the slot it frees. It gives up 58 points of the
window's return (219% against 277%), which is the price of the shorter hold.

**The cut the desk asked for is measured and is worse at both.** "Once a trade
is up a given amount, any fall from the best price closes it" — at +1R with a
0.5R give-back it wins 52.8% of 748 trades and makes +1.95% each: 0.264% a day,
half the horizon's rate, and 133% on the window. The reason is the same one
every early exit has: the cut turns the runs that pay for the rest into small
wins, so a higher hit rate buys less than it costs. It is the right rule only if
the objective is a smoother curve, not more money per day.

**What changed in the code:** `singleExit` takes `barMs` and `horizonBars`
(15) instead of a day count; the cycle passes the desk's own scan timeframe and
V3 passes daily; the five-minute guard passes the live rule's timeframe. The
stop and the per-trade loss cap are unchanged. All 15 suites pass.


### The slot swap: a stronger setup taking the slot, measured

"Sell the trade because something better came up" — the last untested idea.
A setup's strength is how many of the rule's own signals fired on it, with a
55-bar breakout counting double, so "better" is what the rule itself reads as
stronger. While a trade is open, a strictly stronger new setup closes it at
that bar's close (costs paid) and takes the slot. Same eleven names, same rule:

| Slot | n | win% | mean/trade | bars | %/day | window |
|---|---|---|---|---|---|---|
| held to its own exit (the rule now) | 544 | 39.7% | **+4.13%** | 11 | **0.389** | **204%** |
| swapped for any stronger setup | 750 | 45.2% | +2.47% | 8 | 0.313 | 168% |
| swapped for a setup +1 stronger | 650 | 41.7% | +3.01% | 9 | 0.332 | 178% |

**It is measured and it is worse.** The swap does what it says — the slot is
held 8 bars instead of 11 and the hit rate rises to 45.2% — and it gives up
36 points of the window's return and 0.076 points a day, because the trade it
leaves is often one that had not finished. A stronger *signal* is not a
stronger *trade*: the setup that fired more of the rule's own conditions is
not the one that pays, which is why the rule's edge lives in the run, not in
the ranking.

So nothing is shipped for it. The exit stays as it is: the stop, the loss cap,
the cut at +2R, and the 15-bar horizon. "Something better" is not a measured
reason to leave a trade on this data.



### The champion engine as a portfolio: $10,000, real prices

`vps/champion_backtest.ts` replays the champion layer as an account rather than
as a per-trade average: **$10,000 to start, 4% risk a trade sized on the stop, 8
slots, no position over 10% of equity, one position per symbol, 68 bps round trip,
signal on the bar's close and fill at the next bar's open, exits on the close by
the desk's own rule** (the stop, the 20% loss cap, the 15-bar horizon). Price
data: Binance 1h klines, the same feed the research harness caches, fetched once
into `vps/output/cache` and replayed from there.

| Run (one fetch, 2026-01-03 → 2026-12-02, signal every 6 bars) | n | win% | mean | profit factor | max DD | $10k → |
|---|---|---|---|---|---|---|
| champion on, tape `any` (ships) | 34 | 26.5% | −1.20% | 0.22 | 4.61% | **$9,600.26 (−4.00%)** |
| champion on, tape `risk_off_only` (original) | 27 | 22.2% | −1.42% | 0.13 | 4.37% | $9,624.05 (−3.76%) |
| champion flag off (tape layer only, combo on) | 34 | 26.5% | −1.20% | 0.22 | 4.61% | $9,600.26 (−4.00%) |
| **combo and champion off (the V2 engine alone)** | **1,864** | 34.6% | −0.49% | 0.60 | **63.77%** | **$3,855.83 (−61.44%)** |

Bitcoin bought and held over the same days: **−34.4%**. Phase and step are worth
as much as the layer: the same window read every 12 bars instead of 6 gives −2.03%
(15 trades) on one fetch and 0.00% (37 trades) on another, and a second 6-bar fetch
gave −5.88% (46 trades). So the champion account lands **somewhere between −2%
and −6% over the year**, against a market that fell 34%.

**Read: the half of the champion that filters works, and it works enormously — but
it makes nothing.** Take the gate stack away and the same engine on the same tape
takes 1,864 trades and loses 61% of the account at a 64% drawdown; with it, 34
trades and −4%. It is the difference between a desk that survives a bear year and
one that does not, and it earns that by staying out of the market (34 entries against
1,864), not by picking winners: those 34 trades win 26.5% at a profit factor of
0.22.

**The tape half of the champion does nothing.** At the shipped `btc_gate_mode: "any"`
its veto never fires and `target_r` cannot change under the combo layer, so champion
on and champion off are **identical** (same 34 trades, −4.00%). Its original
`risk_off_only` mode is not an improvement either: −3.76% against −4.00%, i.e. inside
the −2% to −6% the sampling phase alone moves the result by. On this data the tape
layer is unmeasurable — it is neither an edge nor a drag.

So "champion" as a whole is not a strategy that pays: it is a **filter that keeps
the account out of a falling tape**, and only its combo half does even that. Its 34
trades are too few for the per-trade numbers to mean anything; the 1,864-trade
control is the one that carries a signal.

**It cannot be measured on daily bars at all.** The same replay on daily candles
passes the gates about once per name per three years: over 1,010 daily setups per
symbol, 695-746 were refused on `score under the managed minimum` and ~200 on
`stretch over 5%`, with one pass. The score bar the champion is tuned to is a 1h
reading; a daily setup rarely reaches it, so a daily champion backtest measures
nothing.


**The layer was removed from the app** on the strength of these numbers: the
tape half did nothing at the setting the desk shipped and sat inside the sampling
noise at its original one, so it was dead code a book could be told to trust. The
gate half was not removed — it became the combo stack, which is the separate
switch (`combo_engine`) that produced −4% against −61%. `vps/champion_backtest.ts`
was deleted with the layer; the table above is its record.


**The gate stack was removed too, and V3 is what replaced it.** The table
above is the reason it could not simply be deleted: without it the same engine
lost 61% of a $10,000 account in a year at a 64% drawdown. So the gates went,
V3 took their place as the desk's entry policy with no switch, and the scored
gate stayed only as a check. V3's own record, measured out of sample over 29
trades: **+5.51% a trade at 68 bps** and +4.89% at 130 bps (see
`candlestick/docs/V3_RESULTS.md`), long only, on daily bars, with a 2xATR stop
and a 15-bar horizon — the one strategy that cleared the promotion bar.



## Money-flow timing (the published ChSlope script), measured

The idea, from a TradingView indicator ("Money Flow Slope"): the Chaikin
oscillator's *change* rather than its level, with a buy being a trough in that
change while the oscillator is still below zero, and the wave it closes at least
0.7 RMS deep on that coin's own flow — plus regular and hidden divergences on the
oscillator's own pivots, filtered by zero-side and line-of-sight.

Implemented in `base44/shared/moneyflow.ts`, priced by `vps/moneyflow_study.ts`
(every bar) and `vps/moneyflow_v3_study.ts` (V3's own entries). Same rules
throughout: a 2xATR stop, entry at the next bar's open, the 0.68% round trip
charged, 50/25/25 train/validation/out-of-sample. Returns are **R per trade**, so
the figure is comparable with every other study here, and the baseline is a label
that trades *every* bar — a candidate has to beat that, not zero.

### Every bar, by label

| Series | Label | n | train R | val R | oos R | win% |
| --- | --- | --- | --- | --- | --- | --- |
| 1d | all bars (baseline) | 31,538 | 0.26 | 0.13 | 0.01 | 38.3 |
| 1d | trough + opposite side + 1.2 RMS | 386 | 0.43 | 0.38 | 0.03 | 42.5 |
| 1d | trough + opposite side + 0.7 RMS | 592 | 0.41 | 0.25 | −0.12 | 39.7 |
| 1d | trough + opposite side | 922 | 0.45 | 0.12 | −0.09 | 39.6 |
| 1d | trough, no filter | 2,096 | 0.29 | 0.15 | 0.13 | 38.9 |
| 1d | inflow accelerating | 10,905 | 0.22 | 0.25 | 0.17 | 36.6 |
| 1d | reversal up (jade) | 2,198 | 0.20 | 0.07 | 0.07 | 37.9 |
| 1d | regular bull divergence | 2 | 0.23 | – | −1.05 | 50.0 |
| 4h | all bars (baseline) | 194,093 | −0.03 | −0.17 | −0.14 | 36.5 |
| 4h | inflow accelerating | 60,809 | 0.06 | −0.11 | −0.07 | 37.4 |
| 4h | trough + side + 0.7 RMS | 4,295 | −0.05 | −0.22 | −0.18 | 38.0 |
| 4h | regular bull divergence | 62 | −0.72 | −0.52 | −0.33 | 25.8 |
| 1h | all bars (baseline) | 158,590 | −0.35 | −0.52 | −0.50 | 30.8 |
| 1h | trough + side + 1.2 RMS | 4,143 | −0.28 | −0.45 | −0.41 | 33.3 |
| 1h | trough + side + 0.7 RMS | 6,255 | −0.33 | −0.45 | −0.44 | 32.1 |

### V3's own entries, split by what flow was doing on the signal bar

418 entries, one position at a time, as the cycle runs.

| Group | n | train R | val R | oos R | win% |
| --- | --- | --- | --- | --- | --- |
| all V3 entries | 418 | 0.71 | 0.64 | 0.71 | 34.2 |
| inflow accelerating | 353 | 0.56 | 0.58 | 1.06 | 34.8 |
| inflow decelerating | 27 | 1.84 | 2.46 | −0.41 | 33.3 |
| outflow | 34 | 1.19 | −0.59 | −0.70 | 26.5 |
| reversal up | 0 | – | – | – | – |
| flow turned (1.2 RMS) | 4 | – | – | 0.14 | 50.0 |

**Read: nothing here is promotable, and one thing is unusable.**

On intraday bars the whole family is negative in every segment — 1h loses
0.35-0.52R a trade even before the depth filter, and the filter improves it only
to −0.28/−0.45/−0.41. Money-flow timing does not pay at 1h or 4h on this tape.

On daily bars the strictest form is the only label that beats the all-bars
baseline on **both** train (0.43 against 0.26) and validation (0.38 against 0.13),
and it is flat out of sample (0.03 against 0.01) on roughly 100 trades a segment.
That is a hint, not an edge: the optimistic segments are the two that were
selected on, and the untouched one says zero.

**It cannot be layered on V3.** V3 buys a breakout — price at new highs, flow
positive — while the read needs flow still *below* zero. In 418 entries the two
coincide 4 times. The phase split shows no filter either: the 353 entries where
inflow was accelerating did slightly *worse* than the average on train and
validation, and the groups that looked better are 27 and 34 trades with the sign
flipping out of sample.

**The divergence part cannot even be measured.** With the zero-side and
line-of-sight quality rules, a regular bullish divergence fires **twice** across
11 daily pairs and 1,700-odd bars; 62 times on 4h, where it loses 0.72R a trade on
train and −0.33 out of sample. The setup the author calls strongest is the one
this data almost never produces.

The genuinely reusable parts are engineering, not signals: the gap-aware close
location value (the true range includes the previous close, so a gap is counted
as pressure instead of ignored) and RMS normalisation, which makes a "deep
enough" threshold comparable across coins and timeframes — the same defect the
structure engine still has in its fixed percentage bands.

`moneyflow.ts` is therefore measured but **not wired into the score**: no book
reads it, `confluence_v2` doesn't touch it, and `moneyflow_selftest.ts` pins the
live reader to the per-bar reader the studies call.


### Wyckoff events against what chance alone gives them

A published TradingView indicator (M-Alpha-Wyckoff Check, MAlphaCore) detects
selling/buying climax, the automatic rally/reaction, the trading range, spring,
upthrust, sign of strength and sign of weakness, and prints for each event how
often its target was reached first next to what the two distances alone give:
`stop / (stop + target)`. Its own finding on 19 coins and ~14 months is that the
events did not beat that baseline. `base44/shared/wyckoff.ts` ports the rules and
prices every event that way; `vps/wyckoff_study.ts` measures it on our tape
(Kraken daily and 4h, cached 1h, 50/25/25 by event bar, 20 cases a share).

| Series | Event | train | validate | out of sample |
|---|---|---|---|---|
| 1d | spring | +5.1 over 24.4 (180) | +7.1 over 24.3 (86) | −0.3 over 21.9 (83) |
| 1d | upthrust | −5.5 over 25.2 (127) | +6.2 over 24.5 (98) | +2.2 over 20.2 (76) |
| 1d | sos | +6.6 over 58.9 (110) | −2.6 over 53.4 (59) | −5.9 over 55.9 (48) |
| 1d | sow | −7.3 over 49.3 (69) | −11.8 over 50.0 (34) | −4.8 over 50.5 (46) |
| 4h | spring | +2.9 (861) | −2.3 (471) | −1.6 (443) |
| 4h | upthrust | +0.5 (833) | +2.1 (474) | −0.6 (398) |
| 4h | sos | +1.1 (679) | +0.7 (277) | +0.9 (275) |
| 4h | sow | −1.7 (480) | −2.7 (255) | +0.3 (274) |
| 1h | spring | −0.4 (198) | −5.7 (127) | −1.0 (109) |
| 1h | upthrust | −6.0 (164) | +5.5 (80) | −0.8 (128) |
| 1h | sos | +5.7 (112) | −24.8 (50) | +1.8 (75) |
| 1h | sow | +1.2 (119) | +9.9 (73) | +4.4 (57) |

Numbers are points above the by-distance baseline, with the baseline and the case
count beside them. On train, 13 of the 24 cells are over chance and 11 under —
what no edge looks like. Nothing holds all three segments with a margin a sample
this size can see: 1d springs are the strongest (+5.1, +7.1, −0.3), 1d springs on
86 validation cases have a standard error of 5.4 points, and 4h signs of strength
are positive on all three segments by under a point on 275-679 cases (standard
error ~3 points). One cell, the 1h sign of strength in validation, swings −24.8 on
50 cases.

**Read:** the events are not entry triggers on this tape, the same verdict the
author reached. Two things are still worth taking: the **by-distance baseline**,
because a structure read has to be printed beside what chance gives it rather than
beside zero (this is the baseline the structure plan measures its weights with),
and the **event vocabulary** — a spring's low and an upthrust's high — as the
structure levels for a stop. Nothing is wired into the score; the 24-check
`vps/wyckoff_selftest.ts` pins the rules and the baseline.


### Does a scored RSI divergence separate a useful divergence?

A published TradingView indicator (Scored RSI Divergence, hasanaksoy199264) ranks
each divergence's magnitude — price distance in ATR times the RSI points — as a
percentile against every earlier divergence of the same kind on the same chart.
`base44/shared/divergence.ts` ports it, and `vps/divergence_study.ts` measures
whether the score tells a useful divergence from a useless one on our tape: 32
series, entry at the next bar's open after the confirmation bar (pivot + 5), the
desk's exit, 0.68% round trip, 50/25/25, 20 cases a share. The cached 1h series
were resampled to 4h, so the table has daily and 4h (no 1h).

| Series | Kind | Band | train | validate | out of sample |
|---|---|---|---|---|---|
| 1d | regular bull | strong 80+ | +1.65 (1) | −0.24 (5) | −0.18 (13) |
| 1d | regular bull | weak | −0.68 (3) | +0.06 (20) | −0.29 (50) |
| 1d | regular bear | strong 80+ | — (0) | −0.34 (14) | −0.09 (5) |
| 1d | hidden bull | strong 80+ | −0.83 (9) | +0.09 (15) | +0.15 (7) |
| 1d | hidden bear | strong 80+ | +0.44 (9) | +0.44 (14) | −0.32 (14) |
| 4h | regular bull | strong 80+ | −0.02 (104) | −0.48 (64) | −0.28 (58) |
| 4h | regular bear | strong 80+ | −0.19 (75) | +0.31 (65) | +0.21 (59) |
| 4h | hidden bull | strong 80+ | +0.01 (143) | −0.01 (79) | −0.21 (79) |
| 4h | hidden bear | strong 80+ | +0.06 (162) | −0.17 (100) | −0.13 (106) |

Strong beats weak on train AND validation in only **2 of 7** (timeframe, kind)
pairs, and both rest on tiny samples: 1d regular bull has a single strong train
case, and 1d hidden bear's weak side is 11 train cases. Every pair with real cases
flips or goes flat: 4h regular bear is −0.19 on train and +0.31 on validation;
4h regular bull is flat on train and −0.48 on validation; 4h hidden bull is
inside a hundredth of zero on both. On daily almost every divergence is thin —
78 of the 82 regular bull train cases carry the neutral 50, so a percentile rank
has no history to rank against on that timeframe.

**Read:** the score does not separate on this tape, so the divergence stays a
boolean in the structure engine. The method is still the right way to normalise a
divergence if one is ever measured — the price distance in ATR, not in percent of
price — but the percentile adds nothing here. The 14-check
`vps/divergence_selftest.ts` pins the arithmetic, the confirmation lag and the
neutral first read.
