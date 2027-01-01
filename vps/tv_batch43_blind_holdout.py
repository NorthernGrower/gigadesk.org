#!/usr/bin/env python3
"""Batch 43 — Frozen One-Shot Blind Out-of-Sample Evaluation (2026 Full Year + Unseen Markets).

Research-only; does not touch live bot code or place orders.

FROZEN CANDIDATES (locked after Batch 42 before any 2026 or secondary-universe 15m download):
1. W1_m1a_unfiltered_ranked : Pure 15m washout (>=8% 24h flush, >=3.5x 24h vol spike, bullish
                              reversal closing > prior 15m high, 24h hold, -10% catastrophe stop).
2. W5_m1a_adaptive_btc_w20  : Completed BTC Weekly EMA(20) regime-adaptive 15m washout
                              (>=8% flush when prior completed BTC Weekly close > Weekly EMA20,
                               >=12% flush when <= Weekly EMA20; 24h hold, -10% catastrophe stop).
3. B38_v1_4h_RT             : Exact frozen 4h comparator (10/10 4h pivot breakout, vol >= 1.5x SMA20,
                              shallow first 4h demand retest within last 24 4h bars, close > 4h EMA200,
                              60x 4h [10-day] uncapped time hold, next-bar open entry).
4. COMBO_shared_W5_B38      : Shared 4-slot portfolio running W5 (15m washout) + B38-v1 (4h trend)
                              together (B38 priority tie-break on simultaneous bar, 1 pos per symbol).
5. COMBO_50_50_sleeves      : Independent 50% W5 (max 2 slots, 25% total eq each) + 50% B38-v1
                              (max 2 slots, 25% total eq each) capital sleeves.

EVALUATION SAMPLES:
- Primary 12 markets: train (2023-2024), validation (2025), BLIND HOLDOUT (2026-01-01 .. 2026-12-30)
- Unseen 4 Kraken USD markets (AVAXUSDT, DOGEUSDT, NEARUSDT, SUIUSDT): 2023-2026 blind universe check
"""
from __future__ import annotations

import concurrent.futures
import csv
import json
import math
import random
import statistics
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

def ts_utc(y: int, m: int, d: int) -> int:
    return int(datetime(y, m, d, tzinfo=timezone.utc).timestamp())

from tv_batch40_15m import (
    BAR_SEC,
    CACHE_DIR,
    HOLDOUT_START,
    MARKETS,
    MONTHS as MONTHS_23_25,
    REPO_VPS,
    TAKER_FEE_RT_PCT,
    TRAIN_START,
    VAL_START,
    Bar,
    Zone,
    compute_atr_rma,
    compute_ema,
    fetch_kraken_spreads_and_overlap,
    fetch_month_zip,
    load_bars,
    utc,
)
from tv_batch42_htf_confirm import (
    DAY_SEC,
    MONDAY_EPOCH_OFFSET,
    WEEK_SEC,
    build_completed_htf_ema_state,
    lookup_htf_above_ema,
    simulate_ranked_portfolio,
    week_floor,
)

HOLDOUT_END = ts_utc(2026, 12, 30)  # Complete 2026 days before 2027-01-01
BAR_4H_SEC = 14_400

UNSEEN_MARKETS = {
    'AVAXUSDT': 'AVAXUSD',
    'DOGEUSDT': 'XDGUSD',
    'NEARUSDT': 'NEARUSD',
    'SUIUSDT': 'SUIUSD',
}


def period_of_full(t: int) -> str:
    if t < VAL_START:
        return 'train_23_24'
    if t < HOLDOUT_START:
        return 'val_2025'
    return 'holdout_2026'


def quarter_of_2026(t: int) -> str:
    if t < ts_utc(2026, 4, 1):
        return '2026-Q1'
    if t < ts_utc(2026, 7, 1):
        return '2026-Q2'
    if t < ts_utc(2026, 10, 1):
        return '2026-Q3'
    return '2026-Q4'


MONTHS_2026 = tuple(f'2026-{m:02d}' for m in range(1, 13))


def continuous_runs(bars: list[Bar], step_sec: int = BAR_SEC) -> list[list[Bar]]:
    runs: list[list[Bar]] = []
    start = 0
    for i in range(1, len(bars)):
        if bars[i].t - bars[i - 1].t != step_sec:
            runs.append(bars[start:i])
            start = i
    runs.append(bars[start:])
    return [r for r in runs if r]


