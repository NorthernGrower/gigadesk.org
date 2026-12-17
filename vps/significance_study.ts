// vps/significance_study.ts — is any of it real?
//
// Every board in this folder ranks ~65 candidates on one 50/25/25 split and keeps
// what is positive on train AND validation. Nothing ever asked what a pile of
// worthless candidates would score under that same rule, so "kept" has meant
// "positive twice", not "unlikely by chance". This pass asks the second question
// of the whole pool, on the tape the weights were built on.
//
// The test is a block permutation of the tape: the vote series is cut into blocks
// of consecutive bars, the blocks are moved as units, and the null therefore keeps
// each vote's own clustering and destroys only its alignment with what came next.
// Blocks are at least the longest horizon, so overlapping signals cannot be pulled
// apart, and the null carries the tape's autocorrelation — exactly what a binomial
// standard error on a hit rate ignores.
//
//   deno run --allow-net --allow-read --allow-write vps/significance_study.ts
//
// Writes vps/output/significance.json and vps/SIGNIFICANCE_RESULTS.md.
// Read-only research: public candles, no keys, no orders. Nothing here changes the
// desk and nothing here is wired into anything.

import { INDICATORS, type Indicator } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";
import {
  NULL_HORIZONS, addToPooled, baseRates, benjaminiHochberg, deflatedSharpe, edges, emptyPooled,
  makePermTable, makeWindow, mean, meanEdge, mergePooled, nullHits, nullStats,
  observedReturn, permutationP, prepare, prepareReturns, returnNull, returnPct, stdev,
  wilson, type Pooled, type Prepared, type ReturnPrep, type Window,
} from "./significance.ts";

const KLINES_URL = "https://api.binance.com/api/v3/klines";
const REQUEST_DELAY_MS = 700;
const COST = 0.0068; // 68 bps round trip — the research cost model, as everywhere
const INTERVAL_MS: Record<string, number> = { "1h": 3600000, "4h": 14400000, "1d": 86400000 };
const PERMS = 1000;
const MAX_BLOCKS = 80;
const SEED = 20261218;
const FDR_Q = 0.1;
const MIN_TRAIN_N = 30;
const MIN_VAL_N = 15;

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);

const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const timeframes = hasFlag("--timeframes")
  ? argValue("--timeframes", "").split(",").map((s) => s.trim()).filter(Boolean)
  : ["1d", "4h", "1h"];
const perms = Number(argValue("--perms", String(PERMS))) || PERMS;
const maxBlocks = Number(argValue("--blocks", String(MAX_BLOCKS))) || MAX_BLOCKS;
const seed = Number(argValue("--seed", String(SEED))) || SEED;
const startMs = Date.parse(argValue("--start", "2018-12-01T00:00:00Z"));

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number; }
type Segment = "train" | "validation" | "oos";
const SEGMENTS: Segment[] = ["train", "validation", "oos"];

