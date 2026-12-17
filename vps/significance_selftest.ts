// vps/significance_selftest.ts — proof that the null is a null.
//
// A permutation test is only worth what its calibration is worth, so this pins the
// behaviour that matters:
//
//   1. On a tape with no edge, p is uniform. A vote unrelated to a random walk must
//      be called significant about as often as its p-value says, not more.
//   2. On a tape with an edge planted in it, p is small.
//   3. The re-pairing is a real re-pairing: the identity permutation reproduces the
//      observed hit count exactly, and a shuffled one does not.
//   4. The pieces behave: Wilson matches its closed form at known counts, BH matches
//      a hand-computed example, the normal quantile inverts the CDF, and the
//      deflated Sharpe falls as the number of trials rises.
//
//   deno run --allow-read vps/significance_selftest.ts

import {
  NULL_HORIZONS, addToPooled, benjaminiHochberg, deflatedSharpe, edges, emptyPooled,
  makePermTable, makeWindow, meanEdge, mulberry32, normalCdf, normalQuantile,
  nullHits, nullStats, observedHits, observedReturn, permutationP, prepare,
  prepareReturns, returnNull, returnPct, wilson, type Prepared,
} from "./significance.ts";

let passed = 0;
const failures: string[] = [];
function assert(ok: boolean, what: string) {
  if (ok) passed++;
  else failures.push(what);
}
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

function randomWalk(n: number, seed: number): number[] {
  const rng = mulberry32(seed);
  const closes: number[] = [100];
  for (let i = 1; i < n; i++) closes.push(closes[i - 1] * (1 + (rng() - 0.5) * 0.02));
  return closes;
}

// ---- 1. a fair vote on a random walk is not significant ----------------------

function noiseVotes(n: number, seed: number): Int8Array {
  const rng = mulberry32(seed);
  const v = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rng();
    v[i] = r < 0.4 ? 0 : r < 0.7 ? 1 : -1;
  }
  return v;
}

const N = 1200;
const TRIALS = 200;
const PERMS = 200;
const pvals: number[] = [];
for (let t = 0; t < TRIALS; t++) {
  const closes = randomWalk(N, 9000 + t * 7);
  const votes = noiseVotes(N, 9000 + t * 7 + 3);
  const win = makeWindow(closes, 0, N, 60);
  const prep = prepare(win, votes, 0);
  const table = makePermTable(win.nb, PERMS, 500 + t);
  const pooled = emptyPooled();
  addToPooled(pooled, prep);
  const dist = nullHits([prep], [table], PERMS);
  pvals.push(permutationP(meanEdge(pooled), nullStats(dist, pooled, PERMS)));
}
const below10 = pvals.filter((p) => p < 0.1).length / TRIALS;
const below05 = pvals.filter((p) => p < 0.05).length / TRIALS;
const meanP = pvals.reduce((a, b) => a + b, 0) / TRIALS;
assert(below10 > 0.03 && below10 < 0.22, `a fair vote is called p<0.1 at about 10% of draws (got ${(below10 * 100).toFixed(1)}%)`);
assert(below05 < 0.12, `a fair vote is called p<0.05 rarely (got ${(below05 * 100).toFixed(1)}%)`);
assert(meanP > 0.35 && meanP < 0.65, `the p-values of a fair vote are roughly uniform, mean near 0.5 (got ${meanP.toFixed(2)})`);

// ---- 2. a planted edge is caught ---------------------------------------------
{
  const n = 1500;
  const rng = mulberry32(4242);
  const closes: number[] = [100];
  for (let i = 1; i < n; i++) closes.push(closes[i - 1] * (1 + (rng() - 0.5) * 0.02));
  const votes = new Int8Array(n);
  for (let i = 0; i < n - 1; i++) {
    if (rng() < 0.5) continue;
    votes[i] = closes[i + 1] > closes[i] ? 1 : -1;
  }
  const win = makeWindow(closes, 0, n, 100);
  const prep = prepare(win, votes, 0);
  const table = makePermTable(win.nb, 400, 77);
  const pooled = emptyPooled();
  addToPooled(pooled, prep);
  const dist = nullHits([prep], [table], 400);
  const p = permutationP(meanEdge(pooled), nullStats(dist, pooled, 400));
  assert(p < 0.01, `a planted one-bar edge is caught (p ${p.toFixed(4)}, expected under 0.01)`);
  // the edge is one bar deep, so only the 3-bar horizon sees all of it and the
  // mean across 3/5/10 dilutes it — that is the statistic working as designed
  assert(edges(pooled)[0] > 20, `the shortest horizon carries the planted edge (${edges(pooled)[0].toFixed(1)}pp at 3 bars)`);
  assert(meanEdge(pooled) > 8, `and the mean across horizons keeps most of it (${meanEdge(pooled).toFixed(1)}pp)`);
}

