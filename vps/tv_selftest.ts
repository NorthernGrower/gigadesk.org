// Self-test for the eight TradingView-batch votes (2026-12-19): the names are
// in the pool, every one reads only candles[0..i], and the branch each is
// built on fires where it should.
//   deno run --allow-read vps/tv_selftest.ts
// Pure functions, synthetic candles, non-zero exit on the first failed assertion.
import { INDICATORS, type Candle } from "../base44/shared/ranking_indicators.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const byName = new Map(INDICATORS.map((i) => [i.name, i]));
const NEW = [
  "smi_14_3_3", "vp_value_accept_100", "eqh_eql_break", "double_top_bottom",
  "qrb_quarter", "session_asia_break", "fvg_3bar", "linreg_midline_50",
  // page 2 of the scripts board
  "liq_sweep_reject", "vwap_band_revert_20", "sa_supertrend_10",
  // page 3 of the scripts board
  "nw_regression_slope_50", "vw_median_osc_50", "hma_trend_50", "wedge_break",
];

// ---- 1. the names are in the pool
for (const name of NEW) assert(!!byName.get(name), `${name} is in the pool`);

// a deterministic synthetic tape: a random walk on hourly bars
const N = 420;
const T0 = Date.UTC(2026, 0, 1);
const walk: Candle[] = [];
let px = 100;
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let i = 0; i < N; i++) {
  const drift = (rnd() - 0.5) * 2;
  const o = px;
  const c = Math.max(1, o + drift);
  walk.push({
    t: T0 + i * 3600000, o, h: Math.max(o, c) + rnd(), l: Math.min(o, c) - rnd(), c,
    v: 10 + rnd() * 100,
  });
  px = c;
}

// ---- 2. every vote is a full-length Int8Array, causal, and only {-1, 0, 1}
for (const name of NEW) {
  const ind = byName.get(name)!;
  const full = ind.votes(walk);
  assert(full instanceof Int8Array && full.length === walk.length, `${name} votes every bar`);
  let clean = true;
  for (let i = 0; i < full.length; i++) if (![-1, 0, 1].includes(full[i])) clean = false;
  assert(clean, `${name} votes only -1, 0 or 1`);
  // cutting the tape after bar k never moves a vote at or before k
  const k = 320;
  const cut = ind.votes(walk.slice(0, k));
  let same = true;
  for (let i = 0; i < k; i++) if (cut[i] !== full[i]) same = false;
  assert(same, `${name} only reads candles[0..i]`);
}

// ---- 3. fvg_3bar: a gap under bar i votes +1, over it -1
{
  const mk = (lv: number[]) => lv.map((v, i) => ({ t: i * 3600000, o: v, h: v + 0.5, l: v - 0.5, c: v, v: 1 }));
  const up = mk([10, 10, 10]);
  up[2].l = 12; up[2].c = 12; up[2].h = 12.5;
  assert(byName.get("fvg_3bar")!.votes(up)[2] === 1, "a gap left under the bar votes long");
  const dn = mk([10, 10, 10]);
  dn[2].h = 8; dn[2].l = 7.5; dn[2].c = 8;
  assert(byName.get("fvg_3bar")!.votes(dn)[2] === -1, "a gap left over the bar votes short");
}

// ---- 4. session_asia_break: the Asia range broken after 08:00 UTC votes with the break
{
  const day = Date.UTC(2026, 5, 1);
  const cs: Candle[] = [];
  for (let h = 0; h < 24; h++) {
    const hi = h < 8 ? 100 : 99, lo = h < 8 ? 90 : 91;
    cs.push({ t: day + h * 3600000, o: 95, h: hi, l: lo, c: 95, v: 1 });
  }
  assert(byName.get("session_asia_break")!.votes(cs)[5] === 0, "nothing votes inside the Asia session");
  cs[9].c = 101; cs[9].h = 101.5;
  assert(byName.get("session_asia_break")!.votes(cs)[9] === 1, "the Asia high broken at 09:00 votes long");
  cs[9].c = 89; cs[9].h = 95; cs[9].l = 88.5;
  assert(byName.get("session_asia_break")!.votes(cs)[9] === -1, "the Asia low broken votes short");
}

// ---- 5. qrb_quarter: the previous quarter's range broken votes with the break
{
  const cs: Candle[] = [];
  for (let i = 0; i < 10; i++) {
    cs.push({ t: Date.UTC(2026, 0, 15) + i * 86400000, o: 95, h: 100, l: 90, c: 95, v: 1 });
  }
  cs.push({ t: Date.UTC(2026, 3, 2), o: 95, h: 101, l: 94, c: 101, v: 1 });
  const up = byName.get("qrb_quarter")!.votes(cs);
  assert(up[0] === 0 && up[9] === 0, "inside the quarter the prior range is not broken");
  assert(up[10] === 1, "a close above the previous quarter's high votes long");
  cs[10].c = 89; cs[10].h = 96; cs[10].l = 88;
  assert(byName.get("qrb_quarter")!.votes(cs)[10] === -1, "a close below the previous low votes short");
}

// ---- 6. linreg_midline_50: a convex rise sits above the midline and votes long,
//         a convex fall below it and votes short (a straight line sits on it)
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 80 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("linreg_midline_50")!.votes(mk((i) => 100 + i + (i * i) / 200))[79] === 1, "a convex rise votes long");
  assert(byName.get("linreg_midline_50")!.votes(mk((i) => 400 - i - (i * i) / 200))[79] === -1, "a convex fall votes short");
}

