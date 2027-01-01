#!/usr/bin/env python3
"""Research-only test of TradingView page-4 pivot/volume break signals.

Source: Support Resistance Breakout + Volume [Masoodkhan1]. Reproduces its
published 10/10 pivot and 20-bar, 1.2x volume settings as an OHLCV signal
port, then measures fixed-horizon forward holds. Standard library only.
"""
from __future__ import annotations
import csv, hashlib, json, random, statistics, sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

DATA = Path('/root/candlestick-research/data/raw/kraken')
OUT = Path('/root/tvcheck/batch26')
BAR_SEC = 14_400
PIVOT_LEFT = PIVOT_RIGHT = 10
VOLUME_LENGTH = 20
VOLUME_MULTIPLE = 1.2
HORIZONS = (6, 24)  # 1 day and 4 days on 4-hour bars
COSTS_PCT = (0.68, 1.30)  # assumed all-in round trip; not verified Kraken costs
TRAIN_END = 1_672_531_200  # 2023-01-01T00:00:00Z
HOLDOUT_START = 1_735_689_600  # 2025-01-01T00:00:00Z
SEED = 20261231

@dataclass(frozen=True)
class Bar:
    t: int
    o: float
    h: float
    l: float
    c: float
    v: float

@dataclass(frozen=True)
class Signal:
    side: int
    i: int
    level: float
    volume_ratio: float


def utc(t: int) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat().replace('+00:00', 'Z')


def period(t: int) -> str:
    if t < TRAIN_END: return 'train'
    if t < HOLDOUT_START: return 'validation'
    return 'holdout'


def load_bars(path: Path) -> list[Bar]:
    out=[]
    with path.open(newline='') as f:
        for row in csv.reader(f):
            if not row: continue
            if len(row) < 6: raise ValueError(f'{path}: short row {row!r}')
            b=Bar(int(row[0]), *map(float,row[1:6]))
            if not (b.t % BAR_SEC == 0 and 0 < b.l <= min(b.o,b.c) <= max(b.o,b.c) <= b.h and b.v >= 0):
                raise ValueError(f'{path}: invalid/alignment OHLCV row at {b.t}: {b}')
            if out and b.t <= out[-1].t: raise ValueError(f'{path}: duplicate or unordered timestamp {b.t}')
            out.append(b)
    if not out: raise ValueError(f'{path}: empty')
    return out


def continuous_runs(bars: list[Bar]) -> list[list[Bar]]:
    runs=[]; start=0
    for i in range(1,len(bars)):
        if bars[i].t-bars[i-1].t != BAR_SEC:
            runs.append(bars[start:i]); start=i
    runs.append(bars[start:])
    return [r for r in runs if r]


def pivots_at(bars: list[Bar], center: int, left: int, right: int) -> tuple[bool,bool]:
    if center-left < 0 or center+right >= len(bars): return False,False
    window=bars[center-left:center+right+1]
    hi=bars[center].h; lo=bars[center].l
    ph=all(hi > x.h for k,x in enumerate(window) if k != left)
    pl=all(lo < x.l for k,x in enumerate(window) if k != left)
    return ph,pl


def signal_events(bars: list[Bar]) -> list[Signal]:
    """Latest confirmed pivot levels; close cross plus the published volume gate."""
    events=[]; last_high=None; last_low=None
    for i,b in enumerate(bars):
        p=i-PIVOT_RIGHT
        if p >= PIVOT_LEFT:
            ph,pl=pivots_at(bars,p,PIVOT_LEFT,PIVOT_RIGHT)
            if ph: last_high=bars[p].h
            if pl: last_low=bars[p].l
        if i < VOLUME_LENGTH or i == 0: continue
        avg=statistics.mean(x.v for x in bars[i-VOLUME_LENGTH+1:i+1])
        vol_ok=(avg <= 0 or b.v >= VOLUME_MULTIPLE*avg)
        if not vol_ok: continue
        ratio=(b.v/avg) if avg > 0 else None
        if last_high is not None and bars[i-1].c <= last_high < b.c:
            events.append(Signal(1,i,last_high,ratio if ratio is not None else 0.0))
        if last_low is not None and bars[i-1].c >= last_low > b.c:
            events.append(Signal(-1,i,last_low,ratio if ratio is not None else 0.0))
    return events


