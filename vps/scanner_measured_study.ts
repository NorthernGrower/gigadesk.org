// vps/scanner_measured_study.ts — does the measured read, as its own vote, improve the scanner?
//
// The scanner's score now weighs the measured direction read as a sixth
// category on 1h, 4h and 1d (strategy.ts: MEASURED_WEIGHT = 0.2 — the five
// desks scaled to 0.8, the read's own category at 0.2). It moves a side's
// score by up to 20 points and can change the side the scanner picks; the
// earlier nudge (±8 points, side never changed) moved nothing. This pass
// replays analyzeCoin both ways on the same bars and asks the question the
// desk cares about — does the picked side actually happen?
//
// For each pick the hit is the close 12 bars later on the picked side of the
// signal close; the return is side-adjusted and net of the 68 bps round trip.
// The comparison is the set the scanner flags (score at or over the signal
// bar), the hot tier, the top tenth it ranks, and the read's own vote when
// it is decisive (|score| >= 20).
//
//   deno run --allow-read --allow-write vps/scanner_measured_study.ts --timeframes 4h,1h,1d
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
const VOTE = 20; // the direction read's own vote threshold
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
  scoreBase: number;
  scoreRead: number;
  hitBase: number;
  hitRead: number;
  retBase: number;
  retRead: number;
  readScore: number;
  readVoteHit: number;
  readVoteRet: number;
}

function summary(rows: Pick[], by: "base" | "read") {
  if (!rows.length) return { n: 0, hit: 0, net: 0 };
  let hits = 0, net = 0;
  for (const r of rows) {
    hits += by === "base" ? r.hitBase : r.hitRead;
    net += (by === "base" ? r.retBase : r.retRead) - COST;
  }
  return { n: rows.length, hit: (hits / rows.length) * 100, net: (net / rows.length) * 100 };
}
const fmt = (s: { n: number; hit: number; net: number }) =>
  `n=${String(s.n).padStart(5)} hit=${s.hit.toFixed(2).padStart(6)}%  net=${s.net.toFixed(3).padStart(7)}%`;

