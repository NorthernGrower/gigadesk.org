// The Hurst regime, tested on the live direction engine's own tape.
//
// The owner pointed at jo-cho/Technical_Analysis_Strategies_Cryptocurrency: its
// "Regime double" notebook switches between a trend-following setup (SMA
// crossover) and a mean-reverting one (Bollinger Bands) on a rolling Hurst
// exponent read over one week of bars — Hurst > 0.5 takes the trend setup,
// Hurst <= 0.5 the mean-reverting one. This asks the same question of our own
// reads: does a rolling Hurst split the tape in a way that helps the live
// direction engine, and would switching by it beat leaving the engine on?
//
// The Hurst estimate is the Anis-Lloyd corrected rescaled range on the window's
// log returns (0.5 on a random walk, above it persistent, below it
// mean-reverting). The window is the last 7 days of bars — 168 1h bars, 42 4h
// bars; a week of daily bars is 7 bars, too short to fit R/S, so daily uses 30
// days.
//
// Coins: ranks 146-175 by open interest (the seventh block; no earlier study
// read them). Closed bars only. No keys, no orders.
//
// What is measured:
//  1. The premise: the forward efficiency ratio over the next 10 bars
//     (|c[i+10]/c[i] - 1| over the sum of the ten absolute bar moves after bar
//     i) in H > 0.5 against H <= 0.5. A Hurst read worth switching on must
//     first see a straighter tape ahead.
//  2. The live table's votes: each vote in WEIGHTS_BY_TF[tf] at the replay's
//     ruler — hit-rate edge against the base rate, averaged over N=3/5/10 bars
//     forward, and the mean forward return of those horizons after 68 bps a
//     round trip — in H > 0.5 and in H <= 0.5.
//  3. The engine and the switch: the live engine (all its votes, ungated), the
//     switch (each vote only while its camp owns the regime: a trend vote
//     while H > 0.5, a mean-reverting vote while H <= 0.5; the kept weights
//     are rescaled to 100 and the ±20 thresholds stay), and each camp ungated
//     and gated on its own.
//
// The switch clears the bar on a timeframe only if it beats the ungated engine
// on BOTH the edge and the net a trade, keeps 30+ signals over 10+ coins, and
// is above zero on both measures in the first and in the second half.
//
//   deno run --allow-net --allow-read --allow-write vps/hurst_regime_study.ts
//   ... --from 145 --coins 30
//
// It writes vps/HURST_REGIME_RESULTS.md. Nothing here changes the desk.

import { INDICATORS } from "../base44/shared/ranking_indicators.ts";
import { WEIGHTS_BY_TF } from "../base44/shared/direction.ts";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

const HOST = "https://api.hyperliquid.xyz";
const COST = 0.0068; // 68 bps round trip — the research cost model
const PRIMARY_NS = [3, 5, 10]; // the replay's primary horizons
const ER_N = 10; // forward efficiency horizon for the premise
const WARM = 220; // directionSeries's warm-up
const MIN_SIGNALS = 30;
const MIN_COINS = 10;

const args = new Map<string, string>();
for (let i = 0; i < Deno.args.length; i += 2) {
  args.set(String(Deno.args[i] || "").replace(/^--/, ""), String(Deno.args[i + 1] ?? ""));
}
const FROM = Math.max(0, Number(args.get("from")) || 145);
const COUNT = Math.max(5, Math.min(40, Number(args.get("coins")) || 30));

const TFS = ["1d", "4h", "1h"];
const BAR_MS: Record<string, number> = { "1h": 3600000, "4h": 14400000, "1d": 86400000 };
const BARS_FOR: Record<string, number> = { "1h": 1500, "4h": 1500, "1d": 800 };
const WINDOW: Record<string, number> = { "1h": 168, "4h": 42, "1d": 30 };
const WINDOW_TEXT: Record<string, string> = {
  "1h": "168 bars (7 days)",
  "4h": "42 bars (7 days)",
  "1d": "30 bars (30 days)",
};

const BY_NAME = new Map(INDICATORS.map((i) => [i.name, i]));

