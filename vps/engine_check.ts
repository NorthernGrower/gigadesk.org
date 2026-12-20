// vps/engine_check.ts — the composed engine alone, under the same null.
//
// The significance pass prices ~100 candidates a board and takes 25 minutes,
// most of it the horizon scan. When only the composed read changed — a rebuilt
// WEIGHTS_BY_TF, not a new vote — that is the one row worth re-reading, and this
// costs seconds instead of a full pass.
//
//   deno run --allow-read vps/engine_check.ts --timeframes 4h,1h
//
// Same tape, same splits, same block permutation, same cost model as
// significance_study.ts. Read-only: it reads the cache the other studies built.
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";
import {
  addToPooled, edges, emptyPooled, baseRates, makePermTable, makeWindow, meanEdge,
  mergePooled, nullHits, nullStats, observedReturn, permutationP, prepare, prepareReturns,
  returnNull, wilson,
  type Pooled, type Prepared, type ReturnPrep, type Window,
} from "./significance.ts";

const COST = 0.0068;
const PERMS = 1000;
const MAX_BLOCKS = 80;
const SEED = 20261218;
const SEGMENTS = ["train", "validation", "oos"] as const;
type Segment = typeof SEGMENTS[number];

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
  : ["4h", "1h"];

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number; }

function segBounds(seg: Segment, n: number): [number, number] {
  if (seg === "train") return [0, Math.floor(n * 0.5)];
  if (seg === "validation") return [Math.floor(n * 0.5), Math.floor(n * 0.75)];
  return [Math.floor(n * 0.75), n];
}

for (const tf of timeframes) {
  const table = WEIGHTS_BY_TF[tf];
  if (!table) continue;
  const members = table.map(([name, w]) => {
    const ind = INDICATORS.find((i) => i.name === name);
    if (!ind) throw new Error(`${tf}: ${name} is not in the pool`);
    return { w, votes: ind.votes };
  });
  const engineVotes = (candles: Candle[]) => {
    const series = members.map((m) => m.votes(candles));
    const out = new Int8Array(candles.length);
    for (let i = 0; i < candles.length; i++) {
      let s = 0;
      for (let k = 0; k < members.length; k++) s += members[k].w * series[k][i];
      out[i] = s >= 20 ? 1 : s <= -20 ? -1 : 0;
    }
    return out;
  };

  const pooled = {} as Record<Segment, Pooled>;
  const nullBySeg = {} as Record<Segment, Float64Array>;
  const retBySeg = {} as Record<Segment, ReturnPrep[]>;
  const retNullBySeg = {} as Record<Segment, Float64Array>;
  for (const seg of SEGMENTS) {
    pooled[seg] = emptyPooled();
    retBySeg[seg] = [];
  }
  let coinCount = 0, barsTotal = 0;

  for (let si = 0; si < symbols.length; si++) {
    let candles: Candle[] = [];
    try { candles = JSON.parse(await Deno.readTextFile(`vps/output/cache/${symbols[si]}_${tf}.json`)); }
    catch { continue; }
    if (candles.length < 400) continue;
    coinCount++; barsTotal += candles.length;
    const closes = candles.map((c) => c.c);
    const votes = engineVotes(candles);
    const n = candles.length;
    for (let k = 0; k < SEGMENTS.length; k++) {
      const seg = SEGMENTS[k];
      const [lo, hi] = segBounds(seg, n);
      const win = makeWindow(closes, lo, hi, MAX_BLOCKS);
      const table2 = makePermTable(win.nb, PERMS, SEED + si * 131 + k * 17);
      // nullBySeg is accumulated below; build per-segment arrays on the fly
      const prep = prepare(win, votes, lo);
      addToPooled(pooled[seg], prep);
      const dist = nullHits([prep], [table2], PERMS);
      nullBySeg[seg] = nullBySeg[seg]
        ? (() => { const a = nullBySeg[seg]; for (let p = 0; p < PERMS * 3; p++) a[p] += dist[p]; return a; })()
        : dist;
      const rp = prepareReturns(win, votes, lo, COST);
      retBySeg[seg].push(rp);
      const rd = returnNull([rp], [table2], PERMS, COST);
      retNullBySeg[seg] = retNullBySeg[seg]
        ? (() => { const a = retNullBySeg[seg]; for (let p = 0; p < PERMS; p++) a[p] += rd[p]; return a; })()
        : rd;
    }
  }
  if (!coinCount) { console.log(`${tf}: no tape`); continue; }

  const tvPooled = mergePooled(pooled.train, pooled.validation);
  const nullTv = new Float64Array(PERMS * 3);
  for (let p = 0; p < PERMS; p++) for (let h = 0; h < 3; h++) {
    nullTv[p * 3 + h] = nullBySeg.train[p * 3 + h] + nullBySeg.validation[p * 3 + h];
  }
  const pOf = (dist: Float64Array, pl: Pooled) => permutationP(meanEdge(pl), nullStats(dist, pl, PERMS));

  const nT = retBySeg.train.reduce((a, r) => a + r.trades[0], 0);
  const nV = retBySeg.validation.reduce((a, r) => a + r.trades[0], 0);
  const nAll = nT + nV;
  const retNullTv = new Float64Array(PERMS);
  if (nAll > 0) {
    const gT = new Float64Array(PERMS), gV = new Float64Array(PERMS);
    for (let p = 0; p < PERMS; p++) {
      gT[p] = (retNullBySeg.train[p] + COST) * nT;
      gV[p] = (retNullBySeg.validation[p] + COST) * nV;
      retNullTv[p] = (gT[p] + gV[p]) / nAll - COST;
    }
  }
  const retTv = observedReturn([...retBySeg.train, ...retBySeg.validation], COST);
  const pRet = nAll > 0 ? permutationP(retTv.net, retNullTv) : 1;
  const w = wilson(tvPooled.hits[0], tvPooled.signals[0]);
  const e = (s: Segment) => edges(pooled[s]);

  console.log(
    `${tf}: ${table.length} votes · ${coinCount} coins · ${barsTotal} bars\n` +
      `  hit-rate edge  train ${meanEdge(pooled.train).toFixed(2)} / val ${meanEdge(pooled.validation).toFixed(2)} / oos ${meanEdge(pooled.oos).toFixed(2)}` +
      ` · horizons ${e("train").map((x, h) => (x > 0 && e("validation")[h] > 0 ? "+" : "-")).join("")}` +
      ` · p(train+val) ${pOf(nullTv, tvPooled).toFixed(3)}` +
      ` · hit ${(w.rate * 100).toFixed(1)}% vs base ${(baseRates(tvPooled)[0] * 100).toFixed(1)}%\n` +
      `  return        net ${(retTv.net * 100).toFixed(3)}% over ${retTv.trades} trades (gross ${(retTv.gross * 100).toFixed(3)}%) · p ${pRet.toFixed(3)}`,
  );
}
