// vps/pattern_event_study.ts — the power test for a sparse vote.
//
// A vote that fires on a handful of coins at a moment cannot be priced by the
// cross-sectional spread: with three coins a side the spread is mostly noise and
// a real edge fails the screen for lack of moments. This is the test that does
// have power on a sparse event: POOL every fire on every coin and ask whether the
// coin it fired on beat the universe over the next H bars, in the direction it
// voted.
//
//   excess = direction × (that coin's forward return − the mean forward return
//            of every coin trading at that same timestamp)
//
// Coins are aligned by timestamp (the tapes start in different years), the split
// between fitted and holdout is by date, and the null is a block permutation of
// each coin's own vote series (blocks of 2H bars, so firing clustering is kept
// and only alignment with the future is destroyed).
//
//   deno run --allow-read vps/pattern_event_study.ts --name triangle_break \
//     --symbols <list> --timeframes 4h,1h --holds 6,12,24 --perms 1000
//
// Read-only research: cached public candles, no keys, no orders.
import { INDICATORS, type Candle } from "../base44/shared/ranking_indicators.ts";

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const names = argValue("--name", "triangle_break").split(",").map((s) => s.trim()).filter(Boolean);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT"];
const timeframes = argValue("--timeframes", "4h,1h").split(",").map((s) => s.trim());
const holds = argValue("--holds", "6,12,24").split(",").map((s) => Number(s.trim())).filter((n) => n > 0);
const perms = Number(argValue("--perms", "1000")) || 1000;
const SEED = 20261223;
const INTERVAL_MS: Record<string, number> = { "1h": 3600000, "4h": 14400000, "1d": 86400000 };

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// deterministic PRNG so the null is reproducible
let seed = SEED;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

