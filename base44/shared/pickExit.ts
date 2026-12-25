// The top picks' own exit plan: what a pick is expected to do, when it is due,
// and the stop that protects the capital while it tries.
//
// A pick opens on the scan's row without waiting for the entry gates, and it
// used to carry no stop and no clock at all — the only exits were the per-trade
// loss cap and the profit lock once it was up, so a pick that drifted a few
// percent into the red sat there for days holding a slot. This module gives
// every pick a plan the moment it opens:
//
//   * the scan's own stop, capped at pick_stop_cap_pct from the entry, so the
//     capital is protected at a level the desk chose rather than only at the
//     loss cap;
//   * the scan's target and expected move, recorded so the card can show what
//     the pick was for;
//   * a hold deadline, pick_max_hold_hours after the open: when it arrives the
//     trade is closed unless the profit lock has armed and taken it over.
//
// Pure functions only: the cycle, the five-minute desk guard and the self-test
// all read the same arithmetic.

export const PICK_EXIT_DEFAULTS = {
  // on by default: a pick with no stop and no clock is how a loss sat for days
  pick_exit: true,
  // the furthest the pick's stop may sit from its entry, in percent; the scan's
  // own stop is used when it is closer. 0 uses the scan's stop as it is
  pick_stop_cap_pct: 5,
  // how long a pick may be held before the timer closes it unless the profit
  // lock has armed. 0 turns the timer off.
  // 96h (4 days) is the measured window (vps/PICKHOLD_RESULTS.md): on a year of
  // the 4h board's top picks it was the only window that beat the timer off in
  // both halves of the tape, and shorter windows churned (6h: 2,108 trades a
  // year against 899) without paying
  pick_max_hold_hours: 96,
};

const r8 = (v: number) => Math.round(v * 1e8) / 1e8;

/** A book's own pick-exit settings, with the defaults for anything unset. */
export function pickExitSettings(view: any) {
  const v = view || {};
  const capRaw = v.pick_stop_cap_pct;
  const holdRaw = v.pick_max_hold_hours;
  return {
    on: v.pick_exit !== false,
    stopCapPct:
      capRaw == null || !Number.isFinite(Number(capRaw))
        ? PICK_EXIT_DEFAULTS.pick_stop_cap_pct
        : Math.max(0, Number(capRaw)),
    maxHoldHours:
      holdRaw == null || !Number.isFinite(Number(holdRaw))
        ? PICK_EXIT_DEFAULTS.pick_max_hold_hours
        : Math.max(0, Number(holdRaw)),
  };
}

/**
 * The stop a pick is protected by: the scan's own stop, or the cap distance
 * from the entry when the scan's stop sits further away — the closer of the
 * two. 0 when neither exists.
 */
export function pickStopFor(input: { side?: any; entry?: any; stop?: any; capPct?: any }) {
  const long = String(input && input.side) !== "short";
  const entry = Number(input && input.entry) || 0;
  const scanStop = Number(input && input.stop) || 0;
  const capPct = Math.max(0, Number(input && input.capPct) || 0);
  if (!(entry > 0)) return 0;
  const capStop = capPct > 0 ? (long ? entry * (1 - capPct / 100) : entry * (1 + capPct / 100)) : 0;
  if (!(scanStop > 0)) return capStop;
  if (!(capStop > 0)) return scanStop;
  return long ? Math.max(scanStop, capStop) : Math.min(scanStop, capStop);
}

/**
 * The fields written on a top pick's trade the moment it opens. The scan's
 * stop_price/target_price stay 0/null on a pick — they are not the pick's exit
 * — and the pick's own plan travels in its own fields.
 */
export function pickPlanFields(row: any, view: any, entryPx: any, nowMs: number = Date.now()) {
  if (!(row && row.top_pick === true)) return null;
  const base = { stop_price: 0, target_price: null, target_r: 0 };
  const s = pickExitSettings(view);
  if (!s.on) return base;
  const entry = Number(entryPx) || Number(row.entry) || 0;
  const stop = pickStopFor({ side: row.side, entry, stop: row.stop, capPct: s.stopCapPct });
  const stopPct = stop > 0 && entry > 0 ? (Math.abs(entry - stop) / entry) * 100 : 0;
  const target = Number(row.target) || 0;
  return {
    ...base,
    ...(stop > 0 ? { pick_stop: r8(stop), pick_stop_pct: Math.round(stopPct * 100) / 100 } : {}),
    ...(target > 0 ? { pick_target: r8(target) } : {}),
    ...(row.required_move_pct != null ? { pick_expected_pct: Number(row.required_move_pct) } : {}),
    ...(s.maxHoldHours > 0
      ? { pick_deadline_at: new Date(nowMs + s.maxHoldHours * 3600000).toISOString() }
      : {}),
  };
}

/**
 * The exit an open pick's row runs right now: its saved stop, or — for a pick
 * opened before the plan existed — a stop at the cap from its own entry, which
 * the caller persists on the row; and the hold window its timer reads.
 */
export function pickExitFor(t: any, view: any) {
  const s = pickExitSettings(view);
  if (!s.on) return { stop: 0, maxHoldHours: 0, derivedStop: 0 };
  const side = String((t && t.side) || "long") === "short" ? "short" : "long";
  const entry = Number(t && t.entry_price) || 0;
  const saved = Number(t && t.pick_stop) || 0;
  const derived = saved > 0 ? saved : pickStopFor({ side, entry, stop: 0, capPct: s.stopCapPct });
  return { stop: derived, maxHoldHours: s.maxHoldHours, derivedStop: saved > 0 ? 0 : derived };
}