// What happens after the scanner flags a setup? Offline, from its own bars.
//   deno run --allow-read vps/scan_signal_study.ts          (fetched 1h tape)
//   deno run --allow-read vps/scan_signal_study.ts 1d        (13 years, daily)
//   deno run --allow-read vps/scan_signal_study.ts cross     (1h + daily read)
//
// The scanner persists its top signals (score >= 62, at most 12 per scan) from
// the row analyzeCoin returns, so this rebuilds that same row and measures what
// each flagged setup then did: the forward return, the best and worst it reached,
// and whether its target or its stop came first — the same measures signalLab
// takes from the app's own rows.
//
// The 1h tape is the scanner's own timeframe but only the 30 days the venue
// serves; the daily tape is thirteen years of the same pairs, so an ordering
// that is inverted on a month can be told from one that is noise.
//
// Not the live rows: they are in the app's database, which this box cannot
// read. Same function, same inputs.
import { analyzeCoin } from "../base44/shared/strategy.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

const arg = String(Deno.args[0] || "1h");
const MODE = arg === "1d" ? "1d" : arg === "cross" ? "cross" : "1h";
const BASE = "/root/candlestick-research/data/raw/kraken";
const EXT = "/root/candlestick-research/data/raw/kraken_ext";
const DIR = MODE === "1d" ? BASE : "/root/candlestick-research/data/raw/kraken_1h";
const SUFFIX = MODE === "1d" ? "_1440.csv" : "_60.csv";
const BARS_PER_DAY = MODE === "1d" ? 1 : 24;
const WINDOW = 400; // bars analyzeCoin reads at each scan
const SCORE_BAR = 62; // the scanner's own signal bar
const TOP = 12; // persistSignals keeps at most this many a scan
const HOLD = 15; // the desk's own horizon, in bars of the scanned timeframe

const readCsv = (path: string): Bar[] => {
  try {
    return Deno.readTextFileSync(path)
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split(","))
      .map((p) => ({ t: Number(p[0]) * 1000, o: +p[1], h: +p[2], l: +p[3], c: +p[4], v: +p[5] || 0 }))
      .filter((b) => b.c > 0 && b.h >= b.l);
  } catch {
    return [];
  }
};

const files = [...Deno.readDirSync(DIR)]
  .filter((e) => e.isFile && e.name.endsWith(SUFFIX))
  .map((e) => e.name.replace(SUFFIX, ""))
  .sort();

/** The pair's bars: the daily tape has an extension folder, the 1h fetch one pull. */
const load = (symbol: string): Bar[] => {
  const bars = readCsv(`${DIR}/${symbol}${SUFFIX}`);
  if (!bars.length || MODE !== "1d") return bars;
  const last = bars[bars.length - 1].t;
  const ext = readCsv(`${EXT}/${symbol}${SUFFIX}`).filter((b) => b.t > last);
  const seen = new Set<number>();
  return [...bars, ...ext].filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true))).sort((a, b) => a.t - b.t);
};

const series = files.map((symbol) => ({ symbol, bars: load(symbol) })).filter((s) => s.bars.length > 200);

/** The daily tape, for the cross read: it is the only one this box keeps long. */
const dailyBySymbol = new Map<string, Bar[]>(
  (MODE === "cross" ? files : []).map((symbol) => {
    const bars = readCsv(`${BASE}/${symbol}_1440.csv`);
    const last = bars.length ? bars[bars.length - 1].t : 0;
    const ext = bars.length ? readCsv(`${EXT}/${symbol}_1440.csv`).filter((b) => b.t > last) : [];
    const seen = new Set<number>();
    const all = [...bars, ...ext].filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true))).sort((a, b) => a.t - b.t);
    return [symbol, all] as [string, Bar[]];
  }).filter(([, bars]) => bars.length > 200),
);
const dailyCache = new Map<string, any>();
/** The same coin's daily row at the last daily bar at or before the signal. */
const dailyRow = (symbol: string, t: number) => {
  const bars = dailyBySymbol.get(symbol);
  if (!bars) return null;
  const key = `${symbol}:${new Date(t).toISOString().slice(0, 10)}`;
  if (dailyCache.has(key)) return dailyCache.get(key);
  let own = -1;
  for (let i = bars.length - 1; i >= 0; i -= 1) if (bars[i].t <= t) { own = i; break; }
  let row = null;
  if (own >= 90) {
    try {
      row = analyzeCoin(
        { symbol, name: symbol, bucket: "small" },
        bars.slice(Math.max(0, own - 399), own + 1),
        { barsPerDay: 1, medianChange24h: 0, dailyTargetPct: 2 },
      );
    } catch {
      row = null;
    }
  }
  dailyCache.set(key, row);
  return row;
};
const bySymbol = new Map(series.map((s) => [s.symbol, s.bars]));
const indexOf = new Map(series.map((s) => [s.symbol, new Map(s.bars.map((b, i) => [b.t, i]))]));

