#!/usr/bin/env python3
"""Reproducible, research-only tests of two new TradingView page-3 mechanisms.

Sources: TradingView scripts lL1q5Cq8 (graded BOS/CHoCH) and Tl7h2xfX (Auto
Fibonacci Reaction Profile). Python standard library only. Reads Kraken's
archived 4-hour OHLCV files; no orders or network access.
"""
from __future__ import annotations
import csv, hashlib, json, math, random, statistics, sys
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from pathlib import Path

DATA = Path('/root/candlestick-research/data/raw/kraken')
OUT = Path('/root/tvcheck/batch25')
BAR_SEC = 14_400
COSTS_PCT = (0.68, 1.30)  # assumed all-in round trip, not a verified Kraken tier
TRAIN_END = 1_672_531_200  # 2023-01-01T00:00:00Z
HOLDOUT_START = 1_735_689_600  # 2025-01-01T00:00:00Z
SEED = 20261231

@dataclass(frozen=True)
class Bar:
    t: int; o: float; h: float; l: float; c: float; v: float

@dataclass(frozen=True)
class Event:
    candidate: str
    group: str
    side: int
    i: int
    target: float
    stop: float
    horizon: int | None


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

def atr_rma(bars: list[Bar], n: int=14) -> list[float | None]:
    tr=[]
    for i,b in enumerate(bars):
        tr.append(b.h-b.l if i==0 else max(b.h-b.l,abs(b.h-bars[i-1].c),abs(b.l-bars[i-1].c)))
    out=[None]*len(bars)
    if len(bars) < n: return out
    value=sum(tr[:n])/n; out[n-1]=value
    for i in range(n,len(bars)):
        value=(value*(n-1)+tr[i])/n; out[i]=value
    return out

def pivots_at(bars: list[Bar], center: int, left: int, right: int) -> tuple[bool,bool]:
    """Confirmed, unique-extreme pivot; tied highs/lows are rejected conservatively."""
    if center-left < 0 or center+right >= len(bars): return False,False
    window=bars[center-left:center+right+1]
    hi=bars[center].h; lo=bars[center].l
    ph=all(hi > x.h for k,x in enumerate(window) if k != left)
    pl=all(lo < x.l for k,x in enumerate(window) if k != left)
    return ph,pl

def fib_zone(start: float, end: float, shallow: float=.5, deep: float=.618) -> tuple[float,float]:
    a=end+(start-end)*shallow; b=end+(start-end)*deep
    return min(a,b),max(a,b)

def fib_events(bars: list[Bar]) -> list[Event]:
    left=right=5; max_leg=120; lo_frac=.5; hi_frac=.618; horizon=15; stop_extra=.1
    events=[]; last_low=None; last_high=None; leg_dir=0; leg_start=leg_end=None; leg_born=-1; used=False
    for i,b in enumerate(bars):
        p=i-right
        ph=pl=False
        if p>=left: ph,pl=pivots_at(bars,p,left,right)
        # Match the published script: simultaneous high+low pivots are ignored.
        if pl and not ph:
            last_low=(bars[p].l,p)
            if last_high is not None and last_high[1] < p and p-last_high[1] <= max_leg and last_high[0] > bars[p].l:
                leg_dir=-1; leg_start=last_high[0]; leg_end=bars[p].l; leg_born=i; used=False
        elif ph and not pl:
            last_high=(bars[p].h,p)
            if last_low is not None and last_low[1] < p and p-last_low[1] <= max_leg and last_low[0] < bars[p].h:
                leg_dir=1; leg_start=last_low[0]; leg_end=bars[p].h; leg_born=i; used=False
        if leg_dir == 0 or i <= leg_born or used or i == 0: continue
        bottom,top=fib_zone(leg_start,leg_end,lo_frac,hi_frac)
        inside=bottom <= b.c <= top
        from_end=bars[i-1].c > top if leg_dir == 1 else bars[i-1].c < bottom
        if inside and from_end:
            stop=leg_start+(leg_start-leg_end)*stop_extra
            events.append(Event('fib_reaction','up_leg' if leg_dir==1 else 'down_leg',leg_dir,i,leg_end,stop,horizon))
            used=True
    return events

