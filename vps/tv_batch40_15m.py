#!/usr/bin/env python3
"""Batch 40 — 15-minute multi-architecture trading research harness.

Research-only; does not touch live bot code or place orders.
Follows vps/BASE44_RESEARCH_HANDOFF.md:
- Evaluates 15-minute setups first on Train (2023-2024) and Validation (2025).
- Keeps 2026-01-01+ completely untouched as a sealed holdout (not downloaded or
  inspected in Batch 40).
- Measures net expectancy after realistic Kraken costs (0.61% measured taker
  round-trip, per-pair live Kraken spread + 0.52% taker fee, 0.68% conservative,
  and 1.30% stress), actualizable trade frequency (trades/day), market breadth,
  and realistic cross-market portfolio constraints (max 4 concurrent slots,
  both fixed-slot and volatility-targeted sizing, zero lookahead).
- Standard library only; deterministic; includes --self-test.
"""
from __future__ import annotations

import concurrent.futures
import csv
import hashlib
import io
import json
import math
import os
import random
import statistics
import sys
import time
import urllib.request
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

BAR_SEC = 900  # 15 minutes
CACHE_DIR = Path('/tmp/tvcheck_b40/raw_15m')
REPO_VPS = Path('/app/vps')

# Same 12 USDT assets as Batch 31-39 (Kraken XBTUSDT == BTCUSDT)
MARKETS = (
    'ADAUSDT', 'ALGOUSDT', 'ATOMUSDT', 'BCHUSDT', 'BTCUSDT', 'DOTUSDT',
    'ETHUSDT', 'LINKUSDT', 'LTCUSDT', 'SOLUSDT', 'XRPUSDT', 'XTZUSDT',
)
KRAKEN_PAIR_MAP = {m: ('XBTUSDT' if m == 'BTCUSDT' else m) for m in MARKETS}

# Strictly pre-2026 months so 2026+ remains a completely uninspected holdout
MONTHS = tuple(
    f'{y:04d}-{m:02d}'
    for y in (2023, 2024, 2025)
    for m in range(1, 13)
)

TRAIN_START = 1_672_531_200   # 2023-01-01T00:00:00Z
VAL_START = 1_735_689_600     # 2025-01-01T00:00:00Z
HOLDOUT_START = 1_767_225_600 # 2026-01-01T00:00:00Z (sealed in Batch 40)

COSTS_PCT = (0.61, 0.68, 1.30)  # measured taker RT, conservative RT, stress RT
TAKER_FEE_RT_PCT = 0.52         # 2 x 0.26% Kraken base taker tier
SEED = 20270101

# Batch 26 / 27 / 30 frozen parameters for 15m port
PIVOT_LR = 10
VOL_LEN = 20
ATR_LEN = 14
EMA_TREND_LEN = 200
ZONE_BASE_MAX_BARS = 3
ZONE_BASE_MAX_RANGE_ATR = 1.1
ZONE_OPEN_TOL_ATR = 0.1
ZONE_DEP_BODY_ATR = 0.8
ZONE_DEP_CLOSE_ATR = 0.5
ZONE_EXPIRY_BARS = 180
RETEST_LOOKBACK_BARS = 24


@dataclass(frozen=True)
class Bar:
    t: int
    o: float
    h: float
    l: float
    c: float
    v: float


@dataclass
class Zone:
    side: int
    born_i: int
    lo: float
    hi: float
    atr: float
    first_touch_i: int | None = None
    shallow_first_touch: bool = False
    live: bool = True


def utc(t: int) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat().replace('+00:00', 'Z')


def split_of(t: int) -> str:
    if t < TRAIN_START:
        return 'pre'
    if t < VAL_START:
        return 'train'
    if t < HOLDOUT_START:
        return 'validation'
    return 'holdout'


def norm_ts(raw: str | int) -> int:
    val = int(raw)
    if val >= 10**14:
        return val // 1_000_000
    if val >= 10**11:
        return val // 1_000
    return val


def fetch_month_zip(symbol: str, ym: str) -> list[tuple[int, float, float, float, float, float]]:
    url = f'https://data.binance.vision/data/spot/monthly/klines/{symbol}/15m/{symbol}-15m-{ym}.zip'
    last_err = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Base44-Research/1.0'})
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = resp.read()
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                name = zf.namelist()[0]
                text = zf.read(name).decode('utf-8')
            out = []
            for row in csv.reader(io.StringIO(text)):
                if not row or not row[0].strip()[0].isdigit():
                    continue
                t = norm_ts(row[0])
                o, h, l, c, v = float(row[1]), float(row[2]), float(row[3]), float(row[4]), float(row[5])
                out.append((t, o, h, l, c, v))
            return out
        except Exception as e:
            last_err = e
            time.sleep(0.4 * (attempt + 1))
    raise RuntimeError(f'Failed fetching {symbol} {ym}: {last_err}')