type Group = { n: number; wins: number; fwd: number; mfe: number; mae: number; target: number; stop: number; none: number };
const blank = (): Group => ({ n: 0, wins: 0, fwd: 0, mfe: 0, mae: 0, target: 0, stop: 0, none: 0 });
const add = (g: Group, x: { fwd: number; mfe: number; mae: number; first: string }) => {
  g.n += 1;
  if (x.fwd > 0) g.wins += 1;
  g.fwd += x.fwd;
  g.mfe += x.mfe;
  g.mae += x.mae;
  if (x.first === "target") g.target += 1;
  else if (x.first === "stop") g.stop += 1;
  else g.none += 1;
};
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const shown = (g: Group) => ({
  n: g.n,
  win_pct: g.n ? r1((g.wins / g.n) * 100) : 0,
  avg_fwd_pct: g.n ? r2(g.fwd / g.n) : 0,
  avg_mfe_pct: g.n ? r2(g.mfe / g.n) : 0,
  avg_mae_pct: g.n ? r2(g.mae / g.n) : 0,
  target_first_pct: g.n ? r1((g.target / g.n) * 100) : 0,
  stop_first_pct: g.n ? r1((g.stop / g.n) * 100) : 0,
  neither_pct: g.n ? r1((g.none / g.n) * 100) : 0,
});

const overall = blank();
const byBucket = new Map<string, Group>();
const bySide = new Map<string, Group>();
const byRank = new Map<string, Group>();
const byGrade = new Map<string, Group>();
const byDaily = new Map<string, Group>();
const byAgree = new Map<string, Group>();
const byHtf = new Map<string, Group>();
const bucket = (m: Map<string, Group>, k: string) => {
  if (!m.has(k)) m.set(k, blank());
  return m.get(k)!;
};

// the stamps every pair shares, so a scan sees the whole board at one moment
const stamps = new Map<number, number>();
for (const s of series) s.bars.forEach((b, i) => stamps.set(b.t, i));
const times = [...stamps.keys()].sort((a, b) => a - b);