GROUPS=('BOS strong','BOS weak','CHoCH strong','CHoCH weak')
def structure_events(bars: list[Bar]) -> list[Event]:
    left=right=8; strong_body=1.0; distance=1.5
    atr=atr_rma(bars,14); events=[]; last_high=None; last_low=None; trend=0
    for i,b in enumerate(bars):
        a=atr[i]
        if a is None: continue
        # Break checks precede swing insertion, as in the Pine source.
        side=0; choch=False
        if last_high is not None and not last_high[2] and b.c > last_high[0]:
            side=1; choch=(trend==-1); last_high=(last_high[0],last_high[1],True); trend=1
        elif last_low is not None and not last_low[2] and b.c < last_low[0]:
            side=-1; choch=(trend==1); last_low=(last_low[0],last_low[1],True); trend=-1
        if side:
            strong=abs(b.c-b.o) >= strong_body*a
            group=('CHoCH' if choch else 'BOS')+(' strong' if strong else ' weak')
            events.append(Event('graded_structure',group,side,i,b.c+side*distance*a,b.c-side*distance*a,None))
        p=i-right
        if p>=left:
            ph,pl=pivots_at(bars,p,left,right)
            if ph: last_high=(bars[p].h,p,False)
            if pl: last_low=(bars[p].l,p,False)
    return events

def source_outcome(bars: list[Bar], e: Event) -> str:
    end=min(len(bars),e.i+(e.horizon or (len(bars)-e.i-1))+1)
    for j in range(e.i+1,end):
        b=bars[j]
        if e.candidate=='fib_reaction':
            goal=b.c>=e.target if e.side==1 else b.c<=e.target
            fail=b.c<=e.stop if e.side==1 else b.c>=e.stop
            if goal: return 'goal'
            if fail: return 'fail'
            if e.horizon is not None and j-e.i>=e.horizon: return 'time'
        else:
            back=b.l<=e.stop if e.side==1 else b.h>=e.stop
            ahead=b.h>=e.target if e.side==1 else b.l<=e.target
            if back: return 'fail'  # if both barriers hit in one candle, source counts against the break
            if ahead: return 'goal'
    return 'pending'

def bracket_exit(b: Bar, e: Event) -> tuple[float,str] | None:
    if e.side==1:
        stop_hit=b.l<=e.stop; goal_hit=b.h>=e.target
        if stop_hit: return min(b.o,e.stop),'stop'
        if goal_hit: return max(b.o,e.target),'goal'
    else:
        stop_hit=b.h>=e.stop; goal_hit=b.l<=e.target
        if stop_hit: return max(b.o,e.stop),'stop'
        if goal_hit: return min(b.o,e.target),'goal'
    return None

def execute_nonoverlap(bars: list[Bar], events: list[Event], symbol: str) -> tuple[list[dict],dict]:
    trades=[]; next_free=-1; skipped_overlap=stale=censored=0
    for e in sorted(events,key=lambda z:z.i):
        entry_i=e.i+1
        if entry_i >= len(bars): censored+=1; continue
        if entry_i <= next_free: skipped_overlap+=1; continue
        entry=bars[entry_i].o
        if (e.side==1 and not e.stop < entry < e.target) or (e.side==-1 and not e.target < entry < e.stop):
            stale+=1; continue
        last_i=e.i+e.horizon if e.horizon is not None else len(bars)-1
        last_i=min(last_i,len(bars)-1)
        result=None; exit_i=None; reason=''
        for j in range(entry_i,last_i+1):
            hit=bracket_exit(bars[j],e)
            if hit:
                px,reason=hit; result=(px,reason); exit_i=j; break
            if e.horizon is not None and j-e.i>=e.horizon:
                # The source observes the 15th close; execute the expiry at next open.
                if j+1 < len(bars): result=(bars[j+1].o,'time'); exit_i=j+1
                break
        if result is None:
            censored+=1; continue
        exit_px,reason=result
        gross=e.side*(exit_px/entry-1)*100
        trades.append({'symbol':symbol,'candidate':e.candidate,'group':e.group,'side':'long' if e.side==1 else 'short',
                       'signal_time':utc(bars[e.i].t),'entry_time':utc(bars[entry_i].t),'exit_time':utc(bars[exit_i].t),
                       'entry':entry,'exit':exit_px,'reason':reason,'hold_bars':exit_i-entry_i,'gross_pct':gross,
                       'net_68bps_pct':gross-COSTS_PCT[0],'net_130bps_pct':gross-COSTS_PCT[1]})
        next_free=exit_i
    return trades,{'overlap_skipped':skipped_overlap,'stale_entry_skipped':stale,'censored':censored}

