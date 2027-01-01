# Retained trading research

## B38-v1 — priority baseline, keep both sizing variants

Preserve this version. Compare changes alongside it under separate version IDs, including losing periods. Do not overwrite or discard it when testing other ideas.

10-day long pivot/volume breakout + shallow demand retest (R) + above 4h EMA200 (T). Next open, hold 60 bars. 12 USDT pairs, 149 trades, 57.7% wins. Recorded fixed mean/median +2.71%/+1.63%; volatility-sized +1.83%/+1.05%. Retain R alone as a higher-frequency comparator (220 trades). See TV_RESULTS_34.md for original results.

VPS snapshot: /root/tvcheck/retained/b38-v1/snapshot.tgz with SHA256SUMS, original v.py, vout, dependencies, flags and market data. Research only.

Audit notes: 0.61% was assumed, not measured from fills. Drawdowns were averages of per-market closed-trade drawdowns, not portfolio maxima. USDT data was already used. The original script treated missing shorter-horizon signal flags as false; separately recompute R on every eligible 60-bar signal before relying on the result. Keep the original intact.
