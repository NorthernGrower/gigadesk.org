# Upgrade ledger — what is live, what is on the bench, what is rejected

Every borrowed idea, its verdict and the evidence in one place, so nothing gets
re-litigated and nothing reaches a desk before it is measured. Evidence lives in
`BACKTEST_RESULTS.md`, one study per row unless named.

**Read `SIGNIFICANCE_RESULTS.md` first.** Every row below was chosen by the old rule
— positive on train AND validation — and that rule was never priced against what
chance hands back at this search width. The significance pass does that, on the full
2018–2026 tape: the daily board holds up, the 4h and 1h boards are measurable on
direction and cannot pay their own cost, and `SIGNIFICANCE_HOLDOUT.md` shows almost
every candidate losing most of its margin on the untouched quarter. A row marked
"measured" here means measured against the old rule, not proved. Re-run on a widened
tape of 50 coins (`SIGNIFICANCE_WIDE_RESULTS.md`), the verdict is the same: the
daily engine pays +0.93% a trade and the 4h and 1h boards lose after cost at every
hold. Eight votes lifted off TradingView's technical-analysis scripts
(`TV_RESULTS.md`) are in the pool and priced: SMI passes the hit-rate ruler on
both boards and loses on the return, and only `eqh_eql_break` pays (+0.30% a trade
on 4h; 1h still 0). Pages 2–5 of that board (`TV_RESULTS_2.md`–`TV_RESULTS_5.md`)
added 19 more votes on the same harness; two payers cleared the return ruler on
4h for a while and `eqh_eql_break` is the one still positive after the tape was
topped up to 2026-12-20, and the hit-rate keepers — SMI, `vwap_band_revert_20`
(1h), `vw_median_osc_50`, `liq_sweep_reject`, `vsa_climax` — are direction edges
only, all sub-cost on the bare hold. Page 6 (`TV_RESULTS_6.md`) kept one more,
`stoch_zscore_50` on 1h, and rejected the other three. Page 7 (`TV_RESULTS_7.md`)
kept two that hold on both boards — `rmi_14_4` (the best read in the pool: 55.2%
hit against 50.1% on 1h, and the closest anything has come to clearing the round
trip at −0.49% a trade) and `hilbert_resonance` — and both went into the tables,
which were rebuilt from that run. Pages 8–13 (`TV_RESULTS_8.md`) finished the
board: of eight more mechanisms, `vw_rsi_14` is the best and most balanced read it
has produced (3/3 horizons on both boards, 52.8% hit on 1h), `fisher_rsi_14` and
`variance_ratio_20` joined thinly, and both tables were rebuilt from that run. All
thirteen pages are now priced. The technical-analysis board then ran out, so
batch 9 (`TV_RESULTS_9.md`) read the categories beside it — mean reversion, trend
analysis, support/resistance, oscillators, moving averages, volume, volatility,
cycles — and kept three more: `half_life_bands` and `mad_bands_20` (the strongest
pair since `rmi_14_4`, 3/3 horizons on both boards and positive out of sample) and
`seven_bar_low` (kept, though negative on the untouched quarter). Both tables
were rebuilt from that run too. Batch 10 (`TV_RESULTS_10.md`) read mean
reversion page 2 and kept two more — `turtle_soup_20` (a push through a 20-bar
extreme that closes back inside the range) and `rsi_hook_14` (RSI turning back
out of its extremes), both on both boards and positive on the untouched quarter —
and rejected `kaufman_er_20`. Both tables were rebuilt from that run too. Batch
11 (`TV_RESULTS_11.md`) read mean reversion page 3 and kept three:
`stopping_volume_retrace` on both (the strongest read in the pool: 4.23 / 4.26 /
6.06 on 4h at 53.3% hit), `streak_extension` on both (thin) and `ha_deviation`
on 1h only; both tables were rebuilt from that run too. Batch 12
(`TV_RESULTS_12.md`) read mean reversion page 4 and kept three: `p_reversion`
and `rsi_bb_revert` on both and `reversal_band_reject` on 1h only; both tables
were rebuilt from that run too. The
1h and 4h tables of
the direction engine were rebuilt from that wide-tape board (`shared/direction.ts`),
and the scanner now reads them on those two timeframes (Live today).

