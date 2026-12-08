// The V2 structural engine: an entry engine of its own.
//
// These six checks used to sit inside `gateReason`, where they filtered every
// scored entry whether or not the desk wanted them. They are lifted out here
// unchanged in value, and now run as a strategy beside V3 rather than as a
// filter in front of it: the engine reads the same scanned board every other
// rule reads and takes its own candidates from it. A desk with the switch off
// is untouched, and a desk with it on buys the setups this engine accepts in
// addition to whatever else its rules find.
//
//   higher timeframe   must not oppose the trade
//   ADX                at least 15, so there is a trend to join
//   DI pair            the trade's own direction must own the other DI
//   confluence         at least 3 tools agreeing
//   stretch            no more than 5% from the 20 EMA
//   Fibonacci phase    not "chasing"
//
// Exits are the desk's existing ones. A candidate keeps the entry, stop and
// target the scan already planned for it, so the ordinary exit path manages the
// trade exactly as it manages any other: the stop, the target, trailing, the
// profit lock, the horizon. Nothing here invents a stop or a target, and no
// exit rule changes because a trade came from this engine.
//
// The scanner's own structure work — Fibonacci pullbacks, Elliott counts and
// multi-touch zones, under `confluence_v2` in strategy.ts — is not part of this
// engine and keeps running for every scan: it is what makes the board good, and
// it has no switch here.

export const V2 = {
  adx_min: 15,
  confluence_min: 3,
  stretch_max_pct: 5,
};

/** How far the price sits from its 20 EMA, in percent, signed for the trade: a
 *  long stretched above the mean and a short stretched below it are both
 *  "chasing", and both read positive. */
export function v2Stretch(row: any): number {
  const ind = (row && row.indicators) || {};
  const ema = Number(ind.ema20);
  const price = Number(row && row.price);
  if (!(ema > 0) || !(price > 0)) return 0;
  const long = String((row && row.side) || "long") !== "short";
  return (price / ema - 1) * 100 * (long ? 1 : -1);
}

/** The first structural check a setup fails, or null when it passes them all.
 *  The order is the old gate stack's, so a refused setup is reported for the
 *  same reason it always was. */
export function v2Reason(row: any): string | null {
  if (!row) return "no setup";
  const long = String(row.side || "long") !== "short";
  const ind = row.indicators || {};
  if (row.htf_trend === (long ? "down" : "up")) return "higher timeframe opposes the trade";
  if ((Number(ind.adx) || 0) < V2.adx_min) return `ADX under ${V2.adx_min}`;
  if (long ? Number(ind.plus_di) <= Number(ind.minus_di) : Number(ind.minus_di) <= Number(ind.plus_di))
    return "momentum opposes the trade";
  if ((Number(row.confluence) || 0) < V2.confluence_min) return `under ${V2.confluence_min} confluences`;
  if (v2Stretch(row) > V2.stretch_max_pct) return `stretch over ${V2.stretch_max_pct}%`;
  if (row.fib_phase === "chasing") return "entry is chasing";
  return null;
}

/** A setup is only tradable when its own plan is: an entry, a stop and a target,
 *  all positive and facing the trade. The desk cannot size a row without them,
 *  so the engine never hands one over. */
export function v2LevelsOk(row: any): boolean {
  const entry = Number(row && row.entry);
  const stop = Number(row && row.stop);
  const target = Number(row && row.target);
  if (![entry, stop, target].every((n) => Number.isFinite(n) && n > 0)) return false;
  const long = String((row && row.side) || "long") !== "short";
  return long ? stop < entry && target > entry : stop > entry && target < entry;
}

export type V2Options = {
  blocked?: Set<string>;
  openSymbols?: Set<string>;
  allowShorts?: boolean;
  minScore?: number;
};

/**
 * The engine's candidates from a scanned board, in board order. Only the
 * structural checks and the desk's own score bar decide: the bar is the owner's
 * floor and was never part of what this engine took over, so it still applies.
 *
 * Slots, cooldowns, risk brakes, approve mode, sizing and the order path are all
 * the desk's and are applied by the cycle afterwards, exactly as they are for
 * every other source.
 */
export function v2Candidates(rows: any[], options: V2Options = {}): any[] {
  const blocked = options.blocked || new Set<string>();
  const open = options.openSymbols || new Set<string>();
  const minScore = Number(options.minScore);
  const out: any[] = [];
  for (const row of rows || []) {
    if (!row || !row.symbol) continue;
    const symbol = String(row.symbol).toUpperCase();
    if (blocked.has(symbol) || open.has(symbol)) continue;
    const long = String(row.side || "long") !== "short";
    if (!long && options.allowShorts === false) continue;
    if (Number.isFinite(minScore) && minScore > 0 && (Number(row.score) || 0) < minScore) continue;
    if (!v2LevelsOk(row)) continue;
    if (v2Reason(row)) continue;
    const ind = row.indicators || {};
    out.push({
      ...row,
      v2: true,
      reasons: [
        ...(row.reasons || []),
        `V2 structure: ${long ? "long" : "short"} with the higher timeframe, ADX ${Math.round(
          Number(ind.adx) || 0,
        )}, ${Number(row.confluence) || 0} confluences and ${v2Stretch(row).toFixed(1)}% stretch — the desk's own stop and target manage it`,
      ],
    });
  }
  return out;
}
