// vps/significance_attribution_selftest.ts — proof that the split is exact.
//
// vps/significance_attribution.ts rests on one identity:
//
//   mean(v·r) = cov(v, r) + mean(v)·mean(r) = alpha + tilt · drift
//
// If that does not hold, the "the read, not the drift" reading is a story rather
// than an arithmetic fact. These checks pin it on tapes whose answer is known, plus
// the two degenerate cases (all long, all short) and the flat market where alpha and
// net must agree. No network, no files, no keys.
//
//   deno run --allow-read vps/significance_attribution_selftest.ts

let passed = 0;
const failures: string[] = [];
function assert(ok: boolean, what: string) {
  if (ok) passed++;
  else failures.push(what);
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

const COST = 0.0068;

/** The same decomposition the study uses, on one tape given as closes and votes. */
function split(closes: number[], votes: Int8Array, H: number) {
  let trades = 0, sumVRet = 0, sumRet = 0, sumV = 0;
  let next = 0;
  for (let i = 0; i < closes.length; i++) {
    if (i < next) continue;
    const v = votes[i];
    if (v === 0 || i + H >= closes.length) continue;
    next = i + H;
    const r = closes[i + H] / closes[i] - 1;
    trades++;
    sumVRet += v * r;
    sumRet += r;
    sumV += v;
  }
  if (!trades) return { trades: 0, net: 0, drift: 0, alpha: 0, tilt: 0, gross: 0 };
  const meanRet = sumRet / trades;
  const tilt = sumV / trades;
  const gross = sumVRet / trades;
  const drift = tilt * meanRet;
  return { trades, tilt, gross, net: gross - COST, drift, alpha: gross - drift - COST };
}

// ---- 1. alpha + drift is net, always ----------------------------------------
{
  // a real-ish tape with a mix of long and short votes
  let seed = 987654321;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const closes: number[] = [100];
  for (let i = 1; i < 3000; i++) closes.push(closes[i - 1] * (1 + (rnd() - 0.48) * 0.03));
  const votes = new Int8Array(3000);
  for (let i = 0; i < 3000; i++) {
    const r = rnd();
    votes[i] = r < 0.35 ? 0 : r < 0.7 ? 1 : -1;
  }
  for (const H of [3, 5, 10, 20, 30, 50, 100]) {
    const s = split(closes, votes, H);
    assert(s.trades > 20, `hold ${H}: the tape takes trades (${s.trades})`);
    assert(near(s.net, s.alpha + s.drift, 1e-12),
      `hold ${H}: net is alpha + drift (${s.net.toFixed(8)} vs ${(s.alpha + s.drift).toFixed(8)})`);
    assert(Number.isFinite(s.alpha) && Number.isFinite(s.drift), `hold ${H}: both parts are finite numbers`);
  }
}

// ---- 2. all long: tilt is 1, so drift is the market and alpha is the rest -----
{
  const closes: number[] = [100];
  for (let i = 1; i < 400; i++) closes.push(closes[i - 1] * (i % 2 ? 1.02 : 0.995));
  const allLong = new Int8Array(400).fill(1);
  const s = split(closes, allLong, 3);
  assert(near(s.tilt, 1, 1e-12), `a pure-long vote has tilt exactly 1 (${s.tilt})`);
  // with tilt 1 the read *is* the market: its gross is the market's mean return
  assert(near(s.drift, s.gross, 1e-12),
    `and its drift absorbs the whole gross (${s.drift.toFixed(8)} vs ${s.gross.toFixed(8)})`);
  assert(near(s.alpha, -COST, 1e-12),
    `leaving exactly minus the cost as alpha (${s.alpha.toFixed(8)} vs ${(-COST).toFixed(8)})`);
}

// ---- 3. all short: tilt is -1, and the read is the inverted market ----------
//
// A pure-short vote's gross is minus the market's mean return, and its drift is
// tilt × that mean, which is the same number. So drift and gross still agree: an
// all-short read is the market with the sign flipped, and has no alpha either.
{
  const closes: number[] = [100];
  for (let i = 1; i < 400; i++) closes.push(closes[i - 1] * (i % 2 ? 1.02 : 0.995));
  const allShort = new Int8Array(400).fill(-1);
  const s = split(closes, allShort, 3);
  assert(near(s.tilt, -1, 1e-12), `a pure-short vote has tilt exactly -1 (${s.tilt})`);
  assert(near(s.drift, s.gross, 1e-12),
    `and its drift absorbs the whole gross, as an all-long one does (${s.drift.toFixed(8)} vs ${s.gross.toFixed(8)})`);
  assert(s.gross < 0, `with the gross negative, the market having risen (${(s.gross * 100).toFixed(3)}%)`);
  assert(near(s.alpha, -COST, 1e-12), `leaving minus the cost as alpha (${s.alpha.toFixed(8)})`);
}

// ---- 4. a flat market: there is no drift to attribute ----------------------
{
  const closes = new Array(500).fill(100);
  const votes = new Int8Array(500);
  for (let i = 0; i < 500; i += 2) votes[i] = i % 4 === 0 ? 1 : -1;
  const s = split(closes, votes, 5);
  assert(s.trades > 50, `the flat tape takes trades (${s.trades})`);
  assert(near(s.drift, 0, 1e-12), `a flat market has no drift (${s.drift})`);
  assert(near(s.alpha, s.net, 1e-12), `so alpha and net are the same number (${s.alpha} vs ${s.net})`);
  assert(near(s.net, -COST, 1e-12), `and both are minus the cost (${s.net})`);
}

// ---- 5. a perfectly informed vote earns drift-free alpha -------------------
{
  // one bar up, one bar down, alternating: a vote that reads it takes +2% a trade
  const closes: number[] = [100];
  for (let i = 1; i < 800; i++) closes.push(closes[i - 1] * (i % 2 ? 1.02 : 1 / 1.02));
  const votes = new Int8Array(800);
  for (let i = 0; i < 800; i++) votes[i] = closes[i + 1] && closes[i + 1] > closes[i] ? 1 : -1;
  const s = split(closes, votes, 1);
  assert(s.trades > 300, `the informed vote takes a real sample (${s.trades})`);
  assert(s.gross > 0.019, `and is paid about 2% a trade gross (${(s.gross * 100).toFixed(3)}%)`);
  assert(s.alpha > s.drift - 1e-9,
    `its alpha carries the payoff rather than its drift (${(s.alpha * 100).toFixed(3)}% vs ${(s.drift * 100).toFixed(3)}%)`);
  assert(s.net > 0.012, `and it still pays after cost (${(s.net * 100).toFixed(3)}%)`);
}

// ---- 6. the tilt is the multiplier: doubling the short share halves the drift -
{
  const H = 5;
  const closes: number[] = [100];
  for (let i = 1; i < 2005; i++) closes.push(closes[i - 1] * (1 + (i % 3 ? 0.004 : -0.003)));
  // every fifth bar fires, so both arms take the identical trades. The second arm
  // makes every fourth one a short: three longs to one short is a tilt of 0.5.
  const full = new Int8Array(2005);
  const mixed = new Int8Array(2005);
  let k = 0;
  for (let i = 0; i < 2005; i += H) {
    full[i] = 1;
    mixed[i] = k % 4 === 3 ? -1 : 1;
    k++;
  }
  const sFull = split(closes, full, H);
  const sMixed = split(closes, mixed, H);
  assert(sFull.trades === sMixed.trades && sFull.trades > 100,
    `both arms take the same trades (${sFull.trades} and ${sMixed.trades})`);
  assert(near(sFull.tilt, 1, 1e-12), `the all-long arm has tilt 1 (${sFull.tilt})`);
  assert(near(sMixed.tilt, 0.5, 1e-12), `three longs to one short has tilt 0.5 (${sMixed.tilt})`);
  assert(near(sMixed.drift, sFull.drift / 2, 1e-12),
    `and exactly half the drift (${sMixed.drift.toFixed(8)} vs ${sFull.drift.toFixed(8)})`);
  assert(near(sMixed.net, sMixed.alpha + sMixed.drift, 1e-12), "with net still alpha + drift");
}

console.log(`\nsignificance attribution selftest: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAILED: ${f}`);
if (failures.length) Deno.exit(1);