**Every cross-sectional number below is superseded (2026-12-24).** The screen
compared coins by bar position, and the tapes start in different years, so each
"moment" mixed bars from different years. `vps/SECTION_ALIGNMENT.md` records the
fix (timestamp alignment, union timeline, a twenty-coin floor) and the corrected
runs: the composed read of the rebuilt tables is +50.0 / +10.9 bps on 4h and
+14.5 / +8.1 on 1h (gross); `polarity_hold` passes both boards; `triangle_break`'s
+221.5 bps is an artefact (negative out of sample in the pooled event test); the
market-timing study, the table-size study and the conditional-score model all lose
their positive holdouts; and the scanner's own ranking now reads **IC −0.048
holdout on 4h with the top five losing 1.28% a trade against 0.84% for the
universe** — the board is sorted backwards out of sample. The tables were rebuilt
on the corrected ruler — drop only what is measured and negative, keep members
that fire too rarely to price.

**The 1h and 4h reads did not rank, and now barely do.** Measured three ways on the
wide tape and all agreeing: the scanner's score had a cross-sectional IC of ~0
against forward return (`SCANNER_RANKING_RESULTS.md`); the composed read's
long-short spread was *negative* (−42 bps fitted, −31 holdout) because it was
weighted on time-series hit rate (`CROSS_SECTIONAL_RESULTS.md`); and rebuilding the
tables on the cross-sectional ruler instead — 34 votes on 4h, 38 on 1h at the time,
every one positive on both halves — fixed the fitted ordering (IC 0.011 → 0.033,
spread −42 → correctly ordered) but left the holdout IC at ~0
(`CROSS_SECTIONAL_REBUILD.md`). Table size was not the cause either: 4, 6, 8, 12, 20
and 34 votes all landed between −0.01 and +0.03 (`TABLE_SIZE_RESULTS.md`). The
individual votes do carry spread (+50 to +130 bps); the **composition** is what
destroys it.

Re-measured after the tables grew to 48 votes on 4h and 42 on 1h
(`SCANNER_RANKING_RESULTS.md`, 2026-12-23), the 4h board has turned weakly
positive on its holdout — IC +0.008 at 6 bars, +0.004 at 12, +0.023 at 24, and a
top five that earns +1.304% a trade against the universe's +0.064% (fitted
+2.043% against +0.231%) — while the composed read itself is now +60.9 bps fitted
and +66.5 bps on the holdout. That is a weak edge, not a solution: 1h is still
mixed (holdout IC −0.015 / +0.015 / −0.015), and the numbers move with every
rebuild because every batch re-picks the membership. The desk's daily V3 gates and
the 1d table are untouched by all of this.

**A model that claimed to rank does not survive the alignment fix (2026-12-24).**
The paragraph below was written on position-indexed cross-sections. Re-run on
aligned tapes the conditional score reads fitted IC 0.053 / **holdout −0.041**
(18-bar 4h) and fitted 0.022 / holdout −0.029 (6-bar), with the top five behind
the universe on the holdout — the same fitted-artefact shape as everything else
that looked positive before the fix. The market-timing study (was IC +0.117 /
+0.068) now reads −0.100 / −0.081, and the table-size study (was +0.02 holdout IC)
now reads −0.03 to −0.05. `vps/SECTION_ALIGNMENT.md` has the before/after table.

**A model that does rank, on this tape** (superseded — see the note above). Scoring each coin by what the votes firing
on it have earned cross-sectionally — no fixed weights, no dilution by silent votes,
trailing estimate from closed moments only — is the only construction here that has
passed four checks: it beats the universe (top 5 +1.530% against +0.055% at an
18-bar hold, IC 0.047 holdout), it replicates on two disjoint coin halves (+1.327%
and +0.972%), it is stable across trailing windows of 100/300/600 (holdout IC 0.046,
0.047, 0.046), and it survives the momentum control both ways — it beats plain past
return out of sample (+1.530% against +1.292%) and, against returns with the past
move regressed out, it keeps an IC of 0.023 and +0.936% in the top five where
momentum collapses to −0.013. `CONDITIONAL_SCORE_RESULTS.md`,
`CONDITIONAL_RESIDUAL_RESULTS.md`. It is a 4h read only (1h gives 0.009), the IC is
weak, and it is **not wired** — a nudge that size does not justify moving a live
score.

## Live today

