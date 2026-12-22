// vps/entry_timing_study.ts — early entry or confirmed entry?
//
// The SMC entry-model idea (vps/SMC_ENTRY_MODELS.md) makes one claim that is
// measurable on our own tape and that we have never tested: given the same
// setup, is it better to take the entry on the signal bar (aggressive), on a
// retrace to a level (the "actual" entry), or one bar later once the tape has
// confirmed (order flow)?
//
// It is a question about the desk's own entries, not about another indicator, and
// it needs no new data. For every liquidity-sweep signal in the pool, this prices
// the same trade three ways and reports which fill is best after cost.
//
//   deno run --allow-read vps/entry_timing_study.ts --symbols <list> --timeframe 4h
//
// Read-only research: reads the cache, no keys, no orders, nothing wired.
import { INDICATORS } from "../base44/shared/ranking_indicators.ts";

const COST = 0.0068;

function argValue(flag: string, fallback: string): string {
  const i = Deno.args.indexOf(flag);
  return i >= 0 && Deno.args[i + 1] ? Deno.args[i + 1] : fallback;
}
const hasFlag = (f: string) => Deno.args.includes(f);
const symbols = hasFlag("--symbols")
  ? argValue("--symbols", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  : ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const tf = argValue("--timeframe", "4h");
const HOLD = Number(argValue("--hold", "6")) || 6;
const MIN_BARS = 3000;
// the three entry styles, as the article defines them
const LEVEL_ATR = 0.5; // how far back inside the range the "actual" limit sits

interface Candle { t: number; o: number; h: number; l: number; c: number; v: number; }

function atrWilder(cs: Candle[], p = 14): number[] {
  const out = new Array(cs.length).fill(NaN);
  let atr = 0;
  const tr = (i: number) => i === 0 ? cs[0].h - cs[0].l
    : Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - cs[i - 1].c), Math.abs(cs[i].l - cs[i - 1].c));
  for (let i = 1; i < cs.length; i++) {
    if (i <= p) { atr += tr(i); if (i === p) { atr /= p; out[i] = atr; } continue; }
    atr = (atr * (p - 1) + tr(i)) / p;
    out[i] = atr;
  }
  return out;
}

const tapes: { symbol: string; candles: Candle[] }[] = [];
for (const s of symbols) {
  try {
    const cs: Candle[] = JSON.parse(await Deno.readTextFile(`vps/output/cache/${s}_${tf}.json`));
    if (cs.length > MIN_BARS) tapes.push({ symbol: s, candles: cs });
  } catch { /* not cached */ }
}
if (tapes.length < 8) { console.error(`only ${tapes.length} coins cached`); Deno.exit(1); }

// the two sweep votes in the pool, and the plain breakout for contrast
const SIGNALS = ["liq_sweep_reject", "turtle_soup_20", "donchian_break_20"];

const pct = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(3)}%` : "—");
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const lines: string[] = [
  `# Early entry, level entry, or confirmed entry? (${tf}, ${HOLD}-bar hold)`,
  "",
  `Generated: ${new Date().toISOString()} · ${tapes.length} coins · cost ${COST * 10000} bps · ` +
    `level ${LEVEL_ATR} ATR back inside the range`,
  "",
  "For every signal bar the same trade is priced three ways:",
  "",
  "- **aggressive** — market at the signal bar's close;",
  "- **level** — a limit at 0.5 ATR back inside the range, filled only if a later bar",
  "  trades there within 3 bars (otherwise the trade never happens);",
  "- **confirmed** — market at the close of the first bar after the signal that",
  "  closes in the signal's direction; if none does within 3 bars, no trade.",
  "",
  "| Signal | Entry | Trades | Fill rate | Mean net / trade | Sum |",
  "| --- | --- | ---: | ---: | ---: | ---: |",
];

for (const name of SIGNALS) {
  const ind = INDICATORS.find((i) => i.name === name);
  if (!ind) continue;
  const acc: Record<string, { ret: number[]; skipped: number }> = {
    aggressive: { ret: [], skipped: 0 },
    level: { ret: [], skipped: 0 },
    confirmed: { ret: [], skipped: 0 },
  };
  for (const tape of tapes) {
    const cs = tape.candles;
    const votes = ind.votes(cs);
    const atr = atrWilder(cs);
    for (let i = 20; i + HOLD + 4 < cs.length; i++) {
      const side = votes[i];
      if (side === 0 || !(atr[i] > 0)) continue;
      const entryA = cs[i].c;
      const exitAt = (entry: number, from: number) =>
        cs[Math.min(from + HOLD, cs.length - 1)].c / entry - 1;
      acc.aggressive.ret.push(side * exitAt(entryA, i) - COST);

      // level: wait for a retrace to `level` within three bars
      const level = entryA - side * LEVEL_ATR * atr[i];
      let filled = -1;
      for (let k = 1; k <= 3; k++) {
        const bar = cs[i + k];
        if (side === 1 ? bar.l <= level : bar.h >= level) { filled = k; break; }
      }
      if (filled < 0) acc.level.skipped++;
      else acc.level.ret.push(side * exitAt(level, i + filled) - COST);

      // confirmed: the first bar within three that closes with the signal
      let ok = -1;
      for (let k = 1; k <= 3; k++) {
        const bar = cs[i + k];
        if (side === 1 ? bar.c > bar.o : bar.c < bar.o) { ok = k; break; }
      }
      if (ok < 0) acc.confirmed.skipped++;
      else acc.confirmed.ret.push(side * exitAt(cs[i + ok].c, i + ok) - COST);
    }
  }
  const total = acc.aggressive.ret.length;
  for (const mode of ["aggressive", "level", "confirmed"]) {
    const a = acc[mode];
    const fill = total ? (a.ret.length / total) * 100 : NaN;
    lines.push(
      `| ${name} | ${mode} | ${a.ret.length} | ${Number.isFinite(fill) ? fill.toFixed(0) + "%" : "—"} | ` +
        `${pct(mean(a.ret))} | ${pct(a.ret.reduce((x, y) => x + y, 0))} |`,
    );
  }
}

lines.push(
  "",
  "The comparison that matters is between the three rows of one signal: a level entry",
  "that fills only part of the time can still be the better trade per fill, and a",
  "confirmed entry that is wrong less often can still lose more by paying up for it.",
  "",
  "Read-only research; nothing here is wired into the app.",
  "",
);
await Deno.writeTextFile("vps/ENTRY_TIMING_RESULTS.md", lines.join("\n"));
console.log(lines.join("\n"));
