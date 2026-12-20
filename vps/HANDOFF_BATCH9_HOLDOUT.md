# Handoff — batch 9 holdout (running now)

**What is running.** A holdout of the whole wide-tape pool on the untouched last
quarter, started 2026-12-20 ~16:5x UTC on the VPS. It prices every vote two ways:
on the fitted part (train + validation, the first 75% of each coin's bars) and on
the quarter no weight ever saw, at three holds. The row that matters is whether a
vote's fit edge survives the holdout.

- Command (already running in the background, log at `/tmp/hold9.log`):
  ```
  cd /tmp/sig4
  SYMS='BTCUSDT,ETHUSDT,SOLUSDT,XRPUSDT,ZECUSDT,BNBUSDT,HYPEUSDT,PEPEUSDT,NEARUSDT,ENAUSDT,
  DOGEUSDT,UNIUSDT,TRXUSDT,WLDUSDT,STRKUSDT,LISTAUSDT,LINKUSDT,ADAUSDT,SUIUSDT,LTCUSDT,
  AVAXUSDT,FLOKIUSDT,TAOUSDT,FILUSDT,PUMPUSDT,TRUMPUSDT,XLMUSDT,AAVEUSDT,HBARUSDT,ONDOUSDT,
  FETUSDT,PNUTUSDT,BCHUSDT,EGLDUSDT,GALAUSDT,ALGOUSDT,STXUSDT,ARBUSDT,OPUSDT,DOTUSDT,
  RENDERUSDT,TIAUSDT,APTUSDT,SEIUSDT,JUPUSDT,ETCUSDT,ATOMUSDT,ICPUSDT,SHIBUSDT,BONKUSDT'
  deno run --allow-read --allow-write vps/significance_holdout.ts \
    --symbols "$SYMS" --timeframes 4h,1h --holds 3,5,10 --top 60 \
    > /tmp/hold9.log 2>&1 &
  ```
- It writes `vps/SIGNIFICANCE_HOLDOUT_WIDE.md` (not present until it finishes) and
  prints nothing to the log until both boards are done — an empty log is normal,
  not a failure. Check with `ps -o etime= -C deno`; it takes roughly 10–20 minutes.

**What to look for when it lands.** The nine votes in the scanner tables that came
from the recent batches, in this order of interest:

| Vote | Fit 4h / Hold 4h | Fit 1h / Hold 1h | Why it matters |
| --- | --- | --- | --- |
| `half_life_bands` | +3.20 / ? | +2.41 / ? | strongest new pair; if it holds, it is the best read in the pool |
| `mad_bands_20` | +2.41 / ? | +2.65 / ? | the other half of that pair |
| `rmi_14_4` | +3.62 / ? | +3.32 / ? | best hit rate in the pool (55.2% on 1h) |
| `vw_rsi_14` | +1.89 / ? | +2.67 / ? | 3/3 horizons on both boards |
| `seven_bar_low` | +1.64 / ? | +1.22 / ? | already negative out of sample on both |
| `hilbert_resonance` | +1.48 / ? | +2.69 / ? | first cycle read to survive |
| `vsa_climax` | +1.82 / ? | +3.11 / ? | volume climax |
| `stoch_zscore_50` | +0.61 / ? | +1.61 / ? | 1h only |
| `fisher_rsi_14` | +1.19 / ? | +0.93 / ? | thin validation edge |

The precedent to judge against: `eqh_eql_break` was held out on 2026-12-19 and
lost its margin (fit 3 +0.278% → hold −0.285%; fit 20 +1.247% → hold −0.781%, 0 of
1 holds). A vote that goes the same way should come out of the tables.

**Then.** If the keepers hold, nothing changes — the tables stand and the next job
is the cheaper round trip (maker fills instead of taker at 68 bps), which is the
number keeping every one of them off the desk. If they decay, rebuild
`WEIGHTS_BY_TF` in `base44/shared/direction.ts` without the decayed names, update
`KEEP` and the two weight sums in `vps/measured_selftest.ts`, run the four suites,
then `vps/engine_check.ts` on the wide list to confirm the rebuilt read.

**State of the work.** `gigadesk.org` on `main`, tree clean at `395e80d`. The
technical-analysis board is finished (13 pages, all priced). The eight sibling
categories have 314 pages between them of which only page 1 of each has been read;
batch 9's report is `vps/TV_RESULTS_9.md`. Nothing in the desk reads any of this
except the 1h/4h direction tables the scanner uses.