/** The same 50/25/25 cut the boards use, on bar index. */
function segBounds(seg: Segment, n: number): [number, number] {
  if (seg === "train") return [0, Math.floor(n * 0.5)];
  if (seg === "validation") return [Math.floor(n * 0.5), Math.floor(n * 0.75)];
  return [Math.floor(n * 0.75), n];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The replay harness's own cache and paging, so this pass and the boards it
 *  judges read one tape — but this pass also fills a cache that starts too late.
 *  A cache another study built from a recent window would otherwise silently
 *  shorten this one's tape, and a significance test on 1.9 years is not the test
 *  the boards were run under. */
async function loadCandles(symbol: string, interval: string): Promise<Candle[]> {
  const path = `vps/output/cache/${symbol}_${interval}.json`;
  let candles: Candle[] = [];
  try { candles = JSON.parse(await Deno.readTextFile(path)); } catch { /* first run */ }
  const step = INTERVAL_MS[interval];
  const endMs = Math.floor(Date.now() / step) * step;
  let fetched = 0;

  const page = async (from: number): Promise<any[]> => {
    const url = `${KLINES_URL}?symbol=${symbol}&interval=${interval}&startTime=${from}&limit=1000`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url);
        if (res.status === 429 || res.status === 418) { await sleep(60_000 * attempt); continue; }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        if (attempt === 3) throw err;
        await sleep(5_000 * attempt);
      }
    }
    return [];
  };
  const absorb = (rows: any[]) => {
    for (const row of rows) {
      const t = row[0];
      if (t + step > Date.now()) continue;
      if (!candles.length || t > candles[candles.length - 1].t) {
        candles.push({ t, o: +row[1], h: +row[2], l: +row[3], c: +row[4], v: +row[5], tb: +row[9] });
      }
    }
    fetched += rows.length;
  };

  // forward from the cache's last closed bar
  let from = candles.length ? candles[candles.length - 1].t + step : startMs;
  while (from <= endMs) {
    const rows = await page(from);
    if (!rows.length) break;
    absorb(rows);
    from = rows[rows.length - 1][0] + step;
    await sleep(REQUEST_DELAY_MS);
  }
  // backfill if the cache starts after the requested window: walk backwards page
  // by page and prepend, so a short cache is topped up rather than trusted
  if (candles.length && candles[0].t > startMs) {
    let back = candles[0].t - 1;
    for (let guard = 0; guard < 400; guard++) {
      if (back <= startMs) break;
      const rows = await page(Math.max(startMs, back - step * 1000));
      const keep = rows.filter((r) => r[0] < candles[0].t).map((r) => ({
        t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], tb: +r[9],
      }));
      if (!keep.length) break;
      candles = [...keep, ...candles];
      fetched += rows.length;
      back = candles[0].t - 1;
      await sleep(REQUEST_DELAY_MS);
    }
  }

  if (fetched) {
    await Deno.mkdir("vps/output/cache", { recursive: true });
    await Deno.writeTextFile(path, JSON.stringify(candles));
  }
  return candles;
}

/** The composed engine's votes, built exactly as the replay builds them, so the
 *  row that matters most — is the engine itself better than chance? — is on the
 *  board beside the pool it is made of. */
function engineIndicator(tf: string): Indicator {
  const table = WEIGHTS_BY_TF[tf];
  const members = table.map(([name, w]) => ({ w, votes: INDICATORS.find((i) => i.name === name)!.votes }));
  return {
    name: `v3_engine_${tf}`,
    family: "engine",
    votes: (cs) => {
      const series = members.map((m) => m.votes(cs));
      const out = new Int8Array(cs.length);
      for (let i = 0; i < cs.length; i++) {
        let s = 0;
        for (let k = 0; k < members.length; k++) s += members[k].w * series[k][i];
        out[i] = s >= 20 ? 1 : s <= -20 ? -1 : 0;
      }
      return out;
    },
  };
}

interface Tape {
  symbol: string;
  closes: number[];
  first: string;
  last: string;
  win: Record<Segment, Window>;
  table: Record<Segment, Int32Array>;
  votes: Map<string, Int8Array>;
}

interface Row {
  name: string; family: string;
  kept: boolean;
  trainEdge: number; valEdge: number; oosEdge: number; tvEdge: number;
  trainN: number; valN: number; oosN: number;
  pTrain: number; pVal: number; pTv: number; pOos: number;
  q: number; significant: boolean;
  hitRate: number; baseRate: number; wLo: number; wHi: number;
  stability: string;
  sharpe: number; dsr: number; sr0: number;
  // the return ruler: what a desk would collect, and whether it beats chance
  netPct: number; grossPct: number; tradeCount: number; perTradePct: number;
  pReturn: number; qReturn: number; pays: boolean;
}

const boards: Record<string, Row[]> = {};
const inventory: { symbol: string; tf: string; bars: number; first: string; last: string; blocks: number[] }[] = [];