def mean_or_none(xs): return statistics.mean(xs) if xs else None
def bootstrap_month_ci(trades: list[dict], key: str, draws: int=1500):
    grouped={}
    for t in trades:
        month=t['entry_time'][:7]; grouped.setdefault(month,[]).append(t[key])
    months=sorted(grouped)
    if len(months)<4 or len(trades)<12: return None
    rng=random.Random(SEED+sum(map(ord,key))+len(trades)); vals=[]
    for _ in range(draws):
        sample=[]
        for _ in months: sample.extend(grouped[rng.choice(months)])
        if sample: vals.append(statistics.mean(sample))
    vals.sort(); return [vals[int(.025*(len(vals)-1))],vals[int(.975*(len(vals)-1))]]

def summarise(trades: list[dict]) -> dict:
    if not trades: return {'n':0}
    g=[t['gross_pct'] for t in trades]; n68=[t['net_68bps_pct'] for t in trades]; n130=[t['net_130bps_pct'] for t in trades]
    return {'n':len(trades),'gross_mean_pct':mean_or_none(g),'gross_median_pct':statistics.median(g),
            'win_pct_gross':100*sum(x>0 for x in g)/len(g),'net_68bps_mean_pct':mean_or_none(n68),
            'net_130bps_mean_pct':mean_or_none(n130),'net_68bps_month_bootstrap_95pct':bootstrap_month_ci(trades,'net_68bps_pct')}

def test_self():
    flat=[Bar(i*BAR_SEC,100,101,99,100,1) for i in range(16)]
    a=atr_rma(flat,14); assert a[12] is None and abs(a[13]-2)<1e-12 and abs(a[14]-2)<1e-12
    pattern=[Bar(i*BAR_SEC,100,hi,lo,100,1) for i,(hi,lo) in enumerate([(101,99),(102,98),(110,99),(103,98),(102,99)])]
    assert pivots_at(pattern,2,2,2)==(True,False)
    assert fib_zone(100,200)==(138.2,150.0)
    ev=Event('fib_reaction','up_leg',1,0,110,90,2)
    up=[Bar(i*BAR_SEC,100,111,99,111 if i==1 else 100,1) for i in range(4)]
    assert source_outcome(up,ev)=='goal'
    dn=[Bar(i*BAR_SEC,100,101,89,89 if i==1 else 100,1) for i in range(4)]
    assert source_outcome(dn,ev)=='fail'
    timeout=[Bar(i*BAR_SEC,100,101,99,100,1) for i in range(4)]
    assert source_outcome(timeout,ev)=='time'
    assert len(continuous_runs([flat[0],Bar(2*BAR_SEC,100,101,99,100,1)]))==2
    trade_bars=[Bar(0,100,100,100,100,1),Bar(BAR_SEC,100,111,99,111,1),Bar(2*BAR_SEC,112,113,111,112,1)]
    t,stats=execute_nonoverlap(trade_bars,[ev],'TEST')
    assert len(t)==1 and t[0]['reason']=='goal' and abs(t[0]['gross_pct']-10)<1e-12
    assert stats=={'overlap_skipped':0,'stale_entry_skipped':0,'censored':0}
    stale=[Bar(0,100,100,100,100,1),Bar(BAR_SEC,111,112,110,111,1)]
    tt,_=execute_nonoverlap(stale,[ev],'TEST'); assert not tt
    assert GROUPS==('BOS strong','BOS weak','CHoCH strong','CHoCH weak')
    print('SELFTEST PASS: OHLCV, RMA ATR, confirmed pivots, fib levels, source outcomes, conservative fills, stale entry and gap split')

