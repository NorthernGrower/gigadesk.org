// vps/read_rank_study.ts — does the scanner's ranking improve if the read sorts alone?
//
// The scanner's row score is the five desks plus the measured direction read as
// a sixth category (MEASURED_WEIGHT). Measured on the timestamp-aligned tape
// (vps/SECTION_ALIGNMENT.md), the composed score sorts the 4h board BACKWARDS on
// the holdout (IC −0.048, top five −1.28% a trade against −0.84% for the
// universe), while the measured read's own cross-sectional spread is positive on
// both halves. This asks the obvious next question: sort on the read alone, or on
// the desks alone, and does either order the coins better than the full score?
//
// Three keys per coin-moment, from one analyzeCoin call:
//   full   — the live row score and side (desks + read + pattern nudge)
//   desks  — the side the five desks pick without the read (max of long_score,
//            short_score, before the pattern nudge)
//   read   — the measured read's side and its |score| (coins with a silent read
//            are left out of that ranking)
//
//   deno run --allow-read vps/read_rank_study.ts --symbols <list> --timeframes 4h,1h --step 48 --holds 6,12,24
//
// Read-only: cached public candles, no keys, no orders.
import { analyzeCoin } from "../base44/shared/strategy.ts";

const COST = 0.0068;
const BARS_PER_DAY: Record<string, number> = { "1h": 24, "4h": 6, "1d": 1 };
const WARM = 400;
const MAX_WINDOW = 800;
const INTERVAL_MS: Record<string, number> = { "1h": 3600000, "4h": 14400000, "1d": 86400000 };

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT"];
const timeframes = argValue("--timeframes", "4h,1h").split(",").map((s) => s.trim());
const step = Number(argValue("--step", "48")) || 48;
const holds = argValue("--holds", "6,12,24").split(",").map((s) => Number(s.trim())).filter((n) => n > 0);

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
  const rx = rank(xs), ry = rank(ys);
  const mx = rx.reduce((a, b) => a + b, 0) / n, my = ry.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { num += (rx[i] - mx) * (ry[i] - my); dx += (rx[i] - mx) ** 2; dy += (ry[i] - my) ** 2; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : null;
}