const lines: string[] = [
  "# Does the measured direction read, as its own vote, improve the scanner?",
  "",
  `Generated: ${new Date().toISOString()} · ${symbols.length} coins · Binance public klines`,
  "from the shared cache, no keys, no orders · score with the read as its own vote",
  "(a sixth category on 1h/4h/1d, weight 0.2) against the same score without it, on",
  `the same bars, each set's hit measured on its own picked side · hit = the close ${HOLD} bars`,
  "later on the picked side of the signal close · return net of 68 bps",
  "",
];
const json: Record<string, unknown> = {
  generated_at: new Date().toISOString(), window: WINDOW, hold: HOLD,
  signal_bar: SIGNAL_BAR, tier: TIER, read_vote: VOTE, cost: COST, timeframes: {},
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
      const sideBase = base.side === "short" ? -1 : 1;
      const sideRead = read.side === "short" ? -1 : 1;
      const move = bars[i + HOLD].c / bars[i].c - 1;
      const readScore = Number(read.measured_read?.score) || 0;
      const readVote = Math.abs(readScore) >= VOTE ? Math.sign(readScore) : 0;
      const frac = (i - tapeStart) / (bars.length - HOLD - tapeStart);
      const split: Split = frac < 0.5 ? "train" : frac < 0.75 ? "val" : "oos";
      picks.push({
        split,
        scoreBase: base.score,
        scoreRead: read.score,
        hitBase: sideBase * move > 0 ? 1 : 0,
        hitRead: sideRead * move > 0 ? 1 : 0,
        retBase: sideBase * move,
        retRead: sideRead * move,
        readScore,
        readVoteHit: readVote === 0 ? 0 : readVote * move > 0 ? 1 : 0,
        readVoteRet: readVote === 0 ? 0 : readVote * move,
      });
    }
  }
  if (!picks.length) continue;

  lines.push(`## ${tf} — ${coinCount} coins, ${picks.length} picks`, "");
  lines.push("| Set | Scored | Split | n | Hit rate | Net / trade |", "| --- | --- | --- | ---: | ---: | ---: |");

  const defs: [string, (p: Pick, by: "base" | "read") => boolean][] = [
    ["flagged", () => true],
    [`flag (score >= ${SIGNAL_BAR})`, (p, by) => (by === "base" ? p.scoreBase : p.scoreRead) >= SIGNAL_BAR],
    [`hot (score >= ${TIER})`, (p, by) => (by === "base" ? p.scoreBase : p.scoreRead) >= TIER],
  ];
  const out: Record<string, unknown> = {};
  for (const [label, keep] of defs) {
    const rows: Record<string, unknown> = {};
    for (const by of ["base", "read"] as const) {
      const set = picks.filter((p) => keep(p, by));
      rows[by] = {};
      for (const s of [...SPLITS, "all"] as (Split | "all")[]) {
        const sub = set.filter((p) => s === "all" || p.split === s);
        const sum = summary(sub, by);
        (rows[by] as Record<string, unknown>)[s] = sum;
        lines.push(`| ${label} | ${by} | ${s} | ${sum.n} | ${sum.hit.toFixed(2)}% | ${sum.net.toFixed(3)}% |`);
      }
    }
    out[label] = rows;
    lines.push("");
  }

  // the read's own vote: the picks where the direction read is decisive
  const voted = picks.filter((p) => Math.abs(p.readScore) >= VOTE);
  lines.push(`### The read's own vote (|score| >= ${VOTE})`, "");
  lines.push("| Scored | n | Hit rate | Net / trade |", "| --- | ---: | ---: | ---: |");
  const voteSummary = (rows: Pick[]) => {
    if (!rows.length) return { n: 0, hit: 0, net: 0 };
    let hits = 0, net = 0;
    for (const r of rows) { hits += r.readVoteHit; net += r.readVoteRet - COST; }
    return { n: rows.length, hit: (hits / rows.length) * 100, net: (net / rows.length) * 100 };
  };
  for (const s of [...SPLITS, "all"] as (Split | "all")[]) {
    const sum = voteSummary(voted.filter((p) => s === "all" || p.split === s));
    lines.push(`| the read's side | ${s} | ${sum.n} | ${sum.hit.toFixed(2)}% | ${sum.net.toFixed(3)}% |`);
  }
  for (const s of [...SPLITS, "all"] as (Split | "all")[]) {
    const sub = picks.filter((p) => (s === "all" || p.split === s) && Math.abs(p.readScore) >= VOTE);
    const sum = summary(sub, "read");
    lines.push(`| the scanner, read in | ${s} | ${sum.n} | ${sum.hit.toFixed(2)}% | ${sum.net.toFixed(3)}% |`);
  }
  lines.push("");

  // the ranking question: the top tenth by score, which the read re-orders
  lines.push("### The top tenth by score", "");
  lines.push("| Scored | Split | n | Hit rate | Net / trade |", "| --- | --- | ---: | ---: | ---: |");
  const topTenth: Record<string, unknown> = {};
  for (const by of ["base", "read"] as const) {
    const get = (p: Pick) => (by === "base" ? p.scoreBase : p.scoreRead);
    const res: Record<string, unknown> = {};
    for (const s of [...SPLITS, "all"] as (Split | "all")[]) {
      const sub = picks.filter((p) => s === "all" || p.split === s).sort((a, b) => get(b) - get(a));
      const top = sub.slice(0, Math.max(1, Math.floor(sub.length / 10)));
      const sum = summary(top, by);
      res[s] = sum;
      lines.push(`| ${by} | ${s} | ${sum.n} | ${sum.hit.toFixed(2)}% | ${sum.net.toFixed(3)}% |`);
    }
    topTenth[by] = res;
  }
  lines.push("");

  const b62 = summary(picks.filter((p) => p.scoreBase >= SIGNAL_BAR), "base");
  const r62 = summary(picks.filter((p) => p.scoreRead >= SIGNAL_BAR), "read");
  const b70 = summary(picks.filter((p) => p.scoreBase >= TIER), "base");
  const r70 = summary(picks.filter((p) => p.scoreRead >= TIER), "read");
  lines.push(
    `The scanned set (score >= ${SIGNAL_BAR}): base ${fmt(b62)} → read ${fmt(r62)} ` +
      `(hit ${(r62.hit - b62.hit >= 0 ? "+" : "")}${(r62.hit - b62.hit).toFixed(2)} pts).`,
    `The hot tier (score >= ${TIER}): base ${fmt(b70)} → read ${fmt(r70)} ` +
      `(hit ${(r70.hit - b70.hit >= 0 ? "+" : "")}${(r70.hit - b70.hit).toFixed(2)} pts).`,
    "",
  );

  (json.timeframes as Record<string, unknown>)[tf] = {
    coins: coinCount, picks: picks.length, sets: out, top_tenth: topTenth,
    read_vote: {
      all: voteSummary(voted),
      splits: Object.fromEntries(SPLITS.map((s) => [s, voteSummary(voted.filter((p) => p.split === s))])),
      scanner_read_in: Object.fromEntries([...SPLITS, "all"].map((s) => [
        s,
        summary(picks.filter((p) => (s === "all" || p.split === s) && Math.abs(p.readScore) >= VOTE), "read"),
      ])),
    },
  };
}

lines.push(
  "## How to read this",
  "",
  "- On 1h, 4h and 1d the measured read is its own vote: the five desks scaled",
  "  to 0.8, the read's category at 0.2 — so it moves a side's score by up to 20",
  "  points and can change the side the scanner picks. On every other timeframe",
  "  the desks stand alone, exactly as before.",
  "- A set scored `base` is the scanner's desks alone; `read` is the scanner",
  "  with the read's vote in. Each set's hit is measured on its own picked side.",
  "- The read's own vote is the side the direction read alone picks when its",
  "  score is at or over ±20 — the same thresholds the direction tables use.",
  "",
  "This is measurement, not a signal. It places no orders and holds no keys.",
);

await Deno.mkdir("vps/output", { recursive: true });
await Deno.writeTextFile("vps/output/scanner_measured.json", JSON.stringify(json, null, 2));
await Deno.writeTextFile("vps/SCANNER_MEASURED_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