def main():
    if '--self-test' in sys.argv: test_self(); return
    test_self(); OUT.mkdir(parents=True,exist_ok=True)
    files=sorted(DATA.glob('*USD_240.csv'))
    if not files: raise SystemExit(f'no data files: {DATA}')
    all_trades=[]; events_by={}; outcomes_by={}; integrity=[]; runlog=[]
    for path in files:
        sym=path.name.removesuffix('_240.csv')
        bars=load_bars(path); gaps=sum(bars[i].t-bars[i-1].t!=BAR_SEC for i in range(1,len(bars)))
        digest=hashlib.sha256(path.read_bytes()).hexdigest()
        integrity.append({'symbol':sym,'bars':len(bars),'first':utc(bars[0].t),'last':utc(bars[-1].t),'gaps':gaps,'sha256':digest})
        for run in continuous_runs(bars):
            if len(run)<40: continue
            evs=fib_events(run)+structure_events(run)
            for e in evs:
                key=(e.candidate,e.group,'long' if e.side==1 else 'short',period(run[e.i].t))
                outcomes_by.setdefault(key,[]).append(source_outcome(run,e))
            for candidate, group, chosen in [
                ('fib_reaction','all',[e for e in evs if e.candidate=='fib_reaction']),
                ('graded_structure','all',[e for e in evs if e.candidate=='graded_structure']),
                *[('graded_structure',g,[e for e in evs if e.candidate=='graded_structure' and e.group==g]) for g in GROUPS]
            ]:
                # Group-specific rows are separate diagnostics from the combined structure stream.
                trades,skips=execute_nonoverlap(run,chosen,sym)
                for t in trades:
                    t['candidate_group']=t['group'] if candidate=='fib_reaction' else group; t['period']=period(int(datetime.fromisoformat(t['entry_time'].replace('Z','+00:00')).timestamp()))
                all_trades.extend(trades)
                runlog.append({'symbol':sym,'candidate':candidate,'group':group,**skips,'trades':len(trades)})
    # The combined structure stream and its four diagnostic subsets are intentionally separate ledgers.
    with (OUT/'trades.csv').open('w',newline='') as f:
        cols=['symbol','candidate','candidate_group','group','side','period','signal_time','entry_time','exit_time','entry','exit','reason','hold_bars','gross_pct','net_68bps_pct','net_130bps_pct']
        w=csv.DictWriter(f,fieldnames=cols); w.writeheader(); w.writerows(all_trades)
    summary={}
    for cand in ('fib_reaction','graded_structure'):
        groups=['up_leg','down_leg'] if cand=='fib_reaction' else ['all',*GROUPS]
        for group in groups:
            for side in ('long','short'):
                for split in ('train','validation','holdout'):
                    ts=[t for t in all_trades if t['candidate']==cand and t['candidate_group']==group and t['side']==side and t['period']==split]
                    summary['|'.join((cand,group,side,split))]=summarise(ts)
    source={}
    for (cand,group,side,split),xs in sorted(outcomes_by.items()):
        source['|'.join((cand,group,side,split))]={'signals':len(xs),'goal':xs.count('goal'),'fail':xs.count('fail'),'time':xs.count('time'),'pending':xs.count('pending'),
          'resolved_goal_pct':100*xs.count('goal')/(xs.count('goal')+xs.count('fail')) if xs.count('goal')+xs.count('fail') else None}
    payload={'generated_utc':datetime.now(timezone.utc).isoformat(),'data_dir':str(DATA),'bar_interval_seconds':BAR_SEC,'costs_assumed_round_trip_pct':list(COSTS_PCT),
             'split_utc':{'train_before':'2023-01-01','validation_before':'2025-01-01','holdout_from':'2025-01-01'},
             'integrity':integrity,'source_outcomes':source,'trades':summary,'trade_rows':len(all_trades),'runlog':runlog}
    (OUT/'summary.json').write_text(json.dumps(payload,indent=2)+'\n')
    print('DATA',len(integrity),'markets',sum(x['bars'] for x in integrity),'bars', 'files through',max(x['last'] for x in integrity))
    for x in integrity: print('DATASET',x['symbol'],x['bars'],x['first'],x['last'],'gaps',x['gaps'],'sha256',x['sha256'])
    print('EVENT OUTCOMES: exact source-style target/failure rules; all signals (may overlap)')
    for k,x in source.items():
        if x['signals']: print('EVENT',k,'n',x['signals'],'goal/fail/time/pending',x['goal'],x['fail'],x['time'],x['pending'],'goal_pct_resolved',None if x['resolved_goal_pct'] is None else round(x['resolved_goal_pct'],2))
    print('NON-OVERLAPPING TRADES: entry next open; stop-first on same candle; fees are assumed, not verified; trade rows in trades.csv')
    for k,x in summary.items():
        if x.get('n',0): print('TRADE',k,'n',x['n'],'gross_mean',round(x['gross_mean_pct'],3),'win',round(x['win_pct_gross'],1),'net68',round(x['net_68bps_mean_pct'],3),'net130',round(x['net_130bps_mean_pct'],3),'CI68',x['net_68bps_month_bootstrap_95pct'])
    print('LEDGER',OUT/'trades.csv','SUMMARY',OUT/'summary.json')

if __name__=='__main__': main()
