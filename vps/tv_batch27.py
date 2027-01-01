#!/usr/bin/env python3
"""Research-only first-retest study of a TradingView supply/demand zone script.

Source: Supply & Demand Zones [PriceStructureLab]. Uses its published ATR,
base, departure, first-touch, depth, reaction, break and observation-window
rules. Standard library only; no orders or external dependencies.
"""
from __future__ import annotations
import csv, hashlib, json, random, statistics, sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

DATA = Path('/root/candlestick-research/data/raw/kraken')
OUT = Path('/root/tvcheck/batch27')
BAR_SEC = 14_400
ATR_LENGTH = 14
BASE_MAX_BARS = 3
BASE_MAX_RANGE_ATR = 1.1
OPEN_TOLERANCE_ATR = 0.1
DEPARTURE_BODY_ATR = 0.8
DEPARTURE_CLOSE_ATR = 0.5
REACTION_ATR = 1.0  # example in source description: 1 ATR beyond near edge
FIRST_TOUCH_BARS = 180
OBSERVATION_FOLLOWUP_BARS = 10  # contact close plus next 10 closes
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

@dataclass
class Zone:
    zone_id: int
    side: int  # +1 demand / long; -1 supply / short
    born_i: int
    lo: float
    hi: float
    atr: float
    first_touch_i: int | None = None
    live: bool = True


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
            b=Bar(int(row[0]),*map(float,row[1:6]))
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


def atr_rma(bars: list[Bar], n: int=ATR_LENGTH) -> list[float | None]:
    tr=[]
    for i,b in enumerate(bars):
        tr.append(b.h-b.l if i==0 else max(b.h-b.l,abs(b.h-bars[i-1].c),abs(b.l-bars[i-1].c)))
    out=[None]*len(bars)
    if len(bars)<n: return out
    value=sum(tr[:n])/n; out[n-1]=value
    for i in range(n,len(bars)):
        value=(value*(n-1)+tr[i])/n; out[i]=value
    return out


def zone_from_departure(bars: list[Bar], atr: list[float | None], i: int) -> Zone | None:
    """Use the longest valid 1-3 bar base immediately before departure."""
    if i < BASE_MAX_BARS or i == 0 or atr[i-1] is None or atr[i-1] <= 0: return None
    a=atr[i-1]; departure=bars[i]; span=departure.h-departure.l
    if span <= 0 or abs(departure.c-departure.o) < DEPARTURE_BODY_ATR*a: return None
    close_location=(departure.c-departure.l)/span
    chosen=None
    for n in range(BASE_MAX_BARS,0,-1):
        block=bars[i-n:i]
        lo=min(b.l for b in block); hi=max(b.h for b in block); width=hi-lo
        if 0 < width <= BASE_MAX_RANGE_ATR*a:
            chosen=(lo,hi); break
    if chosen is None: return None
    lo,hi=chosen
    if not lo-OPEN_TOLERANCE_ATR*a <= departure.o <= hi+OPEN_TOLERANCE_ATR*a: return None
    if departure.c >= hi+DEPARTURE_CLOSE_ATR*a and close_location >= 0.75:
        return Zone(0,1,i,lo,hi,a)
    if departure.c <= lo-DEPARTURE_CLOSE_ATR*a and close_location <= 0.25:
        return Zone(0,-1,i,lo,hi,a)
    return None


def overlaps(a: Zone, b: Zone) -> bool:
    return a.lo <= b.hi and b.lo <= a.hi


def touches(z: Zone, b: Bar) -> bool:
    return b.l <= z.hi and b.h >= z.lo


def deep_touch(z: Zone, b: Bar) -> bool:
    midpoint=(z.lo+z.hi)/2
    return b.l <= midpoint if z.side==1 else b.h >= midpoint


def gapped_across(z: Zone, prev: Bar, current: Bar) -> bool:
    return (prev.c > z.hi and current.h < z.lo) or (prev.c < z.lo and current.l > z.hi)


def first_outcome(bars: list[Bar], z: Zone, touch_i: int) -> tuple[str,int] | None:
    end=touch_i+OBSERVATION_FOLLOWUP_BARS
    if end >= len(bars): return None
    target=z.hi+REACTION_ATR*z.atr if z.side==1 else z.lo-REACTION_ATR*z.atr
    for j in range(touch_i,end+1):
        c=bars[j].c
        reacted=(c >= target) if z.side==1 else (c <= target)
        broken=(c < z.lo) if z.side==1 else (c > z.hi)
        if reacted: return 'react',j-touch_i
        if broken: return 'break',j-touch_i
    return 'time',OBSERVATION_FOLLOWUP_BARS


def unresolved_at_touch(z: Zone, b: Bar) -> bool:
    target=z.hi+REACTION_ATR*z.atr if z.side==1 else z.lo-REACTION_ATR*z.atr
    reacted=(b.c >= target) if z.side==1 else (b.c <= target)
    broken=(b.c < z.lo) if z.side==1 else (b.c > z.hi)
    return not (reacted or broken)