def block_ci(trades: list[dict], draws: int=1500) -> list[float] | None:
    by_month={}
    for t in trades: by_month.setdefault(t['entry_time'][:7],[]).append(t['net_68bps_pct'])
    months=sorted(by_month)
    if len(months)<4 or len(trades)<12: return None
    rng=random.Random(SEED+len(trades)); vals=[]
    for _ in range(draws):
        sample=[]
        for _ in months: sample.extend(by_month[rng.choice(months)])
        vals.append(statistics.mean(sample))
    vals.sort()
    return [vals[int(.025*(len(vals)-1))],vals[int(.975*(len(vals)-1))]]


def hold_trades(bars: list[Bar], events: list[Signal], symbol: str, horizon: int) -> tuple[list[dict],dict]:
    trades=[]; next_free=-1; overlap=boundary=censored=0
    for e in sorted(events,key=lambda x:x.i):
        entry_i=e.i+1; exit_i=entry_i+horizon-1
        if entry_i >= len(bars) or exit_i >= len(bars):
            censored+=1; continue
        if entry_i <= next_free:
            overlap+=1; continue
        if period(bars[entry_i].t) != period(bars[exit_i].t):
            boundary+=1; continue
        entry=bars[entry_i].o; exit_px=bars[exit_i].c
        gross=e.side*(exit_px/entry-1)*100
        trades.append({'symbol':symbol,'side':'long' if e.side==1 else 'short','horizon_bars':horizon,
                       'period':period(bars[entry_i].t),'signal_time':utc(bars[e.i].t),
                       'entry_time':utc(bars[entry_i].t),'exit_time':utc(bars[exit_i].t),
                       'entry':entry,'exit':exit_px,'volume_ratio':e.volume_ratio,
                       'gross_pct':gross,'net_68bps_pct':gross-COSTS_PCT[0],
                       'net_130bps_pct':gross-COSTS_PCT[1]})
        next_free=exit_i
    return trades,{'overlap_skipped':overlap,'split_boundary_skipped':boundary,'censored':censored}


def summarise(trades: list[dict]) -> dict:
    if not trades: return {'n':0}
    gross=[t['gross_pct'] for t in trades]
    return {'n':len(trades),'gross_mean_pct':statistics.mean(gross),
            'gross_median_pct':statistics.median(gross),
            'win_pct_gross':100*sum(x>0 for x in gross)/len(gross),
            'net_68bps_mean_pct':statistics.mean(t['net_68bps_pct'] for t in trades),
            'net_130bps_mean_pct':statistics.mean(t['net_130bps_pct'] for t in trades),
            'net_68bps_month_bootstrap_95pct':block_ci(trades)}


def test_self() -> None:
    flat=[Bar(i*BAR_SEC,100,101,99,100,1) for i in range(36)]
    rising=flat.copy(); rising[10]=Bar(10*BAR_SEC,100,105,99,100,1)
    rising[21]=Bar(21*BAR_SEC,105,107,104,106,3)
    ev=signal_events(rising)
    assert any(e.side==1 and e.i==21 and e.level==105 for e in ev), 'confirmed pivot plus volume-confirmed close cross fires long'
    quiet=rising.copy(); quiet[21]=Bar(21*BAR_SEC,105,107,104,106,1)
    assert not signal_events(quiet), 'sub-threshold volume suppresses the signal'
    falling=flat.copy(); falling[10]=Bar(10*BAR_SEC,100,101,95,100,1)
    falling[21]=Bar(21*BAR_SEC,95,96,93,94,3)
    ev=signal_events(falling)
    assert any(e.side==-1 and e.i==21 and e.level==95 for e in ev), 'confirmed support break fires short'
    assert pivots_at(rising,10,10,10)==(True,False)
    sample=[Bar(i*BAR_SEC,100,101,99,100+i,1) for i in range(6)]
    t,skips=hold_trades(sample,[Signal(1,0,99,1.5)],'TEST',3)
    assert len(t)==1 and t[0]['horizon_bars']==3 and skips=={'overlap_skipped':0,'split_boundary_skipped':0,'censored':0}
    assert abs(t[0]['gross_pct']-3)<1e-12
    print('SELFTEST PASS: aligned OHLCV, unique confirmed pivots, volume filter, long/short crosses, fixed-horizon next-open fills and split boundaries')


