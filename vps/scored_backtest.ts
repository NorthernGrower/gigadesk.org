// vps/scored_backtest.ts — replay the CURRENT scored engine on 1h klines
// (the desk's native timeframe), sampled every 6 bars for tractable runtime.
//
//   deno run --allow-read vps/scored_backtest.ts
//
// 50/25/25 split, next-open fill, close-based exits, 68/130 bps costs.

import { analyzeCoin } from "../base44/shared/strategy.ts";
import { entryRulesFor, gateReason } from "../base44/shared/entryRules.ts";

const CACHE = new URL("./output/cache/", import.meta.url);
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "SOLUSDT"];
const COST = 0.0068, HIGH = 0.0130, NOTIONAL = 0.25, STEP = 6;
// The tool kills a call after ~2 minutes. The decision window is OOS only;
// pass --all to also replay train and validation when running unattended.
const ALL_WINDOWS = Deno.args.includes("--all");
const WINDOWS = ALL_WINDOWS ? ["train", "val", "oos"] as const : ["oos"] as const;
const ONLY = Deno.args.includes("--symbol") ? Deno.args[Deno.args.indexOf("--symbol") + 1] : null;
const RUN_SYMBOLS = ONLY ? SYMBOLS.filter((s) => s.toUpperCase() === ONLY.toUpperCase()) : SYMBOLS;

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Trade = { entry: number; exit: number; side: "long" | "short" };
const load = (s: string): Bar[] => JSON.parse(Deno.readTextFileSync(new URL(`${s}_1h.json`, CACHE)));
function splits<T>(a: T[]) { const p = Math.floor(a.length * .5), q = Math.floor(a.length * .75); return { train: a.slice(0, p), val: a.slice(p, q), oos: a.slice(q) }; }
function stats(ts: Trade[], cost: number) {
  if (!ts.length) return { n: 0, win: 0, mean: 0, pnl: 0 };
  let w = 0, sum = 0, pnl = 0;
  for (const t of ts) {
    const r = ((t.exit - t.entry) / t.entry) * (t.side === "long" ? 1 : -1) - cost;
    if (r > 0) w++;
    sum += r; pnl += r * NOTIONAL * 100;
  }
  return { n: ts.length, win: w / ts.length * 100, mean: sum / ts.length * 100, pnl };
}
const fmt = (s: ReturnType<typeof stats>) => `n=${String(s.n).padStart(5)} win=${s.win.toFixed(1).padStart(5)}% mean=${s.mean.toFixed(3).padStart(7)}% $10k=${s.pnl.toFixed(1).padStart(7)}%`;

function replay(bars: Bar[], symbol: string): Trade[] {
  const out: Trade[] = [];
  const rules = entryRulesFor({ combo_engine: true, engine_v2: true, champion_engine: true, score_bar: 70 }, "paper", null);
  let openIdx = -1, entry = 0, stop = 0, target = 0, side: "long" | "short" = "long";
  for (let i = 80; i < bars.length - STEP; i += STEP) {
    if (openIdx >= 0) {
      const long = side === "long";
      const hitS = long ? bars[i].c <= stop : bars[i].c >= stop;
      const hitT = long ? bars[i].c >= target : bars[i].c <= target;
      if (hitS || hitT || i - openIdx >= 120) {
        out.push({ entry, exit: hitS ? stop : hitT ? target : bars[i].c, side });
        openIdx = -1;
      }
      continue;
    }
    const coin = { symbol: symbol.replace("USDT", ""), name: symbol, market_cap: 1e10, volume24h: 1e8, change24h: 0, change7d: 0 };
    const row = analyzeCoin(coin, bars.slice(0, i + 1), { minBars: 80, confluenceV2: true, barsPerDay: 24 });
    if (!row || gateReason(row, "paper", rules)) continue;
    entry = bars[i + 1].o;
    stop = row.stop; target = row.target;
    side = row.side === "short" ? "short" : "long";
    openIdx = i + 1;
  }
  return out;
}

console.log(`SCORED ENGINE — 1h klines, sampled every ${STEP}h, 50/25/25 split`);
console.log("Next-open fill, close exits, 68/130 bps round trip.\n");
const pooled: Record<string, Trade[]> = { train: [], val: [], oos: [] };
for (const sym of RUN_SYMBOLS) {
  const sp = splits(load(sym));
  const per: string[] = [];
  for (const tf of WINDOWS) {
    const ts = replay(sp[tf], sym);
    pooled[tf].push(...ts);
    per.push(`${tf}=${stats(ts, COST).n}/${stats(ts, COST).mean.toFixed(2)}%`);
  }
  console.log(`${sym.padEnd(8)} ${per.join("  ")}`);
}
console.log("\nPOOLED (the decision row):");
for (const tf of WINDOWS)
  console.log(`  ${tf.padEnd(5)} ${fmt(stats(pooled[tf], COST))}  hi=${stats(pooled[tf], HIGH).mean.toFixed(2)}%`);
console.log("\nA strategy must clear 30+ OOS trades, positive validation, and positive OOS at both cost tiers.");
