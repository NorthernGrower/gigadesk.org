#!/usr/bin/env python3
"""Batch 42 — Completed Daily & Weekly trend confirmation on 15m candidates (2023-2025).

Research-only; does not touch live bot code or place orders.
2026+ holdout is STILL not loaded or inspected here: rules are evaluated on
Train (2023-2024) and Validation (2025) so we freeze the winner BEFORE unsealing
2026 + unseen markets in Batch 43.

Strict anti-lookahead rule for Daily & Weekly bars (per BASE44_RESEARCH_HANDOFF.md):
- Daily bars are aggregated on UTC days [00:00Z .. 23:45Z]. A 15m bar at timestamp `t`
  may ONLY see Daily bars whose entire UTC day finished at or before `t`
  (i.e. day_start + 86400 <= t + BAR_SEC when evaluating at signal bar `t` close,
  or strictly prior completed UTC day `day_end <= t`). We use strictly completed
  UTC days (`day_start + 86400 <= sig_close_t`) and strictly completed UTC weeks
  (Monday 00:00Z boundaries where `week_start + 604800 <= sig_close_t`).
"""
from __future__ import annotations

import csv
import math
import statistics
import sys
import time
from pathlib import Path

from tv_batch40_15m import (
    BAR_SEC,
    CACHE_DIR,
    MARKETS,
    REPO_VPS,
    TAKER_FEE_RT_PCT,
    TRAIN_START,
    VAL_START,
    Bar,
    compute_atr_rma,
    compute_ema,
    compute_rolling_vol_ann,
    continuous_runs,
    fetch_kraken_spreads_and_overlap,
    load_bars,
    split_of,
)
from tv_batch41_15m_mechanisms import compute_session_demand_retest

DAY_SEC = 86_400
WEEK_SEC = 604_800
# 1970-01-05T00:00:00Z was Monday 00:00 UTC (4 * 86400 = 345600)
MONDAY_EPOCH_OFFSET = 345_600


def week_floor(t: int) -> int:
    return ((t - MONDAY_EPOCH_OFFSET) // WEEK_SEC) * WEEK_SEC + MONDAY_EPOCH_OFFSET


def build_completed_htf_ema_state(
    bars: list[Bar],
    period_sec: int,
    ema_span: int,
    align_fn,
) -> list[tuple[int, float, float | None]]:
    """Aggregate 15m bars into completed HTF bars; return [(close_ready_t, htf_close, ema_val), ...].

    `close_ready_t` is the exact UTC timestamp when that HTF bar finishes closing
    (`bucket_start + period_sec`). A 15m signal bar `b` (which closes at `b.t + BAR_SEC`)
    can read the latest entry with `close_ready_t <= b.t + BAR_SEC`.
    """
    buckets: dict[int, list[Bar]] = {}
    for b in bars:
        bs = align_fn(b.t)
        buckets.setdefault(bs, []).append(b)

    expected_bars = period_sec // BAR_SEC
    ordered_starts = sorted(buckets)
    closes: list[float] = []
    ready_times: list[int] = []
    for bs in ordered_starts:
        grp = buckets[bs]
        # Require at least 90% of constituent 15m bars so partial boundary fragments aren't bogus bars
        if len(grp) < int(0.9 * expected_bars):
            continue
        closes.append(grp[-1].c)
        ready_times.append(bs + period_sec)

    emas = compute_ema(closes, ema_span)
    return list(zip(ready_times, closes, emas))


def lookup_htf_above_ema(htf_series: list[tuple[int, float, float | None]], sig_close_t: int) -> bool | None:
    """Binary search latest completed HTF bar with close_ready_t <= sig_close_t."""
    lo, hi = 0, len(htf_series) - 1
    ans = -1
    while lo <= hi:
        mid = (lo + hi) // 2
        if htf_series[mid][0] <= sig_close_t:
            ans = mid
            lo = mid + 1
        else:
            hi = mid - 1
    if ans < 0:
        return None
    _, c, e = htf_series[ans]
    if e is None:
        return None
    return c > e


def simulate_ranked_portfolio(
    trades: list[dict],
    period_name: str,
    cost_key: str = 'net_61bps_pct',
    max_slots: int = 4,
    rank_by_priority: bool = True,
) -> dict:
    """Chronological cross-market portfolio; breaks simultaneous signal ties by `priority` (not symbol name)."""
    sub = [t for t in trades if t['period'] == period_name]
    days = 731.0 if period_name == 'train' else 365.0
    if not sub:
        return {
            'trades_taken': 0, 'trades_per_day': 0.0, 'mean_net_pct': 0.0,
            'median_net_pct': 0.0, 'win_pct': 0.0, 'total_return_pct': 0.0,
            'max_dd_pct': 0.0, 'markets_pos': 0, 'markets_active': 0,
        }

    if rank_by_priority:
        ordered = sorted(sub, key=lambda x: (x['entry_t'], -x.get('priority', 0.0), x['symbol']))
    else:
        ordered = sorted(sub, key=lambda x: (x['entry_t'], x['symbol']))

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
        'mean_net_pct': round(statistics.mean(nets), 4) if nets else 0.0,
        'median_net_pct': round(statistics.median(nets), 4) if nets else 0.0,
        'win_pct': round(100.0 * sum(x > 0 for x in nets) / len(nets), 2) if nets else 0.0,
        'total_return_pct': round((cash - 1.0) * 100.0, 2),
        'max_dd_pct': round(max_dd * 100.0, 2),
        'markets_pos': mkts_pos,
        'markets_active': len(by_mkt),
    }


