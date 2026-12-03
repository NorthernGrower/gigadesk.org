// Pins the money-flow module to its measured behaviour. Run with
//   deno run --allow-read vps/moneyflow_selftest.ts
//
// The studies price the read; this keeps the arithmetic honest, and pins the
// live reader (moneyFlowRead) to the per-bar reader (readAt) the studies call,
// so a study can never measure a rule the desk does not run.

import { adlSeries, chaikinSeries, slopeSeries, rmsScale, profileFor, readAt, moneyFlowRead, flowDivergence, emaSeries } from "../base44/shared/moneyflow.ts";

let checks = 0;
function assert(ok: boolean, message: string) {
  checks++;
  if (!ok) {
    console.error(`FAIL: ${message}`);
    Deno.exit(1);
  }
}
const close = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;
const bar = (o: number, h: number, l: number, c: number, v = 1000, t = 0) => ({ t, o, h, l, c, v });

/** A wavy but deterministic series, so every figure below is reproducible. */
function synth(scale = 1, n = 220) {
  const out = [];
  let prev = 100;
  for (let i = 0; i < n; i++) {
    const c = 100 + 8 * Math.sin(i / 7) + 0.05 * i;
    out.push({ t: 1700000000000 + i * 3600000, o: prev, h: c + 1, l: c - 1, c, v: scale * 1000 });
    prev = c;
  }
  return out;
}

// ---- the money line counts the gap rather than ignoring it
const highClose = adlSeries([bar(100, 101, 99, 101)]);
assert(close(highClose[0], 1000), "a bar closing on its high adds its full volume");
const lowClose = adlSeries([bar(100, 101, 99, 99)]);
assert(close(lowClose[0], -1000), "a bar closing on its low subtracts its full volume");
const flat = adlSeries([bar(100, 100, 100, 100)]);
assert(close(flat[0], 0), "a bar with no range contributes nothing");
const gapped = adlSeries([bar(100, 101, 99, 100), bar(90, 91, 89, 90.5)]);
const gapBar = gapped[1] - gapped[0];
assert(gapBar > 0 && gapBar < 0.2 * 1000, "a gap is inside the true range, so it is counted but not at full strength");

// ---- EMA and the RMS scale
assert(emaSeries([5, 5, 5, 5, 5, 5], 3)[5] === 5, "the EMA of a constant series is that constant");
const short = chaikinSeries(synth(1, 40), "1h").map(() => null);
assert(rmsScale(short, 39) === null, "without a full 100-bar window there is no scale");
const flatLine = new Array(120).fill(2);
assert(close(rmsScale(flatLine, 119) as number, 2), "the RMS of a constant flow is that constant");

// ---- the read is scale-free: ten times the volume, the same depth in RMS
const light = synth(1);
const heavy = synth(10);
const readOf = (bars: any[], minDepth?: number) => {
  const cho = chaikinSeries(bars, "1h");
  return readAt(cho, slopeSeries(cho, profileFor("1h").smooth), bars.length - 1, minDepth);
};
const rl = readOf(light);
const rh = readOf(heavy);
assert(rl.phase === rh.phase, "ten times the volume does not change the phase");
assert(
  (rl.depth_rms == null && rh.depth_rms == null) || close(rl.depth_rms as number, rh.depth_rms as number, 1e-9),
  "depth in RMS is scale-free",
);

// ---- the live reader and the per-bar reader are one rule
const tf = "1h";
const cho = chaikinSeries(light, tf);
const slope = slopeSeries(cho, profileFor(tf).smooth);
const live = moneyFlowRead(light, tf);
const pinned = readAt(cho, slope, light.length - 1);
assert(live.signal === pinned.signal, "moneyFlowRead and readAt agree on the signal");
assert(live.phase === pinned.phase, "moneyFlowRead and readAt agree on the phase");
assert(live.depth_rms === pinned.depth_rms, "moneyFlowRead and readAt agree on the depth");
assert(readAt(cho, slope, 0).signal === "none", "one bar is not enough to read");

// ---- a stricter depth is a subset of a looser one
const strict = readOf(light, 1.2).signal === "buy";
assert(!strict || readOf(light, 0.7).signal === "buy", "the 1.2 RMS buy is also a 0.7 RMS buy");

// ---- divergence refuses to read without the bars a pivot needs
assert(flowDivergence(light.slice(0, 5), tf) === null, "a pivot needs bars on both sides before it is a divergence");

console.log(`moneyflow_selftest: ${checks} checks passed`);