const lines: string[] = [
  "# Three ways to sort the scanner's board",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · step ${step} bars · holds ${holds.join("/")} · cost ${COST * 10000} bps`,
  "",
  "full = the live row score; desks = the five desks without the measured read;",
  "read = the measured read's side and |score| only (silent coins left out).",
  "",
];

for (const tf of timeframes) {
  const tapes: { symbol: string; candles: Candle[]; at: Map<number, number> }[] = [];
  for (const s of symbols) {
    try {
      const cs = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
      if (cs.length >= WARM + 200) {
        const at = new Map<number, number>();
        cs.forEach((c: Candle, i: number) => at.set(c.t, i));
        tapes.push({ symbol: s, candles: cs, at });
      }
    } catch { /* not cached */ }
  }
  if (tapes.length < 8) { lines.push(`## ${tf}`, "", `only ${tapes.length} coins cached — skipped`, ""); continue; }

  const stepMs = INTERVAL_MS[tf];
  const timeline = [...new Set(tapes.flatMap((t) => t.candles.map((c: Candle) => c.t)))].sort((a, b) => a - b);
  const cutT = timeline[Math.floor(timeline.length * 0.75)];
  lines.push(`## ${tf}`, "", `${tapes.length} coins · ${timeline.length} bars · fitted before ${new Date(cutT).toISOString().slice(0, 10)}`, "");

  interface Row {
    t: number; full: number; fullSide: string;
    desks: number; desksSide: string;
    read: number; readSide: string;
    readConv: number; readGate: number; readGateSide: string;
    fwd: Map<number, number>;
  }
  const rows: Row[] = [];
  for (let k = WARM; k < timeline.length; k += step) {
    const t = timeline[k];
    for (const tape of tapes) {
      const i0 = tape.at.get(t);
      if (i0 === undefined || i0 < WARM) continue;
      const window = tape.candles.slice(Math.max(0, i0 + 1 - MAX_WINDOW), i0 + 1);
      const coin = { symbol: tape.symbol.replace("USDT", ""), name: tape.symbol, market_cap: 0, change24h: 0, change7d: 0, volume24h: 0 };
      let row: any = null;
      try { row = analyzeCoin(coin, window, { barsPerDay: BARS_PER_DAY[tf] || 24, timeframe: tf }); } catch { row = null; }
      if (!row || !Number.isFinite(row.score) || !row.side) continue;
      const desksSide = row.long_score >= row.short_score ? "long" : "short";
      const desks = Math.max(Number(row.long_score), Number(row.short_score));
      const mr = row.measured_read;
      const read = mr && Number.isFinite(mr.score) ? Number(mr.score) : 0;
      const readSide = read > 0 ? "long" : read < 0 ? "short" : "none";
      const conviction = mr && Number.isFinite(mr.conviction) ? Number(mr.conviction) : 0;
      const fwd = new Map<number, number>();
      for (const H of holds) {
        const i1 = tape.at.get(t + H * stepMs);
        if (i1 !== undefined) fwd.set(H, tape.candles[i1].c / tape.candles[i0].c - 1);
      }
      rows.push({
        t, full: Number(row.score), fullSide: row.side, desks, desksSide, read: Math.abs(read), readSide,
        readConv: Math.abs(read) * (conviction / 100), readGate: Math.abs(read), readGateSide: Math.abs(read) >= 20 ? readSide : "none",
        fwd,
      });
    }
  }
  lines.push(`rows: ${rows.length} coin-moments`, "");

  const byMoment = new Map<number, Row[]>();
  for (const r of rows) { const a = byMoment.get(r.t) ?? []; a.push(r); byMoment.set(r.t, a); }

  const keys: { name: string; pick: (r: Row) => { score: number; side: string } | null }[] = [
    { name: "full", pick: (r) => ({ score: r.full, side: r.fullSide }) },
    { name: "desks", pick: (r) => ({ score: r.desks, side: r.desksSide }) },
    { name: "read", pick: (r) => (r.readSide === "none" ? null : { score: r.read, side: r.readSide }) },
    // idea 1: weight the read by its own conviction
    { name: "read_conv", pick: (r) => (r.readSide === "none" ? null : { score: r.readConv, side: r.readSide }) },
    // idea 2: rank on the read only when it clears the ±20 direction threshold
    { name: "read_gate20", pick: (r) => (r.readGateSide === "none" ? null : { score: r.readGate, side: r.readGateSide }) },
    // idea 3: the long side only, strongest read first (vps/BUCKETS: the read ≥ 60
    // long band is the one band positive on both halves of the 4h tape)
    { name: "read_long", pick: (r) => (r.readSide === "long" ? { score: r.read, side: "long" } : null) },
  ];

  for (const H of holds) {
    lines.push(`### hold ${H} bars`, "");
    lines.push("| Key | Segment | moments | IC | top 5 / trade | bottom 5 / trade | universe / trade | top-5 hit |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const key of keys) {
      const seg = {
        f: { ics: [] as number[], top: 0, topN: 0, bot: 0, botN: 0, all: 0, allN: 0, wins: 0 },
        h: { ics: [] as number[], top: 0, topN: 0, bot: 0, botN: 0, all: 0, allN: 0, wins: 0 },
      };
      for (const [t, rs] of byMoment) {
        const picks: { score: number; signed: number }[] = [];
        for (const r of rs) {
          const f = r.fwd.get(H);
          if (f === undefined) continue;
          const p = key.pick(r);
          if (!p) continue;
          picks.push({ score: p.score, signed: p.side === "long" ? f : -f });
        }
        if (picks.length < 8) continue;
        const ic = spearman(picks.map((p) => p.score), picks.map((p) => p.signed));
        const s = t < cutT ? seg.f : seg.h;
        if (ic != null) s.ics.push(ic);
        const order = picks.map((p, i) => [p.score, i] as [number, number]).sort((a, b) => b[0] - a[0]);
        const k5 = Math.min(5, Math.floor(order.length / 5));
        for (let i = 0; i < k5; i++) {
          const v = picks[order[i][1]].signed - COST;
          s.top += v; s.topN++; if (v > 0) s.wins++;
        }
        for (let i = 0; i < k5; i++) { s.bot += picks[order[order.length - 1 - i][1]].signed - COST; s.botN++; }
        for (const p of picks) { s.all += p.signed - COST; s.allN++; }
      }
      const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
      const pc = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(3)}%` : "—");
      const icf = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "—");
      for (const [label, s] of [["fitted", seg.f], ["holdout", seg.h]] as [string, typeof seg.f][]) {
        lines.push(`| ${key.name} | ${label} | ${s.ics.length} | ${icf(avg(s.ics))} | ${pc(s.topN ? s.top / s.topN : NaN)} | ` +
          `${pc(s.botN ? s.bot / s.botN : NaN)} | ${pc(s.allN ? s.all / s.allN : NaN)} | ${(s.topN ? (s.wins / s.topN) * 100 : NaN).toFixed(1)}% |`);
      }
    }
    lines.push("");
  }
}

lines.push(
  "## How to read this",
  "",
  "- IC is the Spearman rank correlation between the sort key and the signed forward",
  "  return of the side that key picks, per moment, averaged. Positive and staying",
  "  positive on the holdout is a ranking worth sorting by.",
  "- top 5 is what the board would pay taking its highest rows, after 68 bps.",
  "- read alone: coins where the read is silent are not ranked at all.",
  "",
);
console.log(lines.join("\n"));
