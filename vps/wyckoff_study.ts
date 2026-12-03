// Does Wyckoff structure work on our tape? Run with
//   deno run --allow-read vps/wyckoff_study.ts
//
// The question comes from a published TradingView indicator (M-Alpha-Wyckoff
// Check, MAlphaCore). Its own finding, on 19 coins and about 14 months of data,
// is that the events did not reach their targets more often than the distances
// alone suggest — some periods a little above, others a little below (1h springs,
// newer data: 19.8% against 18.2%). So every number below is printed beside
// what chance alone gives it, and a share counts only from 20 cases.
//
// Nothing here opens a trade and nothing is wired into the score: a Wyckoff event
// is a candidate structure label, and a level for a stop. The split is this
// project's own 50/25/25 (train, validation, out of sample) by event bar.

import { atrSeries, wyckoffEvents, resolveWyckoffCase, reachedShare, WYCKOFF } from "../base44/shared/wyckoff.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Series = { name: string; tf: string; bars: Bar[] };

const CACHE = new URL("./output/cache/", import.meta.url);
const KR = "/root/candlestick-research/data/raw/kraken/";
const KR_DAILY = ["ADAUSD", "ALGOUSD", "ATOMUSD", "BCHUSD", "DOTUSD", "ETHUSD", "LINKUSD", "LTCUSD", "SOLUSD", "XRPUSD", "XTZUSD"];

function clean(rows: Bar[]): Bar[] {
  return (rows || [])
    .filter((b) => b && Number(b.c) > 0 && Number(b.o) > 0 && Number(b.h) >= Number(b.l) && Number.isFinite(Number(b.t)))
    .map((b) => ({ t: Number(b.t), o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: Number(b.v) || 0 }))
    .sort((a, b) => a.t - b.t);
}

function loadKraken(name: string, suffix: string, tf: string): Series | null {
  try {
    const text = Deno.readTextFileSync(`${KR}${name}_${suffix}.csv`);
    const rows = text.trim().split("\n").slice(1).map((line) => {
      const [t, o, h, l, c, v] = line.split(",").map(Number);
      return { t: t * 1000, o, h, l, c, v };
    });
    const bars = clean(rows);
    return bars.length > 300 ? { name, tf, bars } : null;
  } catch {
    return null;
  }
}

function loadJson(sym: string, tf: string): Bar[] | null {
  try {
    return clean(JSON.parse(Deno.readTextFileSync(new URL(`${sym}_${tf}.json`, CACHE))) as Bar[]);
  } catch {
    return null;
  }
}

/** Four 1h bars to one 4h bar: opens on the first, closes on the last. */
function toFourHour(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i + 3 < bars.length; i += 4) {
    const q = bars.slice(i, i + 4);
    out.push({
      t: q[0].t,
      o: q[0].o,
      h: Math.max(...q.map((b) => b.h)),
      l: Math.min(...q.map((b) => b.l)),
      c: q[3].c,
      v: q.reduce((a, b) => a + b.v, 0),
    });
  }
  return out;
}

// ---- the data
const series: Series[] = [];
for (const name of KR_DAILY) {
  const d = loadKraken(name, "1440", "1d");
  if (d) series.push(d);
  const h4 = loadKraken(name, "240", "4h");
  if (h4) series.push(h4);
}
const cacheNames = [...new Set(
  [...Deno.readDirSync(CACHE)].filter((e) => e.isFile && e.name.endsWith("_1h.json")).map((e) => e.name.replace("_1h.json", "")),
)].sort();
for (const sym of cacheNames.slice(0, 10)) {
  const rows = loadJson(sym, "1h");
  if (rows && rows.length > 500) series.push({ name: sym, tf: "1h", bars: toFourHour(rows).length > 500 ? toFourHour(rows) : rows });
}

type Row = { fit: string; kind: string; seg: number; targetFirst: boolean | null; decided: boolean; expected: number };
const rows: Row[] = [];
const per1000 = new Map<string, number>();