| What | Where | Note |
|---|---|---|
| V3's daily gates (55-bar breakout / Keltner thrust, BTC above its 200d, survivor candle) | `shared/v3algo.ts` | V3 decides every entry; it is the desk's trader |
| Elliott impulse rules (wave 3 beyond the start of 1, wave 2 never beyond it, wave 4 never beyond it, mirrored) | `shared/confluence.ts` | from the TradingView Elliott cheat sheet; the wave is named in the reason |
| Chart-pattern vocabulary (18 names with family and direction) | `shared/analyst.ts` | the analyst may only use these names; invented ones are dropped |
| Deployed/equity/P&L split per book, per desk | `runBot`, `LiveDesk`, `Dashboard` | each book's own cash, rows and P&L; the account total is a label, never a book's money |
| Trade ownership (`owned`, `Trade.funded_from`), one-pool split | `shared/orders.ts`, `shared/holdings.ts`, `shared/reconcile.ts` | a close sells the quantity the trade bought, split out of the wallet against every claim on that coin |
| Profit lock (arm 2%, keep 80%), one exit rule | `shared/risk.ts` | measured on our own tape |
| One position per coin across quote currencies | `shared/sources.ts`, `shared/topPicks.ts`, `runBot` | a book holds ADA/USD or ADA/USDT, never both; measured on Kraken daily bars at $11,880 and 7 points of drawdown saved (vps/PORTFOLIO_RESULTS.md) |
| Failed-breakout exit, off by default, per book | `shared/v3algo.ts` (`failedBreakoutDue`), rules panel | a V3 trade that has not reached 0.25R in 2 daily bars and lost its breakout level is closed; +$62,233 against $46,340 on the historical tape, forward read inconclusive (vps/FORWARD_RESULTS.md); on top of the live leg queue it lost $2,127 and its out-of-sample figure fell $5,770 to $3,843 (vps/RANKING_RESULTS.md), so leave it off while the queue runs |
| Leg-percentile queue priority, always on | `shared/legs.ts`, `runBot` | when two V3 setups compete for a slot, the one earlier in its own leg distribution goes first; $58,868 against $46,340 on the same 269 trades, better in train, validation and out of sample (vps/LEG_RESULTS.md) |
| Live drawdown brake on both live books | `shared/risk.ts` (`seedBaseline`), `runBot` | the same thresholds every book uses (5% halve, 10% stop, 3% daily loss, 3/6 losing streak); each live book seeds its own baseline once and measures from that moment, so a loss from before the brake existed cannot halt entries the day it is switched on |
| Measured direction read in the scanner, 1h, 4h and 1d | `shared/direction.ts` tables, `shared/strategy.ts` (`MEASURED_WEIGHT`), `vps/direction_scan.ts` | the wide tape's votes are the read's own category on 1h, 4h and 1d — the five desks scaled to 0.8, the read's own category (50 neutral, 0-100 with or against) at 0.2, so it moves a side's score by up to 20 points and can change the side the scanner picks; the tables are rebuilt on the cross-sectional ruler after every batch, and now hold 48 votes on 4h and 42 on 1h (batches 15–22, `vps/TABLE_REBUILD_BATCH16.md`, `vps/TV_RESULTS_18.md`), the daily 10 (+0.934% a trade, the one that pays). The composed read on the fresh 50-coin tape is +60.9 bps fitted / +66.5 bps holdout on 4h (`vps/CROSS_SECTIONAL_RESULTS.md`). Re-run on the scanner (`vps/SCANNER_MEASURED_RESULTS.md`): the read's own vote (|score| >= 20) hits 55.61% on 4h but 50.21% on 1h and 48.21% on 1d; folding it in at 0.2 does not transfer it — the top tenth hits 43.08% vs 43.26% (4h), 45.37% vs 46.08% (1h), 51.23% vs 52.13% (1d), the flagged sets fall as well, and only the daily still pays (+0.268% a trade read in, +0.368% desks alone). The board's own ranking, re-measured on the rebuilt tables (`vps/SCANNER_RANKING_RESULTS.md`, 2026-12-23): 4h IC +0.029 fitted / +0.008 holdout at 6 bars, +0.022 / +0.004 at 12, +0.028 / +0.023 at 24, and top five +2.043% a trade against the universe's +0.231% fitted, +1.304% against +0.064% on the holdout; 1h is still mixed (holdout IC −0.015 / +0.015 / −0.015). Weak, positive, and no longer backwards |

## On the bench (measured, kept as primitives, wired into nothing)

