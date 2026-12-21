// vps/scanner_measured_study.ts — does the measured direction read improve the scanner's hit rate?
//
// The scanner's score carries the measured direction read on 1h, 4h and 1d
// (strategy.ts: directionRead from the wide tape's tables, an additive nudge of
// at most ±8 points — never a gate, never a side change). The tables were
// measured at 54.1% (1h) and 53.3% (4h) hit rates and pay +0.934% a trade on
// the daily, but the scanner's own score has never been measured with the
// nudge in and out on the same bars. This pass replays analyzeCoin both ways:
// the same picks, the same sides, scored with and without the read, and asks
// the only question the desk cares about — does the picked side actually happen?
//
// For each pick the hit is the close H bars later on the picked side of the
// signal close; the return is side-adjusted and net of the 68 bps round trip.
// The comparison that means something is the set the scanner flags (score at or
// over the signal bar) and the top tenth it ranks — the read can only help by
// moving picks in and out of those, since it never changes the side.
//
//   deno run --allow-read --allow-write vps/scanner_measured_study.ts --timeframes 4h,1h
//
// Read-only: it reads the cache the significance pass built; no keys, no orders.
import { analyzeCoin } from "../base44/shared/strategy.ts";

const COST = 0.0068; // 68 bps round trip, as everywhere in this folder
const WINDOW = 300; // bars analyzeCoin reads: scanBoard fetches 300
const TAPE_BARS: Record<string, number> = { "1h": 17520, "4h": 4380, "1d": 730 }; // the last two years
const STEP: Record<string, number> = { "1h": 30, "4h": 12, "1d": 2 }; // bars between samples
const HOLD = 12; // bars after the signal the pick is judged on
const SIGNAL_BAR = 62; // the score persistSignals flags at
const TIER = 70; // the hot tier
const SPLITS = ["train", "val", "oos"] as const;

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

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }
type Split = (typeof SPLITS)[number];
interface Pick {
  split: Split;
  side: number;
  scoreBase: number;
  scoreRead: number;
  points: number;
  hit: number;
  ret: number;
}

function summary(rows: Pick[]) {
  if (!rows.length) return { n: 0, hit: 0, net: 0 };
  let hits = 0, net = 0;
  for (const r of rows) {
    hits += r.hit;
    net += r.ret - COST;
  }
  return { n: rows.length, hit: (hits / rows.length) * 100, net: (net / rows.length) * 100 };
}
const fmt = (s: { n: number; hit: number; net: number }) =>
  `n=${String(s.n).padStart(5)} hit=${s.hit.toFixed(2).padStart(6)}%  net=${s.net.toFixed(3).padStart(7)}%`;