// ---- 7. smi: a fall reads oversold and votes long; a rise overbought, short
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 60 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("smi_14_3_3")!.votes(mk((i) => 200 - i))[59] === 1, "a straight fall votes long");
  assert(byName.get("smi_14_3_3")!.votes(mk((i) => 100 + i))[59] === -1, "a straight rise votes short");
}

// ---- 8. liq_sweep_reject: a wick through a swing, the close back inside it
{
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ t: i * 3600000, o: 100, h: 101, l: 99, c: 100, v: 1 }));
  const up = mk(12);
  up[4].h = 110; up[4].c = 105; up[4].o = 104; // a swing high confirmed at bar 6
  up[8].h = 112; up[8].c = 104.5; up[8].o = 105; up[8].l = 104; // swept and rejected
  assert(byName.get("liq_sweep_reject")!.votes(up)[8] === -1, "a swept swing high closed back under it votes short");
  const dn = mk(12);
  dn[4].l = 90; dn[4].c = 95; dn[4].o = 96;
  dn[8].l = 88; dn[8].c = 95.5; dn[8].o = 95; dn[8].h = 96;
  assert(byName.get("liq_sweep_reject")!.votes(dn)[8] === 1, "a swept swing low closed back over it votes long");
}

// ---- 9. vwap_band_revert_20: a close outside two volume-weight deviations fades
{
  const cs: Candle[] = [];
  for (let i = 0; i < 30; i++) {
    const tp = i % 2 ? 99.2 : 100.8;
    cs.push({ t: i * 3600000, o: tp, h: tp + 0.5, l: tp - 0.5, c: tp, v: 10 });
  }
  cs.push({ t: 30 * 3600000, o: 104, h: 105, l: 104, c: 105, v: 10 });
  assert(byName.get("vwap_band_revert_20")!.votes(cs)[30] === -1, "a close above the upper band votes short");
  cs[30].c = 95; cs[30].o = 96; cs[30].h = 96; cs[30].l = 95;
  assert(byName.get("vwap_band_revert_20")!.votes(cs)[30] === 1, "a close below the lower band votes long");
}

// ---- 10. sa_supertrend_10: a steady rise votes long, a steady fall short
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 80 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("sa_supertrend_10")!.votes(mk((i) => 100 + i))[79] === 1, "a straight rise votes long");
  assert(byName.get("sa_supertrend_10")!.votes(mk((i) => 200 - i))[79] === -1, "a straight fall votes short");
}

// ---- 11. nw_regression_slope_50 and hma_trend_50: a steady rise votes long
{
  const mk = (f: (i: number) => number) =>
    Array.from({ length: 90 }, (_, i) => ({ t: i * 3600000, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 1 }));
  assert(byName.get("nw_regression_slope_50")!.votes(mk((i) => 100 + i))[89] === 1, "the Nadaraya-Watson slope of a rise votes long");
  assert(byName.get("hma_trend_50")!.votes(mk((i) => 100 + i))[89] === 1, "the Hull average of a rise votes long");
  assert(byName.get("hma_trend_50")!.votes(mk((i) => 300 - i))[89] === -1, "and of a fall votes short");
}

// ---- 12. vw_median_osc_50: a close far above the volume-weighted median fades
{
  const cs: Candle[] = [];
  for (let i = 0; i < 60; i++) {
    const tp = i % 2 ? 99.5 : 100.5;
    cs.push({ t: i * 3600000, o: tp, h: tp + 0.5, l: tp - 0.5, c: tp, v: 10 });
  }
  cs.push({ t: 60 * 3600000, o: 105, h: 106, l: 104, c: 105, v: 10 });
  assert(byName.get("vw_median_osc_50")!.votes(cs)[60] === -1, "a close above the volume-weighted median votes short");
  cs[60].c = 95; cs[60].o = 96; cs[60].h = 96; cs[60].l = 95;
  assert(byName.get("vw_median_osc_50")!.votes(cs)[60] === 1, "a close below it votes long");
}

// ---- 13. wedge_break: a rising wedge's floor broken votes short, a falling wedge's ceiling long
{
  const flat = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      t: i * 3600000, o: 100, h: 100.2 + i * 0.02, l: 99.8 + i * 0.02, c: 100, v: 1,
    }));
  // rising wedge: higher highs 101,103,104 and higher lows 90,95,98, narrowing
  const up = flat(32);
  up[6].h = 101; up[14].h = 103; up[22].h = 104;
  up[10].l = 90; up[18].l = 95; up[26].l = 98;
  up[29].c = 97; up[29].o = 98; up[29].h = 98; up[29].l = 97;
  assert(byName.get("wedge_break")!.votes(up)[29] === -1, "a rising wedge's floor broken votes short");
  // falling wedge: lower highs 110,104,101 and lower lows 92,87,84, narrowing
  const dn = flat(32);
  dn[6].h = 110; dn[14].h = 104; dn[22].h = 101;
  dn[10].l = 92; dn[18].l = 87; dn[26].l = 84;
  dn[29].c = 102; dn[29].o = 101; dn[29].h = 102; dn[29].l = 101;
  assert(byName.get("wedge_break")!.votes(dn)[29] === 1, "a falling wedge's ceiling broken votes long");
}

console.log("tv selftest passed");