| What | Where | Evidence | Why kept |
|---|---|---|---|
| ATR-normalised distance (`atrDistance`) | `shared/upgrade.ts` | all three studies below | every borrowed idea that failed did so in *percent of price*; ATR makes a distance comparable across coins and timeframes |
| By-distance baseline (`byDistanceShare`) | `shared/upgrade.ts` | Wyckoff study | a binary event's chance share is `stop / (stop + target)`; a hit rate means nothing beside zero |
| Percentile against the coin's own history (`percentileOf`) | `shared/divergence.ts` | divergence study | normalises a read across coins without fixed thresholds |
| A swing-based range reader (`structure_core.ts`) | `vps/structure_core.ts` | structure study | 14.3 ranges per 1000 bars against the old reader's 339: a usable description of a chart even though its labels do not predict V3 |
| RMS scale of an oscillator (`rmsScale`) | `shared/moneyflow.ts` | money-flow study | "deep enough" against the coin's own swing, not a fixed number |
| Wyckoff event vocabulary and levels (`wyckoffEvents`, `structureStop`) | `shared/wyckoff.ts`, `shared/upgrade.ts` | Wyckoff study | a spring's low and an upthrust's high are exact stop levels even though the events are not entries |
| One position per coin across quote currencies | `vps/portfolio_study.ts` | portfolio study | $46,340 on 269 trades against $34,460 on 294 with duplicates allowed, and 27.8% drawdown against 34.7%: the only change that improves profit, drawdown and quality together |
| Failed-breakout exit (2 bars, under 0.5R, closed back under the breakout level) | `vps/portfolio_study.ts` | portfolio study | $53,020 on 326 trades against $46,340 on 269, and still ahead at 1.8x cost ($43,703 against $39,608). Out of sample weaker ($4,894 against $6,854), so one pre-registered run first |
| Failed-breakout exit, shipped as a per-book setting (default off) | `shared/v3algo.ts`, `runBot`, rules panel | forward study | historical $62,233 at 0.25R/2 bars against $46,340, and **every** cell from 0.25R to 1R beat the control; the 65 forward bars after 2026-09-30 gave 2 trades, both stopped, so the rule never fired and the forward read is inconclusive. `vps/FORWARD_RESULTS.md` |
| Leg-percentile queue priority (4 ATR zigzag) | `vps/leg_study.ts` | leg study | when more V3 setups fire than there are slots, taking the earliest-leg one first made $58,868 against $46,340 on the same 269 trades, drawdown unchanged, PF 2.13; better in train, validation and out of sample (+$5,771 against +$4,855). The reverse ordering lands below control, so the sign is the mechanism. `vps/LEG_RESULTS.md` |
| Combined rule: one position per coin + failed exit at 0.25R | `vps/combined_study.ts` | combined study | $63,628 against $46,340 (+37%) with drawdown 25.7% against 27.8% and PF 2.28 against 2.03; 6 positive years of 9 against 7, out of sample $5,809 against $6,854. The 0.25R threshold was chosen after 0.5R on the same window, so the holdout is spent — forward data only from here. `vps/COMBINED_RESULTS.md` |

## Rejected, with the evidence