def main() -> None:
    if '--self-test' in sys.argv: test_self(); return
    test_self(); OUT.mkdir(parents=True,exist_ok=True)
    files=sorted(DATA.glob('*USD_240.csv'))
    if not files: raise SystemExit(f'no data files: {DATA}')
    all_trades=[]; manifests=[]; event_counts={}; skips=[]
    for path in files:
        symbol=path.name.removesuffix('_240.csv'); bars=load_bars(path)
        manifests.append({'symbol':symbol,'bars':len(bars),'first':utc(bars[0].t),'last':utc(bars[-1].t),
                          'gaps':sum(bars[i].t-bars[i-1].t!=BAR_SEC for i in range(1,len(bars))),
                          'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
        for run in continuous_runs(bars):
            if len(run) < 40: continue
            events=signal_events(run)
            for e in events:
                key=(period(run[e.i].t),'long' if e.side==1 else 'short')
                event_counts[key]=event_counts.get(key,0)+1
            for horizon in HORIZONS:
                trades,stats=hold_trades(run,events,symbol,horizon)
                all_trades.extend(trades)
                skips.append({'symbol':symbol,'horizon_bars':horizon,**stats})
    cols=['symbol','side','horizon_bars','period','signal_time','entry_time','exit_time','entry','exit','volume_ratio','gross_pct','net_68bps_pct','net_130bps_pct']
    with (OUT/'trades.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=cols); w.writeheader(); w.writerows(all_trades)
    with (OUT/'manifest.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=['symbol','bars','first','last','gaps','sha256']); w.writeheader(); w.writerows(manifests)
    summary={}
    for horizon in HORIZONS:
        for side in ('long','short'):
            for split in ('train','validation','holdout'):
                ts=[t for t in all_trades if t['horizon_bars']==horizon and t['side']==side and t['period']==split]
                summary[f'{horizon}|{side}|{split}']=summarise(ts)
    payload={'generated_utc':datetime.now(timezone.utc).isoformat(),'data_dir':str(DATA),
             'bar_interval_seconds':BAR_SEC,'published_defaults':{'pivot_left_right':10,'volume_sma_length':20,'minimum_volume_ratio':1.2},
             'horizons_bars':list(HORIZONS),'costs_assumed_round_trip_pct':list(COSTS_PCT),
             'split_utc':{'train_before':'2023-01-01','validation_before':'2025-01-01','holdout_from':'2025-01-01'},
             'integrity':manifests,'signal_counts':{f'{k[0]}|{k[1]}':v for k,v in sorted(event_counts.items())},
             'trades':summary,'trade_rows':len(all_trades),'skip_counts':skips}
    (OUT/'summary.json').write_text(json.dumps(payload,indent=2)+'\n')
    print('DATA',len(manifests),'markets',sum(x['bars'] for x in manifests),'bars; total gaps',sum(x['gaps'] for x in manifests))
    for x in manifests: print('DATASET',x['symbol'],x['bars'],x['first'],x['last'],'gaps',x['gaps'],'sha256',x['sha256'])
    print('SIGNALS',payload['signal_counts'])
    for k,x in summary.items():
        if x.get('n',0): print('TRADE',k,'n',x['n'],'gross',round(x['gross_mean_pct'],3),'win',round(x['win_pct_gross'],1),'net68',round(x['net_68bps_mean_pct'],3),'net130',round(x['net_130bps_mean_pct'],3),'CI68',x['net_68bps_month_bootstrap_95pct'])
    print('LEDGER',OUT/'trades.csv','MANIFEST',OUT/'manifest.csv','SUMMARY',OUT/'summary.json')

if __name__=='__main__': main()