def scan_run(bars: list[Bar], symbol: str) -> tuple[list[dict],dict]:
    atr=atr_rma(bars); zones=[]; events=[]; next_id=1
    stats={'zones_created':0,'overlap_skipped':0,'gap_skipped':0,'no_first_touch_by_180':0,
           'first_touches_pending':0,'split_boundary_skipped':0}
    for i,b in enumerate(bars):
        prev=bars[i-1] if i else None
        # Update older zones before considering a new departure on this candle.
        for z in zones:
            if not z.live or i <= z.born_i: continue
            if z.first_touch_i is None and i-z.born_i > FIRST_TOUCH_BARS:
                if i-z.born_i == FIRST_TOUCH_BARS+1:
                    stats['no_first_touch_by_180']+=1
                z.live=False
                continue
            if z.first_touch_i is None and prev is not None and gapped_across(z,prev,b):
                z.live=False; stats['gap_skipped']+=1; continue
            if z.first_touch_i is None and i-z.born_i <= FIRST_TOUCH_BARS and touches(z,b):
                z.first_touch_i=i
                if i+OBSERVATION_FOLLOWUP_BARS >= len(bars):
                    stats['first_touches_pending']+=1
                else:
                    if period(bars[i].t) != period(bars[i+OBSERVATION_FOLLOWUP_BARS].t):
                        stats['split_boundary_skipped']+=1
                    else:
                        outcome,offset=first_outcome(bars,z,i)  # complete by the guard above
                        events.append({'symbol':symbol,'side':'long' if z.side==1 else 'short',
                                       'depth':'deep' if deep_touch(z,b) else 'shallow',
                                       'period':period(b.t),'zone_id':z.zone_id,
                                       'zone_time':utc(bars[z.born_i].t),'touch_time':utc(b.t),
                                       'zone_low':z.lo,'zone_high':z.hi,'frozen_atr':z.atr,
                                       'zone_width_atr':(z.hi-z.lo)/z.atr,'outcome':outcome,
                                       'outcome_offset':offset,
                                       'unresolved_at_touch':unresolved_at_touch(z,b)})
            broken=(b.c < z.lo) if z.side==1 else (b.c > z.hi)
            if broken: z.live=False
        candidate=zone_from_departure(bars,atr,i)
        if candidate is None: continue
        if any(z.live and z.side==candidate.side and overlaps(z,candidate) for z in zones):
            stats['overlap_skipped']+=1; continue
        candidate.zone_id=next_id; next_id+=1; zones.append(candidate); stats['zones_created']+=1
    return events,stats


def bootstrap_reaction_ci(events: list[dict], draws: int=2000) -> list[float] | None:
    by_month={}
    for e in events:
        month=e['touch_time'][:7]
        by_month.setdefault(month,[]).append(1 if e['outcome']=='react' else 0)
    months=sorted(by_month)
    if len(months)<4 or len(events)<12: return None
    rng=random.Random(SEED+len(events)); vals=[]
    for _ in range(draws):
        sample=[]
        for _ in months: sample.extend(by_month[rng.choice(months)])
        vals.append(100*sum(sample)/len(sample))
    vals.sort()
    return [vals[int(.025*(len(vals)-1))],vals[int(.975*(len(vals)-1))]]


def metrics(events: list[dict]) -> dict:
    n=len(events)
    if not n: return {'n':0}
    count={k:sum(e['outcome']==k for e in events) for k in ('react','break','time')}
    return {'n':n,**count,'react_pct_including_timeouts':100*count['react']/n,
            'react_pct_of_resolved':100*count['react']/(count['react']+count['break']) if count['react']+count['break'] else None,
            'monthly_block_ci95_react_pct':bootstrap_reaction_ci(events)}