let scans = 0;
let flagged = 0;
for (const t of times) {
  const rows = [];
  for (const s of series) {
    const own = indexOf.get(s.symbol)!.get(t);
    if (own == null || own < 90 || own + 1 >= s.bars.length) continue;
    const window = s.bars.slice(Math.max(0, own - WINDOW + 1), own + 1);
    let row;
    try {
      row = analyzeCoin(
        { symbol: s.symbol, name: s.symbol, bucket: "small" },
        window,
        { barsPerDay: BARS_PER_DAY, medianChange24h: 0, dailyTargetPct: 2 },
      );
    } catch {
      continue;
    }
    if (!row || !(Number(row.score) >= SCORE_BAR)) continue;
    rows.push({ row, own, symbol: s.symbol });
  }
  if (!rows.length) continue;
  scans += 1;
  rows.sort((a, b) => Number(b.row.score) - Number(a.row.score));
  // the shortlist is the score's, then re-ordered by the same coin's daily read:
  // +5 when the daily side agrees, -5 when it opposes. The rank groups below
  // then measure the weighted order; the score-only order is what this script
  // printed before the weight, so the two are compared directly.
  const weighted = MODE === "cross"
    ? [...rows].map((p) => {
        const d = dailyRow(p.symbol, t);
        const agree = d ? (String(d.side) === String(p.row.side) ? 1 : -1) : 0;
        return { p, w: Number(p.row.score) + 5 * agree };
      }).sort((a, b) => b.w - a.w).map((x) => x.p)
    : rows;
  const picked = weighted.slice(0, TOP);
  picked.forEach((p, rank) => {
    const bars = bySymbol.get(p.symbol)!;
    const entry = Number(p.row.entry) || bars[p.own].c;
    const target = Number(p.row.target) || 0;
    const stop = Number(p.row.stop) || 0;
    const long = String(p.row.side) !== "short";
    if (!(entry > 0)) return;
    flagged += 1;
    let first = "none";
    let mfe = 0;
    let mae = 0;
    let fwd = 0;
    for (let i = p.own + 1; i <= Math.min(bars.length - 1, p.own + HOLD); i += 1) {
      const b = bars[i];
      mfe = Math.max(mfe, ((long ? b.h - entry : entry - b.l) / entry) * 100);
      mae = Math.max(mae, ((long ? entry - b.l : b.h - entry) / entry) * 100);
      if (first === "none") {
        if (target > 0 && (long ? b.h >= target : b.l <= target)) first = "target";
        else if (stop > 0 && (long ? b.l <= stop : b.h >= stop)) first = "stop";
      }
      fwd = ((long ? b.c - entry : entry - b.c) / entry) * 100;
    }
    const out = { fwd, mfe, mae, first };
    add(overall, out);
    add(bucket(byBucket, `${Math.floor(Number(p.row.score) / 10) * 10}s`), out);
    add(bucket(bySide, p.row.side === "short" ? "short" : "long"), out);
    add(bucket(byRank, rank === 0 ? "1st pick" : rank < 3 ? "2nd-3rd" : rank < 6 ? "4th-6th" : "7th-12th"), out);
    // the 1h row's own higher-timeframe read: the 4x resample of the scanned
    // timeframe, already in every row — so this split costs no new data
    const wants = String(p.row.side) === "short" ? "down" : "up";
    const htf = String(p.row.htf_trend);
    add(bucket(byHtf, htf === wants ? "4h agrees" : htf === "range" || htf === "unknown" ? "4h unknown" : "4h opposes"), out);
    add(bucket(byGrade, String(p.row.grade || "none")), out);
    if (MODE === "cross") {
      const d = dailyRow(p.symbol, t);
      const ds = d ? Number(d.score) || 0 : 0;
      add(bucket(byDaily, !d ? "no daily bar" : ds >= 80 ? "daily 80+" : ds >= 70 ? "daily 70s" : ds >= 62 ? "daily 60s" : "daily under 62"), out);
      add(bucket(byAgree, !d ? "no daily bar" : String(d.side) === String(p.row.side) ? "daily agrees" : "daily opposes"), out);
    }
  });
}

const out = (m: Map<string, Group>) => Object.fromEntries([...m.entries()].sort().map(([k, v]) => [k, shown(v)]));
console.log(`${MODE} tape ${new Date(times[0]).toISOString().slice(0, 10)} to ${new Date(times[times.length - 1]).toISOString().slice(0, 10)} · ${series.length} pairs`);
console.log(`scan cycles with a signal ${scans} · setups flagged ${flagged} (top ${TOP} a scan, score >= ${SCORE_BAR})`);
console.log(`\noverall, held ${HOLD} bars:`, JSON.stringify(shown(overall)));
console.log(`\nby score:`, JSON.stringify(out(byBucket)));
console.log(`by side:`, JSON.stringify(out(bySide)));
console.log(`by rank in the scan's list:`, JSON.stringify(out(byRank)));
console.log(`by grade:`, JSON.stringify(out(byGrade)));
if (MODE === "cross") {
  console.log(`\nby the same coin's DAILY score at the signal:`, JSON.stringify(out(byDaily)));
  console.log(`by whether the daily side agrees:`, JSON.stringify(out(byAgree)));
  console.log(`by the row's own 4h trend:`, JSON.stringify(out(byHtf)));
}