for (const s of series) {
  const bars = s.bars;
  // only closed bars: the cache's last bar may still be forming
  const closed = bars.slice(0, -1);
  const n = closed.length;
  const atr = atrSeries(closed, 14);
  const events = wyckoffEvents(closed, atr);
  const cut1 = Math.floor(n * 0.5);
  const cut2 = Math.floor(n * 0.75);
  per1000.set(s.tf, (per1000.get(s.tf) || 0) + (events.length * 1000) / Math.max(1, n));

  for (const event of events) {
    const c = resolveWyckoffCase(closed, event);
    if (!c.decided) continue;
    rows.push({
      fit: s.tf,
      kind: c.kind,
      seg: event.idx < cut1 ? 0 : event.idx < cut2 ? 1 : 2,
      targetFirst: c.targetFirst,
      decided: true,
      expected: c.expected,
    });
  }

  // the fit with V3: a sign of strength inside the range is the same event a
  // breakout trader buys, so count how many V3-sized breakout bars had one
  // within the previous 20 bars — a context count, not an entry
}

// ---- the table
const fmt = (x: number) => (100 * x).toFixed(1).padStart(5);
console.log(`series ${series.length} · spans: ${[...new Set([...series.map((s) => s.tf)])].join(", ")}`);
console.log(`events per 1000 bars: ${[...per1000.entries()].map(([tf, v]) => `${tf} ${v.toFixed(1)}`).join(" · ")}`);
console.log(`floor: ${WYCKOFF.min_cases} cases a share · by distance is what chance alone gives the target`);
console.log("\ntimeframe  event      segment".padEnd(36), "n".padStart(5), "target".padStart(7), "chance".padStart(7), "diff".padStart(6));
for (const fit of [...new Set(rows.map((r) => r.fit))]) {
  for (const kind of ["spring", "upthrust", "sos", "sow"]) {
    for (const [seg, name] of [[0, "train"], [1, "validate"], [2, "out of sample"]] as [number, string][]) {
      const cases = rows
        .filter((r) => r.fit === fit && r.kind === kind && r.seg === seg)
        .map((r) => ({
          kind: kind as "spring" | "upthrust" | "sos" | "sow",
          idx: 0,
          entry: 0,
          stop: 0,
          target: 0,
          decided: r.decided,
          targetFirst: r.targetFirst,
          bars: 0,
          expected: r.expected,
          stopDist: r.expected,
          targetDist: 1 - r.expected,
        }));
      const read = reachedShare(cases);
      const line = `${fit.padEnd(10)} ${kind.padEnd(10)} ${name}`.padEnd(36);
      if (!read) {
        console.log(line, String(cases.length).padStart(5), "  too few");
        continue;
      }
      const diff = read.share - read.expected;
      console.log(
        line,
        String(read.n).padStart(5),
        fmt(read.share),
        fmt(read.expected),
        `${diff >= 0 ? "+" : ""}${(100 * diff).toFixed(1)}`.padStart(6),
      );
    }
  }
}

// ---- the read
let better = 0;
let worse = 0;
for (const fit of [...new Set(rows.map((r) => r.fit))]) {
  for (const kind of ["spring", "upthrust", "sos", "sow"]) {
    for (const seg of [0, 1]) {
      const cases = rows
        .filter((r) => r.fit === fit && r.kind === kind && r.seg === seg)
        .map((r) => ({
          kind: kind as "spring" | "upthrust" | "sos" | "sow",
          idx: 0,
          entry: 0,
          stop: 0,
          target: 0,
          decided: r.decided,
          targetFirst: r.targetFirst,
          bars: 0,
          expected: r.expected,
          stopDist: r.expected,
          targetDist: 1 - r.expected,
        }));
      const read = reachedShare(cases);
      if (!read) continue;
      if (read.share > read.expected) better += 1;
      else worse += 1;
    }
  }
}
console.log(`\nevent, timeframe and segment with a share over chance on train: ${better} over, ${worse} under.`);
console.log("Nothing is wired in. A Wyckoff event is a structure label and a stop level, not an entry.");
