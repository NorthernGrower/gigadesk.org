// Composed-engine check for the review batch (vps/REVIEW_RESULTS.md).
//
// Scores the live engine (direction.ts's WEIGHTS_BY_TF[tf] at its ±20 thresholds)
// against the same bars with one kept candidate appended at weight 8: a vote that
// passed the leaderboard on its own still has to lift the composed read, because
// a vote that duplicates what the engine already holds scores well alone and adds
// nothing together. Same tape, same 50/25/25 per-symbol split, same ruler
// (hit-rate edge vs base rate, mean over N=3/5/10).
//
//   deno run --allow-read vps/review_composed.ts
//
// It reads the cached bars the replay wrote (vps/output/cache/) and changes nothing.
// Connors RSI was wired into the 1h table after this check (2026-12-17); a
// candidate already in the table is skipped rather than added twice.
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";

type Candle = { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number };
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const TFS = ["1d", "4h", "1h"];
const PRIMARY_NS = [3, 5, 10];
const CAND: Record<string, string[]> = {
  "1d": ["cmo_14", "schaff_trend_cycle"],
  "4h": ["fisher_9", "connors_rsi"],
  "1h": ["fisher_9", "connors_rsi"],
};
const W_CAND = 8;

function bucket() { return { signals: 0, hits: 0, up: 0, down: 0, upHit: 0, downHit: 0 }; }

async function edgesFor(tf: string, candName: string | null) {
  const table = WEIGHTS_BY_TF[tf];
  const members = table.map(([name, w]) => ({
    w, votes: INDICATORS.find((i) => i.name === name)!.votes,
  }));
  const cand = candName ? INDICATORS.find((i) => i.name === candName)!.votes : null;
  const stats: Record<string, Record<number, any>> = { train: {}, validation: {}, oos: {} };
  const base: Record<string, Record<number, { bars: number; up: number }>> = { train: {}, validation: {}, oos: {} };
  for (const seg of ["train", "validation", "oos"]) {
    for (const n2 of PRIMARY_NS) { stats[seg][n2] = bucket(); base[seg][n2] = { bars: 0, up: 0 }; }
  }
  for (const sym of SYMBOLS) {
    const candles: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${sym}_${tf}.json`));
    const n = candles.length;
    const closes = candles.map((c) => c.c);
    const series = members.map((m) => m.votes(candles));
    const cv = cand ? cand(candles) : null;
    const sig = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k < members.length; k++) s += members[k].w * series[k][i];
      if (cv) s += W_CAND * cv[i];
      sig[i] = s >= 20 ? 1 : s <= -20 ? -1 : 0;
    }
    for (let i = 0; i < n; i++) {
      const seg = i < n * 0.5 ? "train" : i < n * 0.75 ? "validation" : "oos";
      for (const n2 of PRIMARY_NS) {
        if (i + n2 >= n) continue;
        const up = closes[i + n2] > closes[i];
        base[seg][n2].bars++;
        if (up) base[seg][n2].up++;
        const v = sig[i];
        if (!v) continue;
        const b = stats[seg][n2];
        const hit = v > 0 ? up : !up;
        b.signals++;
        if (hit) b.hits++;
        if (v > 0) { b.up++; if (hit) b.upHit++; } else { b.down++; if (hit) b.downHit++; }
      }
    }
  }
  const out: Record<string, { edge: number; signals: number }> = {};
  for (const seg of ["train", "validation", "oos"]) {
    let sum = 0;
    let signals = 0;
    for (const n2 of PRIMARY_NS) {
      const b = stats[seg][n2];
      const bs = base[seg][n2];
      if (!b.signals || !bs.bars) continue;
      const upFrac = bs.up / bs.bars;
      const baseRate = (upFrac * b.up + (1 - upFrac) * b.down) / b.signals;
      const hitRate = (b.upHit + b.downHit) / b.signals;
      sum += (hitRate - baseRate) * 100;
      if (n2 === 10) signals = b.signals;
    }
    out[seg] = { edge: sum / PRIMARY_NS.length, signals };
  }
  return out;
}

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}`;
const lines: string[] = [];
lines.push(`tf | rule | train | val | oos | train n / val n`);
for (const tf of TFS) {
  const eng = await edgesFor(tf, null);
  lines.push(`${tf} | engine | ${pct(eng.train.edge)} | ${pct(eng.validation.edge)} | ${pct(eng.oos.edge)} | ${eng.train.signals} / ${eng.validation.signals}`);
  for (const name of CAND[tf]) {
    if (WEIGHTS_BY_TF[tf].some(([n]) => n === name)) {
      lines.push(`${tf} | engine + ${name} @${W_CAND} | already in the table (wired after the check) — skipped`);
      continue;
    }
    const c = await edgesFor(tf, name);
    lines.push(`${tf} | engine + ${name} @${W_CAND} | ${pct(c.train.edge)} | ${pct(c.validation.edge)} | ${pct(c.oos.edge)} | ${c.train.signals} / ${c.validation.signals}`);
  }
}
console.log(lines.join("\n"));
