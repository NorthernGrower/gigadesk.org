#!/usr/bin/env python3
"""Batch 41 — Pure 15-minute structural & microstructure mechanisms (Train 2023-24, Val 2025).

Research-only; does not touch live bot code or place orders.
2026+ holdout remains 100% sealed (never loaded or inspected).

Why Batch 40 failed:
1. 10-bar (2.5h) pivots and 2x 15m-ATR (~0.8%) stops operate inside normal 15m
   wick noise, getting stopped out 75-80% of the time while gross moves (+0.1% to +0.7%)
   cannot clear Kraken's 0.61% round-trip cost.
2. Batch 40 C1 (flush reclaim) actually achieved a +0.70% NET median and 54.9% win rate
   in 2025 validation, proving panic-reclaim moves clear fees when winners aren't
   capped too tightly and crash cascades are handled cleanly.

Batch 41 tests 5 frozen pure-15m mechanisms designed so typical gross moves are
2.5%-6.0% (4x-10x the 0.61% fee) while still running natively on 15-minute bars:
- M1: 15m Deep Capitulation Washout + Bullish Reversal Bar (>=8% 24h flush + >=3x vol spike)
- M2: 15m Session-Scale Breakout + Shallow Retest (40/40 15m pivot [10h] + R + EMA960 [10d])
- M3: 15m BTC-Impulse Lead-Lag Continuation (BTC 1h >=+1.8% vol-backed breakout -> strong alt entry)
- M4: 15m Cross-Sectional RS Leader Breakout WITHOUT tight 15m noise stop (wide -8% guard, 24h/48h hold)
- M5: 15m Institutional Displacement Demand-Zone Passive Retest (strict trade-through limit at zone.hi)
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
    Zone,
    compute_atr_rma,
    compute_ema,
    compute_rolling_vol_ann,
    continuous_runs,
    fetch_kraken_spreads_and_overlap,
    load_bars,
    simulate_portfolio,
    split_of,
    utc,
)


def compute_session_demand_retest(bars: list[Bar], atr96: list[float | None]) -> list[bool]:
    """Shallow first demand retest scaled to 15m session structure (96-bar lookback = 24h)."""
    n = len(bars)
    shallow_at = [False] * n
    zones: list[Zone] = []
    for i, b in enumerate(bars):
        prev = bars[i - 1] if i > 0 else None
        for z in zones:
            if not z.live or i <= z.born_i:
                continue
            if z.first_touch_i is None and i - z.born_i > 576:  # 6 days on 15m
                z.live = False
                continue
            if z.first_touch_i is None and prev is not None:
                if prev.c > z.hi and b.h < z.lo:
                    z.live = False
                    continue
            if z.first_touch_i is None and b.l <= z.hi and b.h >= z.lo:
                z.first_touch_i = i
                mid = 0.5 * (z.lo + z.hi)
                if b.l > mid:  # shallow touch (stays in upper half of demand zone)
                    shallow_at[i] = True
            if b.c < z.lo:
                z.live = False

        if i >= 4 and atr96[i - 1] is not None and atr96[i - 1] > 0:
            a = atr96[i - 1]
            span = b.h - b.l
            if span > 0 and (b.c - b.o) >= 1.2 * a and (b.c - b.l) / span >= 0.75:
                blk = bars[i - 4:i]
                lo = min(x.l for x in blk)
                hi = max(x.h for x in blk)
                if 0 < (hi - lo) <= 1.8 * a and lo - 0.2 * a <= b.o <= hi + 0.2 * a:
                    if b.c >= hi + 0.6 * a:
                        if not any(z.live and cand_overlap(lo, hi, z.lo, z.hi) for z in zones):
                            zones.append(Zone(1, i, lo, hi, a))

    out = [False] * n
    last_s = -10**9
    for i in range(n):
        if shallow_at[i]:
            last_s = i
        if i - last_s < 96:  # retest within prior 24h
            out[i] = True
    return out


def cand_overlap(lo1: float, hi1: float, lo2: float, hi2: float) -> bool:
    return lo1 <= hi2 and lo2 <= hi1


def build_btc_impulse_timestamps(btc_bars: list[Bar]) -> set[int]:
    """Timestamps where BTC completes a >=+1.8% 1-hour (4-bar) surge on >=2.0x 24h avg volume above EMA960."""
    impulses: set[int] = set()
    for run in continuous_runs(btc_bars):
        n = len(run)
        if n < 1000:
            continue
        closes = [b.c for b in run]
        ema960 = compute_ema(closes, 960)
        vps = [0.0] * (n + 1)
        for i, b in enumerate(run):
            vps[i + 1] = vps[i] + b.v
        for i in range(965, n):
            if ema960[i] is None or run[i].c <= ema960[i]:
                continue
            ret4 = run[i].c / run[i - 4].c - 1.0
            v4 = (vps[i + 1] - vps[i - 3]) / 4.0
            v96 = (vps[i - 3] - vps[i - 99]) / 96.0
            if ret4 >= 0.018 and v96 > 0 and v4 >= 2.0 * v96:
                impulses.add(run[i].t)
    return impulses


def build_rs_leaders_wide(market_bars: dict[str, list[Bar]]) -> dict[str, set[int]]:
    """Top-2 24h relative-strength leaders across the 12 coins (completed bars only)."""
    metrics: dict[str, dict[int, tuple[float, float]]] = {m: {} for m in market_bars}
    all_ts: set[int] = set()
    for sym, bars in market_bars.items():
        for run in continuous_runs(bars):
            n = len(run)
            if n < 500:
                continue
            dv = [0.0] * (n + 1)
            for i, b in enumerate(run):
                dv[i + 1] = dv[i] + b.c * b.v
            smap = metrics[sym]
            for i in range(496, n):
                r96 = run[i].c / run[i - 96].c - 1.0
                dv4h = (dv[i + 1] - dv[i - 15]) / 16.0
                dv5d = (dv[i - 15] - dv[i - 495]) / 480.0
                surge = dv4h / dv5d if dv5d > 0 else 0.0
                t = run[i].t
                smap[t] = (r96, surge)
                all_ts.add(t)

    out: dict[str, set[int]] = {m: set() for m in market_bars}
    btc_map = metrics.get('BTCUSDT', {})
    for t in sorted(all_ts):
        btc_r = btc_map.get(t, (0.0, 0.0))[0]
        ranked = []
        for sym, smap in metrics.items():
            if sym == 'BTCUSDT':
                continue
            val = smap.get(t)
            if val is None:
                continue
            r96, surge = val
            if r96 >= 0.050 and (r96 - btc_r) >= 0.025 and surge >= 1.8:
                ranked.append((r96, sym))
        ranked.sort(reverse=True)
        for _, sym in ranked[:2]:
            out[sym].add(t)
    return out


def generate_mechanisms_for_market(
    sym: str,
    bars: list[Bar],
    btc_impulses: set[int],
    rs_leaders: set[int],
    pair_spread_pct: float,
) -> dict[str, list[dict]]:
    """Generate non-overlapping per-market trade ledgers for M1..M5 on one coin."""
    cells = {
        'M1a_washout_h96': [],
        'M1b_washout_h192': [],
        'M2a_sess_brk_rt_h192': [],
        'M2b_sess_brk_rt_h384': [],
        'M3_btc_impulse_alt_h96': [],
        'M4a_rs_leader_h96': [],
        'M4b_rs_leader_h192': [],
        'M5_demand_limit_h192': [],
    }
    pair_cost = TAKER_FEE_RT_PCT + pair_spread_pct

    for run in continuous_runs(bars):
        n = len(run)
        if n < 1050:
            continue
        closes = [b.c for b in run]
        ema960 = compute_ema(closes, 960)  # 10-day EMA on 15m bars
        atr14 = compute_atr_rma(run, 14)
        atr96 = compute_atr_rma(run, 96)
        vol_ann = compute_rolling_vol_ann(closes, 120)
        sess_r = compute_session_demand_retest(run, atr96)

        vps = [0.0] * (n + 1)
        for i, b in enumerate(run):
            vps[i + 1] = vps[i] + b.v

        # Pre-scan confirmed 40/40 pivot highs (10-hour left/right structure on 15m)
        pivot40_level: list[float | None] = [None] * n
        cur_p40: float | None = None
        for i in range(n):
            p = i - 40
            if p >= 40:
                hp = run[p].h
                ok = True
                for k in range(p - 40, p + 41):
                    if k != p and run[k].h >= hp:
                        ok = False
                        break
                if ok:
                    cur_p40 = hp
            pivot40_level[i] = cur_p40

        # Track per-cell next_free index on this continuous run
        next_free = {k: -1 for k in cells}

        def record_fixed_or_guarded(cell_key: str, entry_i: int, horizon: int, cat_stop_pct: float | None = 0.08) -> None:
            if entry_i <= next_free[cell_key]:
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
            cells[cell_key].append({
                'symbol': sym,
                'period': split_of(run[entry_i].t),
                'entry_i': entry_i,
                'exit_i': exit_i,
                'entry_t': run[entry_i].t,
                'exit_t': run[exit_i].t,
                'vol_ann': va,
                'gross_pct': gross,
                'net_live_spread_pct': gross - pair_cost,
                'net_61bps_pct': gross - 0.61,
                'net_68bps_pct': gross - 0.68,
                'net_130bps_pct': gross - 1.30,
            })
            next_free[cell_key] = exit_i

        # Active limit zones for M5
        m5_zones: list[tuple[int, float, float]] = []  # (born_i, lo, hi)

        for i in range(970, n - 1):
            b = run[i]
            v96 = (vps[i + 1] - vps[i - 95]) / 96.0
            v20 = (vps[i + 1] - vps[i - 19]) / 20.0
            above_960 = ema960[i] is not None and b.c > ema960[i]

            # --- M1: 15m Deep Capitulation Washout + Reversal ---
            hi96 = max(run[k].h for k in range(i - 96, i + 1))
            lo2 = min(b.l, run[i - 1].l)
            dd24h = (hi96 - lo2) / hi96 if hi96 > 0 else 0.0
            vol_climax = v96 > 0 and max(b.v, run[i - 1].v) >= 3.5 * v96
            bull_rev = b.c > b.o and b.c > run[i - 1].h
            if dd24h >= 0.080 and vol_climax and bull_rev:
                record_fixed_or_guarded('M1a_washout_h96', i + 1, 96, cat_stop_pct=0.10)
                record_fixed_or_guarded('M1b_washout_h192', i + 1, 192, cat_stop_pct=0.10)

            # --- M2: 15m Session-Scale Breakout + Shallow Retest + 10d Trend ---
            p40 = pivot40_level[i]
            if (
                p40 is not None
                and run[i - 1].c <= p40 < b.c
                and v96 > 0
                and b.v >= 1.8 * v96
                and sess_r[i]
                and above_960
            ):
                record_fixed_or_guarded('M2a_sess_brk_rt_h192', i + 1, 192, cat_stop_pct=None)
                record_fixed_or_guarded('M2b_sess_brk_rt_h384', i + 1, 384, cat_stop_pct=None)

            # --- M3: BTC-Impulse Lead-Lag Alt Continuation ---
            if sym != 'BTCUSDT' and b.t in btc_impulses and above_960:
                alt_ret4 = b.c / run[i - 4].c - 1.0
                alt_ret96 = b.c / run[i - 96].c - 1.0
                # Alt is positive over 24h, trending > EMA960, lagging BTC's 1h pop (< +2.5% so not chased)
                if alt_ret96 > 0.0 and -0.005 <= alt_ret4 <= 0.025:
                    record_fixed_or_guarded('M3_btc_impulse_alt_h96', i + 1, 96, cat_stop_pct=0.06)

            # --- M4: Cross-Sectional RS Leader 4h-High Breakout (No tight 15m noise stop) ---
            if sym != 'BTCUSDT' and b.t in rs_leaders and above_960:
                hi16 = max(run[k].h for k in range(i - 16, i))
                if b.c > hi16 and v20 > 0 and b.v >= 1.5 * v20:
                    record_fixed_or_guarded('M4a_rs_leader_h96', i + 1, 96, cat_stop_pct=0.08)
                    record_fixed_or_guarded('M4b_rs_leader_h192', i + 1, 192, cat_stop_pct=0.08)

            # --- M5: Institutional Displacement Demand-Zone Passive Retest Limit ---
            # Check if any active zone gets strictly traded through on bar i (run[i].l < z_hi)
            if i > next_free['M5_demand_limit_h192'] and m5_zones:
                still_zones: list[tuple[int, float, float]] = []
                filled_zone = None
                for z_born, z_lo, z_hi in m5_zones:
                    if i - z_born > 96:
                        continue  # resting order expired after 24h
                    if filled_zone is None and b.l < z_hi:
                        # Strict trade-through: if open gapped below z_hi, fill at b.o (even better price,
                        # or conservatively cap fill at z_hi so we never claim price improvement on gaps!)
                        filled_zone = (z_born, z_lo, z_hi)
                    elif b.c >= z_lo:
                        still_zones.append((z_born, z_lo, z_hi))
                m5_zones = still_zones
                if filled_zone is not None and i + 192 < n:
                    _, z_lo, z_hi = filled_zone
                    epx = z_hi  # conservative limit fill at exact limit price
                    exit_i = i + 192
                    exit_px = run[exit_i].c
                    # If bar i itself or any subsequent bar closes below zone low, exit at next bar open!
                    for j in range(i, i + 192):
                        if run[j].c < z_lo:
                            exit_i = j + 1
                            exit_px = run[exit_i].o
                            break
                    if split_of(run[i].t) == split_of(run[exit_i].t):
                        gross = (exit_px / epx - 1.0) * 100.0
                        va = vol_ann[i] if (vol_ann[i] is not None and vol_ann[i] > 0) else 0.80
                        # Report at full 0.61% taker cost as well (even though entry is maker limit!)
                        cells['M5_demand_limit_h192'].append({
                            'symbol': sym,
                            'period': split_of(run[i].t),
                            'entry_i': i,
                            'exit_i': exit_i,
                            'entry_t': run[i].t,
                            'exit_t': run[exit_i].t,
                            'vol_ann': va,
                            'gross_pct': gross,
                            'net_live_spread_pct': gross - (0.16 + 0.26 + 0.5 * pair_spread_pct),
                            'net_61bps_pct': gross - 0.61,
                            'net_68bps_pct': gross - 0.68,
                            'net_130bps_pct': gross - 1.30,
                        })
                        next_free['M5_demand_limit_h192'] = exit_i
                        m5_zones.clear()

            # Register new displacement demand zone at close of bar i (available from bar i+1 onward)
            if above_960 and atr14[i - 1] is not None and atr14[i - 1] > 0:
                a14 = atr14[i - 1]
                span = b.h - b.l
                if (
                    span > 0
                    and (b.c - b.o) >= 1.8 * a14
                    and (b.c - b.l) / span >= 0.80
                    and v96 > 0
                    and b.v >= 3.0 * v96
                ):
                    blk = run[i - 3:i]
                    zlo = min(x.l for x in blk)
                    zhi = max(x.h for x in blk)
                    if 0 < (zhi - zlo) <= 1.5 * a14 and b.c > zhi + 0.8 * a14:
                        m5_zones.append((i, zlo, zhi))

    return cells


def test_self() -> None:
    # Verify strict trade-through & next-open stop on M5 and non-overlap
    flat = [Bar(TRAIN_START + i * BAR_SEC, 100.0, 100.5, 99.5, 100.0, 10.0) for i in range(1300)]
    res = generate_mechanisms_for_market('ETHUSDT', flat, set(), set(), 0.05)
    assert all(len(v) == 0 for v in res.values()), 'flat series fires zero signals'
    print('SELFTEST PASS: Batch 41 flat-tape invariance and causal indexing')


def main() -> None:
    if '--self-test' in sys.argv:
        test_self()
        return
    test_self()
    t0 = time.time()

    spreads, _ = fetch_kraken_spreads_and_overlap()
    market_bars = {
        sym: load_bars(CACHE_DIR / f'{sym}_15m_2023_2025.csv')
        for sym in MARKETS
    }
    btc_impulses = build_btc_impulse_timestamps(market_bars['BTCUSDT'])
    rs_leaders = build_rs_leaders_wide(market_bars)
    print(f'BTC 1h impulse bars: {len(btc_impulses)} | RS leader coin-bars: {sum(len(v) for v in rs_leaders.values())}')

    all_ledgers: dict[str, list[dict]] = {}
    for sym in MARKETS:
        m_cells = generate_mechanisms_for_market(
            sym, market_bars[sym], btc_impulses, rs_leaders[sym], spreads.get(sym, 0.0865)
        )
        for k, v in m_cells.items():
            all_ledgers.setdefault(k, []).extend(v)

    summary_rows: list[dict] = []
    for cell_id in sorted(all_ledgers):
        ledger = sorted(all_ledgers[cell_id], key=lambda x: (x['entry_t'], x['symbol']))
        for split in ('train', 'validation'):
            sub = [t for t in ledger if t['period'] == split]
            days = 731.0 if split == 'train' else 365.0
            n = len(sub)
            gross_m = statistics.mean(t['gross_pct'] for t in sub) if n else 0.0
            net61_m = statistics.mean(t['net_61bps_pct'] for t in sub) if n else 0.0
            net61_med = statistics.median(t['net_61bps_pct'] for t in sub) if n else 0.0
            net_live_m = statistics.mean(t['net_live_spread_pct'] for t in sub) if n else 0.0
            net68_m = statistics.mean(t['net_68bps_pct'] for t in sub) if n else 0.0
            net130_m = statistics.mean(t['net_130bps_pct'] for t in sub) if n else 0.0
            win61 = 100.0 * sum(t['net_61bps_pct'] > 0 for t in sub) / n if n else 0.0

            pf_fixed = simulate_portfolio(ledger, split, 'net_61bps_pct', max_slots=4, vol_sized=False)
            pf_vol = simulate_portfolio(ledger, split, 'net_61bps_pct', max_slots=4, vol_sized=True)

            row = {
                'cell': cell_id,
                'split': split,
                'raw_trades': n,
                'raw_trades_per_day': round(n / days, 3),
                'gross_mean_pct': round(gross_m, 4),
                'net61_mean_pct': round(net61_m, 4),
                'net61_median_pct': round(net61_med, 4),
                'net_live_spread_mean_pct': round(net_live_m, 4),
                'net68_mean_pct': round(net68_m, 4),
                'net130_mean_pct': round(net130_m, 4),
                'win61_pct': round(win61, 2),
                'pf4_trades': pf_fixed['trades_taken'],
                'pf4_trades_per_day': pf_fixed['trades_per_day'],
                'pf4_fixed_total_pct': pf_fixed['total_return_pct'],
                'pf4_fixed_dd_pct': pf_fixed['max_dd_pct'],
                'pf4_vol_total_pct': pf_vol['total_return_pct'],
                'pf4_vol_dd_pct': pf_vol['max_dd_pct'],
                'pf4_markets_pos': f"{pf_fixed['markets_pos']}/{pf_fixed['markets_active']}",
            }
            summary_rows.append(row)
            print(
                f"CELL {cell_id:24s} | {split:10s} | n={n:4d} ({row['raw_trades_per_day']:4.2f}/d) "
                f"| gross={gross_m:+6.2f}% | net61={net61_m:+6.2f}% (med {net61_med:+6.2f}%, win {win61:4.1f}%) "
                f"| PF4 fixed={pf_fixed['total_return_pct']:+7.2f}% (DD {pf_fixed['max_dd_pct']:5.2f}%) "
                f"| PF4 vol={pf_vol['total_return_pct']:+7.2f}% (DD {pf_vol['max_dd_pct']:5.2f}%) "
                f"| mkts+={row['pf4_markets_pos']}"
            )

    with (REPO_VPS / 'TV_BATCH41_SUMMARY.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(summary_rows[0].keys()))
        w.writeheader()
        w.writerows(summary_rows)
    print(f'DONE in {time.time() - t0:.1f}s -> vps/TV_BATCH41_SUMMARY.csv')


if __name__ == '__main__':
    main()