def ensure_market_csv(symbol: str) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    out_path = CACHE_DIR / f'{symbol}_15m_2023_2025.csv'
    if out_path.exists() and out_path.stat().st_size > 100_000:
        return out_path
    rows_all: list[tuple[int, float, float, float, float, float]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        futs = {ex.submit(fetch_month_zip, symbol, ym): ym for ym in MONTHS}
        by_ym = {futs[f]: f.result() for f in concurrent.futures.as_completed(futs)}
    for ym in MONTHS:
        rows_all.extend(by_ym[ym])
    rows_all.sort(key=lambda r: r[0])
    # Deduplicate if any boundary timestamp repeated and enforce pre-holdout cap
    dedup: list[tuple[int, float, float, float, float, float]] = []
    for r in rows_all:
        if r[0] < TRAIN_START or r[0] >= HOLDOUT_START:
            continue
        if dedup and r[0] == dedup[-1][0]:
            continue
        dedup.append(r)
    with out_path.open('w', newline='') as f:
        w = csv.writer(f)
        for r in dedup:
            w.writerow([r[0], f'{r[1]:.8f}', f'{r[2]:.8f}', f'{r[3]:.8f}', f'{r[4]:.8f}', f'{r[5]:.8f}'])
    return out_path


def load_bars(path: Path) -> list[Bar]:
    out: list[Bar] = []
    with path.open(newline='') as f:
        for row in csv.reader(f):
            if not row:
                continue
            b = Bar(int(row[0]), float(row[1]), float(row[2]), float(row[3]), float(row[4]), float(row[5]))
            if not (b.t % BAR_SEC == 0 and 0 < b.l <= min(b.o, b.c) <= max(b.o, b.c) <= b.h and b.v >= 0):
                raise ValueError(f'{path}: invalid bar {b}')
            if out and b.t <= out[-1].t:
                raise ValueError(f'{path}: non-monotonic timestamp {b.t}')
            out.append(b)
    if not out:
        raise ValueError(f'{path}: empty')
    return out


def continuous_runs(bars: list[Bar]) -> list[list[Bar]]:
    runs: list[list[Bar]] = []
    start = 0
    for i in range(1, len(bars)):
        if bars[i].t - bars[i - 1].t != BAR_SEC:
            runs.append(bars[start:i])
            start = i
    runs.append(bars[start:])
    return [r for r in runs if r]


def fetch_kraken_spreads_and_overlap() -> tuple[dict[str, float], dict[str, float]]:
    """Measure live Kraken spreads on the 12 USDT pairs and check 15m close correlation."""
    pairs_csv = ','.join(KRAKEN_PAIR_MAP.values())
    spreads: dict[str, float] = {}
    try:
        url = f'https://api.kraken.com/0/public/Ticker?pair={pairs_csv}'
        req = urllib.request.Request(url, headers={'User-Agent': 'Base44-Research/1.0'})
        with urllib.request.urlopen(req, timeout=15) as r:
            res = json.loads(r.read().decode())['result']
        inv_map = {v: k for k, v in KRAKEN_PAIR_MAP.items()}
        for kpair, payload in res.items():
            sym = inv_map.get(kpair, kpair)
            ask, bid = float(payload['a'][0]), float(payload['b'][0])
            mid = 0.5 * (ask + bid)
            spreads[sym] = (ask - bid) / mid * 100.0 if mid > 0 else 0.09
    except Exception:
        spreads = {m: 0.0865 for m in MARKETS}

    # Cross-venue 15m bar return correlation check on BTCUSDT/XBTUSDT and ETHUSDT
    overlap_corr: dict[str, float] = {}
    for sym, kpair in (('BTCUSDT', 'XBTUSDT'), ('ETHUSDT', 'ETHUSDT'), ('SOLUSDT', 'SOLUSDT')):
        try:
            ku = f'https://api.kraken.com/0/public/OHLC?pair={kpair}&interval=15'
            bu = f'https://data-api.binance.vision/api/v3/klines?symbol={sym}&interval=15m&limit=720'
            with urllib.request.urlopen(urllib.request.Request(ku, headers={'User-Agent': 'Base44'}), timeout=12) as r:
                kd = json.loads(r.read().decode())['result']
            kkey = [k for k in kd if k != 'last'][0]
            kmap = {int(row[0]): float(row[4]) for row in kd[kkey][:-1]}
            with urllib.request.urlopen(urllib.request.Request(bu, headers={'User-Agent': 'Base44'}), timeout=12) as r:
                bd = json.loads(r.read().decode())
            bmap = {int(row[0]) // 1000: float(row[4]) for row in bd[:-1]}
            common = sorted(set(kmap).intersection(bmap))
            if len(common) > 50:
                kr = [kmap[common[i]] / kmap[common[i - 1]] - 1.0 for i in range(1, len(common))]
                br = [bmap[common[i]] / bmap[common[i - 1]] - 1.0 for i in range(1, len(common))]
                mk, mb = statistics.mean(kr), statistics.mean(br)
                num = sum((a - mk) * (b - mb) for a, b in zip(kr, br))
                den = math.sqrt(sum((a - mk) ** 2 for a in kr) * sum((b - mb) ** 2 for b in br))
                overlap_corr[sym] = round(num / den, 5) if den > 0 else 0.0
        except Exception:
            pass
    return spreads, overlap_corr


# --- Indicators (strictly causal on bar index i) ---

def compute_ema(closes: list[float], span: int) -> list[float | None]:
    n = len(closes)
    out: list[float | None] = [None] * n
    if n < span:
        return out
    seed = sum(closes[:span]) / span
    out[span - 1] = seed
    k = 2.0 / (span + 1.0)
    val = seed
    for i in range(span, n):
        val = closes[i] * k + val * (1.0 - k)
        out[i] = val
    return out


def compute_atr_rma(bars: list[Bar], n: int = ATR_LEN) -> list[float | None]:
    m = len(bars)
    out: list[float | None] = [None] * m
    if m < n:
        return out
    tr = [0.0] * m
    tr[0] = bars[0].h - bars[0].l
    for i in range(1, m):
        h, l, pc = bars[i].h, bars[i].l, bars[i - 1].c
        tr[i] = max(h - l, abs(h - pc), abs(l - pc))
    val = sum(tr[:n]) / n
    out[n - 1] = val
    for i in range(n, m):
        val = (val * (n - 1) + tr[i]) / n
        out[i] = val
    return out


def compute_rolling_vol_ann(closes: list[float], win: int = 120, bars_per_year: int = 35_040) -> list[float | None]:
    """Annualised return volatility from trailing `win` bar-to-bar returns (matches B38 idea)."""
    n = len(closes)
    out: list[float | None] = [None] * n
    if n <= win:
        return out
    rets = [0.0] * n
    for i in range(1, n):
        rets[i] = closes[i] / closes[i - 1] - 1.0
    s1 = sum(rets[1:win + 1])
    s2 = sum(x * x for x in rets[1:win + 1])
    for i in range(win, n):
        if i > win:
            add = rets[i]
            rem = rets[i - win]
            s1 += add - rem
            s2 += add * add - rem * rem
        mean = s1 / win
        var = max(0.0, (s2 - win * mean * mean) / (win - 1))
        out[i] = math.sqrt(var * bars_per_year)
    return out


def compute_shallow_demand_retest_flags(bars: list[Bar], atr: list[float | None]) -> list[bool]:
    """Exact Batch 27 + Batch 30 shallow first demand retest within prior 24 bars."""
    n = len(bars)
    shallow_touch_at = [False] * n
    zones: list[Zone] = []
    for i, b in enumerate(bars):
        prev = bars[i - 1] if i > 0 else None
        for z in zones:
            if not z.live or i <= z.born_i:
                continue
            if z.first_touch_i is None and i - z.born_i > ZONE_EXPIRY_BARS:
                z.live = False
                continue
            if z.first_touch_i is None and prev is not None:
                if (prev.c > z.hi and b.h < z.lo) or (prev.c < z.lo and b.l > z.hi):
                    z.live = False
                    continue
            if z.first_touch_i is None and i - z.born_i <= ZONE_EXPIRY_BARS:
                if b.l <= z.hi and b.h >= z.lo:
                    z.first_touch_i = i
                    mid = 0.5 * (z.lo + z.hi)
                    is_deep = (b.l <= mid) if z.side == 1 else (b.h >= mid)
                    if z.side == 1 and not is_deep:
                        shallow_touch_at[i] = True
            if (z.side == 1 and b.c < z.lo) or (z.side == -1 and b.c > z.hi):
                z.live = False

        # Candidate zone from departure on bar i
        if i >= ZONE_BASE_MAX_BARS and atr[i - 1] is not None and atr[i - 1] > 0:
            a = atr[i - 1]
            span = b.h - b.l
            if span > 0 and abs(b.c - b.o) >= ZONE_DEP_BODY_ATR * a:
                cloc = (b.c - b.l) / span
                chosen = None
                for k in range(ZONE_BASE_MAX_BARS, 0, -1):
                    blk = bars[i - k:i]
                    lo = min(x.l for x in blk)
                    hi = max(x.h for x in blk)
                    if 0 < (hi - lo) <= ZONE_BASE_MAX_RANGE_ATR * a:
                        chosen = (lo, hi)
                        break
                if chosen is not None:
                    lo, hi = chosen
                    if lo - ZONE_OPEN_TOL_ATR * a <= b.o <= hi + ZONE_OPEN_TOL_ATR * a:
                        cand = None
                        if b.c >= hi + ZONE_DEP_CLOSE_ATR * a and cloc >= 0.75:
                            cand = Zone(1, i, lo, hi, a)
                        elif b.c <= lo - ZONE_DEP_CLOSE_ATR * a and cloc <= 0.25:
                            cand = Zone(-1, i, lo, hi, a)
                        if cand is not None:
                            if not any(z.live and z.side == cand.side and cand.lo <= z.hi and z.lo <= cand.hi for z in zones):
                                zones.append(cand)

    # Rolling OR over prior 24 bars inclusive: [max(0, i-23) .. i]
    r_flag = [False] * n
    last_shallow = -10**9
    for i in range(n):
        if shallow_touch_at[i]:
            last_shallow = i
        if i - last_shallow < RETEST_LOOKBACK_BARS:
            r_flag[i] = True
    return r_flag


@dataclass(frozen=True)
class CandidateSignal:
    family: str
    symbol: str
    sig_i: int
    sig_t: int
    side: int  # +1 long only in Batch 40
    atr: float
    vol_ann: float
    extra_stop: float | None = None
    extra_target: float | None = None


def precompute_run_signals(
    symbol: str,
    bars: list[Bar],
    rs_leader_timestamps: set[int],
) -> dict[str, list[CandidateSignal]]:
    """Generate frozen candidate signals on one continuous run with zero lookahead."""
    n = len(bars)
    out: dict[str, list[CandidateSignal]] = {
        'A_b38_rt': [],
        'B_squeeze': [],
        'C_flush_reclaim': [],
        'D1_rs_pullback': [],
        'D2_rs_breakout': [],
    }
    if n < 220:
        return out

    closes = [b.c for b in bars]
    vols = [b.v for b in bars]
    ema20 = compute_ema(closes, 20)
    ema50 = compute_ema(closes, 50)
    ema200 = compute_ema(closes, EMA_TREND_LEN)
    atr = compute_atr_rma(bars, ATR_LEN)
    vol_ann = compute_rolling_vol_ann(closes, 120)
    r_flag = compute_shallow_demand_retest_flags(bars, atr)

    # Prefix sums for fast SMA20 volume and SMA20/SD20 close
    vol_ps = [0.0] * (n + 1)
    c_ps = [0.0] * (n + 1)
    c2_ps = [0.0] * (n + 1)
    for idx in range(n):
        vol_ps[idx + 1] = vol_ps[idx] + vols[idx]
        c_ps[idx + 1] = c_ps[idx] + closes[idx]
        c2_ps[idx + 1] = c2_ps[idx] + closes[idx] * closes[idx]

    last_pivot_high: float | None = None

    for i in range(1, n):
        b = bars[i]
        # 1. Confirmed 10/10 pivot high at p = i - 10
        p = i - PIVOT_LR
        if p >= PIVOT_LR:
            hi_p = bars[p].h
            is_ph = True
            for k in range(p - PIVOT_LR, p + PIVOT_LR + 1):
                if k != p and bars[k].h >= hi_p:
                    is_ph = False
                    break
            if is_ph:
                last_pivot_high = hi_p

        if i < 205 or atr[i] is None or atr[i - 1] is None or ema200[i] is None:
            continue

        a_now = atr[i]
        a_prev = atr[i - 1]
        v_ann = vol_ann[i] if (vol_ann[i] is not None and vol_ann[i] > 0) else 0.80
        avg_vol20 = (vol_ps[i + 1] - vol_ps[i + 1 - VOL_LEN]) / VOL_LEN
        above_ema200 = b.c > ema200[i]

        # --- Family A: Direct 15m port of B38-v1 (Pivot/Volume + R + T) ---
        if (
            last_pivot_high is not None
            and bars[i - 1].c <= last_pivot_high < b.c
            and (avg_vol20 <= 0 or b.v >= 1.2 * avg_vol20)
            and r_flag[i]
            and above_ema200
        ):
            out['A_b38_rt'].append(CandidateSignal('A_b38_rt', symbol, i, b.t, 1, a_now, v_ann))

        # --- Family B: 15m Volatility-Squeeze Expansion Breakout ---
        if above_ema200 and ema200[i - 16] is not None and ema200[i] > ema200[i - 16]:
            hi16 = max(bars[k].h for k in range(i - 16, i))
            lo16 = min(bars[k].l for k in range(i - 16, i))
            span = b.h - b.l
            if (
                (hi16 - lo16) <= 2.2 * a_prev
                and b.c > hi16
                and span > 0
                and (b.c - b.l) / span >= 0.70
                and (b.c - b.o) >= 0.8 * a_prev
                and avg_vol20 > 0
                and b.v >= 2.0 * avg_vol20
            ):
                out['B_squeeze'].append(CandidateSignal('B_squeeze', symbol, i, b.t, 1, a_now, v_ann))

        # --- Family C: 15m Panic Liquidation Flush + Reclaim ---
        # Look for climax flush in [i-2, i-1] with >=3% 4h drop and >=2.5x vol below 2.8 SD, reclaimed on bar i
        mean20 = (c_ps[i + 1] - c_ps[i - 19]) / 20.0
        var20 = max(0.0, ((c2_ps[i + 1] - c2_ps[i - 19]) - 20.0 * mean20 * mean20) / 19.0)
        sd20 = math.sqrt(var20)
        if sd20 > 0:
            hi16_all = max(bars[k].h for k in range(i - 16, i + 1))
            flush_bar = None
            for f_idx in (i - 1, i - 2):
                fb = bars[f_idx]
                f_mean = (c_ps[f_idx + 1] - c_ps[f_idx - 19]) / 20.0
                f_var = max(0.0, ((c2_ps[f_idx + 1] - c2_ps[f_idx - 19]) - 20.0 * f_mean * f_mean) / 19.0)
                f_sd = math.sqrt(f_var)
                f_vol = (vol_ps[f_idx + 1] - vol_ps[f_idx - 19]) / 20.0
                if (
                    f_sd > 0
                    and f_vol > 0
                    and fb.l <= f_mean - 2.8 * f_sd
                    and fb.v >= 2.5 * f_vol
                    and (hi16_all - fb.l) / hi16_all >= 0.030
                ):
                    flush_bar = fb
                    break
            if (
                flush_bar is not None
                and b.c > b.o
                and b.c > flush_bar.h
                and b.c > mean20 - 1.8 * sd20
            ):
                stop_lvl = min(flush_bar.l, b.c - 2.5 * a_now)
                tgt_lvl = mean20 + 0.5 * sd20
                if tgt_lvl > b.c * 1.012 and stop_lvl < b.c:
                    out['C_flush_reclaim'].append(
                        CandidateSignal('C_flush_reclaim', symbol, i, b.t, 1, a_now, v_ann, stop_lvl, tgt_lvl)
                    )

        # --- Family D: Cross-Sectional Relative-Strength Leader Setups ---
        if b.t in rs_leader_timestamps and above_ema200 and ema20[i] is not None and ema50[i] is not None:
            # D1: First controlled pullback to rising EMA20 with close above prior bar high
            if (
                ema20[i] > ema50[i]
                and b.l <= ema20[i] * 1.003
                and b.c > ema50[i]
                and b.c > b.o
                and b.c > bars[i - 1].h
                and all(bars[k].c > ema50[k] for k in range(i - 3, i) if ema50[k] is not None)
            ):
                out['D1_rs_pullback'].append(CandidateSignal('D1_rs_pullback', symbol, i, b.t, 1, a_now, v_ann))

            # D2: Tight 8-bar leader flag breakout on >=1.5x volume
            hi8 = max(bars[k].h for k in range(i - 8, i))
            lo8 = min(bars[k].l for k in range(i - 8, i))
            if (
                (hi8 - lo8) <= 2.0 * a_prev
                and b.c > hi8
                and avg_vol20 > 0
                and b.v >= 1.5 * avg_vol20
            ):
                out['D2_rs_breakout'].append(CandidateSignal('D2_rs_breakout', symbol, i, b.t, 1, a_now, v_ann))

    return out


def compute_cross_sectional_leaders(market_bars: dict[str, list[Bar]]) -> dict[str, set[int]]:
    """Identify Top-2 24h relative-strength leaders at each 15m bar using completed bars only."""
    # Map timestamp -> (ret96, vol_surge_4h) per symbol
    per_sym_metrics: dict[str, dict[int, tuple[float, float]]] = {m: {} for m in market_bars}
    all_ts: set[int] = set()

    for sym, bars in market_bars.items():
        for run in continuous_runs(bars):
            m = len(run)
            if m < 500:
                continue
            dv_ps = [0.0] * (m + 1)
            for idx, b in enumerate(run):
                dv_ps[idx + 1] = dv_ps[idx] + b.c * b.v
            smap = per_sym_metrics[sym]
            for idx in range(496, m):
                ret96 = run[idx].c / run[idx - 96].c - 1.0
                dv_4h = (dv_ps[idx + 1] - dv_ps[idx - 15]) / 16.0
                dv_5d = (dv_ps[idx - 15] - dv_ps[idx - 495]) / 480.0
                surge = dv_4h / dv_5d if dv_5d > 0 else 0.0
                t = run[idx].t
                smap[t] = (ret96, surge)
                all_ts.add(t)

    leaders: dict[str, set[int]] = {m: set() for m in market_bars}
    btc_map = per_sym_metrics.get('BTCUSDT', {})

    for t in sorted(all_ts):
        btc_ret = btc_map.get(t, (0.0, 0.0))[0]
        ranked: list[tuple[float, str]] = []
        for sym, smap in per_sym_metrics.items():
            if sym == 'BTCUSDT':
                continue
            val = smap.get(t)
            if val is None:
                continue
            ret96, surge = val
            if ret96 >= 0.040 and (ret96 - btc_ret) >= 0.020 and surge >= 1.5:
                ranked.append((ret96, sym))
        ranked.sort(reverse=True)
        for _, sym in ranked[:2]:
            leaders[sym].add(t)
    return leaders


def resolve_trade_path(
    bars: list[Bar],
    sig: CandidateSignal,
    mode: str,
    horizon: int,
) -> dict | None:
    """Resolve one non-lookahead trade starting at sig.sig_i + 1 open.

    Modes:
    - 'fixed': hold exactly `horizon` bars, exit at bars[entry_i + horizon - 1].c
    - 'runner': initial stop = entry - 2.0*ATR; once bar close >= entry + 2.0*ATR,
      trail stop to max(stop, highest_close - 3.5*ATR) for subsequent bars; max hold `horizon`
    - 'reclaim': stop = sig.extra_stop (adjusted if entry gapped), target = sig.extra_target,
      conservative same-bar rule (if bar hits both stop and target, stop wins); max hold `horizon`
    """
    entry_i = sig.sig_i + 1
    if entry_i >= len(bars):
        return None
    max_exit_i = entry_i + horizon - 1
    if max_exit_i >= len(bars):
        return None  # censored at run end

    entry_bar = bars[entry_i]
    entry_px = entry_bar.o
    if entry_px <= 0:
        return None

    exit_i = max_exit_i
    exit_px = bars[max_exit_i].c
    exit_reason = 'time'

    if mode == 'fixed':
        if split_of(bars[entry_i].t) != split_of(bars[exit_i].t):
            return None
    elif mode == 'runner':
        stop = entry_px - 2.0 * sig.atr
        armed = False
        highest_close = entry_px
        for j in range(entry_i, max_exit_i + 1):
            bj = bars[j]
            if bj.l <= stop:
                exit_i = j
                exit_px = min(bj.o, stop)
                exit_reason = 'trail' if armed else 'stop'
                break
            if bj.c > highest_close:
                highest_close = bj.c
            if bj.c >= entry_px + 2.0 * sig.atr:
                armed = True
            if armed:
                stop = max(stop, highest_close - 3.5 * sig.atr)
        if split_of(bars[entry_i].t) != split_of(bars[exit_i].t):
            return None
    elif mode == 'reclaim':
        stop = min(sig.extra_stop or (entry_px - 2.5 * sig.atr), entry_px - 0.8 * sig.atr)
        target = sig.extra_target or (entry_px + 2.5 * sig.atr)
        if target <= entry_px:
            return None
        for j in range(entry_i, max_exit_i + 1):
            bj = bars[j]
            hit_stop = bj.l <= stop
            hit_tgt = bj.h >= target
            if hit_stop:  # conservative: stop wins ties on the same bar
                exit_i = j
                exit_px = min(bj.o, stop)
                exit_reason = 'stop'
                break
            if hit_tgt:
                exit_i = j
                exit_px = max(bj.o, target) if bj.o > target else target
                exit_reason = 'target'
                break
        if split_of(bars[entry_i].t) != split_of(bars[exit_i].t):
            return None
    else:
        raise ValueError(f'Unknown mode {mode}')

    gross_pct = (exit_px / entry_px - 1.0) * 100.0
    return {
        'symbol': sig.symbol,
        'family': sig.family,
        'mode': mode,
        'horizon': horizon,
        'period': split_of(bars[entry_i].t),
        'entry_i': entry_i,
        'exit_i': exit_i,
        'entry_t': bars[entry_i].t,
        'exit_t': bars[exit_i].t,
        'entry_px': entry_px,
        'exit_px': exit_px,
        'exit_reason': exit_reason,
        'hold_bars': exit_i - entry_i + 1,
        'vol_ann': sig.vol_ann,
        'gross_pct': gross_pct,
    }


def generate_strategy_ledger(
    run_bars_map: dict[str, list[list[Bar]]],
    run_sigs_map: dict[str, list[dict[str, list[CandidateSignal]]]],
    family: str,
    mode: str,
    horizon: int,
    spreads: dict[str, float],
) -> list[dict]:
    """Build non-overlapping per-market trade ledger for one frozen strategy cell."""
    trades: list[dict] = []
    for sym in MARKETS:
        runs = run_bars_map[sym]
        sig_dicts = run_sigs_map[sym]
        pair_cost = TAKER_FEE_RT_PCT + spreads.get(sym, 0.0865)
        for run, sdict in zip(runs, sig_dicts):
            next_free = -1
            for sig in sdict[family]:
                if sig.sig_i + 1 <= next_free:
                    continue
                tr = resolve_trade_path(run, sig, mode, horizon)
                if tr is None:
                    continue
                g = tr['gross_pct']
                tr['net_live_spread_pct'] = g - pair_cost
                tr['net_61bps_pct'] = g - 0.61
                tr['net_68bps_pct'] = g - 0.68
                tr['net_130bps_pct'] = g - 1.30
                trades.append(tr)
                next_free = tr['exit_i']
    trades.sort(key=lambda x: (x['entry_t'], x['symbol']))
    return trades


def simulate_portfolio(
    trades: list[dict],
    period_name: str,
    cost_key: str = 'net_61bps_pct',
    max_slots: int = 4,
    vol_sized: bool = False,
) -> dict:
    """True chronological cross-market portfolio simulation with slot & cash constraints."""
    sub = [t for t in trades if t['period'] == period_name]
    days = 731.0 if period_name == 'train' else 365.0
    if not sub:
        return {
            'trades_taken': 0, 'trades_skipped_slots': 0, 'trades_per_day': 0.0,
            'mean_net_pct': 0.0, 'median_net_pct': 0.0, 'win_pct': 0.0,
            'total_return_pct': 0.0, 'cagr_pct': 0.0, 'max_dd_pct': 0.0,
            'markets_pos': 0, 'markets_active': 0,
        }

    # Event queue: exits processed before entries at the exact same timestamp if exit_t <= entry_t
    # Note: exit_t is bar start timestamp of exit_i (bar closes at exit_t + BAR_SEC),
    # so capital is free only when exit_t + BAR_SEC <= entry_t!
    cash = 1.0
    open_pos: list[dict] = []  # {symbol, free_t, alloc, ret_frac}
    peak_eq = 1.0
    max_dd = 0.0
    taken: list[dict] = []
    skipped_slots = 0

    def mark_equity() -> float:
        # Conservative realized/committed equity at event boundaries (allocated principal + free cash)
        return cash + sum(p['alloc'] for p in open_pos)

    for tr in sorted(sub, key=lambda x: (x['entry_t'], x['symbol'])):
        now_t = tr['entry_t']
        # Settle all positions whose exit candle has completed (exit_t + BAR_SEC <= now_t)
        still_open = []
        settled_any = False
        for p in open_pos:
            if p['free_t'] <= now_t:
                cash += p['alloc'] * (1.0 + p['ret_frac'])
                settled_any = True
            else:
                still_open.append(p)
        open_pos = still_open
        if settled_any:
            eq_now = mark_equity()
            if eq_now > peak_eq:
                peak_eq = eq_now
            dd = (peak_eq - eq_now) / peak_eq if peak_eq > 0 else 0.0
            if dd > max_dd:
                max_dd = dd

        if len(open_pos) >= max_slots or any(p['symbol'] == tr['symbol'] for p in open_pos):
            skipped_slots += 1
            continue

        eq_now = mark_equity()
        slot_cap = eq_now / max_slots
        weight = min(1.0, 0.40 / max(tr['vol_ann'], 0.10)) if vol_sized else 1.0
        alloc = min(cash, slot_cap * weight)
        if alloc <= 1e-9:
            skipped_slots += 1
            continue

        cash -= alloc
        open_pos.append({
            'symbol': tr['symbol'],
            'free_t': tr['exit_t'] + BAR_SEC,
            'alloc': alloc,
            'ret_frac': tr[cost_key] / 100.0,
        })
        taken.append(tr)

    # Settle remaining positions in order of completion
    for p in sorted(open_pos, key=lambda x: x['free_t']):
        cash += p['alloc'] * (1.0 + p['ret_frac'])
        open_pos = [q for q in open_pos if q is not p]
        eq_now = cash + sum(q['alloc'] for q in open_pos)
        if eq_now > peak_eq:
            peak_eq = eq_now
        dd = (peak_eq - eq_now) / peak_eq if peak_eq > 0 else 0.0
        if dd > max_dd:
            max_dd = dd

    nets = [t[cost_key] for t in taken]
    by_mkt: dict[str, list[float]] = {}
    for t in taken:
        by_mkt.setdefault(t['symbol'], []).append(t[cost_key])
    mkts_pos = sum(1 for vals in by_mkt.values() if statistics.mean(vals) > 0)

    total_ret = (cash - 1.0) * 100.0
    years = days / 365.25
    cagr = ((cash ** (1.0 / years)) - 1.0) * 100.0 if cash > 0 else -100.0

    return {
        'trades_taken': len(taken),
        'trades_skipped_slots': skipped_slots,
        'trades_per_day': round(len(taken) / days, 3),
        'mean_net_pct': round(statistics.mean(nets), 4) if nets else 0.0,
        'median_net_pct': round(statistics.median(nets), 4) if nets else 0.0,
        'win_pct': round(100.0 * sum(x > 0 for x in nets) / len(nets), 2) if nets else 0.0,
        'total_return_pct': round(total_ret, 2),
        'cagr_pct': round(cagr, 2),
        'max_dd_pct': round(max_dd * 100.0, 2),
        'markets_pos': mkts_pos,
        'markets_active': len(by_mkt),
    }


def test_self() -> None:
    # 1. Timestamp normalization & gap splitting
    assert norm_ts('1735689600000000') == 1_735_689_600
    assert norm_ts('1672531200000') == 1_672_531_200
    b_seq = [Bar(TRAIN_START + i * BAR_SEC, 100, 101, 99, 100, 10) for i in range(5)]
    b_gap = b_seq + [Bar(TRAIN_START + 10 * BAR_SEC, 100, 101, 99, 100, 10)]
    runs = continuous_runs(b_gap)
    assert len(runs) == 2 and len(runs[0]) == 5 and len(runs[1]) == 1

    # 2. Next-open fill & conservative same-bar stop priority
    bars = [Bar(TRAIN_START + i * BAR_SEC, 100.0, 101.0, 99.0, 100.0, 10.0) for i in range(10)]
    # Bar 2 hits BOTH stop (98) and target (105): stop MUST win
    bars[1] = Bar(TRAIN_START + 1 * BAR_SEC, 100.0, 100.5, 99.5, 100.2, 10.0)
    bars[2] = Bar(TRAIN_START + 2 * BAR_SEC, 100.0, 106.0, 97.5, 104.0, 10.0)
    sig = CandidateSignal('C_flush_reclaim', 'TEST', 0, bars[0].t, 1, 1.0, 0.5, 98.0, 105.0)
    res = resolve_trade_path(bars, sig, 'reclaim', 5)
    assert res is not None and res['exit_reason'] == 'stop' and abs(res['exit_px'] - 98.0) < 1e-9

    # 3. Portfolio exit-bar completion check (capital freed at exit_t + BAR_SEC, not exit_t)
    t1 = {'symbol': 'A', 'period': 'validation', 'entry_t': VAL_START, 'exit_t': VAL_START + BAR_SEC,
          'vol_ann': 0.4, 'net_61bps_pct': 2.0}
    t2 = {'symbol': 'B', 'period': 'validation', 'entry_t': VAL_START + BAR_SEC, 'exit_t': VAL_START + 2 * BAR_SEC,
          'vol_ann': 0.4, 'net_61bps_pct': 2.0}
    p_strict = simulate_portfolio([t1, t2], 'validation', max_slots=1)
    assert p_strict['trades_taken'] == 1 and p_strict['trades_skipped_slots'] == 1, 'bar closing at exit_t+900 cannot fund open at exit_t'
    t3 = {'symbol': 'B', 'period': 'validation', 'entry_t': VAL_START + 2 * BAR_SEC, 'exit_t': VAL_START + 3 * BAR_SEC,
          'vol_ann': 0.4, 'net_61bps_pct': 2.0}
    p_freed = simulate_portfolio([t1, t3], 'validation', max_slots=1)
    assert p_freed['trades_taken'] == 2, 'capital is freed once exit candle closes'
    print('SELFTEST PASS: timestamp units, gap runs, conservative intrabar stop tie-break, and strict bar-close capital release')


def main() -> None:
    if '--self-test' in sys.argv:
        test_self()
        return
    test_self()
    t0 = time.time()

    spreads, overlap_corr = fetch_kraken_spreads_and_overlap()
    print('KRAKEN LIVE SPREADS (%):', {k: round(v, 4) for k, v in sorted(spreads.items())})
    print('KRAKEN-BINANCE 15M RETURN CORR:', overlap_corr)

    market_bars: dict[str, list[Bar]] = {}
    manifest_rows: list[dict] = []
    for sym in MARKETS:
        p = ensure_market_csv(sym)
        bars = load_bars(p)
        market_bars[sym] = bars
        gaps = sum(1 for i in range(1, len(bars)) if bars[i].t - bars[i - 1].t != BAR_SEC)
        sha = hashlib.sha256(p.read_bytes()).hexdigest()
        manifest_rows.append({
            'market': sym,
            'kraken_pair': KRAKEN_PAIR_MAP[sym],
            'bars': len(bars),
            'first_utc': utc(bars[0].t),
            'last_utc': utc(bars[-1].t),
            'gaps': gaps,
            'kraken_live_spread_pct': round(spreads.get(sym, 0.0865), 4),
            'sha256': sha,
        })
        print(f'DATA {sym}: {len(bars)} bars ({utc(bars[0].t)} -> {utc(bars[-1].t)}), gaps={gaps}')

    leaders = compute_cross_sectional_leaders(market_bars)
    run_bars_map: dict[str, list[list[Bar]]] = {}
    run_sigs_map: dict[str, list[dict[str, list[CandidateSignal]]]] = {}
    for sym in MARKETS:
        runs = continuous_runs(market_bars[sym])
        run_bars_map[sym] = runs
        run_sigs_map[sym] = [precompute_run_signals(sym, r, leaders[sym]) for r in runs]

    # Pre-declared strategy matrix (no post-hoc tuning)
    cells = [
        ('A1_b38_15m_h16',      'A_b38_rt',        'fixed',   16),
        ('A2_b38_15m_h48',      'A_b38_rt',        'fixed',   48),
        ('A3_b38_15m_h96',      'A_b38_rt',        'fixed',   96),
        ('A4_b38_15m_h192',     'A_b38_rt',        'fixed',  192),
        ('B1_squeeze_h96',      'B_squeeze',       'fixed',   96),
        ('B2_squeeze_runner',   'B_squeeze',       'runner', 192),
        ('C1_flush_reclaim',    'C_flush_reclaim', 'reclaim', 48),
        ('D1_rs_pullback_run',  'D1_rs_pullback',  'runner',  96),
        ('D2_rs_breakout_run',  'D2_rs_breakout',  'runner',  96),
    ]

    ledgers: dict[str, list[dict]] = {}
    summary_rows: list[dict] = []

    for cell_id, fam, mode, horiz in cells:
        ledger = generate_strategy_ledger(run_bars_map, run_sigs_map, fam, mode, horiz, spreads)
        ledgers[cell_id] = ledger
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
                f"CELL {cell_id:20s} | {split:10s} | n={n:4d} ({row['raw_trades_per_day']:4.2f}/d) "
                f"| gross={gross_m:+6.2f}% | net61={net61_m:+6.2f}% (med {net61_med:+6.2f}%, win {win61:4.1f}%) "
                f"| PF4 fixed={pf_fixed['total_return_pct']:+7.2f}% (DD {pf_fixed['max_dd_pct']:5.2f}%) "
                f"| PF4 vol={pf_vol['total_return_pct']:+7.2f}% (DD {pf_vol['max_dd_pct']:5.2f}%) "
                f"| mkts+={row['pf4_markets_pos']}"
            )

    # Also test complementary combined book ONLY from orthogonal families B2 + C1 + D2 (pre-declared sleeve check)
    combo_trades = sorted(
        ledgers['B2_squeeze_runner'] + ledgers['C1_flush_reclaim'] + ledgers['D2_rs_breakout_run'],
        key=lambda x: (x['entry_t'], x['symbol'], x['family']),
    )
    for split in ('train', 'validation'):
        pf_fixed = simulate_portfolio(combo_trades, split, 'net_61bps_pct', max_slots=4, vol_sized=False)
        pf_vol = simulate_portfolio(combo_trades, split, 'net_61bps_pct', max_slots=4, vol_sized=True)
        sub = [t for t in combo_trades if t['period'] == split]
        n = len(sub)
        days = 731.0 if split == 'train' else 365.0
        row = {
            'cell': 'E1_combo_B2_C1_D2',
            'split': split,
            'raw_trades': n,
            'raw_trades_per_day': round(n / days, 3),
            'gross_mean_pct': round(statistics.mean(t['gross_pct'] for t in sub), 4) if n else 0.0,
            'net61_mean_pct': round(statistics.mean(t['net_61bps_pct'] for t in sub), 4) if n else 0.0,
            'net61_median_pct': round(statistics.median(t['net_61bps_pct'] for t in sub), 4) if n else 0.0,
            'net_live_spread_mean_pct': round(statistics.mean(t['net_live_spread_pct'] for t in sub), 4) if n else 0.0,
            'net68_mean_pct': round(statistics.mean(t['net_68bps_pct'] for t in sub), 4) if n else 0.0,
            'net130_mean_pct': round(statistics.mean(t['net_130bps_pct'] for t in sub), 4) if n else 0.0,
            'win61_pct': round(100.0 * sum(t['net_61bps_pct'] > 0 for t in sub) / n, 2) if n else 0.0,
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
            f"CELL {'E1_combo_B2_C1_D2':20s} | {split:10s} | n={n:4d} ({row['raw_trades_per_day']:4.2f}/d) "
            f"| gross={row['gross_mean_pct']:+6.2f}% | net61={row['net61_mean_pct']:+6.2f}% (med {row['net61_median_pct']:+6.2f}%, win {row['win61_pct']:4.1f}%) "
            f"| PF4 fixed={pf_fixed['total_return_pct']:+7.2f}% (DD {pf_fixed['max_dd_pct']:5.2f}%) "
            f"| PF4 vol={pf_vol['total_return_pct']:+7.2f}% (DD {pf_vol['max_dd_pct']:5.2f}%) "
            f"| mkts+={row['pf4_markets_pos']}"
        )

    with (REPO_VPS / 'TV_BATCH40_DATA.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(manifest_rows[0].keys()))
        w.writeheader()
        w.writerows(manifest_rows)

    with (REPO_VPS / 'TV_BATCH40_SUMMARY.csv').open('w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(summary_rows[0].keys()))
        w.writeheader()
        w.writerows(summary_rows)

    print(f'DONE in {time.time() - t0:.1f}s -> vps/TV_BATCH40_DATA.csv, vps/TV_BATCH40_SUMMARY.csv')


if __name__ == '__main__':
    main()