const lines: string[] = [
  `# Pooled event test — ${names.join(", ")}`,
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · holds ${holds.join("/")} bars · ` +
    `${perms} block permutations`,
  "",
];

for (const tf of timeframes) {
  const tapes: { symbol: string; candles: Candle[]; votes: Map<string, Int8Array>; at: Map<number, number> }[] = [];
  for (const s of symbols) {
    try {
      const cs: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
      if (cs.length < 600) continue;
      const at = new Map<number, number>();
      cs.forEach((c, i) => at.set(c.t, i));
      const votes = new Map<string, Int8Array>();
      for (const nm of names) {
        const ind = INDICATORS.find((i) => i.name === nm);
        if (!ind) throw new Error(`no vote named ${nm}`);
        votes.set(nm, ind.votes(cs));
      }
      tapes.push({ symbol: s, candles: cs, votes, at });
    } catch { /* not cached */ }
  }
  if (tapes.length < 8) { lines.push(`## ${tf}`, "", `only ${tapes.length} coins cached — skipped`, ""); continue; }

  const timeline = [...new Set(tapes.flatMap((t) => t.candles.map((c) => c.t)))].sort((a, b) => a - b);
  const cutT = timeline[Math.floor(timeline.length * 0.75)];
  lines.push(`## ${tf}`, "", `${tapes.length} coins · ${timeline.length} bars on the union timeline · ` +
    `fitted before ${new Date(cutT).toISOString().slice(0, 10)}`, "");

  for (const H of holds) {
    const stepMs = INTERVAL_MS[tf] * H;
    // the universe's mean forward return at each timestamp
    const uni = new Map<number, number>();
    for (const t of timeline) {
      const rs: number[] = [];
      for (const tape of tapes) {
        const i0 = tape.at.get(t);
        const i1 = tape.at.get(t + stepMs);
        if (i0 === undefined || i1 === undefined) continue;
        rs.push(tape.candles[i1].c / tape.candles[i0].c - 1);
      }
      if (rs.length >= 8) uni.set(t, mean(rs));
    }

    lines.push(`### hold ${H} bars`, "");
    for (const nm of names) {
      const obs = { fit: [] as number[], hold: [] as number[] };
      // per coin: the vote at each timestamp (0, ±1) and the universe excess of
      // that coin's forward return at that timestamp
      const votes: Int8Array[] = [];
      const excs: Float64Array[] = [];
      const times: number[][] = [];
      for (let ci = 0; ci < tapes.length; ci++) {
        const tape = tapes[ci];
        const v = tape.votes.get(nm)!;
        const vs: number[] = [], es: number[] = [], ts: number[] = [];
        for (const t of timeline) {
          const i0 = tape.at.get(t);
          const i1 = tape.at.get(t + stepMs);
          if (i0 === undefined || i1 === undefined) continue;
          const u = uni.get(t);
          if (u === undefined) continue;
          const r = tape.candles[i1].c / tape.candles[i0].c - 1;
          vs.push(v[i0]);
          es.push(r - u);
          ts.push(t);
        }
        votes.push(Int8Array.from(vs));
        excs.push(Float64Array.from(es));
        times.push(ts);
        for (let i = 0; i < vs.length; i++) {
          if (vs[i] !== 0) (ts[i] < cutT ? obs.fit : obs.hold).push(vs[i] * es[i]);
        }
      }
      const stat = (xs: number[]) => {
        if (xs.length < 8) return null;
        const m = mean(xs);
        const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
        return { m, t: sd > 0 ? m / (sd / Math.sqrt(xs.length)) : 0, n: xs.length };
      };
      const f = stat(obs.fit), h = stat(obs.hold);
      // pooled mean over every fire, and the same under a block permutation of
      // each coin's vote series (blocks of 2H bars, so clustering is preserved)
      const pooled = (shift: (ci: number, n: number) => Int8Array | null) => {
        let sum = 0, cnt = 0;
        for (let ci = 0; ci < votes.length; ci++) {
          const v = shift(ci, votes[ci].length);
          if (!v) continue;
          const e = excs[ci];
          for (let i = 0; i < v.length; i++) {
            if (v[i] !== 0) { sum += v[i] * e[i]; cnt++; }
          }
        }
        return cnt ? sum / cnt : NaN;
      };
      const obsAll = pooled((ci) => votes[ci]);
      const block = Math.max(2, 2 * H);
      let ge = 0, nullSum = 0, nullN = 0;
      for (let p = 0; p < perms; p++) {
        const mm = pooled((ci, n) => {
          const nb = Math.ceil(n / block);
          const order = [...Array(nb).keys()];
          for (let i = nb - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
          const out = new Int8Array(n);
          for (let dest = 0; dest < n; dest++) {
            const b = order[Math.floor(dest / block)];
            const src = b * block + (dest % block);
            out[dest] = src < n ? votes[ci][src] : 0;
          }
          return out;
        });
        if (Number.isFinite(mm)) { nullSum += mm; nullN++; if (mm >= obsAll) ge++; }
      }
      const p = (1 + ge) / (1 + nullN);
      const bps = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 10000).toFixed(1)}` : "—");
      lines.push(
        `**${nm}** — fitted ${bps(f?.m ?? NaN)} bps (t ${f ? f.t.toFixed(2) : "—"}, n ${f?.n ?? 0}) · ` +
          `holdout ${bps(h?.m ?? NaN)} bps (t ${h ? h.t.toFixed(2) : "—"}, n ${h?.n ?? 0}) · ` +
          `pooled ${bps(obsAll)} bps · block-permutation p ${p.toFixed(3)} · null mean ${bps(nullN ? nullSum / nullN : NaN)}`,
        "",
      );
    }
  }
}

lines.push(
  "## How to read this",
  "",
  "- One observation per fire, pooled across coins: this is the test with power when",
  "  a vote fires on too few coins at a time to form a cross-sectional spread.",
  "- The excess is against the universe at the same timestamp, so a coin that simply",
  "  rode a market move earns nothing here.",
  "- p is a block permutation of each coin's own vote series: it keeps the votes'",
  "  clustering and destroys only their alignment with what came next.",
  "- Read the holdout column as the test and the fitted column as the fit.",
  "",
);
console.log(lines.join("\n"));
await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile(`vps/output/pattern_event_${names.join("_")}.json`, JSON.stringify(names, null, 2));