const lines: string[] = [
  "# Does the measured direction read improve the scanner's hit rate?",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · Binance public klines`,
  `from the shared cache, no keys, no orders · score read with the measured direction`,
  `read on 1h/4h only against the same score without it, on the same bars · hit = the`,
  `close ${HOLD} bars later on the picked side of the signal close · return net of 68 bps`,
  "",
];
const json: Record<string, unknown> = {
  generated_at: new Date().toISOString(), window: WINDOW, hold: HOLD,
  signal_bar: SIGNAL_BAR, tier: TIER, cost: COST, timeframes: {},
};

for (const tf of timeframes) {
  if (!TAPE_BARS[tf]) continue;
  const bpd = tf === "1h" ? 24 : tf === "4h" ? 6 : 1;
  const picks: Pick[] = [];
  let coinCount = 0;
  for (const symbol of symbols) {
    let bars: Candle[] = [];
    try { bars = JSON.parse(Deno.readTextFileSync(`vps/output/cache/${symbol}_${tf}.json`)); }
    catch { continue; }
    if (bars.length < WINDOW + 1 + HOLD) continue;
    coinCount++;
    const tapeStart = Math.max(WINDOW - 1, bars.length - TAPE_BARS[tf]);
    const coin = {
      symbol: symbol.replace("USDT", ""), name: symbol, market_cap: 1e10,
      volume24h: 1e8, change24h: 0, change7d: 0,
    };
    for (let i = tapeStart; i < bars.length - HOLD; i += STEP[tf]) {
      const window = bars.slice(i - WINDOW + 1, i + 1);
      const ctx = { medianChange24h: 0, dailyTargetPct: 2, barsPerDay: bpd, confluenceV2: true };
      const base = analyzeCoin(coin, window, ctx);
      if (!base) continue;
      const read = analyzeCoin(coin, window, { ...ctx, timeframe: tf });
      if (!read) continue;
      const side = base.side === "short" ? -1 : 1;
      const move = bars[i + HOLD].c / bars[i].c - 1;
      const frac = (i - tapeStart) / (bars.length - HOLD - tapeStart);
      const split: Split = frac < 0.5 ? "train" : frac < 0.75 ? "val" : "oos";
      picks.push({
        split, side,
        scoreBase: base.score,
        scoreRead: read.score,
        points: Number(read.measured_read?.points) || 0,
        hit: side * move > 0 ? 1 : 0,
        ret: side * move,
      });
    }
  }
  if (!picks.length) continue;

  lines.push(`## ${tf} — ${coinCount} coins, ${picks.length} picks`, "");
  lines.push("| Set | Scored | Split | n | Hit rate | Net / trade |", "| --- | --- | --- | ---: | ---: | ---: |");

  const defs: [string, (p: Pick, get: (p: Pick) => number) => boolean][] = [
    ["flagged", () => true],
    [`flag (score >= ${SIGNAL_BAR})`, (p, get) => get(p) >= SIGNAL_BAR],
    [`hot (score >= ${TIER})`, (p, get) => get(p) >= TIER],
  ];
  const out: Record<string, unknown> = {};
  for (const [label, keep] of defs) {
    const rows: Record<string, unknown> = {};
    for (const by of ["base", "read"] as const) {
      const get = (p: Pick) => (by === "base" ? p.scoreBase : p.scoreRead);
      const set = picks.filter((p) => keep(p, get));
      rows[by] = {};
      for (const s of [...SPLITS, "all"] as (Split | "all")[]) {
        const sub = set.filter((p) => s === "all" || p.split === s);
        const sum = summary(sub);
        (rows[by] as Record<string, unknown>)[s] = sum;
        lines.push(`| ${label} | ${by} | ${s} | ${sum.n} | ${sum.hit.toFixed(2)}% | ${sum.net.toFixed(3)}% |`);
      }
    }
    out[label] = rows;
    lines.push("");
  }

  // the read's own agreement: picks where it points with the side against those
  // where it argues against it — the one per-pick check the nudge rests on
  const withRead = picks.filter((p) => p.points !== 0);
  lines.push(`### The measured read's direction on these picks`, "");
  lines.push("| Read | n | Hit rate | Net / trade |", "| --- | ---: | ---: | ---: |");
  for (const [label, keep] of [
    ["supports the side", (p: Pick) => p.points > 0],
    ["argues against the side", (p: Pick) => p.points < 0],
  ] as [string, (p: Pick) => boolean][]) {
    const s = summary(withRead.filter(keep));
    lines.push(`| ${label} | ${s.n} | ${s.hit.toFixed(2)}% | ${s.net.toFixed(3)}% |`);
  }
  lines.push("");

  // the ranking question: the top tenth by score, which the read re-orders
  lines.push(`### The top tenth by score`, "");
  lines.push("| Scored | Split | n | Hit rate | Net / trade |", "| --- | --- | ---: | ---: | ---: |");
  const topTenth: Record<string, unknown> = {};
  for (const by of ["base", "read"] as const) {
    const get = (p: Pick) => (by === "base" ? p.scoreBase : p.scoreRead);
    const res: Record<string, unknown> = {};
    for (const s of [...SPLITS, "all"] as (Split | "all")[]) {
      const sub = picks.filter((p) => s === "all" || p.split === s).sort((a, b) => get(b) - get(a));
      const top = sub.slice(0, Math.max(1, Math.floor(sub.length / 10)));
      const sum = summary(top);
      res[s] = sum;
      lines.push(`| ${by} | ${s} | ${sum.n} | ${sum.hit.toFixed(2)}% | ${sum.net.toFixed(3)}% |`);
    }
    topTenth[by] = res;
  }
  lines.push("");

  const b62 = summary(picks.filter((p) => p.scoreBase >= SIGNAL_BAR));
  const r62 = summary(picks.filter((p) => p.scoreRead >= SIGNAL_BAR));
  const b70 = summary(picks.filter((p) => p.scoreBase >= TIER));
  const r70 = summary(picks.filter((p) => p.scoreRead >= TIER));
  lines.push(
    `The scanned set (score >= ${SIGNAL_BAR}): base ${fmt(b62)} → read ${fmt(r62)} ` +
      `(hit ${(r62.hit - b62.hit >= 0 ? "+" : "")}${(r62.hit - b62.hit).toFixed(2)} pts).`,
    `The hot tier (score >= ${TIER}): base ${fmt(b70)} → read ${fmt(r70)} ` +
      `(hit ${(r70.hit - b70.hit >= 0 ? "+" : "")}${(r70.hit - b70.hit).toFixed(2)} pts).`,
    "",
  );

  (json.timeframes as Record<string, unknown>)[tf] = {
    coins: coinCount, picks: picks.length, sets: out, top_tenth: topTenth,
    read_direction: {
      with: summary(withRead.filter((p) => p.points > 0)),
      against: summary(withRead.filter((p) => p.points < 0)),
    },
  };
}

lines.push(
  "## How to read this",
  "",
  "- A pick's side is the scanner's, and the measured read never changes a side; it",
  "  only moves the score by at most ±8 points. So only the sets the score flags or",
  "  ranks can show a difference — the flagged set and the top tenth.",
  "- Hit is whether the close 12 bars later was on the picked side of the signal",
  "  close. Net is the side-adjusted return over those 12 bars, less the 68 bps",
  "  round trip.",
  "- The measured read supports the side when its points are positive on the pick",
  "  (the read agrees with the scanner), and argues against it when they are",
  "  negative. A scanner pick is never gated on it.",
  "",
  "This is measurement, not a signal. It places no orders and holds no keys.",
);

await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/output/scanner_measured.json", JSON.stringify(json, null, 2));
await Deno.writeTextFile("vps/SCANNER_MEASURED_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
