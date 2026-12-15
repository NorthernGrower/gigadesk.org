import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { fetchCandles, chunk, round } from "../../shared/market.ts";
import { canWriteAuditLog, auditLabel } from "../../shared/auditlog.ts";

// Signal outcome lab: what actually happened after the scanner flagged a setup?
// Reads this user's own persisted Signals (written by the scan), prices each one
// from public hourly candles and measures how it resolved — the forward return,
// the best and worst it reached, and whether its target or its stop came first.
// Groups the outcomes by the things the scanner ranks on, so a number that
// predicts can be told from one that does not. Writes nothing to the live
// engine; archives its report to AuditRun for admins, like the other labs.
const MAX_SIGNALS = 400;

type Bar = { t: number; o: number; h: number; l: number; c: number };

/** One group's outcome: how many, and how they resolved. */
type Group = {
  n: number;
  wins: number;
  fwd: number;
  mfe: number;
  mae: number;
  target: number;
  stop: number;
  none: number;
};

const blank = (): Group => ({ n: 0, wins: 0, fwd: 0, mfe: 0, mae: 0, target: 0, stop: 0, none: 0 });
const add = (g: Group, x: { fwd: number; mfe: number; mae: number; first: string }) => {
  g.n += 1;
  if (x.fwd > 0) g.wins += 1;
  g.fwd += x.fwd;
  g.mfe += x.mfe;
  g.mae += x.mae;
  if (x.first === "target") g.target += 1;
  else if (x.first === "stop") g.stop += 1;
  else g.none += 1;
};
const shown = (g: Group) => ({
  n: g.n,
  win_pct: g.n ? round((g.wins / g.n) * 100, 1) : 0,
  avg_fwd_pct: g.n ? round(g.fwd / g.n, 2) : 0,
  avg_mfe_pct: g.n ? round(g.mfe / g.n, 2) : 0,
  avg_mae_pct: g.n ? round(g.mae / g.n, 2) : 0,
  target_first_pct: g.n ? round((g.target / g.n) * 100, 1) : 0,
  stop_first_pct: g.n ? round((g.stop / g.n) * 100, 1) : 0,
  neither_pct: g.n ? round((g.none / g.n) * 100, 1) : 0,
});

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    // A research lab, not a desk feature: it walks up to 400 signals across the
    // market and reads 720 hourly bars for every symbol in them, and no page
    // calls it. Only the app owner may run it, as with the other labs — its
    // report is archived for admins anyway.
    if (!canWriteAuditLog(user)) return Response.json({ error: "Forbidden" }, { status: 403 });
    const body = await req.json().catch(() => ({}));
    const days = Math.max(1, Math.min(60, Number(body.days) || 14));
    const horizon = Math.max(1, Math.min(72, Number(body.horizon_hours) || 24));
    const minScore = Number(body.min_score) || 0;
    const limit = Math.max(1, Math.min(MAX_SIGNALS, Number(body.limit) || 300));

    // the scan stores its signals market-wide, not per user: the reader is open
    // (read RLS is empty), so the window is the only filter that belongs here.
    // Filtering by owner found nothing, because the scan writes with the service
    // role and the rows carry no owner.
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const page = await base44.entities.Signal.filter(
      { detected_at: { $gte: since } },
      { sort: "-detected_at", limit },
    );
    const signals = (Array.isArray(page) ? page : page?.items || []).filter(
      (s) => s && s.symbol && Number(s.score) >= minScore,
    );
    if (!signals.length)
      return Response.json({
        evaluated: 0, skipped: 0, days, horizon_hours: horizon,
        note: "No signals in this window — scan first, then run this again.",
      });

    // one candle read per symbol, shared by every signal on it
    const symbols = [...new Set(signals.map((s) => String(s.symbol).toUpperCase()))];
    const barsBySymbol = new Map<string, Bar[]>();
    for (const group of chunk(symbols, 6)) {
      const got = await Promise.allSettled(
        group.map((s) => fetchCandles(s, "1h", 720)),
      );
      got.forEach((res, i) => {
        if (res.status === "fulfilled" && Array.isArray(res.value) && res.value.length)
          barsBySymbol.set(group[i], res.value);
      });
    }

    const overall = blank();
    const byScore = new Map<string, Group>();
    const byGrade = new Map<string, Group>();
    const byVerdict = new Map<string, Group>();
    const bySide = new Map<string, Group>();
    const bucket = (g: Map<string, Group>, key: string) => {
      if (!g.has(key)) g.set(key, blank());
      return g.get(key)!;
    };

    let skipped = 0;
    for (const s of signals) {
      const symbol = String(s.symbol).toUpperCase();
      const bars = barsBySymbol.get(symbol);
      const at = Date.parse(s.detected_at || "") || 0;
      if (!bars || !at) {
        skipped += 1;
        continue;
      }
      // the first bar at or after the signal: what a reader could take
      const start = bars.findIndex((b) => b.t >= at);
      if (start < 0 || start + 1 >= bars.length) {
        skipped += 1;
        continue;
      }
      const side = String(s.side) === "short" ? "short" : "long";
      const long = side === "long";
      const entry = Number(s.entry) || Number(s.price) || bars[start].c;
      const target = Number(s.target) || 0;
      const stop = Number(s.stop) || Number(s.price) || 0;
      if (!(entry > 0)) {
        skipped += 1;
        continue;
      }
      // walk the horizon's bars: which level came first, and how far it went
      let first = "none";
      let mfe = 0;
      let mae = 0;
      let fwd = 0;
      const end = Math.min(bars.length - 1, start + horizon);
      for (let i = start + 1; i <= end; i += 1) {
        const b = bars[i];
        const up = ((long ? b.h - entry : entry - b.l) / entry) * 100;
        const down = ((long ? entry - b.l : b.h - entry) / entry) * 100;
        mfe = Math.max(mfe, up);
        mae = Math.max(mae, down);
        if (first === "none") {
          const hitTarget = target > 0 && (long ? b.h >= target : b.l <= target);
          const hitStop = stop > 0 && (long ? b.l <= stop : b.h >= stop);
          if (hitTarget) first = "target";
          else if (hitStop) first = "stop";
        }
        fwd = ((long ? b.c - entry : entry - b.c) / entry) * 100;
      }
      const outcome = { fwd, mfe, mae, first };
      add(overall, outcome);
      add(bucket(byScore, `${Math.floor(Number(s.score) / 10) * 10}-${Math.floor(Number(s.score) / 10) * 10 + 9}`), outcome);
      add(bucket(byGrade, String(s.grade || "none")), outcome);
      add(bucket(byVerdict, String(s.verdict || "none")), outcome);
      add(bucket(bySide, side), outcome);
    }

    const groupOut = (g: Map<string, Group>) =>
      Object.fromEntries([...g.entries()].sort().map(([k, v]) => [k, shown(v)]));
    const report = {
      days,
      horizon_hours: horizon,
      evaluated: overall.n,
      skipped,
      overall: shown(overall),
      by_score: groupOut(byScore),
      by_grade: groupOut(byGrade),
      by_verdict: groupOut(byVerdict),
      by_side: groupOut(bySide),
    };

    if (body.archive !== false && canWriteAuditLog(user)) {
      await base44.asServiceRole.entities.AuditRun.create({
        label: auditLabel(`Signal outcome lab: ${overall.n} signals, ${days}d, ${horizon}h hold, scored ${
          shown(overall).avg_fwd_pct
        }% average forward`),
        ran_at: new Date().toISOString(),
        timeframe: "1h",
        window_days: days,
        symbols: barsBySymbol.size,
        results: report,
      }).catch(() => null);
    }
    return Response.json(report);
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}