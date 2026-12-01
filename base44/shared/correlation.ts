// Correlation-aware exposure: a book holding SOL, ADA, AVAX and DOT is largely
// one wager on bitcoin's beta, however many slots it fills. This measures the
// cluster an entry would join and refuses it when that cluster would take more
// than its share of the book.
//
// It only ever refuses an entry. An open position is never closed, resized or
// touched here — the stops and exits own that — and a pair whose chart cannot
// be measured never blocks a trade, because a missing series is not evidence of
// correlation.

/** Percent returns of a close series, skipping a bar that has no price. */
export function returnsOf(closes) {
  const out = [];
  const bars = (closes || []).map((c) => Number(c) || 0);
  for (let i = 1; i < bars.length; i++) {
    const prior = bars[i - 1];
    const now = bars[i];
    if (!(prior > 0) || !(now > 0)) continue;
    out.push(now / prior - 1);
  }
  return out;
}

/** The shortest series two correlations are read over. */
export const CORRELATION_MIN_BARS = 20;

/**
 * Pearson correlation of two return series over their common tail, -1 to 1. 0 when
 * either series is too short or has no variance — "no evidence", never "one bet".
 */
export function correlation(a, b) {
  const x = Array.isArray(a) ? a : [];
  const y = Array.isArray(b) ? b : [];
  const n = Math.min(x.length, y.length);
  if (n < CORRELATION_MIN_BARS) return 0;
  const xs = x.slice(x.length - n);
  const ys = y.slice(y.length - n);
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (!(vx > 0) || !(vy > 0)) return 0;
  return Math.max(-1, Math.min(1, cov / Math.sqrt(vx * vy)));
}

/**
 * The open positions whose chart moves with this symbol, and their size. A
 * position is in the cluster when its correlation reaches the threshold; a
 * position with no series is left out rather than assumed correlated, so an
 * unreadable chart can never block an entry on its own.
 */
export function correlationCluster({ symbol, open, series, threshold = 0.7 }) {
  const target = (series && series.get(String(symbol || "").toUpperCase())) || null;
  const targetReturns = target ? returnsOf(target) : [];
  const members = [];
  let usd = 0;
  if (targetReturns.length < CORRELATION_MIN_BARS) return { members, usd, measured: false };
  for (const pos of open || []) {
    const key = String((pos && pos.symbol) || "").toUpperCase();
    const closes = series ? series.get(key) : null;
    const r = closes ? correlation(targetReturns, returnsOf(closes)) : 0;
    if (r < threshold) continue;
    members.push(key);
    usd += Number((pos && pos.size_usd) || 0);
  }
  return { members, usd, measured: true };
}

/**
 * Whether one more entry fits the book's correlation cap: the cluster it would
 * join, plus its own size, must stay inside `limitPct` of the book's funds. A
 * limit of 0 turns the cap off, and a cluster whose chart cannot be measured
 * lets the entry through.
 */
export function correlationCap(input) {
  const o = input || {};
  const limitPct = Math.max(0, Number(o.limitPct) || 0);
  const equity = Math.max(0, Number(o.equity) || 0);
  if (!(limitPct > 0) || !(equity > 0)) return { ok: true, skipped: true, reason: null, cluster_usd: 0, cap_usd: 0 };
  const size = Math.max(0, Number(o.sizeUsd) || 0);
  const cluster = correlationCluster({
    symbol: o.symbol,
    open: o.open,
    series: o.series,
    threshold: o.threshold,
  });
  if (!cluster.measured) return { ok: true, skipped: true, reason: null, cluster_usd: 0, cap_usd: 0 };
  if (!cluster.members.length) return { ok: true, skipped: false, reason: null, cluster_usd: size, cap_usd: 0 };
  const clusterUsd = cluster.usd + size;
  const capUsd = (equity * limitPct) / 100;
  if (clusterUsd <= capUsd)
    return { ok: true, skipped: false, reason: null, cluster_usd: clusterUsd, cap_usd: capUsd };
  return {
    ok: false,
    skipped: false,
    cluster_usd: clusterUsd,
    cap_usd: capUsd,
    reason: `${cluster.members.join(", ")} move with ${String(o.symbol || "").toUpperCase()}: ${clusterUsd.toFixed(0)} USD together against a ${limitPct}% cap of ${capUsd.toFixed(0)}`,
  };
}