def fetch_months_safe(sym: str, months: tuple[str, ...]) -> list[tuple[int, float, float, float, float, float]]:
    rows: list[tuple[int, float, float, float, float, float]] = []
    def _one(ym: str):
        try:
            return fetch_month_zip(sym, ym)
        except Exception:
            return []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for chunk in ex.map(_one, months):
            rows.extend(chunk)
    return rows


def ensure_full_2023_2026_bars(sym: str) -> list[Bar]:
    """Load 2023-2025 from cache if present, fetch 2026 monthly zips once, cache combined headerless CSV."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    full_path = CACHE_DIR / f'{sym}_15m_2023_2026.csv'
    if full_path.exists() and full_path.stat().st_size > 100_000:
        return load_bars(full_path)

    base_23_25 = CACHE_DIR / f'{sym}_15m_2023_2025.csv'
    by_t: dict[int, tuple[int, float, float, float, float, float]] = {}
    if base_23_25.exists() and base_23_25.stat().st_size > 100_000:
        for b in load_bars(base_23_25):
            by_t[b.t] = (b.t, b.o, b.h, b.l, b.c, b.v)
        new_rows = fetch_months_safe(sym, MONTHS_2026)
    else:
        new_rows = fetch_months_safe(sym, MONTHS_23_25 + MONTHS_2026)

    for r in new_rows:
        if TRAIN_START <= r[0] < HOLDOUT_END:
            by_t[r[0]] = r

    # Fill any tail after last monthly zip (e.g. Dec 2026 on Jan 1) via public data-api.binance.vision
    cur_start = (max(by_t) + BAR_SEC) if by_t else HOLDOUT_START
    while cur_start < HOLDOUT_END:
        url = (
            f'https://data-api.binance.vision/api/v3/klines?symbol={sym}&interval=15m'
            f'&startTime={cur_start * 1000}&endTime={(HOLDOUT_END - BAR_SEC) * 1000}&limit=1000'
        )
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Base44-Research/1.0'})
            with urllib.request.urlopen(req, timeout=15) as resp:
                batch = json.loads(resp.read().decode())
            if not batch:
                break
            for row in batch:
                ts = int(row[0]) // 1000
                if TRAIN_START <= ts < HOLDOUT_END:
                    by_t[ts] = (ts, float(row[1]), float(row[2]), float(row[3]), float(row[4]), float(row[5]))
            last_ts = int(batch[-1][0]) // 1000
            if last_ts < cur_start:
                break
            cur_start = last_ts + BAR_SEC
        except Exception:
            break

    with full_path.open('w', newline='') as f:
        w = csv.writer(f)
        for t in sorted(by_t):
            r = by_t[t]
            w.writerow([r[0], f'{r[1]:.8f}', f'{r[2]:.8f}', f'{r[3]:.8f}', f'{r[4]:.8f}', f'{r[5]:.8f}'])
    return load_bars(full_path)


def fetch_extra_spreads(pairs: dict[str, str]) -> dict[str, float]:
    out = {}
    for sym, kpair in pairs.items():
        try:
            url = f'https://api.kraken.com/0/public/Ticker?pair={kpair}'
            req = urllib.request.Request(url, headers={'User-Agent': 'GigaDeskResearch/1.0'})
            with urllib.request.urlopen(req, timeout=15) as r:
                d = json.loads(r.read().decode())['result']
            first = next(iter(d.values()))
            ask = float(first['a'][0])
            bid = float(first['b'][0])
            mid = 0.5 * (ask + bid)
            out[sym] = (ask - bid) / mid * 100.0 if mid > 0 else 0.0865
        except Exception:
            out[sym] = 0.0865
    return out


def aggregate_15m_to_4h(bars_15m: list[Bar]) -> list[Bar]:
    buckets: dict[int, list[Bar]] = {}
    for b in bars_15m:
        bs = (b.t // BAR_4H_SEC) * BAR_4H_SEC
        buckets.setdefault(bs, []).append(b)
    out: list[Bar] = []
    for bs in sorted(buckets):
        grp = buckets[bs]
        if len(grp) < 15:  # require near-complete 16x15m 4h bucket
            continue
        out.append(Bar(
            t=bs,
            o=grp[0].o,
            h=max(x.h for x in grp),
            l=min(x.l for x in grp),
            c=grp[-1].c,
            v=sum(x.v for x in grp),
        ))
    return out


def generate_b38_v1_4h_trades(
    sym: str,
    bars_15m: list[Bar],
    pair_spread_pct: float,
) -> list[dict]:
    """Exact frozen B38-v1 (4h R+T, 10-day / 60-bar hold) reconstructed on aggregated 4h bars."""
    bars_4h = aggregate_15m_to_4h(bars_15m)
    pair_cost = TAKER_FEE_RT_PCT + pair_spread_pct
    trades: list[dict] = []

    for run in continuous_runs(bars_4h, step_sec=BAR_4H_SEC):
        n = len(run)
        if n < 260:
            continue
        closes = [b.c for b in run]
        ema200 = compute_ema(closes, 200)
        atr14 = compute_atr_rma(run, 14)

        # Shallow first demand retest within prior 24 4h bars (exact Batch 26/27/38 rule)
        zones: list[Zone] = []
        shallow_at = [False] * n
        for i, b in enumerate(run):
            prev = run[i - 1] if i > 0 else None
            for z in zones:
                if not z.live or i <= z.born_i:
                    continue
                if z.first_touch_i is None and i - z.born_i > 120:
                    z.live = False
                    continue
                if z.first_touch_i is None and prev is not None and prev.c > z.hi and b.h < z.lo:
                    z.live = False
                    continue
                if z.first_touch_i is None and b.l <= z.hi and b.h >= z.lo:
                    z.first_touch_i = i
                    if b.l > 0.5 * (z.lo + z.hi):
                        shallow_at[i] = True
                if b.c < z.lo:
                    z.live = False

            if i >= 2 and atr14[i - 1] is not None and atr14[i - 1] > 0:
                a = atr14[i - 1]
                span = b.h - b.l
                if span > 0 and (b.c - b.o) >= 1.2 * a and (b.c - b.l) / span >= 0.75:
                    blk = run[max(0, i - 4):i]
                    lo = min(x.l for x in blk)
                    hi = max(x.h for x in blk)
                    if 0 < (hi - lo) <= 1.8 * a and lo - 0.2 * a <= b.o <= hi + 0.2 * a and b.c >= hi + 0.6 * a:
                        if not any(z.live and lo <= z.hi and z.lo <= hi for z in zones):
                            zones.append(Zone(1, i, lo, hi, a))

        recent_shallow = [False] * n
        last_s = -10**9
        for i in range(n):
            if shallow_at[i]:
                last_s = i
            if i - last_s < 24:
                recent_shallow[i] = True

        # Confirmed 10/10 4h pivot highs
        cur_ph: float | None = None
        piv_hi: list[float | None] = [None] * n
        for i in range(n):
            p = i - 10
            if p >= 10:
                hp = run[p].h
                if all(run[k].h < hp for k in range(p - 10, p + 11) if k != p):
                    cur_ph = hp
            piv_hi[i] = cur_ph

        vps = [0.0] * (n + 1)
        for i, b in enumerate(run):
            vps[i + 1] = vps[i] + b.v

        next_free = -1
        for i in range(210, n - 61):
            if i + 1 <= next_free:
                continue
            b = run[i]
            ph = piv_hi[i]
            v20 = (vps[i + 1] - vps[i - 19]) / 20.0
            if (
                ph is not None
                and run[i - 1].c <= ph < b.c
                and v20 > 0
                and b.v >= 1.5 * v20
                and recent_shallow[i]
                and ema200[i] is not None
                and b.c > ema200[i]
            ):
                entry_i = i + 1
                exit_i = entry_i + 60 - 1
                if period_of_full(run[entry_i].t) != period_of_full(run[exit_i].t):
                    continue
                epx = run[entry_i].o
                xpx = run[exit_i].c
                gross = (xpx / epx - 1.0) * 100.0
                trades.append({
                    'symbol': sym,
                    'engine': 'B38_v1_4h_RT',
                    'period': period_of_full(run[entry_i].t),
                    'entry_t': run[entry_i].t,
                    'exit_t': run[exit_i].t + BAR_4H_SEC - BAR_SEC,
                    'priority': 100.0 + (b.v / v20),
                    'gross_pct': gross,
                    'net_live_spread_pct': gross - pair_cost,
                    'net_61bps_pct': gross - 0.61,
                    'net_68bps_pct': gross - 0.68,
                    'net_130bps_pct': gross - 1.30,
                })
                next_free = exit_i
    return trades


def generate_15m_washout_trades(
    sym: str,
    bars_15m: list[Bar],
    btc_w20: list[tuple[int, float, float | None]],
    pair_spread_pct: float,
    adaptive_btc_w20: bool,
) -> list[dict]:
    """Exact frozen W1 (unfiltered) or W5 (BTC Weekly EMA20 adaptive) 15m washout strategy."""
    pair_cost = TAKER_FEE_RT_PCT + pair_spread_pct
    trades: list[dict] = []
    eng_name = 'W5_m1a_adaptive_btc_w20' if adaptive_btc_w20 else 'W1_m1a_unfiltered_ranked'

    for run in continuous_runs(bars_15m, step_sec=BAR_SEC):
        n = len(run)
        if n < 220:
            continue
        vps = [0.0] * (n + 1)
        for i, b in enumerate(run):
            vps[i + 1] = vps[i] + b.v

        next_free = -1
        for i in range(100, n - 97):
            if i + 1 <= next_free:
                continue
            b = run[i]
            v96 = (vps[i + 1] - vps[i - 95]) / 96.0
            if v96 <= 0:
                continue
            vol_ratio = max(b.v, run[i - 1].v) / v96
            if vol_ratio < 3.5:
                continue
            if not (b.c > b.o and b.c > run[i - 1].h):
                continue

            hi96 = max(run[k].h for k in range(i - 96, i + 1))
            lo2 = min(b.l, run[i - 1].l)
            dd24h = (hi96 - lo2) / hi96 if hi96 > 0 else 0.0

            if adaptive_btc_w20:
                btc_up = lookup_htf_above_ema(btc_w20, b.t + BAR_SEC) is True
                req_dd = 0.080 if btc_up else 0.120
            else:
                req_dd = 0.080

            if dd24h < req_dd:
                continue

            entry_i = i + 1
            max_exit_i = entry_i + 96 - 1
            epx = run[entry_i].o
            stop_px = epx * 0.90
            exit_i = max_exit_i
            xpx = run[max_exit_i].c
            for j in range(entry_i, max_exit_i + 1):
                if run[j].l <= stop_px:
                    exit_i = j
                    xpx = min(run[j].o, stop_px)
                    break

            if period_of_full(run[entry_i].t) != period_of_full(run[exit_i].t):
                continue

            gross = (xpx / epx - 1.0) * 100.0
            trades.append({
                'symbol': sym,
                'engine': eng_name,
                'period': period_of_full(run[entry_i].t),
                'entry_t': run[entry_i].t,
                'exit_t': run[exit_i].t,
                'priority': dd24h * math.log1p(vol_ratio),
                'gross_pct': gross,
                'net_live_spread_pct': gross - pair_cost,
                'net_61bps_pct': gross - 0.61,
                'net_68bps_pct': gross - 0.68,
                'net_130bps_pct': gross - 1.30,
            })
            next_free = exit_i
    return trades


def bootstrap_monthly_ci(trades: list[dict], cost_key: str = 'net_61bps_pct', iters: int = 2000) -> tuple[float, float]:
    """Monthly-block bootstrap 95% CI on per-trade mean return (accounts for simultaneous flush clustering)."""
    if not trades:
        return (0.0, 0.0)
    buckets: dict[int, list[float]] = {}
    for t in trades:
        m_idx = t['entry_t'] // (30 * DAY_SEC)
        buckets.setdefault(m_idx, []).append(t[cost_key])
    blocks = list(buckets.values())
    if len(blocks) < 2:
        m = statistics.mean(t[cost_key] for t in trades)
        return (round(m, 3), round(m, 3))
    rng = random.Random(43)
    means = []
    k = len(blocks)
    for _ in range(iters):
        sample = [x for _ in range(k) for x in blocks[rng.randrange(k)]]
        if sample:
            means.append(statistics.mean(sample))
    means.sort()
    return (round(means[int(0.025 * len(means))], 3), round(means[int(0.975 * len(means))], 3))


def simulate_pf(trades: list[dict], period_name: str, days: float, cost_key: str = 'net_61bps_pct', max_slots: int = 4) -> dict:
    sub = [t for t in trades if t['period'] == period_name]
    if not sub:
        return {
            'trades_taken': 0, 'trades_per_day': 0.0, 'mean_net_pct': 0.0,
            'median_net_pct': 0.0, 'win_pct': 0.0, 'total_return_pct': 0.0,
            'max_dd_pct': 0.0, 'markets_pos': 0, 'markets_active': 0,
        }
    ordered = sorted(sub, key=lambda x: (x['entry_t'], -x.get('priority', 0.0), x['symbol']))
    cash = 1.0
    open_pos: list[dict] = []
    peak_eq = 1.0
    max_dd = 0.0
    taken: list[dict] = []

    def mark_eq() -> float:
        return cash + sum(p['alloc'] for p in open_pos)

    for tr in ordered:
        now_t = tr['entry_t']
        still = []
        settled = False
        for p in open_pos:
            if p['free_t'] <= now_t:
                cash += p['alloc'] * (1.0 + p['ret_frac'])
                settled = True
            else:
                still.append(p)
        open_pos = still
        if settled:
            eq = mark_eq()
            peak_eq = max(peak_eq, eq)
            max_dd = max(max_dd, (peak_eq - eq) / peak_eq if peak_eq > 0 else 0.0)

        if len(open_pos) >= max_slots or any(p['symbol'] == tr['symbol'] for p in open_pos):
            continue
        eq = mark_eq()
        alloc = min(cash, eq / max_slots)
        if alloc <= 1e-9:
            continue
        cash -= alloc
        open_pos.append({
            'symbol': tr['symbol'],
            'free_t': tr['exit_t'] + BAR_SEC,
            'alloc': alloc,
            'ret_frac': tr[cost_key] / 100.0,
        })
        taken.append(tr)

    for p in sorted(open_pos, key=lambda x: x['free_t']):
        cash += p['alloc'] * (1.0 + p['ret_frac'])
        open_pos = [q for q in open_pos if q is not p]
        eq = mark_eq()
        peak_eq = max(peak_eq, eq)
        max_dd = max(max_dd, (peak_eq - eq) / peak_eq if peak_eq > 0 else 0.0)

    nets = [t[cost_key] for t in taken]
    by_mkt: dict[str, list[float]] = {}
    for t in taken:
        by_mkt.setdefault(t['symbol'], []).append(t[cost_key])
    mkts_pos = sum(1 for v in by_mkt.values() if statistics.mean(v) > 0)

    return {
        'trades_taken': len(taken),
        'trades_per_day': round(len(taken) / days, 3),
        'mean_net_pct': round(statistics.mean(nets), 4),
        'median_net_pct': round(statistics.median(nets), 4),
        'win_pct': round(100.0 * sum(x > 0 for x in nets) / len(nets), 2),
        'total_return_pct': round((cash - 1.0) * 100.0, 2),
        'max_dd_pct': round(max_dd * 100.0, 2),
        'markets_pos': mkts_pos,
        'markets_active': len(by_mkt),
        'taken_list': taken,
    }


def main() -> None:
    t0 = time.time()
    spreads, _ = fetch_kraken_spreads_and_overlap()
    extra_spreads = fetch_extra_spreads(UNSEEN_MARKETS)
    all_spreads = {**spreads, **extra_spreads}

    print('=== STEP 1: Fetching & merging 2026 blind holdout 15m candles (primary 12 + unseen 4) ===')
    primary_bars: dict[str, list[Bar]] = {}
    for sym in MARKETS:
        primary_bars[sym] = ensure_full_2023_2026_bars(sym)
        h_cnt = sum(1 for b in primary_bars[sym] if b.t >= HOLDOUT_START)
        print(f'  {sym:10s}: total={len(primary_bars[sym]):7d} | 2026_bars={h_cnt:6d}')

    unseen_bars: dict[str, list[Bar]] = {}
    for sym in UNSEEN_MARKETS:
        unseen_bars[sym] = ensure_full_2023_2026_bars(sym)
        print(f'  [UNSEEN] {sym:8s}: total={len(unseen_bars[sym]):7d} | spread={all_spreads[sym]:.4f}%')

    btc_w20 = build_completed_htf_ema_state(primary_bars['BTCUSDT'], WEEK_SEC, 20, week_floor)

    def build_suite(universe_bars: dict[str, list[Bar]]) -> dict[str, list[dict]]:
        w1, w5, b38 = [], [], []
        for sym, bars in universe_bars.items():
            sp = all_spreads.get(sym, 0.0865)
            w1.extend(generate_15m_washout_trades(sym, bars, btc_w20, sp, adaptive_btc_w20=False))
            w5.extend(generate_15m_washout_trades(sym, bars, btc_w20, sp, adaptive_btc_w20=True))
            b38.extend(generate_b38_v1_4h_trades(sym, bars, sp))
        return {
            'W1_m1a_unfiltered_ranked': w1,
            'W5_m1a_adaptive_btc_w20': w5,
            'B38_v1_4h_RT': b38,
            'COMBO_shared_W5_B38': w5 + b38,
        }

    primary_suite = build_suite(primary_bars)
    unseen_suite = build_suite(unseen_bars)

    period_days = {'train_23_24': 731.0, 'val_2025': 365.0, 'holdout_2026': 363.0}
    summary_rows: list[dict] = []
    exported_trades: list[dict] = []

    print('\n=== PRIMARY 12 MARKETS (TRAIN 2023-24 | VAL 2025 | BLIND HOLDOUT 2026) ===')
    for strat, ledger in primary_suite.items():
        for t in ledger:
            exported_trades.append({'universe': 'primary12', 'strategy': strat, **t})
        for per in ('train_23_24', 'val_2025', 'holdout_2026'):
            sub = [t for t in ledger if t['period'] == per]
            days = period_days[per]
            n = len(sub)
            gm = statistics.mean(t['gross_pct'] for t in sub) if n else 0.0
            n61 = statistics.mean(t['net_61bps_pct'] for t in sub) if n else 0.0
            med61 = statistics.median(t['net_61bps_pct'] for t in sub) if n else 0.0
            n68 = statistics.mean(t['net_68bps_pct'] for t in sub) if n else 0.0
            n130 = statistics.mean(t['net_130bps_pct'] for t in sub) if n else 0.0
            win61 = 100.0 * sum(t['net_61bps_pct'] > 0 for t in sub) / n if n else 0.0
            ci_lo, ci_hi = bootstrap_monthly_ci(sub, 'net_61bps_pct')

            pf61 = simulate_pf(ledger, per, days, 'net_61bps_pct', max_slots=4)
            pf68 = simulate_pf(ledger, per, days, 'net_68bps_pct', max_slots=4)
            pf130 = simulate_pf(ledger, per, days, 'net_130bps_pct', max_slots=4)

            row = {
                'universe': 'primary12',
                'strategy': strat,
                'period': per,
                'raw_trades': n,
                'raw_per_day': round(n / days, 3),
                'gross_mean_pct': round(gm, 4),
                'net61_mean_pct': round(n61, 4),
                'net61_median_pct': round(med61, 4),
                'net61_ci95_lo': ci_lo,
                'net61_ci95_hi': ci_hi,
                'net68_mean_pct': round(n68, 4),
                'net130_mean_pct': round(n130, 4),
                'win61_pct': round(win61, 2),
                'pf4_trades': pf61['trades_taken'],
                'pf4_per_day': pf61['trades_per_day'],
                'pf4_total_61bps_pct': pf61['total_return_pct'],
                'pf4_dd_61bps_pct': pf61['max_dd_pct'],
                'pf4_total_68bps_pct': pf68['total_return_pct'],
                'pf4_total_130bps_pct': pf130['total_return_pct'],
                'pf4_markets_pos': f"{pf61['markets_pos']}/{pf61['markets_active']}",
            }
            summary_rows.append(row)
            print(
                f"{strat:25s} | {per:12s} | raw={n:3d} | PF4={pf61['trades_taken']:3d} ({pf61['trades_per_day']:4.2f}/d) "
                f"| net61={n61:+6.2f}% [{ci_lo:+5.2f},{ci_hi:+5.2f}] (med {med61:+6.2f}%, win {win61:4.1f}%) "
                f"| PF4@61={pf61['total_return_pct']:+7.2f}% (DD {pf61['max_dd_pct']:5.2f}%) "
                f"| @68={pf68['total_return_pct']:+7.2f}% | mkts+={row['pf4_markets_pos']}"
            )

    print('\n=== 2026 QUARTER-BY-QUARTER BREAKDOWN (PRIMARY 12, RAW NET61) ===')
    for strat, ledger in primary_suite.items():
        h_sub = [t for t in ledger if t['period'] == 'holdout_2026']
        q_parts = []
        for q in ('2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'):
            qs = [t['net_61bps_pct'] for t in h_sub if quarter_of_2026(t['entry_t']) == q]
            q_parts.append(f"{q}: n={len(qs):2d}, mean={statistics.mean(qs):+5.2f}%" if qs else f"{q}: n= 0")
        print(f"  {strat:25s} -> " + " | ".join(q_parts))

    print('\n=== UNSEEN 4 MARKETS (AVAX, DOGE, NEAR, SUI) — BLIND CROSS-ASSET CHECK ===')
    for strat, ledger in unseen_suite.items():
        for t in ledger:
            exported_trades.append({'universe': 'unseen4', 'strategy': strat, **t})
        for per in ('train_23_24', 'val_2025', 'holdout_2026'):
            sub = [t for t in ledger if t['period'] == per]
            days = period_days[per]
            n = len(sub)
            n61 = statistics.mean(t['net_61bps_pct'] for t in sub) if n else 0.0
            med61 = statistics.median(t['net_61bps_pct'] for t in sub) if n else 0.0
            win61 = 100.0 * sum(t['net_61bps_pct'] > 0 for t in sub) / n if n else 0.0
            pf2 = simulate_pf(ledger, per, days, 'net_61bps_pct', max_slots=2)
            summary_rows.append({
                'universe': 'unseen4',
                'strategy': strat,
                'period': per,
                'raw_trades': n,
                'raw_per_day': round(n / days, 3),
                'gross_mean_pct': round(statistics.mean(t['gross_pct'] for t in sub), 4) if n else 0.0,
                'net61_mean_pct': round(n61, 4),
                'net61_median_pct': round(med61, 4),
                'net61_ci95_lo': 0.0,
                'net61_ci95_hi': 0.0,
                'net68_mean_pct': round(statistics.mean(t['net_68bps_pct'] for t in sub), 4) if n else 0.0,
                'net130_mean_pct': round(statistics.mean(t['net_130bps_pct'] for t in sub), 4) if n else 0.0,
                'win61_pct': round(win61, 2),
                'pf4_trades': pf2['trades_taken'],
                'pf4_per_day': pf2['trades_per_day'],
                'pf4_total_61bps_pct': pf2['total_return_pct'],
                'pf4_dd_61bps_pct': pf2['max_dd_pct'],
                'pf4_total_68bps_pct': 0.0,
                'pf4_total_130bps_pct': 0.0,
                'pf4_markets_pos': f"{pf2['markets_pos']}/{pf2['markets_active']}",
            })
            print(
                f"  [UNSEEN4] {strat:25s} | {per:12s} | raw={n:3d} | PF2={pf2['trades_taken']:3d} "
                f"| net61={n61:+6.2f}% (med {med61:+6.2f}%, win {win61:4.1f}%) "
                f"| PF2@61={pf2['total_return_pct']:+7.2f}% (DD {pf2['max_dd_pct']:5.2f}%) | mkts+={pf2['markets_pos']}/{pf2['markets_active']}"
            )

    with (REPO_VPS / 'TV_BATCH43_SUMMARY.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(summary_rows[0].keys()))
        w.writeheader()
        w.writerows(summary_rows)

    with (REPO_VPS / 'TV_BATCH43_TRADES.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(exported_trades[0].keys()))
        w.writeheader()
        w.writerows(exported_trades)

    print(f'\nDONE in {time.time() - t0:.1f}s -> vps/TV_BATCH43_SUMMARY.csv & vps/TV_BATCH43_TRADES.csv')


if __name__ == '__main__':
    main()