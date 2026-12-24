// vps/read_buckets_study.ts — where on the read's distribution does a coin beat the market?
//
// The board is a ranking, so the question is not "is the read right on average"
// but "which rows, when taken, beat holding every coin". This splits the read's
// own score into bands and reports the forward excess return of the coins in each
// band against the universe at the same timestamp, fitted and out of sample, on
// the timestamp-aligned tape.
//
//   deno run --allow-read vps/read_buckets_study.ts --symbols <list> --timeframes 4h,1h --holds 6,12,24
//
// Read-only: cached public candles, no keys, no orders.
import { directionSeries } from "../base44/shared/direction.ts";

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
const step = Number(argValue("--step", "24")) || 24;
const holds = argValue("--holds", "6,12,24").split(",").map((s) => Number(s.trim())).filter((n) => n > 0);
const MIN_PANEL = 20;

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

const BANDS: { label: string; lo: number; hi: number }[] = [
  { label: "read ≤ −60", lo: -Infinity, hi: -60 },
  { label: "−60 < read ≤ −20", lo: -60, hi: -20 },
  { label: "−20 < read < 0", lo: -20, hi: 0 },
  { label: "read = 0", lo: 0, hi: 0 },
  { label: "0 < read < 20", lo: 0, hi: 20 },
  { label: "20 ≤ read < 60", lo: 20, hi: 60 },
  { label: "read ≥ 60", lo: 60, hi: Infinity },
];

function bandOf(score: number) {
  for (const b of BANDS) {
    if (b.lo === 0 && b.hi === 0) { if (score === 0) return b; continue; }
    if (score > b.lo && score <= b.hi) return b;
  }
  return BANDS[BANDS.length - 1];
}

const lines: string[] = [
  "# Which rows of the read's board beat the market?",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · step ${step} bars · holds ${holds.join("/")}`,
  "",
  "Each cell is the mean forward return of the coins in that read band MINUS the",
  "mean forward return of every coin trading at the same timestamp, in basis",
  "points. Positive means those rows beat holding the whole market.",
  "",
];

for (const tf of timeframes) {
  const tapes: { symbol: string; candles: Candle[]; at: Map<number, number>; read: Map<number, number> }[] = [];
  for (const s of symbols) {
    try {
      const cs: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
      if (cs.length < 600) continue;
      const at = new Map<number, number>();
      cs.forEach((c, i) => at.set(c.t, i));
      const read = new Map<number, number>();
      for (const row of directionSeries(cs, { timeframe: tf })) read.set(row.bar, row.score);
      tapes.push({ symbol: s, candles: cs, at, read });
    } catch { /* not cached */ }
  }
  if (tapes.length < 8) { lines.push(`## ${tf}`, "", `only ${tapes.length} coins cached — skipped`, ""); continue; }

  const stepMs = INTERVAL_MS[tf];
  const timeline = [...new Set(tapes.flatMap((t) => t.candles.map((c: Candle) => c.t)))].sort((a, b) => a - b);
  const cutT = timeline[Math.floor(timeline.length * 0.75)];
  lines.push(`## ${tf}`, "", `${tapes.length} coins · ${timeline.length} bars · fitted before ${new Date(cutT).toISOString().slice(0, 10)}`, "");

  for (const H of holds) {
    const acc = BANDS.map(() => ({ f: [] as number[], h: [] as number[] }));
    for (let k = 300; k < timeline.length; k += step) {
      const t = timeline[k];
      const tFwd = t + H * stepMs;
      const rs: { ci: number; score: number | null; r: number }[] = [];
      for (let ci = 0; ci < tapes.length; ci++) {
        const i0 = tapes[ci].at.get(t);
        const i1 = tapes[ci].at.get(tFwd);
        if (i0 === undefined || i1 === undefined) continue;
        const r = tapes[ci].candles[i1].c / tapes[ci].candles[i0].c - 1;
        const sc = tapes[ci].read.get(t);
        rs.push({ ci, score: sc === undefined ? null : sc, r });
      }
      if (rs.length < MIN_PANEL) continue;
      const u = mean(rs.map((x) => x.r));
      for (const x of rs) {
        if (x.score == null) continue;
        const b = bandOf(x.score);
        const idx = BANDS.indexOf(b);
        (t < cutT ? acc[idx].f : acc[idx].h).push(x.r - u);
      }
    }
    lines.push(`### hold ${H} bars`, "");
    lines.push("| Band | fitted bps | n | holdout bps | n |");
    lines.push("| --- | ---: | ---: | ---: | ---: |");
    BANDS.forEach((b, i) => {
      const f = mean(acc[i].f), h = mean(acc[i].h);
      const bps = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 10000).toFixed(1)}` : "—");
      lines.push(`| ${b.label} | ${bps(f)} | ${acc[i].f.length} | ${bps(h)} | ${acc[i].h.length} |`);
    });
    lines.push("");
  }
}

lines.push(
  "## How to read this",
  "",
  "- Excess is against the universe at the same timestamp, so a band that simply",
  "  rode a market move earns nothing here.",
  "- The bands are the read's own score, signed: negative is the short side.",
  "- A band worth ranking on is positive on the holdout AND on the fitted part.",
  "",
);
console.log(lines.join("\n"));