// ---- 3. the re-pairing is real ----------------------------------------------
{
  const closes = randomWalk(1500, 31337);
  const votes = noiseVotes(1500, 31337);
  const win = makeWindow(closes, 0, 1500, 80);
  const prep = prepare(win, votes, 0);
  const obs = observedHits(prep);

  // the identity permutation must reproduce the observed hits exactly
  const nb = win.nb;
  const ident = new Int32Array(nb);
  for (let b = 0; b < nb; b++) ident[b] = b;
  const same = nullHits([prep], [ident], 1);
  assert(near(same[0], obs[0], 1e-9) && near(same[1], obs[1], 1e-9) && near(same[2], obs[2], 1e-9),
    `the identity permutation reproduces the real read (${Array.from(same.slice(0, 3))} vs ${obs})`);

  // and a shuffled one must move it
  const table = makePermTable(nb, 40, 5);
  const shuffled = nullHits([prep], [table], 40);
  let moved = 0;
  for (let p = 0; p < 40; p++) if (Math.abs(shuffled[p * 3] - obs[0]) > 0.5) moved++;
  assert(moved > 35, `a shuffled pairing moves the hit count (${moved} of 40)`);

  // the signal count cannot move: every window bar has a forward print
  const alt = emptyPooled();
  addToPooled(alt, prep);
  assert(alt.signals[2] === prep.signals[2], "the signal count is what the window has, not what a shuffle picks");
  assert(alt.bars[0] === win.m, `every window bar is judged at the shortest horizon (${alt.bars[0]} of ${win.m})`);

  // no look-ahead: a vote cannot be scored on a bar whose forward print has not
  // closed. The window ends MAX_H bars before the tape does.
  assert(win.m <= 1500 - NULL_HORIZONS[NULL_HORIZONS.length - 1],
    `the window stops before the tape's last forward print (${win.m} of ${1500})`);
}

// ---- 4. the pieces -----------------------------------------------------------
{
  const w = wilson(50, 100);
  assert(near(w.rate, 0.5, 1e-12), "Wilson's rate is the plain proportion");
  assert(near(w.lo, 0.4038, 0.001) && near(w.hi, 0.5962, 0.001), `Wilson at 50/100 is 0.404-0.596 (got ${w.lo.toFixed(4)}-${w.hi.toFixed(4)})`);
  const small = wilson(3, 10);
  assert(small.lo < 0.12 && small.hi > 0.60, `a small sample's interval is wide (${small.lo.toFixed(3)}-${small.hi.toFixed(3)})`);
  assert(wilson(0, 10).lo === 0 && wilson(0, 10).hi > 0.2, "a zero count still has an upper bound");
  assert(wilson(0, 0).hi === 1, "no signals means no claim");
}
{
  const bh = benjaminiHochberg([0.01, 0.02, 0.03, 0.04, 0.05], 0.1);
  assert(bh.m === 5, "BH reports the number of tests");
  assert(near(bh.qvalue[0], 0.05, 1e-12), `BH's smallest q is p*m/rank = 0.01*5/1 (got ${bh.qvalue[0]})`);
  assert(near(bh.qvalue[4], 0.05, 1e-12), `BH's largest q here is 0.05*5/5 (got ${bh.qvalue[4]})`);
  assert(bh.rejected.every(Boolean), "all five are rejected at q=0.1");
  assert(benjaminiHochberg([0.2, 0.3], 0.1).rejected.every((v) => !v), "large p-values are not rejected");
}
{
  assert(near(normalCdf(0), 0.5, 1e-7), "the normal CDF is 0.5 at zero");
  assert(near(normalCdf(1.96), 0.975, 1e-4), `the normal CDF at 1.96 is 0.975 (got ${normalCdf(1.96).toFixed(6)})`);
  for (const p of [0.01, 0.1, 0.5, 0.9, 0.99]) {
    assert(near(normalCdf(normalQuantile(p)), p, 1e-6), `the quantile inverts the CDF at ${p}`);
  }
  assert(normalQuantile(0.5) === 0, "the median is zero");
}
{
  const rng = mulberry32(11);
  const rets: number[] = [];
  for (let i = 0; i < 400; i++) rets.push(rng() * 0.02 - 0.009);
  const one = deflatedSharpe(rets, 2, 0.0004);
  const many = deflatedSharpe(rets, 400, 0.0004);
  assert(one.dsr >= many.dsr, `more trials cannot raise the deflated Sharpe (${one.dsr.toFixed(3)} at 2, ${many.dsr.toFixed(3)} at 400)`);
  assert(many.sr0 > one.sr0, `the luck benchmark rises with the trials (${one.sr0.toFixed(4)} -> ${many.sr0.toFixed(4)})`);
  assert(deflatedSharpe(rets.map((r) => r + 0.01), 2, 0.0004).dsr > many.dsr, "a real edge still clears the benchmark");
  assert(deflatedSharpe([0.01, 0.02], 2, 0.0004).n === 2, "a sample too small to judge is reported as such");
  assert(deflatedSharpe(new Array(50).fill(0.01), 2, 0.0004).dsr === 0.5, "a zero-variance sample cannot be significant");
}
{
  // the ruler's sign: a perfect vote is positive, its inverse negative
  const n = 900;
  const closes = randomWalk(n, 8);
  const win = makeWindow(closes, 0, n, 80);
  const up = new Int8Array(n), down = new Int8Array(n);
  for (let i = 0; i < n; i++) { up[i] = closes[i + 1] > closes[i] ? 1 : -1; down[i] = -up[i]; }
  const pu = emptyPooled(), pd = emptyPooled();
  addToPooled(pu, prepare(win, up, 0));
  addToPooled(pd, prepare(win, down, 0));
  assert(meanEdge(pu) > 0 && meanEdge(pd) < 0, `an inverted vote carries the opposite edge (${meanEdge(pu).toFixed(1)} / ${meanEdge(pd).toFixed(1)})`);
  assert(near(edges(pd)[0], -edges(pu)[0], 1e-9), "and exactly the opposite one");
}
{
  // a window's geometry
  const closes = Array.from({ length: 400 }, (_, i) => 100 + i);
  const win = makeWindow(closes, 0, 400, 40);
  assert(win.m % win.blockLen === 0, "a window is a whole number of blocks");
  assert(win.blockLen >= NULL_HORIZONS[NULL_HORIZONS.length - 1], "blocks are at least the longest horizon");
  assert(win.nb <= 40, `and no more blocks than asked for (${win.nb})`);
  const prep: Prepared = prepare(win, new Int8Array(400).fill(1), 0);
  assert(prep.signals[2] === win.m, "every bar of the window is a signal at every horizon");
  // a rising tape makes every +1 vote a hit
  assert(observedHits(prep)[2] === win.m, `a vote for up on a rising tape hits every time (${observedHits(prep)[2]})`);
}