for (const tf of timeframes) {
  const started = Date.now();
  const cands: Indicator[] = [...INDICATORS];
  if (WEIGHTS_BY_TF[tf]) cands.push(engineIndicator(tf));

  // ---- one tape per symbol, one window per segment ------------------------------
  const tapes: Tape[] = [];
  for (let si = 0; si < symbols.length; si++) {
    const symbol = symbols[si];
    let candles: Candle[] = [];
    try {
      candles = await loadCandles(symbol, tf);
    } catch (err) {
      console.error(`  ${symbol} ${tf}: ${(err as Error).message} — skipped`);
      continue;
    }
    if (candles.length < 400) { console.error(`  ${symbol} ${tf}: only ${candles.length} bars — skipped`); continue; }
    const closes = candles.map((c) => c.c);
    const n = candles.length;
    const win = {} as Record<Segment, Window>;
    const table = {} as Record<Segment, Int32Array>;
    SEGMENTS.forEach((seg, k) => {
      const [lo, hi] = segBounds(seg, n);
      win[seg] = makeWindow(closes, lo, hi, maxBlocks);
      table[seg] = makePermTable(win[seg].nb, perms, seed + si * 131 + k * 17);
    });
    const votes = new Map<string, Int8Array>();
    for (const ind of cands) votes.set(ind.name, ind.votes(candles));
    tapes.push({
      symbol, closes,
      first: new Date(candles[0].t).toISOString().slice(0, 10),
      last: new Date(candles[n - 1].t).toISOString().slice(0, 10),
      win, table, votes,
    });
    if (timeframes[0] === tf) {
      inventory.push({
        symbol, tf, bars: n,
        first: new Date(candles[0].t).toISOString().slice(0, 10),
        last: new Date(candles[n - 1].t).toISOString().slice(0, 10),
        blocks: SEGMENTS.map((s) => win[s].blockLen),
      });
    }
    console.log(`  ${symbol} ${tf}: ${n} bars · blocks ${SEGMENTS.map((s) => `${win[s].blockLen}x${win[s].nb}`).join(" / ")}`);
  }
  if (!tapes.length) { console.error(`${tf}: no tape — skipped`); continue; }

  // ---- every candidate through the same null ------------------------------------
  const rows: Row[] = [];
  const perCandidateReturns = new Map<string, number[]>();
  for (const ind of cands) {
    const pooled = {} as Record<Segment, Pooled>;
    const nullBySeg = {} as Record<Segment, Float64Array>;
    const retBySeg = {} as Record<Segment, ReturnPrep[]>;
    const retNullBySeg = {} as Record<Segment, Float64Array>;
    for (const seg of SEGMENTS) {
      const prepared: Prepared[] = [];
      const tables: Int32Array[] = [];
      const p = emptyPooled();
      for (const tape of tapes) {
        const [lo] = segBounds(seg, tape.closes.length);
        const prep = prepare(tape.win[seg], tape.votes.get(ind.name)!, lo);
        prepared.push(prep);
        tables.push(tape.table[seg]);
        addToPooled(p, prep);
      }
      pooled[seg] = p;
      nullBySeg[seg] = nullHits(prepared, tables, perms);

      // the same bars, priced instead of counted: one position at a time
      const retPreps: ReturnPrep[] = [];
      for (const tape of tapes) {
        const [lo] = segBounds(seg, tape.closes.length);
        retPreps.push(prepareReturns(tape.win[seg], tape.votes.get(ind.name)!, lo));
      }
      retBySeg[seg] = retPreps;
      retNullBySeg[seg] = returnNull(retPreps, tables, perms, COST);
    }

    // train + validation pooled, and their shuffles summed
    const tvPooled = mergePooled(pooled.train, pooled.validation);
    const nullTv = new Float64Array(perms * 3);
    for (let p = 0; p < perms; p++) {
      for (let h = 0; h < 3; h++) nullTv[p * 3 + h] = nullBySeg.train[p * 3 + h] + nullBySeg.validation[p * 3 + h];
    }
    const pOf = (dist: Float64Array, pl: Pooled) => permutationP(meanEdge(pl), nullStats(dist, pl, perms));

    // train + validation on the return ruler. A per-trade mean is (gross / n) - cost,
    // so the pooled null recovers each segment's gross and re-divides by the pooled
    // trade count — the same pooling the hit-rate null does.
    const nT = retBySeg.train.reduce((a, r) => a + r.trades[0], 0);
    const nV = retBySeg.validation.reduce((a, r) => a + r.trades[0], 0);
    const nAll = nT + nV;
    const retNullTv = new Float64Array(perms);
    if (nAll > 0) {
      const grossT = new Float64Array(perms), grossV = new Float64Array(perms);
      for (let p = 0; p < perms; p++) {
        grossT[p] = (retNullBySeg.train[p] + COST) * nT;
        grossV[p] = (retNullBySeg.validation[p] + COST) * nV;
        retNullTv[p] = (grossT[p] + grossV[p]) / nAll - COST;
      }
    }
    const retTv = observedReturn([...retBySeg.train, ...retBySeg.validation], COST);
    const pRet = nAll > 0 ? permutationP(retTv.net, retNullTv) : 1;

    const trainEdge = meanEdge(pooled.train), valEdge = meanEdge(pooled.validation);
    const oosEdge = meanEdge(pooled.oos), tvEdge = meanEdge(tvPooled);
    const kept = trainEdge > 0 && valEdge > 0 &&
      pooled.train.signals[2] >= MIN_TRAIN_N && pooled.validation.signals[2] >= MIN_VAL_N;
    const posH = [0, 1, 2].filter((h) => edges(pooled.train)[h] > 0 && edges(pooled.validation)[h] > 0).length;
    const w = wilson(tvPooled.hits[0], tvPooled.signals[0]);
    const base0 = baseRates(tvPooled)[0];

    // per-signal returns on a non-overlapping stride, for the deflated Sharpe.
    // Gross of the 68 bps: the DSR asks whether the read carries information, and a
    // constant subtracted from every sample leaves the Sharpe's denominator — and so
    // the whole test — dominated by the cost rather than by the signal. Cost belongs
    // in the edge columns above, which are what the boards rank on.
    const returns: number[] = [];
    for (const tape of tapes) {
      const v = tape.votes.get(ind.name)!;
      for (const seg of ["train", "validation"] as Segment[]) {
        const [lo, hi] = segBounds(seg, tape.closes.length);
        let last = -1e9;
        for (let i = lo; i < hi; i++) {
          const vote = v[i];
          if (vote === 0 || i + 10 >= tape.closes.length) continue;
          if (i - last < 10) continue;
          last = i;
          const raw = tape.closes[i + 10] / tape.closes[i] - 1;
          returns.push(vote > 0 ? raw : -raw);
        }
      }
    }
    perCandidateReturns.set(ind.name, returns);

    rows.push({
      name: ind.name, family: ind.family, kept,
      trainEdge, valEdge, oosEdge, tvEdge,
      trainN: pooled.train.signals[2], valN: pooled.validation.signals[2], oosN: pooled.oos.signals[2],
      pTrain: pOf(nullBySeg.train, pooled.train),
      pVal: pOf(nullBySeg.validation, pooled.validation),
      pTv: pOf(nullTv, tvPooled),
      pOos: pOf(nullBySeg.oos, pooled.oos),
      q: 1, significant: false,
      hitRate: w.rate, baseRate: base0, wLo: w.lo, wHi: w.hi,
      stability: `${posH}/3 horizons`,
      sharpe: 0, dsr: 0.5, sr0: 0,
      netPct: retTv.net * 100, grossPct: retTv.gross * 100, tradeCount: retTv.trades,
      perTradePct: retTv.net * 100, pReturn: pRet, qReturn: 1, pays: false,
    });
  }

  // ---- the width of the search, paid for ---------------------------------------
  const bh = benjaminiHochberg(rows.map((r) => r.pTv), FDR_Q);
  rows.forEach((r, i) => { r.q = bh.qvalue[i]; r.significant = bh.rejected[i]; });

  // the same control on the return ruler, so "pays" means more than "positive"
  const bhRet = benjaminiHochberg(rows.map((r) => r.pReturn), FDR_Q);
  rows.forEach((r, i) => {
    r.qReturn = bhRet.qvalue[i];
    // a candidate that never traded has no P&L, not a P&L of zero: it cannot pay
    r.pays = bhRet.rejected[i] && r.netPct > 0 && r.tradeCount > 0;
  });

  // the trials' own Sharpe spread, which is what the deflated Sharpe needs
  const sharpes = rows.map((r) => {
    const rets = perCandidateReturns.get(r.name) || [];
    return rets.length > 8 ? mean(rets) / (stdev(rets) || 1e-12) : 0;
  });
  rows.forEach((r, i) => { r.sharpe = sharpes[i]; });
  const varSharpe = sharpes.length > 1 ? stdev(sharpes) ** 2 : 0;
  for (const r of rows) {
    const rets = perCandidateReturns.get(r.name) || [];
    const d = deflatedSharpe(rets, rows.length, varSharpe);
    r.dsr = d.dsr;
    r.sr0 = d.sr0;
  }

  rows.sort((a, b) => a.pTv - b.pTv || b.tvEdge - a.tvEdge);
  boards[tf] = rows;

  const sig = rows.filter((r) => r.significant).length;
  const keptN = rows.filter((r) => r.kept).length;
  const paysN = rows.filter((r) => r.pays).length;
  console.log(`  ${tf}: ${rows.length} candidates · ${keptN} kept by the old rule · ${sig} pass FDR on hit rate · ${paysN} pay after cost (FDR ${FDR_Q}) · ${((Date.now() - started) / 1000).toFixed(0)}s`);
  const engine = rows.find((r) => r.family === "engine");
  if (engine) console.log(`    engine: tr ${engine.trainEdge.toFixed(2)} / va ${engine.valEdge.toFixed(2)} / oos ${engine.oosEdge.toFixed(2)} · p ${engine.pTv.toFixed(3)} · q ${engine.q.toFixed(3)} · net ${engine.netPct.toFixed(2)}%/trade · pays ${engine.pays}`);
}