def generate_htf_candidates(
    market_bars: dict[str, list[Bar]],
    spreads: dict[str, float],
) -> dict[str, list[dict]]:
    # Precompute completed Daily EMA(50) and Weekly EMA(20) per market + BTC
    daily50 = {
        sym: build_completed_htf_ema_state(bars, DAY_SEC, 50, lambda t: (t // DAY_SEC) * DAY_SEC)
        for sym, bars in market_bars.items()
    }
    weekly20 = {
        sym: build_completed_htf_ema_state(bars, WEEK_SEC, 20, week_floor)
        for sym, bars in market_bars.items()
    }
    btc_d50 = daily50['BTCUSDT']
    btc_w20 = weekly20['BTCUSDT']

    cells: dict[str, list[dict]] = {
        'W0_m1a_unfiltered_alpha': [],   # Exact M1a with alphabetical tie-break
        'W1_m1a_unfiltered_ranked': [],  # Exact M1a with washout-depth tie-break
        'W2_m1a_coin_d50': [],           # M1a + coin completed Daily > EMA50
        'W3_m1a_coin_w20': [],           # M1a + coin completed Weekly > EMA20
        'W4_m1a_btc_w20': [],            # M1a + BTC completed Weekly > EMA20
        'W5_m1a_adaptive_btc_w20': [],   # >=8% flush if BTC Weekly > EMA20, else >=12% extreme flush
        'T1_dw_bull_15m_retest': [],     # Trend complement: Coin W>EMA20 & D>EMA50 + 15m shallow demand bounce
    }

    for sym in MARKETS:
        bars = market_bars[sym]
        pair_cost = TAKER_FEE_RT_PCT + spreads.get(sym, 0.0865)
        c_d50 = daily50[sym]
        c_w20 = weekly20[sym]

        for run in continuous_runs(bars):
            n = len(run)
            if n < 1000:
                continue
            closes = [b.c for b in run]
            atr96 = compute_atr_rma(run, 96)
            vol_ann = compute_rolling_vol_ann(closes, 120)
            sess_r = compute_session_demand_retest(run, atr96)

            vps = [0.0] * (n + 1)
            for i, b in enumerate(run):
                vps[i + 1] = vps[i] + b.v

            next_free = {k: -1 for k in cells}

            def add_trade(key: str, entry_i: int, horizon: int, cat_stop_pct: float | None, prio: float) -> None:
                if entry_i <= next_free[key]:
                    return
                max_exit_i = entry_i + horizon - 1
                if max_exit_i >= n:
                    return
                epx = run[entry_i].o
                if epx <= 0:
                    return
                exit_i = max_exit_i
                exit_px = run[max_exit_i].c
                if cat_stop_pct is not None:
                    stop_px = epx * (1.0 - cat_stop_pct)
                    for j in range(entry_i, max_exit_i + 1):
                        if run[j].l <= stop_px:
                            exit_i = j
                            exit_px = min(run[j].o, stop_px)
                            break
                if split_of(run[entry_i].t) != split_of(run[exit_i].t):
                    return
                gross = (exit_px / epx - 1.0) * 100.0
                va = vol_ann[entry_i - 1] if (vol_ann[entry_i - 1] is not None and vol_ann[entry_i - 1] > 0) else 0.80
                cells[key].append({
                    'symbol': sym,
                    'cell': key,
                    'period': split_of(run[entry_i].t),
                    'entry_t': run[entry_i].t,
                    'exit_t': run[exit_i].t,
                    'priority': prio,
                    'vol_ann': va,
                    'gross_pct': gross,
                    'net_live_spread_pct': gross - pair_cost,
                    'net_61bps_pct': gross - 0.61,
                    'net_68bps_pct': gross - 0.68,
                    'net_130bps_pct': gross - 1.30,
                })
                next_free[key] = exit_i

            for i in range(200, n - 1):
                b = run[i]
                sig_close_t = b.t + BAR_SEC
                v96 = (vps[i + 1] - vps[i - 95]) / 96.0

                hi96 = max(run[k].h for k in range(i - 96, i + 1))
                lo2 = min(b.l, run[i - 1].l)
                dd24h = (hi96 - lo2) / hi96 if hi96 > 0 else 0.0
                vol_ratio = max(b.v, run[i - 1].v) / v96 if v96 > 0 else 0.0
                bull_rev = b.c > b.o and b.c > run[i - 1].h

                coin_d_up = lookup_htf_above_ema(c_d50, sig_close_t) is True
                coin_w_up = lookup_htf_above_ema(c_w20, sig_close_t) is True
                btc_w_up = lookup_htf_above_ema(btc_w20, sig_close_t) is True

                if vol_ratio >= 3.5 and bull_rev:
                    prio = dd24h * math.log1p(vol_ratio)
                    if dd24h >= 0.080:
                        add_trade('W0_m1a_unfiltered_alpha', i + 1, 96, 0.10, 0.0)
                        add_trade('W1_m1a_unfiltered_ranked', i + 1, 96, 0.10, prio)
                        if coin_d_up:
                            add_trade('W2_m1a_coin_d50', i + 1, 96, 0.10, prio)
                        if coin_w_up:
                            add_trade('W3_m1a_coin_w20', i + 1, 96, 0.10, prio)
                        if btc_w_up:
                            add_trade('W4_m1a_btc_w20', i + 1, 96, 0.10, prio)
                    req_dd = 0.080 if btc_w_up else 0.120
                    if dd24h >= req_dd:
                        add_trade('W5_m1a_adaptive_btc_w20', i + 1, 96, 0.10, prio)

                # Complementary HTF-bull + 15m shallow demand-zone bounce + 4h breakout
                if coin_w_up and coin_d_up and sess_r[i]:
                    hi16 = max(run[k].h for k in range(i - 16, i))
                    if b.c > hi16 and v96 > 0 and b.v >= 1.8 * v96:
                        add_trade('T1_dw_bull_15m_retest', i + 1, 96, 0.06, b.v / v96)

    return cells


def test_self() -> None:
    # Verify completed HTF bar cannot be read before bucket_start + period_sec
    bars = [Bar(TRAIN_START + i * BAR_SEC, 100.0 + (i // 96), 102.0 + (i // 96), 99.0, 101.0 + (i // 96), 10.0)
            for i in range(96 * 55)]
    d50 = build_completed_htf_ema_state(bars, DAY_SEC, 50, lambda t: (t // DAY_SEC) * DAY_SEC)
    assert len(d50) == 55 and d50[48][2] is None and d50[49][2] is not None
    first_ready_t = d50[49][0]
    assert first_ready_t == TRAIN_START + 50 * DAY_SEC
    assert lookup_htf_above_ema(d50, first_ready_t - BAR_SEC) is None, 'must NOT leak forming day'
    assert lookup_htf_above_ema(d50, first_ready_t) is True, 'available right after day completes'
    print('SELFTEST PASS: strict HTF day/week completion boundary (zero forming-bar lookahead)')


def main() -> None:
    if '--self-test' in sys.argv:
        test_self()
        return
    test_self()
    t0 = time.time()

    spreads, _ = fetch_kraken_spreads_and_overlap()
    market_bars = {sym: load_bars(CACHE_DIR / f'{sym}_15m_2023_2025.csv') for sym in MARKETS}
    cells = generate_htf_candidates(market_bars, spreads)

    # Also evaluate complementary sleeve: W5 (adaptive washout) + T1 (DW bull 15m retest)
    cells['C_sleeve_W5_plus_T1'] = cells['W5_m1a_adaptive_btc_w20'] + cells['T1_dw_bull_15m_retest']

    summary_rows = []
    for cell_id in (
        'W0_m1a_unfiltered_alpha',
        'W1_m1a_unfiltered_ranked',
        'W2_m1a_coin_d50',
        'W3_m1a_coin_w20',
        'W4_m1a_btc_w20',
        'W5_m1a_adaptive_btc_w20',
        'T1_dw_bull_15m_retest',
        'C_sleeve_W5_plus_T1',
    ):
        ledger = cells[cell_id]
        use_rank = (cell_id != 'W0_m1a_unfiltered_alpha')
        for split in ('train', 'validation'):
            sub = [t for t in ledger if t['period'] == split]
            days = 731.0 if split == 'train' else 365.0
            n = len(sub)
            gross_m = statistics.mean(t['gross_pct'] for t in sub) if n else 0.0
            net61_m = statistics.mean(t['net_61bps_pct'] for t in sub) if n else 0.0
            net61_med = statistics.median(t['net_61bps_pct'] for t in sub) if n else 0.0
            net68_m = statistics.mean(t['net_68bps_pct'] for t in sub) if n else 0.0
            net130_m = statistics.mean(t['net_130bps_pct'] for t in sub) if n else 0.0
            win61 = 100.0 * sum(t['net_61bps_pct'] > 0 for t in sub) / n if n else 0.0

            pf4 = simulate_ranked_portfolio(ledger, split, 'net_61bps_pct', max_slots=4, rank_by_priority=use_rank)
            pf4_stress = simulate_ranked_portfolio(ledger, split, 'net_130bps_pct', max_slots=4, rank_by_priority=use_rank)

            row = {
                'cell': cell_id,
                'split': split,
                'raw_trades': n,
                'raw_trades_per_day': round(n / days, 3),
                'gross_mean_pct': round(gross_m, 4),
                'net61_mean_pct': round(net61_m, 4),
                'net61_median_pct': round(net61_med, 4),
                'net68_mean_pct': round(net68_m, 4),
                'net130_mean_pct': round(net130_m, 4),
                'win61_pct': round(win61, 2),
                'pf4_trades': pf4['trades_taken'],
                'pf4_trades_per_day': pf4['trades_per_day'],
                'pf4_mean_net61_pct': pf4['mean_net_pct'],
                'pf4_total_61bps_pct': pf4['total_return_pct'],
                'pf4_dd_61bps_pct': pf4['max_dd_pct'],
                'pf4_total_130bps_pct': pf4_stress['total_return_pct'],
                'pf4_markets_pos': f"{pf4['markets_pos']}/{pf4['markets_active']}",
            }
            summary_rows.append(row)
            print(
                f"CELL {cell_id:25s} | {split:10s} | raw={n:3d} | PF4 n={pf4['trades_taken']:3d} ({pf4['trades_per_day']:4.2f}/d) "
                f"| net61={net61_m:+6.2f}% (med {net61_med:+6.2f}%, win {win61:4.1f}%) "
                f"| PF4@61bps={pf4['total_return_pct']:+7.2f}% (DD {pf4['max_dd_pct']:5.2f}%) "
                f"| PF4@130bps={pf4_stress['total_return_pct']:+7.2f}% | mkts+={row['pf4_markets_pos']}"
            )

    with (REPO_VPS / 'TV_BATCH42_SUMMARY.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(summary_rows[0].keys()))
        w.writeheader()
        w.writerows(summary_rows)
    print(f'DONE in {time.time() - t0:.1f}s -> vps/TV_BATCH42_SUMMARY.csv')


if __name__ == '__main__':
    main()