// ---- 5. the return ruler -----------------------------------------------------
//
// Same discipline as the hit-rate null: a forecaster with the answer must score,
// noise must not, and the identity permutation must reproduce the real P&L.
{
  const n = 2000;
  const rng = mulberry32(7);
  const closes: number[] = [100];
  for (let i = 1; i < n; i++) closes.push(closes[i - 1] * (1 + (rng() - 0.5) * 0.02));
  const perfect = new Int8Array(n);
  for (let i = 0; i < n - 5; i++) perfect[i] = closes[i + 3] > closes[i] ? 1 : -1;
  const noise = new Int8Array(n);
  for (let i = 0; i < n; i++) { const r = rng(); noise[i] = r < 0.4 ? 0 : r < 0.7 ? 1 : -1; }

  const win = makeWindow(closes, 0, n, 40, 30);
  assert(win.blockLen % 30 === 0, `the block length is a whole number of strides (${win.blockLen})`);

  const pPrep = prepareReturns(win, perfect, 0);
  const nPrep = prepareReturns(win, noise, 0);
  const pObs = observedReturn([pPrep]);
  const nObs = observedReturn([nPrep]);
  assert(pObs.trades > 100, `the forecaster takes a real sample of trades (${pObs.trades})`);
  assert(pObs.gross > 0, `a forecaster is paid gross (${(pObs.gross * 100).toFixed(3)}%)`);
  assert(nObs.gross < pObs.gross, "noise is paid less than a forecaster");

  const table = makePermTable(win.nb, 200, 99);
  const pv = permutationP(pObs.net, returnNull([pPrep], [table], 200));
  const nv = permutationP(nObs.net, returnNull([nPrep], [table], 200));
  assert(pv < 0.05, `a forecaster clears the return null (p ${pv.toFixed(3)})`);
  assert(nv > 0.2, `noise does not clear it (p ${nv.toFixed(3)})`);

  // the identity permutation reproduces the real P&L exactly
  const ident = new Int32Array(win.nb);
  for (let b = 0; b < win.nb; b++) ident[b] = b;
  const same = returnNull([pPrep], [ident], 1);
  assert(near(same[0], pObs.net, 1e-9), `the identity permutation reproduces the P&L (${same[0].toFixed(6)} vs ${pObs.net.toFixed(6)})`);

  // one position at a time: the trade count cannot exceed the samples available
  assert(pPrep.trades[0] <= Math.ceil(win.m / NULL_HORIZONS[0]),
    `trades are non-overlapping (${pPrep.trades[0]} of at most ${Math.ceil(win.m / NULL_HORIZONS[0])})`);
  assert(returnPct([pPrep]) > 0, `the summed net P&L is positive for a forecaster (${returnPct([pPrep]).toFixed(2)}%)`);

  // a vote that never fires trades nothing and claims nothing
  const dead = prepareReturns(win, new Int8Array(n), 0);
  assert(dead.trades[0] === 0, "a silent vote takes no trades");
  assert(observedReturn([dead]).trades === 0, "and reports no sample rather than a P&L of zero");
}

console.log(`\nsignificance selftest: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAILED: ${f}`);
if (failures.length) Deno.exit(1);