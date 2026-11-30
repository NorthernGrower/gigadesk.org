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
