// The scanner's one score: the daily read, the hourly read and the tools, with
// the owner's bar on top of it. Nothing here gates before the analysis runs —
// both timeframes are read, every tool is read, a score is assigned, and only
// then does the bar from the rules page decide which of them are entered.
//
// Measured on the thirteen-year daily tape (vps/scan_signal_study.ts 1d): the
// scanner's own score ordered the picks — 60s +2.15%, 70s +2.59%, 80s +4.11%
// over 15 bars at 0.68% round trip. On the thirty-day 1h tape that same score
// did not order (80s was the worst bucket), so the daily read carries the
// weight and the hourly read refines it rather than leading.
//
// Measured on the cross read (1h signals scored with the same coin's daily row):
// the daily side agreeing made +0.61% against −0.52% when it opposed — the
// widest split on that tape — so agreement is a weight, never a gate: a setup
// that opposes still trades, it only ranks below one that agrees.

export const SCAN_WEIGHTS = {
  daily: 0.7,
  hourly: 0.3,
  /** points added when the daily side agrees, taken away when it opposes */
  agree: 6,
  /** a coin with no daily read yet is ranked at a discount, never dropped */
  no_daily: 0.85,
};

const clamp = (x: number) => Math.max(0, Math.min(100, Math.round(x * 10) / 10));

/**
 * The score the scanner assigns after the analysis: the coin's daily read and
 * its hourly read, weighted, with the daily side's agreement nudging it. A read
 * that is missing is not a zero — the other one carries the score, and a coin
 * with no daily read is discounted rather than put at the bottom.
 */
export function combinedScore({ hourly, daily }: { hourly?: any; daily?: any }): number | null {
  const h = Number(hourly && hourly.score);
  const d = Number(daily && daily.score);
  const hasH = Number.isFinite(h);
  const hasD = Number.isFinite(d);
  if (!hasH && !hasD) return null;
  const w = SCAN_WEIGHTS;
  if (hasH && hasD) {
    const side = String(hourly.side) === "short" ? "short" : "long";
    const agree = String(daily.side) === side ? 1 : -1;
    return clamp(d * w.daily + h * w.hourly + agree * w.agree);
  }
  // only one timeframe was read: the other is never invented
  if (hasD) return clamp(d);
  return clamp(h * w.no_daily);
}

/** The owner's bar: a setup is entered at or over it, and 0 turns it off. */
export function enterable(score: any, scoreBar: any): boolean {
  const s = Number(score) || 0;
  const bar = Math.max(0, Number(scoreBar) || 0);
  if (!(s > 0)) return false;
  return bar > 0 ? s >= bar : true;
}

/**
 * The scanner's list: every setup the analysis produced, best to worst, with
 * the owner's bar on top. Nothing is dropped before the analysis — the bar
 * decides which are entered and the score orders all of them, so a setup under
 * the bar is still read (and ranks below the ones that clear it).
 */
export function rankScans(rows: any[], scoreBar?: any): any[] {
  const out: any[] = [];
  for (const row of rows || []) {
    if (!row || !row.symbol) continue;
    const score = combinedScore({ hourly: row.hourly || row, daily: row.daily });
    if (score == null) continue;
    out.push({ ...row, scan_score: score, entered: enterable(score, scoreBar) });
  }
  // the entered setups first, then the paid-long priority, then the owner's
  // score: the bar decides entry and the score orders both lists, so nothing
  // is dropped by ranking it
  const paid = (r: any) => Number(Boolean(r && r.paid_long && r.paid_long.priority));
  const paidTie = (r: any) => Number((r && r.paid_long && r.paid_long.tie) || 0);
  return out.sort(
    (a, b) =>
      Number(b.entered) - Number(a.entered) ||
      paid(b) - paid(a) ||
      b.scan_score - a.scan_score ||
      paidTie(b) - paidTie(a),
  );
}
