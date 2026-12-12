// What happens after the scanner flags a setup? Offline, from 1h bars.
//   deno run --allow-read vps/scan_signal_study.ts
//
// The scanner persists its top signals (score >= 62, at most 12 per scan) from
// the row analyzeCoin returns, so this rebuilds that same row on the fetched 1h
// tape and measures what each flagged setup then did: the forward return, the
// best and worst it reached, and whether its target or its stop came first —
// the same measures signalLab takes from the app's own rows.
//
// Not the live rows: they are in the app's database, which this box cannot
// read. Same function, same inputs, same 1h bars the venue serves.
import { analyzeCoin } from "../base44/shared/strategy.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

const DIR = "/root/candlestick-research/data/raw/kraken_1h";
const WINDOW = 400; // bars analyzeCoin reads at each scan
const SCORE_BAR = 62; // the scanner's own signal bar
const TOP = 12; // persistSignals keeps at most this many a scan
const HOLD = 15; // the 1h desk's own horizon, in bars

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
  .filter((e) => e.isFile && e.name.endsWith("_60.csv"))
  .map((e) => e.name.replace("_60.csv", ""))
  .sort();

const series = files.map((symbol) => ({ symbol, bars: readCsv(`${DIR}/${symbol}_60.csv`) })).filter((s) => s.bars.length > 200);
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
        { barsPerDay: 24, medianChange24h: 0, dailyTargetPct: 2 },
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
  const picked = rows.slice(0, TOP);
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
    add(bucket(byGrade, String(p.row.grade || "none")), out);
  });
}

const out = (m: Map<string, Group>) => Object.fromEntries([...m.entries()].sort().map(([k, v]) => [k, shown(v)]));
console.log(`1h tape ${new Date(times[0]).toISOString().slice(0, 10)} to ${new Date(times[times.length - 1]).toISOString().slice(0, 10)} · ${series.length} pairs`);
console.log(`scan cycles with a signal ${scans} · setups flagged ${flagged} (top ${TOP} a scan, score >= ${SCORE_BAR})`);
console.log(`\noverall, held ${HOLD} bars:`, JSON.stringify(shown(overall)));
console.log(`\nby score:`, JSON.stringify(out(byBucket)));
console.log(`by side:`, JSON.stringify(out(bySide)));
console.log(`by rank in the scan's list:`, JSON.stringify(out(byRank)));
console.log(`by grade:`, JSON.stringify(out(byGrade)));