// Every vote in the live tables, by what it does, read from its code in
// ranking_indicators.ts. A vote that follows the move (a breakout, a momentum
// reading, a continuation pattern) is a trend vote; a vote that fades an extreme
// or leans on a level (overbought/oversold, support/resistance, a reversal
// pattern) is a mean-reverting vote. Every other live vote is a trend vote.
const MEAN_REVERT = new Set([
  "stoch_overbought_meanrev",
  "mfi_14_extreme",
  "sr_pressure_2atr",
  "obv_price_divergence",
  "hanging_man",
  "piercing_line",
  "gravestone_doji",
  "matching_high",
  "harami_reversal",
  "shooting_star",
]);
const campOf = (name: string) => (MEAN_REVERT.has(name) ? "mr" : "trend");

// ---------------------------------------------------------------- venue

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function info(body: any): Promise<any> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${HOST}/info`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 429) {
      await pause(3000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`${body.type} answered ${res.status}`);
    return await res.json();
  }
  throw new Error(`${body.type} still rate-limited after retries`);
}

async function barsFor(coin: string, tf: string, count: number): Promise<Bar[]> {
  const ms = BAR_MS[tf];
  const endTime = Date.now();
  const rows = await info({
    type: "candleSnapshot",
    req: { coin, interval: tf, startTime: endTime - Math.ceil(count * 1.5) * ms, endTime },
  });
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r: any) => ({
      t: Number(r.t),
      o: Number(r.o),
      h: Number(r.h),
      l: Number(r.l),
      c: Number(r.c),
      v: Number(r.v),
    }))
    .filter((b: Bar) => Number.isFinite(b.t) && b.c > 0 && b.t + ms <= endTime) // drop the forming bar
    .sort((a: Bar, b: Bar) => a.t - b.t)
    .slice(-count);
}

// ---------------------------------------------------------------- Hurst

/** ln Γ(x) by the Lanczos approximation, for the Anis-Lloyd correction. */
function lgamma(x: number): number {
  const c = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000190190015;
  for (let j = 0; j < 6; j++) ser += c[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

/** E[R/S] of n i.i.d. normal values (Anis & Lloyd 1976). */
function expectedRS(n: number): number {
  let s = 0;
  for (let t = 1; t < n; t++) s += Math.sqrt((n - t) / t);
  return (Math.exp(lgamma((n - 1) / 2)) / (Math.sqrt(Math.PI) * Math.exp(lgamma(n / 2)))) * s;
}

const expectedCache = new Map<number, number>();
function expectedRSOf(n: number): number {
  let v = expectedCache.get(n);
  if (v === undefined) {
    v = expectedRS(n);
    expectedCache.set(n, v);
  }
  return v;
}

const lagCache = new Map<number, number[]>();
/** The block lengths R/S is fitted over: log-spaced 4 .. N/2. */
function lagsFor(n: number): number[] {
  let out = lagCache.get(n);
  if (out) return out;
  const max = Math.floor(n / 2);
  const lags: number[] = [];
  for (let k = 4; k <= max; k = Math.max(k + 1, Math.floor(k * 1.3))) lags.push(k);
  out = lags.length >= 3 ? lags : [2, 3, 4, 5, 6, 8, 10, 12, 15, 20].filter((k) => k <= max).slice(0, 6);
  lagCache.set(n, out);
  return out;
}

/**
 * The rolling Hurst estimate at every bar from WARM on: Anis-Lloyd corrected
 * R/S on the last `window` log returns (bar i's return is c[i]/c[i-1]), fitted
 * by least squares of log(R/S) on log(block length). 0.5 on a random walk.
 */
function hurstSeries(closes: number[], window: number): number[] {
  const n = closes.length;
  const out: number[] = new Array(n).fill(NaN);
  const rets: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) rets[i] = Math.log(closes[i] / closes[i - 1]);
  const lags = lagsFor(window);
  for (let i = WARM; i < n; i++) {
    const start = i - window + 1;
    const xs: number[] = [];
    const ys: number[] = [];
    for (const len of lags) {
      const k = Math.floor(window / len);
      if (k < 2) continue;
      let total = 0;
      for (let b = 0; b < k; b++) {
        const base = start + b * len;
        let mean = 0;
        for (let j = 0; j < len; j++) mean += rets[base + j];
        mean /= len;
        let cum = 0;
        let mn = Infinity;
        let mx = -Infinity;
        let sq = 0;
        for (let j = 0; j < len; j++) {
          const d = rets[base + j] - mean;
          cum += d;
          if (cum < mn) mn = cum;
          if (cum > mx) mx = cum;
          sq += d * d;
        }
        const sd = Math.sqrt(sq / len);
        if (sd > 0) total += (mx - mn) / sd;
      }
      const avg = total / k;
      const adj = avg - expectedRSOf(len) + Math.sqrt(Math.PI * len / 2);
      if (!(adj > 0)) continue;
      xs.push(Math.log(len));
      ys.push(Math.log(adj));
    }
    if (xs.length < 3) continue;
    let sx = 0;
    let sy = 0;
    for (let j = 0; j < xs.length; j++) {
      sx += xs[j];
      sy += ys[j];
    }
    const mx = sx / xs.length;
    const my = sy / ys.length;
    let num = 0;
    let den = 0;
    for (let j = 0; j < xs.length; j++) {
      num += (xs[j] - mx) * (ys[j] - my);
      den += (xs[j] - mx) ** 2;
    }
    if (den > 0) out[i] = num / den;
  }
  return out;
}

// ---------------------------------------------------------------- buckets

interface Bucket {
  signals: number;
  hits: number;
  retSum: number;
  up: number;
  down: number;
  upHit: number;
  downHit: number;
}
const newBucket = (): Bucket => ({ signals: 0, hits: 0, retSum: 0, up: 0, down: 0, upHit: 0, downHit: 0 });

const sig = new Map<string, Bucket>(); // `${tf}|${series}|${reg}|${seg}|${n}`
const sigCoins = new Map<string, Set<string>>(); // `${tf}|${series}|${reg}`
const base = new Map<string, { bars: number; up: number }>(); // `${tf}|base|${reg}|${seg}|${n}`
const er = new Map<string, { sum: number; n: number }>(); // `${tf}|${reg}|${seg}`
const allH: Record<string, number[]> = { "1d": [], "4h": [], "1h": [] };

function bump(key: string, hit: boolean, ret: number, vote: number) {
  let b = sig.get(key);
  if (!b) {
    b = newBucket();
    sig.set(key, b);
  }
  b.signals++;
  if (hit) b.hits++;
  b.retSum += ret;
  if (vote > 0) {
    b.up++;
    if (hit) b.upHit++;
  } else {
    b.down++;
    if (hit) b.downHit++;
  }
}

function bumpBase(key: string, up: boolean) {
  let b = base.get(key);
  if (!b) {
    b = { bars: 0, up: 0 };
    base.set(key, b);
  }
  b.bars++;
  if (up) b.up++;
}

function bumpEr(key: string, eff: number) {
  let a = er.get(key);
  if (!a) {
    a = { sum: 0, n: 0 };
    er.set(key, a);
  }
  a.sum += eff;
  a.n++;
}

function coinBucket(tf: string, series: string, reg: string, coin: string) {
  const key = `${tf}|${series}|${reg}`;
  let set = sigCoins.get(key);
  if (!set) {
    set = new Set();
    sigCoins.set(key, set);
  }
  set.add(coin);
}

function pooled(tf: string, series: string, reg: string, seg: string, n: number) {
  const b = sig.get(`${tf}|${series}|${reg}|${seg}|${n}`) || newBucket();
  const bs = base.get(`${tf}|base|${reg}|${seg}|${n}`) || { bars: 0, up: 0 };
  if (!b.signals || !bs.bars) return { edge: 0, net: 0, signals: 0 };
  const upFrac = bs.up / bs.bars;
  const baseRate = (upFrac * b.up + (1 - upFrac) * b.down) / b.signals;
  const hitRate = (b.upHit + b.downHit) / b.signals;
  return { edge: (hitRate - baseRate) * 100, net: b.retSum / b.signals, signals: b.signals };
}

function primary(tf: string, series: string, reg: string, seg: string) {
  const rows = PRIMARY_NS.map((n) => pooled(tf, series, reg, seg, n));
  return {
    edge: rows.reduce((a, r) => a + r.edge, 0) / rows.length,
    net: rows.reduce((a, r) => a + r.net, 0) / rows.length,
    signals: rows[rows.length - 1].signals,
  };
}

// ---------------------------------------------------------------- scoring

/** The live table's score at its ±20 thresholds, the kept weights rescaled to 100. */
const threshold = (sum: number, weight: number) => {
  if (!(weight > 0)) return 0;
  const score = (sum / weight) * 100;
  return score >= 20 ? 1 : score <= -20 ? -1 : 0;
};

const pp = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}pp`;
const pct = (v: number) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;
const fmtDiff = (v: number) => (Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(3)}` : "—");
const cell = (p: { signals: number; edge: number; net: number }) =>
  p.signals ? `${p.signals} / ${pp(p.edge)} / ${pct(p.net)}` : "—";

const memberOf = (name: string, weight: number) => ({ name, weight, camp: campOf(name) });

// ---------------------------------------------------------------- run

async function main() {
  const [meta, ctxs] = await info({ type: "metaAndAssetCtxs" });
  const ranked = ((meta && meta.universe) || [])
    .map((c: any, i: number) => {
      const ctx = (ctxs && ctxs[i]) || {};
      const mark = Number(ctx.markPx) || 0;
      return {
        symbol: String(c.name || ""),
        delisted: c.isDelisted === true,
        mark,
        oi: (Number(ctx.openInterest) || 0) * mark,
      };
    })
    .filter((c: any) => c.symbol && !c.delisted && c.mark > 0 && c.oi > 0)
    .sort((a: any, b: any) => b.oi - a.oi);
  const coins = ranked.slice(FROM, FROM + COUNT);
  console.log(`hurst regime study: ranks ${FROM + 1}-${FROM + coins.length}, ${coins.length} coins, 1d/4h/1h bars\n`);

  const readCoins: Record<string, Set<string>> = { "1d": new Set(), "4h": new Set(), "1h": new Set() };

  for (const coin of coins) {
    for (const tf of TFS) {
      let bars: Bar[] = [];
      try {
        bars = await barsFor(coin.symbol, tf, BARS_FOR[tf]);
      } catch (err) {
        console.log(`${coin.symbol} ${tf}: candles failed — ${(err as Error).message}`);
        await pause(1500);
        continue;
      }
      await pause(800);
      if (bars.length < WARM + 30) {
        console.log(`${coin.symbol} ${tf}: ${bars.length} bars, too few`);
        continue;
      }
      const n = bars.length;
      const closes = bars.map((b) => b.c);
      const H = hurstSeries(closes, WINDOW[tf]);
      readCoins[tf].add(coin.symbol);
      let gtBars = 0;
      let hBars = 0;
      for (let i = WARM; i < n; i++) {
        if (!Number.isFinite(H[i])) continue;
        hBars++;
        if (H[i] > 0.5) gtBars++;
      }
      console.log(
        `${coin.symbol.padEnd(8)} ${tf.padEnd(2)} ${n} bars, H ${(hBars ? (gtBars / hBars) * 100 : 0).toFixed(0)}% > 0.5`,
      );

      // The live table's votes, read once from the same bars.
      const table = WEIGHTS_BY_TF[tf].map(([name, weight]) => memberOf(name, weight));
      const votes = table.map((m) => BY_NAME.get(m.name)!.votes(bars));

      const engine = new Int8Array(n);
      const sw = new Int8Array(n);
      const trend = new Int8Array(n);
      const mr = new Int8Array(n);
      for (let i = WARM; i < n; i++) {
        const regGt = H[i] > 0.5;
        let es = 0;
        let ts = 0;
        let tw = 0;
        let ms = 0;
        let mw = 0;
        let ss = 0;
        let sww = 0;
        for (let k = 0; k < table.length; k++) {
          const m = table[k];
          const v = votes[k][i] || 0;
          es += m.weight * v;
          if (m.camp === "trend") {
            ts += m.weight * v;
            tw += m.weight;
            if (regGt) {
              ss += m.weight * v;
              sww += m.weight;
            }
          } else {
            ms += m.weight * v;
            mw += m.weight;
            if (!regGt) {
              ss += m.weight * v;
              sww += m.weight;
            }
          }
        }
        engine[i] = es >= 20 ? 1 : es <= -20 ? -1 : 0;
        sw[i] = threshold(ss, sww);
        trend[i] = threshold(ts, tw);
        mr[i] = threshold(ms, mw);
      }

      const seriesList: [string, Int8Array][] = [
        ["engine", engine],
        ["switch", sw],
        ["trend", trend],
        ["mr", mr],
        ...table.map((m, k) => [`vote:${m.name}`, votes[k]] as [string, Int8Array]),
      ];

      const half = Math.floor(n / 2);
      for (let i = WARM; i < n; i++) {
        const h = H[i];
        if (!Number.isFinite(h)) continue;
        allH[tf].push(h);
        const regKey = h > 0.5 ? "gt" : "le";
        const regs = [regKey, "all"];
        const seg = i < half ? "first" : "second";
        const segs = [seg, "all"];

        // The forward efficiency ratio (the premise).
        if (i + ER_N < n) {
          let path = 0;
          for (let j = i + 1; j <= i + ER_N; j++) path += Math.abs(closes[j] / closes[j - 1] - 1);
          const eff = path > 0 ? Math.abs(closes[i + ER_N] / closes[i] - 1) / path : NaN;
          if (Number.isFinite(eff)) {
            for (const r of regs) for (const s of segs) bumpEr(`${tf}|${r}|${s}`, eff);
          }
        }

        // The base rate: the share of forward-up bars in the same bucket.
        for (const nf of PRIMARY_NS) {
          if (i + nf >= n) continue;
          const up = closes[i + nf] > closes[i];
          for (const r of regs) for (const s of segs) bumpBase(`${tf}|base|${r}|${s}|${nf}`, up);
        }

        // Every series' vote on this bar.
        for (const [series, seriesVotes] of seriesList) {
          const v = seriesVotes[i] || 0;
          if (!v) continue;
          let any = false;
          for (const nf of PRIMARY_NS) {
            if (i + nf >= n) continue;
            any = true;
            const fwd = closes[i + nf] / closes[i] - 1;
            const up = closes[i + nf] > closes[i];
            const hit = v > 0 ? up : !up;
            const ret = (v > 0 ? fwd : -fwd) - COST;
            for (const r of regs) for (const s of segs) {
              bump(`${tf}|${series}|${r}|${s}|${nf}`, hit, ret, v);
            }
          }
          if (any) for (const r of regs) coinBucket(tf, series, r, coin.symbol);
        }
      }
    }
  }

  // ---------------------------------------------------------------- report

  const lines: string[] = [];
  lines.push(`# Hurst regime study — Hyperliquid\n`);
  lines.push(
    `Read ${new Date().toISOString()} · ranks ${FROM + 1}-${FROM + coins.length} by open interest (never used in an earlier study) · ` +
      `${readCoins["1d"].size} coins with daily bars, ${readCoins["4h"].size} with 4h, ${readCoins["1h"].size} with 1h · ` +
      `up to 800 daily / 1500 4h / 1500 1h bars a coin · 30-day Hurst window on daily, 42-bar (7 days) on 4h, 168-bar (7 days) on 1h · ` +
      `68 bps round trip · no keys, no orders\n`,
  );
  lines.push(`Coins: ${coins.map((c: any) => c.symbol).join(", ")}\n`);
  lines.push(
    `The Hurst estimate is the Anis-Lloyd corrected rescaled range on the window's log returns: 0.5 on a random walk, above it ` +
      `persistent, below it mean-reverting. The live table's votes are split by what each does, read from its code in ` +
      `ranking_indicators.ts: trend = follows the move (breakout, momentum, continuation pattern); mean-revert = fades an extreme or ` +
      `leans on a level (overbought/oversold, support/resistance, reversal pattern). A vote not in the mean-revert list is a trend vote.\n`,
  );

  lines.push(`## 1. The premise — does H > 0.5 see a trendier tape?\n`);
  lines.push(
    `Forward efficiency ratio over the next ${ER_N} bars: |c[i+${ER_N}]/c[i] - 1| over the sum of the ten absolute bar moves after bar i — ` +
      `higher is a straighter move. A Hurst read worth switching on must first see a straighter tape ahead.\n`,
  );
  lines.push(`| TF | Window | Median H | Bars H > 0.5 | Forward ER, H > 0.5 | Forward ER, H <= 0.5 | First-half diff | Second-half diff |`);
  lines.push(`| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |`);
  const erCounts: string[] = [];
  for (const tf of TFS) {
    const hs = allH[tf].slice().sort((a, b) => a - b);
    const median = hs.length ? hs[Math.floor(hs.length / 2)] : NaN;
    const share = hs.length ? (hs.filter((h) => h > 0.5).length / hs.length) * 100 : 0;
    const avg = (key: string) => {
      const a = er.get(key);
      return a && a.n ? a.sum / a.n : NaN;
    };
    const gt = avg(`${tf}|gt|all`);
    const le = avg(`${tf}|le|all`);
    const firstDiff = avg(`${tf}|gt|first`) - avg(`${tf}|le|first`);
    const secondDiff = avg(`${tf}|gt|second`) - avg(`${tf}|le|second`);
    const gtn = er.get(`${tf}|gt|all`)?.n || 0;
    const len = er.get(`${tf}|le|all`)?.n || 0;
    erCounts.push(`${tf} ${gtn.toLocaleString("en-US")} / ${len.toLocaleString("en-US")}`);
    lines.push(
      `| ${tf} | ${WINDOW_TEXT[tf]} | ${Number.isFinite(median) ? median.toFixed(2) : "—"} | ${share.toFixed(0)}% | ` +
        `${Number.isFinite(gt) ? gt.toFixed(3) : "—"} | ${Number.isFinite(le) ? le.toFixed(3) : "—"} | ${fmtDiff(firstDiff)} | ${fmtDiff(secondDiff)} |`,
    );
  }
  lines.push(``);
  lines.push(`Forward-ER bars, H > 0.5 against H <= 0.5: ${erCounts.join("; ")}.\n`);

  lines.push(`## 2. The live table's votes, by regime\n`);
  lines.push(
    `Each vote in WEIGHTS_BY_TF at the replay's ruler: hit-rate edge against the base rate, averaged over N=3/5/10 bars forward ` +
      `(the edge), and the mean of those three horizons' forward returns after 68 bps a round trip (net). Cells read ` +
      `signals (at N=10) / edge / net.\n`,
  );
  for (const tf of TFS) {
    lines.push(`### ${tf}\n`);
    lines.push(`| Vote | Weight | Camp | H > 0.5: n / edge / net | H <= 0.5: n / edge / net |`);
    lines.push(`| --- | ---: | --- | --- | --- |`);
    for (const m of WEIGHTS_BY_TF[tf].map(([name, weight]) => memberOf(name, weight))) {
      const g = primary(tf, `vote:${m.name}`, "gt", "all");
      const l = primary(tf, `vote:${m.name}`, "le", "all");
      lines.push(`| ${m.name} | ${m.weight.toFixed(1)} | ${m.camp} | ${cell(g)} | ${cell(l)} |`);
    }
    lines.push(``);
  }

  lines.push(`## 3. The engine and the switch\n`);
  lines.push(
    `The live engine is WEIGHTS_BY_TF[tf] at the ±20 thresholds (as directionSeries reads it). The switch keeps a vote only while ` +
      `its camp owns the regime — trend while H > 0.5, mean-revert while H <= 0.5 — rescales the kept weights to 100 and keeps the ±20 ` +
      `thresholds. First and second half show net a trade and the signal count.\n`,
  );
  lines.push(`| TF | Rule | Signals | Edge | Net a trade | Coins | First half | Second half | Clears |`);
  lines.push(`| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |`);
  const passers: string[] = [];
  for (const tf of TFS) {
    const eng = primary(tf, "engine", "all", "all");
    const rows: [string, string, string][] = [
      ["engine", "engine (the live table, all votes)", "all"],
      ["switch", "switch (each vote only in its own regime)", "all"],
      ["trend", "trend votes, ungated", "all"],
      ["trend", "trend votes, H > 0.5", "gt"],
      ["mr", "mean-revert votes, ungated", "all"],
      ["mr", "mean-revert votes, H <= 0.5", "le"],
    ];
    for (const [series, label, reg] of rows) {
      const p = primary(tf, series, reg, "all");
      const f = primary(tf, series, reg, "first");
      const s = primary(tf, series, reg, "second");
      const coinsN = (sigCoins.get(`${tf}|${series}|${reg}`) || new Set()).size;
      let clears = "—";
      if (series === "switch") {
        const ok = p.signals >= MIN_SIGNALS && coinsN >= MIN_COINS && p.edge > eng.edge && p.net > eng.net &&
          f.signals > 0 && s.signals > 0 && f.edge > 0 && f.net > 0 && s.edge > 0 && s.net > 0;
        clears = ok ? "yes" : "no";
        if (ok) passers.push(tf);
      }
      const firstText = f.signals ? `${pct(f.net)} (n=${f.signals})` : "—";
      const secondText = s.signals ? `${pct(s.net)} (n=${s.signals})` : "—";
      lines.push(
        `| ${tf} | ${label} | ${p.signals} | ${p.signals ? pp(p.edge) : "—"} | ${p.signals ? pct(p.net) : "—"} | ${coinsN} | ` +
          `${firstText} | ${secondText} | ${clears} |`,
      );
    }
  }
  lines.push(``);

  lines.push(`## The test\n`);
  lines.push(
    `The switch clears the bar on a timeframe only if it beats the ungated engine on BOTH the edge and the net a trade, keeps ` +
      `${MIN_SIGNALS}+ signals over ${MIN_COINS}+ coins, and is above zero on both measures in the first and in the second half of ` +
      `the tape.\n`,
  );
  lines.push(
    passers.length
      ? `**Verdict.** The switch clears the bar on: ${passers.join(", ")}.`
      : `**Verdict.** No timeframe's switch clears the bar.`,
  );
  lines.push(``);

  lines.push(`## What it does not say\n`);
  lines.push(
    `- One coin set, one tape: ranks ${FROM + 1}-${FROM + coins.length} are newer, thinner perps, and a set that moved one way can ` +
      `flatter any regime read. There is no second set here.`,
  );
  lines.push(
    `- The Hurst estimate repairs the small-sample bias (Anis-Lloyd), but a 42-bar window is still noisy: the median H and the ` +
      `share of bars above 0.5 are printed so the coarseness of the split is in view.`,
  );
  lines.push(
    `- The live weights were fitted on 8 years of Binance klines (replay_backtest.ts); this reads Hyperliquid's tape and never ` +
      `re-fits them.`,
  );
  lines.push(
    `- The trend and mean-revert camps are read by hand from each vote's code in ranking_indicators.ts. On 4h and 1h the live table ` +
      `holds no trend vote at all, so the switch there is the live engine switched off while H > 0.5; on 1d the table is nine trend ` +
      `votes and one mean-revert vote (hanging_man), so the switch there is the trend votes while H > 0.5 and hanging_man while ` +
      `H <= 0.5.`,
  );
  lines.push(
    `- Every bar a vote fires is counted, consecutive bars included: there is no position, stop, cooldown or funding here. The ` +
      `ruler is the replay's hit-rate edge, not a trade simulation; the edge is cost-free and the net a trade is the mean over ` +
      `N=3/5/10 of the forward return after 68 bps round trip.`,
  );

  const text = lines.join("\n") + "\n";
  await Deno.writeTextFile(new URL("./HURST_REGIME_RESULTS.md", import.meta.url), text);
  console.log(`\nwritten vps/HURST_REGIME_RESULTS.md\n`);
  console.log(text);
}

main().catch((err) => {
  console.error(err);
  Deno.exit(1);
});
