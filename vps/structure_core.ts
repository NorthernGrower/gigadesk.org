// The swing-based trading range: the Wyckoff schematic rebuilt as a reader.
// Pure functions, no data loading and no side effects, so both the study and
// its self-test can import it.
//
// Why it exists beside shared/wyckoff.ts: that reader resolves its range on the
// bar after the climax, so every range it builds is two bars wide and its
// events fire once every three bars. This one waits for a confirmed automatic
// reaction, keeps the range alive for weeks, counts the tests inside it, and
// ends it when it resolves - which is the structure the schematic describes.

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

export const STRUCT = {
  scale: 5,
  climax_lookback: 30,
  climax_range_atr: 1.5,
  climax_vol: 1.5,
  ar_bars: 20,
  ar_atr: 2,
  min_height_atr: 2,
  max_age_bars: 120,
  fail_atr: 0.5,
  tol_atr: 0.5,
  min_tests: 2,
  event_bars: 5,
  vol_avg: 20,
  score_vol: 1.5,
  test_light_vol: 0.8,
};

export type Cfg = typeof STRUCT;
export type Swing = { idx: number; price: number; kind: "H" | "L"; confirm: number };

export type Snap = {
  kind: "accumulation" | "distribution";
  top: number;
  floor: number;
  tests: number;
  mature: boolean;
  /** where the close sits in the range: 0 at the floor, 1 at the top */
  pos: number;
  distTop: number;
  distFloor: number;
  /** 0-3: climactic climax bar, light test, strong break */
  volScore: number;
  event: { kind: "spring" | "upthrust"; age: number; mature: boolean } | null;
  /** bars since a range resolved upward (a failed distribution), or null */
  sinceUpResolve: number | null;
};

export type RangeRec = {
  kind: "accumulation" | "distribution";
  climaxIdx: number;
  confirmIdx: number;
  top: number;
  floor: number;
  tests: number;
  volScore: number;
  eventIdx: number | null;
  eventKind: "spring" | "upthrust" | null;
  eventTests: number;
  endIdx: number | null;
  resolution: "up" | "down" | "aged" | null;
};

const avgVol = (bars: Bar[], end: number, count: number) => {
  let sum = 0;
  let n = 0;
  for (let i = Math.max(0, end - count); i < end; i += 1) {
    sum += bars[i].v || 0;
    n += 1;
  }
  return n ? sum / n : 0;
};

/** Confirmed swings, k bars each side, alternation enforced. */
export function confirmedSwings(bars: Bar[], scale: number): Swing[] {
  const raw: Swing[] = [];
  const n = bars.length;
  for (let i = scale; i < n - scale; i += 1) {
    let isH = true;
    let isL = true;
    for (let j = i - scale; j <= i + scale; j += 1) {
      if (j === i) continue;
      if (bars[j].h >= bars[i].h) isH = false;
      if (bars[j].l <= bars[i].l) isL = false;
    }
    if (isH) raw.push({ idx: i, price: bars[i].h, kind: "H", confirm: i + scale });
    else if (isL) raw.push({ idx: i, price: bars[i].l, kind: "L", confirm: i + scale });
  }
  raw.sort((a, b) => a.confirm - b.confirm || a.idx - b.idx);
  const out: Swing[] = [];
  for (const s of raw) {
    const last = out[out.length - 1];
    if (!last || last.kind !== s.kind) {
      out.push(s);
      continue;
    }
    // two of a kind in a row: the more extreme one replaces the weaker
    if (s.kind === "H" ? s.price > last.price : s.price < last.price) out[out.length - 1] = s;
  }
  return out;
}

/**
 * The range state machine. One range open at a time, as the schematic runs it:
 * a climactic swing, a real automatic reaction, then a range that lives until
 * it resolves or ages out. Every bar carries a snapshot of what a reader would
 * know at that bar - nothing here looks forward.
 */