// ---- does a longer hold pay? ---------------------------------------------------
//
// The return ruler is read at the shortest horizon, which is the hardest test a
// desk can fail: on 1h a 3-bar move averages 0.74% against a 0.68% round trip, so
// even a perfect 3-bar forecast has almost nothing left. This scan asks whether the
// composed engine's gross edge improves as the hold lengthens — if the read carries
// direction but not payoff, the gross stays near zero at every horizon, and that is
// a different diagnosis from "the horizon is too short".

interface HorizonRow { tf: string; horizon: number; trades: number; grossPct: number; netPct: number; }
const horizonScan: HorizonRow[] = [];
for (const tf of timeframes) {
  if (!WEIGHTS_BY_TF[tf]) continue;
  const table = WEIGHTS_BY_TF[tf];
  const members = table.map(([name, w]) => ({
    w, votes: INDICATORS.find((i) => i.name === name)!.votes,
  }));
  for (const H of [3, 5, 10, 20, 30, 50, 100]) {
    let trades = 0, gross = 0;
    for (const symbol of symbols) {
      let candles: Candle[] = [];
      try { candles = await loadCandles(symbol, tf); } catch { continue; }
      if (candles.length < 400) continue;
      const closes = candles.map((c) => c.c);
      const series = members.map((m) => m.votes(candles));
      const n = closes.length;
      const votes = new Int8Array(n);
      for (let i = 0; i < n; i++) {
        let acc = 0;
        for (let k = 0; k < members.length; k++) acc += members[k].w * series[k][i];
        votes[i] = acc >= 20 ? 1 : acc <= -20 ? -1 : 0;
      }
      // train + validation only, one position at a time
      const hi = Math.floor(n * 0.75);
      let next = 0;
      for (let i = 0; i < hi; i++) {
        if (i < next) continue;
        const v = votes[i];
        if (v === 0 || i + H >= n) continue;
        next = i + H;
        trades++;
        gross += v * (closes[i + H] / closes[i] - 1);
      }
    }
    if (!trades) continue;
    horizonScan.push({
      tf, horizon: H, trades,
      grossPct: (gross / trades) * 100,
      netPct: (gross / trades - COST) * 100,
    });
  }
}