| Idea | Script / source | Verdict | Numbers |
|---|---|---|---|
| Wyckoff events as entry triggers | M-Alpha-Wyckoff Check (`roYPJeLT`) | rejected | 13 of 24 cells over chance on train, 11 under; nothing holds three segments |
| A swing-based range as a qualifier on V3's candidates (confirmed swings, real reaction, tests, invalidation) | Wyckoff Distribution Schematic (`OTLOriik`) | rejected | 2,005 candidates, 24 pairs: no range +3.89% (t 4.31, 84% of them), distribution upper half +9.09% then −2.1 out of sample, accumulation at support **0 trades**, volume score inverted, failed distribution worse; $10k 43,951 baseline vs 45,575 best variant (noise). `vps/STRUCTURE_RESULTS.md` |
| Volatility compression as a qualifier on V3 | none — our own follow-up | rejected | quietest quarter +4.16% and positive in all three segments, but the Bollinger measure of the same idea reads −1.08% at the quiet end; filter lifts win rate 33→36.3% and cuts drawdown 34.7→23.5% while giving up $18,158 of the $10k. `vps/COMPRESSION_RESULTS.md` |
| The open range floor as the stop | none — our own follow-up | rejected | +4.50% against 2xATR's +4.44% on the same candidates; $10k 43,682 against 43,951. Controls: 1.5xATR and 1xATR end higher ($49,188, $46,055) on 327 and 412 trades at 43% and 62% drawdown — slot occupancy moves the balance, not the stop. `vps/COMPRESSION_RESULTS.md` |
| Staged entry (half at the open, half on a limit 0.5 ATR below the signal close) | portfolio study | rejected as a profit idea | second half fills on 69% of attempts and the average entry is 1.11% better, PF 2.28 against 2.03 and drawdown 22.8% against 27.8%, but $25,600 against $46,340: the breakouts that never look back are the ones half-sized |
| Eight slots, a correlation cap, liquidity tiers and the combination | portfolio study | rejected | $37,594, $31,801, $19,349 and $12,502 against $46,340. Each buys drawdown and gives up money; the marginal trade in a cluster is worse than the average. `vps/PORTFOLIO_RESULTS.md` |
| Leg percentile as a hard entry filter | leg study | rejected | skipping the late-leg tail leaves the trade count unchanged (269) and the profit lower ($42,336 at the 75th percentile, $46,340 at the 90th): the bad tail is rarely the trade that gets a slot |
| Leg duration as the per-coin hold | leg study | rejected | holding for the typical leg made $33,455 (4 ATR) and $43,105 (6 ATR) against $46,340, with more drawdown; 30 bars is not the wrong length |
| Price efficiency (20-bar) as a filter, a queue or a priority | pressure study | rejected | the best bucket (+7.33%, n=165) fades out of sample (−4.5); every re-ranking is below the live leg queue ($52,722–$54,174 against $58,183) and the sideways filter costs $10,090 |
| Pullback depth and speed against the coin's own pullbacks | pressure study | rejected | depth orders the per-trade means (+7.56 / +3.72 / +1.93) but speed contradicts it (fast +8.39 against slow +3.91), and both queue variants are worse than the leg queue ($56,085 and $57,427) |
| Trend-break exit (close under the last completed swing low) | pressure study | rejected | +$372 against the 30-bar hold on the historical tape, with identical validation and out-of-sample figures. `vps/PRESSURE_RESULTS.md` |
| Seven other V3 queue orders (breakout extension, breakout-bar volume, 20d dollar volume, ATR % of price, bars since last setup, 20d return vs BTC, one blend) | ranking study | rejected | none beats the live leg queue in train, validation and out of sample. Extension (low first) is closest: +$60,616 against +$57,842, ahead in train and validation, behind out of sample (−$114), best of fourteen orders. 35% of candidates are skipped on full slots, so the order does matter. `vps/RANKING_RESULTS.md` |
| Rotating a stalled trade out for an early-leg setup | ranking study | bench, not shipped | +$64,969 against +$57,842 and ahead at 1.8x cost, but it fired 9 times in 12.9 years and the gain is all in train (validation −$62, out of sample −$73) |
| Scored RSI divergence (percentile of magnitude) | Scored RSI Divergence (`pZ3VpufC`) | rejected as a rank | strong beat weak on train AND validation in 2 of 7 pairs, both tiny samples |
| Money-flow trough as a timing signal | Money Flow Slope (`vfKJyphH`) | rejected | 1h and 4h negative in every segment; daily positive on train and validation, flat out of sample |
| Trend Pulse Pullback Radar's trigger | `WJGcENTb` | rejected | its parts (trend, RSI, volume, volatility) are already in the score; no new measurable input |
| Nine GitHub skill repositories | day-trader-skill, Algo-Trading-Skills, coinos-skills, trading-skills, Trading-Masters-Strategies, agent-trading-skills, price-action-skills, Stock-Price-Predictions, Pattern-Recognition | rejected | nothing measured better than what we run; no data or harness to reprice |
| **Stochastic RSI** (`stoch_rsi_14_extreme`, RSI14 stochastically normalised over its own 14-bar range, 3-smoothed, <20 / >80) | CryptoSignal/Crypto-Signal `analyzers/indicators/stoch_rsi.py` | **pool vote on 4h and 1h, not wired** | kept on both intraday boards and is independent of what we run — 40.1% agreement with `stoch_overbought_meanrev`, 8.7% with `rsi_level_14` (it fires on 49% of 1h bars where the price stochastic is silent). 4h w=12.5, train +2.25 / val +1.43 / OOS +2.23, 5/5 symbols positive, uniform; 1h w=6.5, train +2.13 / val +1.94 / OOS +0.88, uniform. Daily rejects it (train −0.16). **But it adds nothing composed:** appending it at that weight moved the engine's edge from +2.80/+2.93/+1.65 to +2.89/+2.84/+1.65 on 1h and *down* from +1.67/+1.60/+4.04 to +1.62/+1.56/+3.81 on 4h. It carries no information the kept intraday set lacks, so it stays on the bench. `vps/indicator_ranking.md` |
| **Price vs rolling VWAP** (`vwap_dist_20`, typical price (h+l+c)/3, 20 bars, 0.25% dead band) | CryptoSignal/Crypto-Signal `analyzers/informants/vwap.py` | **rejected — the hand-set weight in the score is not earning** | negative on train and validation on both intraday boards and uniform-negative across symbols (1h train −2.30 / val −2.94 / OOS −1.56, 0/5 positive; 4h −1.10 / −1.93 / −3.29, 0/5). Daily train-positive (+1.41) then val −0.27, the Run 5 trap. `strategy.ts` adds +10 volume and +14 location whenever price is merely on the right side of it (`vwapDistPct`, lines 319 and 376): that hand-set bonus is the least supported term in the score, and 1h/4h agree it is wrong-signed. `vps/indicator_ranking.md` |
| **Ichimoku cloud** (`ichimoku_cloud`, span A/B displaced 26 bars, price outside the kumo and the cloud coloured with it) | CryptoSignal/Crypto-Signal `analyzers/indicators/ichimoku.py`, **rewritten — theirs never displaces the spans** | **rejected** | worst of the three, and negatively on every board: 1h −1.48 / −1.38 / −2.83 (0/5 positive), 4h −0.41 / −1.83 / −2.19 (1/5), 1d +0.57 then −3.17 on validation (0/5), ranked 54 of 61 on daily. The chop filter it promises does not pay, and the incumbent `ichimoku_tenkan_kijun` was itself dropped on daily (+3.06 train, −0.71 validation). `vps/indicator_ranking.md` |
| **Choppiness Index** (`chop_14_trend`, 14-bar summed true range over the span, log-scaled; votes with the 14-bar move only below 38.2) | nardew/talipp `talipp/indicators/CHOP.py` | **pool vote on daily, not wired** | the only keeper of six, and the strongest validation edge on the daily board: w 8.7, train +2.45 / val +4.64 / OOS +0.66, rank 4 of 67. Dropped on 4h (−0.18/−0.13, OOS −5.29) and 1h (+1.29/−0.83). **It makes the composed daily engine worse in both segments it was kept on** (+4.37→4.08 train, +1.63→1.30 validation), so the daily engine already knows about chop through `bb_squeeze_break` and `chassis_structure`. `vps/TALIPP_RESULTS.md` |
| **Awesome Oscillator, True Strength Index, Vortex, Know Sure Thing, Force Index** (`ao_5_34`, `tsi_25_13`, `vortex_14`, `kst_confirm`, `force_index_13`) | nardew/talipp `AO.py`, `TSI.py`, `VTX.py`, `KST.py`, `ForceIndex.py` | **all five rejected** | each fails on both intraday boards; on daily every one is the Run 5 trap (train-positive, validation-negative): AO +3.39/−0.23, TSI +3.00/−0.81, vortex +2.02/−0.17, KST +2.39/−1.93, force +2.38/−0.64. **Two of them lift the composed engine and were still refused** — KST takes daily from +4.37/+1.63 to +5.04/+2.16 and AO to +5.00/+1.74, Force Index takes 1h from +2.80/+2.93 to +3.06/2.78 — because each is negative on validation alone, so the lift is a weighting artefact of an unproven vote, not a signal. `vps/TALIPP_RESULTS.md` |
| | **Connors RSI** (`connors_rsi`, RSI3 + RSI2 of the closed-close streak + percent rank of the 1-bar return, <20 / >80) | Dive-into-Crypto `engine/indicators/connors_rsi.py` | **wired into the direction engine's 1h table at weight 8 (2026-12-17); pool vote on 4h, not wired there** | rank 1 of 75 on both intraday boards, uniform on 5/5: 4h train +1.66 / val +2.84 / OOS +1.31; 1h +4.00 / +4.52 / +2.50, and it is the top row of the 1h **significance** board too (p 0.001, q 0.007 on the full 8-year tape). **Lifts the composed 1h engine at weight 8 in all three segments** (+2.80/+2.94/+1.65 → +3.18/+3.33/+1.84), so `WEIGHTS_BY_TF["1h"]` now holds it at 8 (sum 107.9, the ten weights unchanged, the read's norm 100) and `vps/direction_scan.ts` reads 1h with no htf score — the measured path. **It pays nothing, though:** net −0.63% a trade after 68 bps on the full tape, and it does not survive the holdout. Read by the VPS direction scan only; no desk entry reads the table yet. `vps/REVIEW_RESULTS.md`, `vps/SIGNIFICANCE_RESULTS.md` |
| | **Fisher Transform** (`fisher_9`, Ehlers hl2/9, ±1.5 extreme / ±2.5 strong, zero cross) | Dive-into-Crypto `fisher_transform.py`, ta.js `oscillators/fisher.js` | **pool vote on 4h and 1h, not wired** | kept on both intraday boards, thin and mixed (4h +1.30/+0.26/OOS +3.68; 1h +0.76/+0.81/OOS +1.27), daily fails train (−1.57); flat composed on both (4h +1.68/+1.63/+4.07, 1h +2.77/+2.82/+1.71) — the stochastic family again. `vps/REVIEW_RESULTS.md` |
| | **Chande Momentum Oscillator** (`cmo_14`, ±15) and **Schaff Trend Cycle** (`schaff_trend_cycle`, MACD 23/50 through a double 10-bar stochastic, vote = slope) | Dive-into-Crypto `cmo.py`, `schaff_trend_cycle.py`, ta.js `oscillators/mom-osc.js` | **pool votes on daily, not wired** | both kept on daily only (CMO rank 9 of 75, +2.37/+0.56/+0.52; STC rank 10, +1.41/+0.52/+1.72) and both **make the composed daily engine worse in every segment** (+4.37/+1.62/+2.43 → CMO +3.78/+1.05/+1.52, STC +3.64/+1.24/+1.37); negative on 4h and 1h. The `chop_14_trend` pattern again. `vps/REVIEW_RESULTS.md` |
| | **Chaikin Money Flow, Coppock Curve, WaveTrend, taker-buy share** (`cmf_20`, `coppock_curve`, `wavetrend_10_21`, `taker_buy_share_10`) | Dive-into-Crypto `cmf.py`, `coppock_curve.py`, `wavetrend.py`; ta.js; Sunflow-Cryptobot taker gate | **all four rejected** | CMF is the daily Run 5 trap (+2.41 → −0.003, OOS +2.15) and negative on every intraday board; Coppock daily +2.12 → −0.82 and negative intraday; WaveTrend +1.97 → −1.33 daily and +1.14 → −0.59 on 4h; the taker-buy share barely crosses 55% over ten daily bars (0 validation signals; 4h +3.43 → −2.39, 1h +0.42 → −1.25). `vps/REVIEW_RESULTS.md` |

## The agreed design of the structure upgrade (not built yet)

From the owner's answers:

1. **Authority.** The structure read votes on V3 entries: agreement improves the
   setup's rank and its size, disagreement shrinks it. It never opens a trade.
2. **Timeframes.** Daily and the desk's own (1h / 4h), with separate measured
   weights per timeframe — never one set carried across.
3. **Trust.** Both jobs: the forecast for ranking and sizing, and the structure
   levels for the stop.
4. **A switch, per book, off by default.** Off means the book's rows, stops,
   sizes and ranking are exactly what it gets today — the switch is not a filter
   over shared numbers, it is a separate code path, and a test must prove no
   value reaches a desk while it is off.

The weights are unmeasured, so nothing of this is in production. The bench
primitives above are what the read will be built on; the first study must price
each one against the by-distance baseline before a weight is written down.

## The harness every future idea is held to

- Our own tape, the desk's exit (2xATR stop, own horizon), entry at the next
  open, 0.68% round trip.
- Split 50/25/25 by bar; a label must be positive on train **and** validation
  with at least 20-30 cases on each, then read once out of sample.
- Beside what chance alone gives it: by-distance for a binary event, the coin's
  own percentile or RMS for a continuous read.
- A high hit rate beside a higher baseline is a loss.