export function structure(bars: Bar[], atr: number[], cfg: Cfg = STRUCT) {
  const n = bars.length;
  const swings = confirmedSwings(bars, cfg.scale);
  const byConfirm = new Map<number, Swing[]>();
  for (const s of swings) {
    if (!byConfirm.has(s.confirm)) byConfirm.set(s.confirm, []);
    byConfirm.get(s.confirm)!.push(s);
  }

  const snaps: (Snap | null)[] = new Array(n).fill(null);
  const ranges: RangeRec[] = [];
  let open: RangeRec | null = null;
  let pending: { kind: "accumulation" | "distribution"; climaxIdx: number; edge: number; volRatio: number } | null = null;
  let lastUp = -Infinity;

  for (let i = 0; i < n; i += 1) {
    const a = atr[i] || 0;
    const here = byConfirm.get(i) || [];

    // 1. a range that is open moves on: tests, drifting edges, events, failure
    if (open && a > 0) {
      for (const s of here) {
        if (s.idx <= open.confirmIdx) continue;
        // an event bar's own extreme is a test of the edge, not a new edge: an
        // upthrust must not drag the ceiling up to its own high
        if (s.idx === open.eventIdx) continue;
        const inside = s.price <= open.top && s.price >= open.floor;
        if (inside) open.tests += 1;
        else if (s.kind === "H" && s.price > open.top && s.price - open.top <= cfg.tol_atr * a) {
          open.top = s.price; // the ceiling drifts up inside the band
          open.tests += 1;
        } else if (s.kind === "L" && s.price < open.floor && open.floor - s.price <= cfg.tol_atr * a) {
          open.floor = s.price;
          open.tests += 1;
        }
      }

      const bar = bars[i];
      if (bar.c > open.top + cfg.fail_atr * a) {
        open.resolution = "up";
        open.endIdx = i;
        lastUp = i;
        ranges.push(open);
        open = null;
      } else if (bar.c < open.floor - cfg.fail_atr * a) {
        open.resolution = "down";
        open.endIdx = i;
        ranges.push(open);
        open = null;
      } else if (i - open.confirmIdx > cfg.max_age_bars) {
        open.resolution = "aged";
        open.endIdx = i;
        ranges.push(open);
        open = null;
      } else {
        // the classic single-bar test: trades beyond an edge, closes back inside
        const vr = avgVol(bars, i, cfg.vol_avg);
        const ratio = vr > 0 ? (bar.v || 0) / vr : 0;
        if (open.kind === "distribution" && bar.h > open.top && bar.c <= open.top) {
          open.eventIdx = i;
          open.eventKind = "upthrust";
          open.eventTests = open.tests;
          if (ratio <= cfg.test_light_vol) open.volScore += 1;
        } else if (open.kind === "accumulation" && bar.l < open.floor && bar.c >= open.floor) {
          open.eventIdx = i;
          open.eventKind = "spring";
          open.eventTests = open.tests;
          if (ratio <= cfg.test_light_vol) open.volScore += 1;
        }
        // a break with volume is the third point of the volume story
        const broke = bar.c > open.top + 0.25 * a || bar.c < open.floor - 0.25 * a;
        if (broke && ratio >= cfg.score_vol) open.volScore = Math.min(3, open.volScore + 1);

        const height = open.top - open.floor;
        snaps[i] = {
          kind: open.kind,
          top: open.top,
          floor: open.floor,
          tests: open.tests,
          mature: open.tests >= cfg.min_tests,
          pos: height > 0 ? Math.min(1, Math.max(0, (bar.c - open.floor) / height)) : 0,
          distTop: a > 0 ? (open.top - bar.c) / a : 0,
          distFloor: a > 0 ? (bar.c - open.floor) / a : 0,
          volScore: open.volScore,
          event: open.eventIdx != null && i - open.eventIdx <= cfg.event_bars
            ? { kind: open.eventKind as "spring" | "upthrust", age: i - open.eventIdx, mature: open.eventTests >= cfg.min_tests }
            : null,
          sinceUpResolve: Number.isFinite(lastUp) && i - lastUp <= 20 ? i - lastUp : null,
        };
        continue;
      }
    }

    // 2. a pending climax is waiting for its automatic reaction
    if (pending) {
      if (i - pending.climaxIdx > cfg.ar_bars) {
        pending = null;
      } else {
        for (const s of here) {
          if (s.idx <= pending.climaxIdx) continue;
          const edge = pending.edge;
          if (pending.kind === "distribution" && s.kind === "L" && s.price <= edge - cfg.ar_atr * a) {
            if (edge - s.price >= cfg.min_height_atr * a) {
              open = {
                kind: "distribution", climaxIdx: pending.climaxIdx, confirmIdx: i,
                top: edge, floor: s.price, tests: 0,
                volScore: pending.volRatio >= cfg.score_vol ? 1 : 0,
                eventIdx: null, eventKind: null, eventTests: 0, endIdx: null, resolution: null,
              };
            }
            pending = null;
            break;
          }
          if (pending.kind === "accumulation" && s.kind === "H" && s.price >= edge + cfg.ar_atr * a) {
            if (s.price - edge >= cfg.min_height_atr * a) {
              open = {
                kind: "accumulation", climaxIdx: pending.climaxIdx, confirmIdx: i,
                top: s.price, floor: edge, tests: 0,
                volScore: pending.volRatio >= cfg.score_vol ? 1 : 0,
                eventIdx: null, eventKind: null, eventTests: 0, endIdx: null, resolution: null,
              };
            }
            pending = null;
            break;
          }
        }
      }
    }

    // 3. no range and nothing pending: is a climactic swing a new candidate?
    if (!open && !pending && a > 0 && i >= cfg.climax_lookback) {
      for (const s of here) {
        const from = Math.max(0, s.idx - cfg.climax_lookback + 1);
        let high = -Infinity;
        let low = Infinity;
        for (let j = from; j <= s.idx; j += 1) {
          high = Math.max(high, bars[j].h);
          low = Math.min(low, bars[j].l);
        }
        const b = bars[s.idx];
        const ai = atr[s.idx] || 0;
        if (!(ai > 0)) continue;
        const vr = avgVol(bars, s.idx, cfg.vol_avg);
        const climactic = b.h - b.l >= cfg.climax_range_atr * ai || (vr > 0 && (b.v || 0) >= cfg.climax_vol * vr);
        if (!climactic) continue;
        if (s.kind === "H" && s.price >= high) {
          pending = { kind: "distribution", climaxIdx: s.idx, edge: s.price, volRatio: vr > 0 ? (b.v || 0) / vr : 0 };
          break;
        }
        if (s.kind === "L" && s.price <= low) {
          pending = { kind: "accumulation", climaxIdx: s.idx, edge: s.price, volRatio: vr > 0 ? (b.v || 0) / vr : 0 };
          break;
        }
      }
    }
  }

  return { snaps, ranges, swings };
}