// ---- the report ---------------------------------------------------------------

const lines: string[] = [
  "# Is any of it real? — the pool under a block-permutation null",
  "",
  `Generated: ${new Date().toISOString()} · ${perms} block permutations · seed ${seed} · ` +
    `${symbols.join(", ")} · Binance public klines, no keys, no orders`,
  "",
  "Every board in this folder keeps whatever is positive on train AND validation.",
  "That rule was never priced against what chance alone hands back at this search",
  "width, so this pass prices it. The null moves blocks of consecutive bars — at",
  `least ${NULL_HORIZONS[NULL_HORIZONS.length - 1]} bars long, so overlapping signals cannot be separated — which keeps each vote's`,
  "clustering intact and destroys only its alignment with what came next. The",
  "statistic is the mean edge across 3/5/10 bars, which is what the boards rank by.",
  "p is one-sided: the share of shuffles that matched or beat the real read.",
  "",
];
for (const tf of timeframes) {
  const rows = boards[tf];
  if (!rows) continue;
  const kept = rows.filter((r) => r.kept).length;
  const sig = rows.filter((r) => r.significant).length;
  lines.push(`## ${tf}`, "");
  const inv = inventory.filter((r) => r.tf === tf);
  if (inv.length) lines.push(inv.map((r) => `${r.symbol} ${r.first}→${r.last} (${r.bars})`).join(", "), "");
  lines.push(
    `${rows.length} candidates · ${kept} kept by the old rule · ${sig} survive FDR ${FDR_Q}. ` +
      `By chance alone at p<0.05 you would expect ${(rows.length * 0.05).toFixed(1)} of ${rows.length} to look positive.`,
    "",
    "| Candidate | Family | Kept? | Train | Val | OOS | Val n | p(train) | p(val) | p(train+val) | q | Net %/trade | p(return) | Pays? |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  );
  for (const r of rows.slice(0, 25)) {
    lines.push(`| ${r.name} | ${r.family} | ${r.kept ? "yes" : "no"} | ${r.trainEdge.toFixed(2)} | ${r.valEdge.toFixed(2)} | ${r.oosEdge.toFixed(2)} | ${r.valN} | ${r.pTrain.toFixed(3)} | ${r.pVal.toFixed(3)} | ${r.pTv.toFixed(3)} | ${r.q.toFixed(3)} | ${r.netPct.toFixed(3)} | ${r.pReturn.toFixed(3)} | ${r.pays ? "**yes**" : "no"} |`);
  }
  lines.push("");
  const engine = rows.find((r) => r.family === "engine");
  if (engine) {
    lines.push(
      `The composed engine itself: hit rate ${engine.trainEdge.toFixed(2)} train / ${engine.valEdge.toFixed(2)} validation / ` +
        `${engine.oosEdge.toFixed(2)} out of sample, p(train+val) ${engine.pTv.toFixed(3)}, q ${engine.q.toFixed(3)}. ` +
        `On the return ruler: ${engine.netPct.toFixed(3)}% net per trade over ${engine.tradeCount} trades, ` +
        `p ${engine.pReturn.toFixed(3)}, q ${engine.qReturn.toFixed(3)} — ${engine.pays ? "it pays" : "it does not pay"}.`,
      "",
    );
  }
}

lines.push(
  "## Does a longer hold pay?",
  "",
  "The return ruler is read at the shortest horizon, which is the harshest test a",
  "desk can fail: on 1h a 3-bar move averages 0.74% against a 0.68% round trip.",
  "This scan holds the composed engine's own votes for longer, one position at a",
  "time, train+validation only. If the read carries direction but not payoff, gross",
  "stays near zero at every horizon — a different diagnosis from a horizon too short",
  "to pay.",
  "",
  "| TF | Hold | Trades | Gross / trade | Net / trade |",
  "| --- | ---: | ---: | ---: | ---: |",
);
for (const h of horizonScan) {
  lines.push(`| ${h.tf} | ${h.horizon} bars | ${h.trades} | ${h.grossPct.toFixed(3)}% | ${h.netPct.toFixed(3)}% |`);
}
lines.push("");

lines.push(
  "## How to read a p here",
  "",
  "- p is one-sided and about *this tape*: how often shuffling the order of the vote's",
  "  own blocks would have matched the alignment it actually had. It is not a claim",
  "  about the next tape.",
  "- The block permutation preserves each vote's marginal distribution and its",
  "  clustering. What it cannot preserve is an edge that comes from a slowly",
  "  drifting regime, because blocks that large are fewer than the null can shuffle:",
  "  read a very small p on a coarse window as \"this alignment is unusual here\", not",
  "  as proof.",
  "- FDR is Benjamini-Hochberg across every candidate on the board, so it pays for",
  "  the width of the search: 65 candidates at p<0.05 expects three false winners.",
  "- DSR is the deflated Sharpe ratio: the chance the candidate beats the best a pile",
  "  of equally worthless candidates would throw up. It is read on non-overlapping",
  "  signals; treat it as an upper bound, never a licence.",
  "- `kept` is the old rule, shown beside the new one so the two verdicts can be",
  "  compared row by row. Nothing in the folder changes because of this table.",
  "",
  "A hit-rate edge is a measured probability, not a certainty, and not financial",
  "advice. This harness places no orders and holds no keys.",
);

await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/output/significance.json", JSON.stringify({
  generated_at: new Date().toISOString(),
  config: { symbols, timeframes, perms, maxBlocks, seed, cost: COST, fdr_q: FDR_Q, horizons: NULL_HORIZONS },
  inventory,
  horizonScan,
  boards,
}, null, 2));
await Deno.writeTextFile("vps/SIGNIFICANCE_RESULTS.md", lines.join("\n"));
console.log("\nwrote vps/SIGNIFICANCE_RESULTS.md + vps/output/significance.json");