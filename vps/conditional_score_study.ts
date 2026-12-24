// vps/conditional_score_study.ts — a different model of the score.
//
// Everything so far composes the read as a fixed weighted sum of votes:
// score = Σ weight_v · vote_v, with the weight fitted on the whole tape. Three
// tests (hit rate, cross-sectional IC, table size) all say that composition
// cannot rank this tape at any size or weighting, while the individual votes do
// carry a cross-sectional spread of +50 to +130 bps.
//
// The model this tests instead:
//
//   a coin's score is the average of what the votes FIRING ON IT have actually
//   earned, measured cross-sectionally and only from the past.
//
// Two things are different from the current score. A vote that does not fire on
// a coin neither helps nor dilutes it (no zero-vote drag), and a vote's worth is
// its own trailing cross-sectional spread rather than a number fitted once on
// the whole tape — so a vote that has stopped ordering the coins stops counting,
// without anyone deciding that in advance.
//
// Causality: a vote's spread at moment m is only knowable once m's forward
// return has closed, so the estimate used at bar t draws on moments that closed
// at or before t. Nothing looks forward.
//
//   deno run --allow-read vps/conditional_score_study.ts --symbols <list> \
//     --timeframe 4h --hold 6 --step 6 --window 300
//
// Read-only research: no keys, no orders, nothing wired into the app.
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";

const COST = 0.0068;

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const tf = argValue("--timeframe", "4h");
const HOLD = Number(argValue("--hold", "6")) || 6;
const STEP = Number(argValue("--step", "6")) || 6;
const WINDOW = Number(argValue("--window", "300")) || 300;
const MIN_TRAIL = 30; // moments a vote needs before its spread is trusted
const MIN_BARS = 3000;
// A control: score by the coin's own past return over the same window, with no
// votes at all. If momentum ranks this tape as well, the model is momentum in a
// long coat and must be refused.
const BASELINE = hasFlag("--baseline");
// The residual test: strip each coin's forward return of what its own past move
// already explains, then ask whether the model ranks what is left. If the IC
// collapses to momentum's, the votes are momentum in a long coat; if it holds,
// they carry something the past move does not.
const RESIDUAL = hasFlag("--residual");

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