def test_self() -> None:
    flat=[Bar(i*BAR_SEC,100,101,99,100,1) for i in range(16)]
    atr=atr_rma(flat,14)
    assert atr[12] is None and abs(atr[13]-2)<1e-12
    base=[Bar(i*BAR_SEC,100,100.4,99.6,100,1) for i in range(3)]
    demand=base+[Bar(3*BAR_SEC,100,101.1,99.9,101,1)]
    a=[None,None,1.0,1.0]
    zd=zone_from_departure(demand,a,3)
    assert zd is not None and zd.side==1 and zd.lo==99.6 and zd.hi==100.4
    supply=base+[Bar(3*BAR_SEC,100,100.1,98.9,99,1)]
    zs=zone_from_departure(supply,a,3)
    assert zs is not None and zs.side==-1 and zs.lo==99.6 and zs.hi==100.4
    assert not deep_touch(zd,Bar(4*BAR_SEC,100,100.3,100.1,100.2,1))
    assert deep_touch(zd,Bar(4*BAR_SEC,100,100.3,99.9,100.0,1))
    obs=[Bar(i*BAR_SEC,100,100.5,100.0,100.2,1) for i in range(12)]
    obs[2]=Bar(2*BAR_SEC,100.2,101.5,100.1,101.5,1)
    assert first_outcome(obs,zd,1)==('react',1)
    obs[2]=Bar(2*BAR_SEC,99.8,100.1,99.5,99.5,1)
    assert first_outcome(obs,zd,1)==('break',1)
    assert unresolved_at_touch(zd,Bar(4*BAR_SEC,100,100.3,100.1,100.2,1))
    assert overlaps(zd,Zone(2,1,4,100.3,101,1))
    no_touch=[Bar(i*BAR_SEC,100,100.4,99.6,100,1) for i in range(14)]
    no_touch += [Bar(14*BAR_SEC,100,101.1,99.9,101,1)]
    no_touch += [Bar(i*BAR_SEC,101,101.1,100.9,101,1) for i in range(15,196)]
    _, expiry_stats=scan_run(no_touch,'TEST')
    assert expiry_stats['zones_created']==1 and expiry_stats['no_first_touch_by_180']==1
    print('SELFTEST PASS: OHLCV, RMA ATR, compact base/departure zones, long/short symmetry, shallow/deep touch, first-outcome window, overlap priority and one-time expiry accounting')


def main() -> None:
    if '--self-test' in sys.argv: test_self(); return
    test_self(); OUT.mkdir(parents=True,exist_ok=True)
    files=sorted(DATA.glob('*USD_240.csv'))
    if not files: raise SystemExit(f'no data files: {DATA}')
    manifest=[]; all_events=[]; totals={}
    for path in files:
        symbol=path.name.removesuffix('_240.csv'); bars=load_bars(path)
        manifest.append({'symbol':symbol,'bars':len(bars),'first':utc(bars[0].t),'last':utc(bars[-1].t),
                         'gaps':sum(bars[i].t-bars[i-1].t!=BAR_SEC for i in range(1,len(bars))),
                         'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
        for run in continuous_runs(bars):
            if len(run)<ATR_LENGTH+BASE_MAX_BARS+OBSERVATION_FOLLOWUP_BARS: continue
            events,stats=scan_run(run,symbol); all_events.extend(events)
            for k,v in stats.items(): totals[k]=totals.get(k,0)+v
    event_cols=['symbol','side','depth','period','zone_id','zone_time','touch_time','zone_low','zone_high','frozen_atr','zone_width_atr','outcome','outcome_offset','unresolved_at_touch']
    with (OUT/'events.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=event_cols); w.writeheader(); w.writerows(all_events)
    with (OUT/'manifest.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=['symbol','bars','first','last','gaps','sha256']); w.writeheader(); w.writerows(manifest)
    summary={}
    for split in ('train','validation','holdout'):
        for side in ('long','short'):
            for depth in ('all','shallow','deep'):
                group=[e for e in all_events if e['period']==split and e['side']==side and (depth=='all' or e['depth']==depth)]
                summary[f'{split}|{side}|{depth}|all_visits']=metrics(group)
                unresolved=[e for e in group if e['unresolved_at_touch']]
                summary[f'{split}|{side}|{depth}|unresolved_only']=metrics(unresolved)
    payload={'generated_utc':datetime.now(timezone.utc).isoformat(),'data_dir':str(DATA),
             'bar_interval_seconds':BAR_SEC,'published_rule_translation':{'atr_length':14,'base_bars':1-3,
             'base_max_range_atr':1.1,'open_tolerance_atr':0.1,'departure_body_atr':0.8,
             'departure_close_distance_atr':0.5,'reaction_distance_frozen_atr':REACTION_ATR,
             'first_touch_bars':FIRST_TOUCH_BARS,'observation_closes_including_contact':OBSERVATION_FOLLOWUP_BARS+1},
             'split_utc':{'train_before':'2023-01-01','validation_before':'2025-01-01','holdout_from':'2025-01-01'},
             'integrity':manifest,'zone_event_totals':totals,'event_rows':len(all_events),'metrics':summary}
    (OUT/'summary.json').write_text(json.dumps(payload,indent=2)+'\n')
    print('DATA',len(manifest),'markets',sum(x['bars'] for x in manifest),'bars; total gaps',sum(x['gaps'] for x in manifest))
    for x in manifest: print('DATASET',x['symbol'],x['bars'],x['first'],x['last'],'gaps',x['gaps'],'sha256',x['sha256'])
    print('ZONE_TOTALS',totals,'EVENT_ROWS',len(all_events))
    for k,v in summary.items():
        if v.get('n',0): print('EVENT',k,'n',v['n'],'react/break/time',v['react'],v['break'],v['time'],'react_pct',round(v['react_pct_including_timeouts'],2),'CI',v['monthly_block_ci95_react_pct'])
    print('LEDGER',OUT/'events.csv','MANIFEST',OUT/'manifest.csv','SUMMARY',OUT/'summary.json')

if __name__=='__main__': main()
