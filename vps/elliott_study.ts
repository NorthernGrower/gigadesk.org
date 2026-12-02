// Does a rule-checked Elliott count say where the market is going? Run with
//   deno run --allow-read vps/elliott_study.ts
//
// The desk's own read (shared/confluence.ts, elliottRead) counts alternating
// swings and calls 2-3 aligned ones an impulse, 4+ a late one. The 10 published
// rules of the wave principle are harder than that: wave 2 may never pass the
// start of wave 1, wave 4 may never overlap the end of wave 1, wave 3 may never
// be the shortest, and waves 1, 3 and 5 are never extended together. This reads
// the last five swings as a candidate impulse, keeps only the ones that satisfy
// those rules, and measures what the market did next — against the same bars,
// and against the desk's current label on the same bars.

import { pivots } from "../base44/shared/indicators.ts";
import { elliottRead } from "../base44/shared/confluence.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Piv = { i: number; price: number; kind: "high" | "low" };

const DIR = "/root/candlestick-research/data/raw/kraken";
const LOOKBACK = 2;
const SYMBOLS = ["ADAUSD", "ALGOUSD", "ATOMUSD", "BCHUSD", "DOTUSD", "ETHUSD", "LINKUSD", "LTCUSD", "SOLUSD", "XRPUSD", "XTZUSD"];

function load(symbol: string): Bar[] {
  return Deno.readTextFileSync(`${DIR}/${symbol}_1440.csv`)
    .trim()
    .split("\n")
    .map((line) => line.split(","))
    .map((p) => ({ t: Number(p[0]) * 1000, o: Number(p[1]), h: Number(p[2]), l: Number(p[3]), c: Number(p[4]), v: Number(p[5]) || 0 }))
    .filter((b) => b.c > 0 && b.h >= b.l)
    .sort((a, b) => a.t - b.t);
}

/** Alternating swings: two highs in a row keep the higher one, lows the lower. */
function alternate(list: Piv[]): Piv[] {
  const out: Piv[] = [];
  for (const p of list) {
    const prev = out[out.length - 1];
    if (prev && prev.kind === p.kind) {
      if ((p.kind === "high" && p.price > prev.price) || (p.kind === "low" && p.price < prev.price)) out[out.length - 1] = p;
    } else out.push(p);
  }
  return out;
}

const len = (a: Piv, b: Piv) => Math.abs(b.price - a.price);

/**
 * The impulse rules that can be checked on five swings. `start` is the origin of
 * wave 1, `w1..w4` the ends of waves 1 to 4.
 *   R6 wave 3 moves beyond the start of wave 1
 *   R7 wave 2 never moves beyond the start of wave 1
 *   R9 wave 4 never moves beyond the end of wave 1
 *   R8 wave 3 is never the shortest  (needs wave 5, checked by the caller)
 */
function impulseRules(w: Piv[], up: boolean) {
  const [start, w1, w2, w3, w4] = w;
  const beyond = (a: number, b: number) => (up ? a > b : a < b);
  const r6 = beyond(w3.price, start.price);
  const r7 = beyond(w2.price, start.price);
  const r9 = beyond(w4.price, w1.price);
  return { r6, r7, r9, valid: r6 && r7 && r9 };
}

type Row = { label: string; fwd10: number; fwd20: number };
const rows: Row[] = [];
const base: { fwd10: number; fwd20: number }[] = [];

for (const symbol of SYMBOLS) {
  let bars: Bar[];
  try {
    bars = load(symbol);
  } catch {
    continue;
  }
  if (bars.length < 300) continue;
  const piv = alternate(pivots(bars, LOOKBACK));
  const fwd = (from: number, n: number) => {
    const j = Math.min(bars.length - 1, from + n);
    if (j <= from) return null;
    return ((bars[j].c - bars[from].c) / bars[from].c) * 100;
  };
  // the baseline: every bar, so the labels are read against the tape itself
  for (let i = 100; i < bars.length - 21; i++) {
    const a = fwd(i, 10);
    const b = fwd(i, 20);
    if (a != null && b != null) base.push({ fwd10: a, fwd20: b });
  }
  for (let k = 4; k < piv.length; k++) {
    const w = piv.slice(k - 4, k + 1);
    const up = w[0].kind === "low";
    // a swing is only known LOOKBACK bars after it prints
    const known = w[4].i + LOOKBACK;
    if (known >= bars.length - 21) continue;
    const a = fwd(known, 10);
    const b = fwd(known, 20);
    if (a == null || b == null) continue;
    const rules = impulseRules(w, up);
    const wave3Longest = len(w[2], w[3]) >= Math.max(len(w[0], w[1]), len(w[3], w[4]) * 0.8);
    // what the desk calls the same bar today
    const known4 = piv.filter((p) => p.i <= known);
    const deskLabel = elliottRead(known4, up ? 1 : -1).scenario || "none";
    if (rules.valid) rows.push({ label: `impulse after wave 4 (${up ? "up" : "down"})`, fwd10: a, fwd20: b });
    if (rules.valid && wave3Longest) rows.push({ label: `  ...and wave 3 the longest`, fwd10: a, fwd20: b });
    rows.push({ label: `desk today: ${deskLabel}`, fwd10: a, fwd20: b });
  }
  // three swings: waves 1 and 2 done, wave 3 next (R7 only is checkable)
  for (let k = 2; k < piv.length; k++) {
    const w = piv.slice(k - 2, k + 1);
    const up = w[0].kind === "low";
    const known = w[2].i + LOOKBACK;
    if (known >= bars.length - 21) continue;
    const a = fwd(known, 10);
    const b = fwd(known, 20);
    if (a == null || b == null) continue;
    const ok = up ? w[2].price > w[0].price : w[2].price < w[0].price;
    if (ok) rows.push({ label: `waves 1-2 done, wave 3 next (${up ? "up" : "down"})`, fwd10: a, fwd20: b });
  }
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : 0);
const share = (xs: number[]) => (xs.length ? xs.filter((x) => x > 0).length / xs.length : 0);

console.log(`bars sampled ${base.length}; forward from the bar each label is known at\n`);
console.log("label                                         n   fwd10%  fwd20%  win20%");
console.log(
  "all bars (baseline)".padEnd(45),
  String(base.length).padStart(4),
  mean(base.map((b) => b.fwd10)).toFixed(2).padStart(7),
  mean(base.map((b) => b.fwd20)).toFixed(2).padStart(7),
  (100 * share(base.map((b) => b.fwd20))).toFixed(1).padStart(6),
);
const labels = [...new Set(rows.map((r) => r.label))];
for (const label of labels) {
  const rs = rows.filter((r) => r.label === label);
  if (rs.length < 8) continue;
  console.log(
    label.padEnd(45),
    String(rs.length).padStart(4),
    mean(rs.map((r) => r.fwd10)).toFixed(2).padStart(7),
    mean(rs.map((r) => r.fwd20)).toFixed(2).padStart(7),
    (100 * share(rs.map((r) => r.fwd20))).toFixed(1).padStart(6),
  );
}