function spearman(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 8) return null;
  const rank = (vals: number[]) => {
    const idx = vals.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
    const r = new Array(n).fill(0);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(xs), ry = rank(ys), mean = (n + 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mean, b = ry[i] - mean;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (!(dx > 0) || !(dy > 0)) return null;
  return num / Math.sqrt(dx * dy);
}

const tapes: { symbol: string; closes: number[] }[] = [];
for (const s of symbols) {
  try {
    const cs: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
    if (cs.length > MIN_BARS) tapes.push({ symbol: s, closes: cs.map((c) => c.c) });
  } catch { /* not cached */ }
}
if (tapes.length < 8) { console.error(`only ${tapes.length} coins cached`); Deno.exit(1); }

const cands = INDICATORS;
// one load per coin, then every candidate's series over it
const bars: Candle[][] = [];
for (const tape of tapes) {
  bars.push(JSON.parse(await Deno.readTextFile(`vps/output/cache/${tape.symbol}_${tf}.json`)));
}
// the tapes start in different years: align them at the END, so index t is the
// same calendar bar for every coin (they all end on the latest closed bar)
const n = Math.min(...tapes.map((t) => t.closes.length));
for (let ci = 0; ci < bars.length; ci++) {
  const off = bars[ci].length - n;
  if (off > 0) { bars[ci] = bars[ci].slice(off); tapes[ci].closes = tapes[ci].closes.slice(off); }
}
const voteSeries = new Map<string, Int8Array[]>();
for (const ind of cands) voteSeries.set(ind.name, bars.map((b) => ind.votes(b)));

const cut = Math.floor(n * 0.75);
const moments: number[] = [];
for (let t = 500; t + HOLD < n; t += STEP) moments.push(t);

// per vote, the cross-sectional spread at each moment (knowable only HOLD bars later)
const spread = new Map<string, number[]>();
for (const ind of cands) {
  const arr: number[] = [];
  for (const t of moments) {
    const longs: number[] = [], shorts: number[] = [];
    for (let ci = 0; ci < tapes.length; ci++) {
      const v = voteSeries.get(ind.name)![ci][t];
      if (v === 0) continue;
      const r = tapes[ci].closes[t + HOLD] / tapes[ci].closes[t] - 1;
      if (v === 1) longs.push(r); else shorts.push(r);
    }
    arr.push(longs.length >= 3 && shorts.length >= 3
      ? longs.reduce((a, b) => a + b, 0) / longs.length - shorts.reduce((a, b) => a + b, 0) / shorts.length
      : NaN);
  }
  spread.set(ind.name, arr);
}

// walk the moments in order, keeping each vote's trailing spread from CLOSED moments only
const res = {
  fit: { ic: [] as number[], top: [] as number[], bottom: [] as number[], uni: [] as number[] },
  hold: { ic: [] as number[], top: [] as number[], bottom: [] as number[], uni: [] as number[] },
};
const names = cands.map((c) => c.name);
for (let j = 0; j < moments.length; j++) {
  const t = moments[j];
  // causal window: moments whose forward return has closed by this bar
  const usableFrom = Math.max(0, j - WINDOW);
  const s = new Map<string, number>();
  for (const nm of names) {
    const arr = spread.get(nm)!;
    let sum = 0, cnt = 0;
    for (let k = usableFrom; k < j; k++) {
      if (moments[k] + HOLD <= t && Number.isFinite(arr[k])) { sum += arr[k]; cnt++; }
    }
    if (cnt >= MIN_TRAIL) s.set(nm, sum / cnt);
  }
  if (s.size < 10) continue;

  // the model: a coin's score is the average spread of the votes that fire on it
  const score: number[] = [], fwd: number[] = [], past: number[] = [];
  for (let ci = 0; ci < tapes.length; ci++) {
    past.push(tapes[ci].closes[t] / tapes[ci].closes[t - HOLD] - 1);
    if (BASELINE) {
      // the control: rank by the coin's own move over the last HOLD bars
      score.push(tapes[ci].closes[t] / tapes[ci].closes[t - HOLD] - 1);
      fwd.push(tapes[ci].closes[t + HOLD] / tapes[ci].closes[t] - 1);
      continue;
    }
    let sum = 0, cnt = 0;
    for (const nm of names) {
      const w = s.get(nm);
      if (w == null) continue;
      const v = voteSeries.get(nm)![ci][t];
      if (v === 0) continue;
      sum += v * w;
      cnt++;
    }
    score.push(cnt ? sum / cnt : 0);
    fwd.push(tapes[ci].closes[t + HOLD] / tapes[ci].closes[t] - 1);
  }

  // The residual target: what is left of each coin's forward return once its own
  // past move is regressed out across the cross-section. A model that only ranks
  // momentum scores ~0 against this.
  let target = fwd;
  if (RESIDUAL) {
    const m = fwd.length;
    const mp = past.reduce((a, b) => a + b, 0) / m;
    const mf = fwd.reduce((a, b) => a + b, 0) / m;
    let cov = 0, varp = 0;
    for (let i = 0; i < m; i++) { cov += (past[i] - mp) * (fwd[i] - mf); varp += (past[i] - mp) ** 2; }
    const slope = varp > 0 ? cov / varp : 0;
    target = fwd.map((f, i) => f - (mf + slope * (past[i] - mp)));
  }

  const ic = spearman(score, target);
  const order = score.map((v, i) => [v, i] as [number, number]).sort((a, b) => b[0] - a[0]);
  const k = Math.min(5, Math.floor(order.length / 5));
  if (!k) continue;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const top = mean(Array.from({ length: k }, (_, i) => target[order[i][1]])) - (RESIDUAL ? 0 : COST);
  const bottom = mean(Array.from({ length: k }, (_, i) => target[order[order.length - 1 - i][1]])) - (RESIDUAL ? 0 : COST);
  const uni = mean(target) - (RESIDUAL ? 0 : COST);
  const seg = t < cut ? res.fit : res.hold;
  if (ic != null) seg.ic.push(ic);
  seg.top.push(top); seg.bottom.push(bottom); seg.uni.push(uni);
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(3)}%` : "—");
const icf = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "—");

const lines = [
  `# A conditional score: what the votes firing on a coin have earned (${tf}, ${HOLD}-bar hold)${BASELINE ? " — MOMENTUM CONTROL" : ""}${RESIDUAL ? " — MOMENTUM STRIPPED OUT" : ""}`,
  "",
  `Generated: ${new Date().toISOString()} · ${tapes.length} coins · ${moments.length} moments · ` +
    `window ${WINDOW} moments · min trailing ${MIN_TRAIL} · cost ${COST * 10000} bps · fitted 0-75%`,
  "",
  "score(coin) = mean over the votes firing on it of (side × that vote's trailing",
  "cross-sectional spread), the spread from closed moments only. No fixed weights,",
  "no dilution by votes that say nothing.",
  "",
  "| Segment | moments | IC | top 5 / trade | bottom 5 | universe |",
  "| --- | ---: | ---: | ---: | ---: | ---: |",
  `| fitted | ${res.fit.ic.length} | ${icf(avg(res.fit.ic))} | ${pct(avg(res.fit.top))} | ${pct(avg(res.fit.bottom))} | ${pct(avg(res.fit.uni))} |`,
  `| holdout | ${res.hold.ic.length} | ${icf(avg(res.hold.ic))} | ${pct(avg(res.hold.top))} | ${pct(avg(res.hold.bottom))} | ${pct(avg(res.hold.uni))} |`,
  "",
  "For comparison, the live composition on this tape: IC 0.036 fitted / −0.003 holdout,",
  "top 5 +0.000% fitted / −0.363% holdout, universe −0.354% / −0.357%.",
  "",
  "Read-only research; nothing here is wired into the app.",
  "",
];
await Deno.writeTextFile(
  RESIDUAL ? "vps/CONDITIONAL_RESIDUAL_RESULTS.md"
    : BASELINE ? "vps/CONDITIONAL_BASELINE_RESULTS.md"
    : "vps/CONDITIONAL_SCORE_RESULTS.md",
  lines.join("\n"),
);
console.log(lines.join("\n"));
