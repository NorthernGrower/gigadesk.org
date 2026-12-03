// Can money-flow timing improve V3's own entries? Run with
//   deno run --allow-read vps/moneyflow_v3_study.ts
//
// The label study (moneyflow_study.ts) prices every bar, which answers "is this
// a strategy". This one asks the question that could actually change the desk:
// of the entries V3 already takes on daily bars, do the ones where money flow
// has turned up do better than the ones where it hasn't? Same exit both sides
// (V3's own 2xATR stop and 30-bar horizon), same costs, so the only difference
// is the flow read at the signal bar.
//
// Entries are measured independently, as a filter study ignores the book's slot
// limit; V3's own decision is the same on every bar in both groups.

import { evaluateV3, v3Plan, V3 } from "../base44/shared/v3algo.ts";
import { chaikinSeries, slopeSeries, readAt } from "../base44/shared/moneyflow.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
const KR = "/root/candlestick-research/data/raw/kraken/";
const SYMBOLS = ["ADAUSD", "ALGOUSD", "ATOMUSD", "BCHUSD", "DOTUSD", "ETHUSD", "LINKUSD", "LTCUSD", "SOLUSD", "XRPUSD", "XTZUSD"];
const COST = 0.0068;
const HORIZON = 30; // V3's own horizon, in daily bars

function load(name: string): Bar[] | null {
  try {
    const text = Deno.readTextFileSync(`${KR}${name}_1440.csv`);
    const bars = text.trim().split("\n").slice(1).map((line) => {
      const [t, o, h, l, c, v] = line.split(",").map(Number);
      return { t: t * 1000, o, h, l, c, v };
    }).filter((b) => b.c > 0 && b.o > 0 && b.h >= b.l);
    return bars.length > 300 ? bars : null;
  } catch {
    return null;
  }
}

type Row = { r: number; seg: number; flow: string };
const rows: Row[] = [];

for (const symbol of SYMBOLS) {
  const bars = load(symbol);
  if (!bars) continue;
  const cho = chaikinSeries(bars, "1d");
  const slope = slopeSeries(cho, 3);
  const n = bars.length;
  const cut1 = Math.floor(n * 0.5);
  const cut2 = Math.floor(n * 0.75);

  for (let i = V3.min_bars; i < n - 1 - HORIZON; i++) {
    const ev = evaluateV3({ candles: bars.slice(0, i + 1), btcAboveSma200: true, profile: "loose", atrBand: [0, 100] });
    if (!ev || ev.state !== "entry") continue;
    const plan = v3Plan({ entryPx: bars[i].c, atr: ev.atr });
    if (!plan) continue;
    const entry = bars[i + 1].o;
    const risk = Math.abs(bars[i].c - plan.stop);
    if (!(entry > 0) || !(risk > 0)) continue;
    // the stop the live rule would hold, moved to the fill
    const stop = entry - risk;
    let exit = null as number | null;
    for (let j = i + 1; j <= i + HORIZON; j++) {
      if (bars[j].l <= stop) {
        exit = stop;
        break;
      }
    }
    if (exit == null) exit = bars[i + HORIZON].c;
    const r = (exit - entry) / risk - (COST * entry) / risk;

    const wide = readAt(cho, slope, i);
    const strict = readAt(cho, slope, i, 1.2);
    const flow = strict.signal === "buy"
      ? "flow turned (1.2 RMS)"
      : wide.trough
        ? "trough, shallow"
        : "no turn";
    rows.push({ r, seg: i < cut1 ? 0 : i < cut2 ? 1 : 2, flow });
  }
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const group = (label: string, keep: (r: Row) => boolean) => {
  const rs = rows.filter(keep);
  const seg = [0, 1, 2].map((k) => rs.filter((r) => r.seg === k).map((r) => r.r));
  const wins = rs.filter((r) => r.r > 0).length;
  console.log(
    label.padEnd(28),
    String(rs.length).padStart(5),
    mean(seg[0]).toFixed(2).padStart(8),
    mean(seg[1]).toFixed(2).padStart(7),
    mean(seg[2]).toFixed(2).padStart(7),
    ((100 * wins) / Math.max(1, rs.length)).toFixed(1).padStart(6),
  );
};

console.log(`V3 daily entries, ${SYMBOLS.length} pairs, deep pocket | 2xATR stop | ${HORIZON}-bar horizon\n`);
console.log("group".padEnd(28), "n".padStart(5), "trainR".padStart(8), "valR".padStart(7), "oosR".padStart(7), "win%".padStart(6));
group("all V3 entries", () => true);
group("  flow turned (1.2 RMS)", (r) => r.flow === "flow turned (1.2 RMS)");
group("  trough, shallow", (r) => r.flow === "trough, shallow");
group("  no turn", (r) => r.flow === "no turn");
