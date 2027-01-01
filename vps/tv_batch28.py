#!/usr/bin/env python3
"""Research-only round-number level study with an offset-grid control.

Translation of Round Numbers, Psychological Levels & Reaction Stats [LunqFX].
This measures held/broke events, not trade P&L or a live strategy.
"""
from __future__ import annotations
import csv, hashlib, json, math, random, sys
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

DATA = Path('/root/candlestick-research/data/raw/kraken')
OUT = Path('/root/tvcheck/batch28')
BAR_SEC = 14_400
ATR_LENGTH = 14
SETTLE_BARS = 60
REACTION_ATR = 1.0
TRAIN_END = 1_672_531_200  # 2023-01-01T00:00:00Z
HOLDOUT_START = 1_735_689_600  # 2025-01-01T00:00:00Z
SEED = 20270105

@dataclass(frozen=True)
class Bar:
    t: int
    o: float
    h: float
    l: float
    c: float
    v: float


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


def daily_atr_by_date(bars: list[Bar]) -> dict[date,float]:
    grouped={}
    for b in bars:
        dt=datetime.fromtimestamp(b.t,timezone.utc)
        grouped.setdefault(dt.date(),[]).append(b)
    daily=[]
    expected=[0,4,8,12,16,20]
    for d,items in sorted(grouped.items()):
        hours=[datetime.fromtimestamp(b.t,timezone.utc).hour for b in items]
        if len(items)==6 and hours==expected:
            daily.append((d,Bar(items[0].t,items[0].o,max(x.h for x in items),min(x.l for x in items),items[-1].c,sum(x.v for x in items))))
    # A daily ATR state may only cross consecutive complete UTC days.
    out={}
    start=0
    for i in range(1,len(daily)+1):
        if i==len(daily) or daily[i][0]-daily[i-1][0] != timedelta(days=1):
            seq=[x[1] for x in daily[start:i]]
            vals=atr_rma(seq)
            for j,value in enumerate(vals):
                if value is not None: out[daily[start+j][0]]=value
            start=i
    return out


def nearest_power10(value: float) -> float:
    if not math.isfinite(value) or value<=0: raise ValueError(f'invalid daily ATR for step: {value}')
    return 10.0 ** math.floor(math.log10(value)+0.5)


def round_tier(index: int) -> str:
    r=index%4
    return 'big' if r==0 else ('half' if r==2 else 'quarter')


def levels_touched(b: Bar, prev_close: float, big_step: float, kind: str) -> list[tuple[float,str,str]]:
    """Return intersected grid levels and the side price approached from."""
    q=big_step/4.0
    eps=1e-12
    if kind=='round':
        lo=math.ceil(b.l/q-eps); hi=math.floor(b.h/q+eps)
        candidates=((n*q,round_tier(n)) for n in range(lo,hi+1))
    else:
        lo=math.ceil(b.l/q-0.5-eps); hi=math.floor(b.h/q-0.5+eps)
        candidates=(( (n+0.5)*q, 'control') for n in range(lo,hi+1))
    out=[]
    for level,tier in candidates:
        if prev_close < level: approach='from_below'
        elif prev_close > level: approach='from_above'
        else: continue
        out.append((level,tier,approach))
    return out


def settled_outcome(close: float, level: float, distance: float, approach: str) -> str | None:
    # Close-only thresholds avoid guessing the order of intrabar high/low moves.
    if approach=='from_below':
        if close <= level-distance: return 'held'
        if close >= level+distance: return 'broke'
    else:
        if close >= level+distance: return 'held'
        if close <= level-distance: return 'broke'
    return None


def event_record(e: dict) -> dict:
    fields=('symbol','grid','tier','approach','period','touch_time','level','big_step','frozen_atr','outcome','outcome_offset')
    return {k:e[k] for k in fields}


def scan_run(bars: list[Bar], symbol: str) -> tuple[list[dict],dict]:
    htf_atr=daily_atr_by_date(bars); atr=atr_rma(bars)
    active={}; events=[]
    stats={'round_touches_started':0,'control_touches_started':0,'held':0,'broke':0,
           'unsettled_60':0,'pending_at_run_end':0,'split_boundary_skipped':0}
    for i,b in enumerate(bars):
        p=period(b.t); resolved_keys=set()
        # Resolve older touch observations before allowing another visit at a level.
        for key,e in list(active.items()):
            if p != e['period']:
                stats['split_boundary_skipped']+=1; del active[key]; resolved_keys.add(key); continue
            result=settled_outcome(b.c,e['level'],e['reaction_distance'],e['approach'])
            age=i-e['touch_i']
            if result is not None:
                e['outcome']=result; e['outcome_offset']=age
                events.append(event_record(e)); stats[result]+=1; del active[key]; resolved_keys.add(key)
            elif age>=SETTLE_BARS:
                stats['unsettled_60']+=1; del active[key]; resolved_keys.add(key)
        if i==0 or atr[i] is None: continue
        d=datetime.fromtimestamp(b.t,timezone.utc).date()
        prior=htf_atr.get(d-timedelta(days=1))
        if prior is None or prior<=0: continue
        step=nearest_power10(prior)
        for kind in ('round','control'):
            for level,tier,approach in levels_touched(b,bars[i-1].c,step,kind):
                key=(kind,round(level,12))
                if key in active or key in resolved_keys: continue
                stats[f'{kind}_touches_started']+=1
                e={'symbol':symbol,'grid':kind,'tier':tier,'approach':approach,'period':p,
                   'touch_time':utc(b.t),'level':level,'big_step':step,'frozen_atr':atr[i],
                   'touch_i':i,'reaction_distance':REACTION_ATR*atr[i]}
                result=settled_outcome(b.c,level,e['reaction_distance'],approach)
                if result is not None:
                    e['outcome']=result; e['outcome_offset']=0
                    events.append(event_record(e)); stats[result]+=1
                    resolved_keys.add(key)
                else:
                    active[key]=e
    stats['pending_at_run_end']+=len(active)
    for e in active.values():
        # Pending observations are omitted; they have not reached their 60-bar deadline.
        if len(bars)-1-e['touch_i'] < SETTLE_BARS:
            continue
        stats['unsettled_60']+=1
    return events,stats


def pct_ci(events: list[dict], draws: int=2000) -> list[float] | None:
    if len(events)<12: return None
    by_month={}
    for e in events:
        slot=by_month.setdefault(e['touch_time'][:7],[0,0])
        slot[0]+=1 if e['outcome']=='held' else 0; slot[1]+=1
    months=sorted(by_month)
    if len(months)<4: return None
    rng=random.Random(SEED+len(events)); vals=[]
    for _ in range(draws):
        held=n=0
        for _ in months:
            h,m=by_month[rng.choice(months)]; held+=h; n+=m
        vals.append(100*held/n)
    vals.sort()
    return [vals[int(.025*(len(vals)-1))],vals[int(.975*(len(vals)-1))]]


def diff_ci(target: list[dict], control: list[dict], draws: int=2000) -> list[float] | None:
    if len(target)<12 or len(control)<12: return None
    groups={}
    for label,rows in (('target',target),('control',control)):
        for e in rows:
            slot=groups.setdefault(e['touch_time'][:7],{'target':[0,0],'control':[0,0]})[label]
            slot[0]+=1 if e['outcome']=='held' else 0; slot[1]+=1
    months=sorted(groups)
    if len(months)<4: return None
    rng=random.Random(SEED+len(target)*3+len(control)); vals=[]
    for _ in range(draws):
        sums={'target':0,'control':0}; counts={'target':0,'control':0}
        for _ in months:
            g=groups[rng.choice(months)]
            for label in ('target','control'):
                sums[label]+=g[label][0]; counts[label]+=g[label][1]
        if counts['target'] and counts['control']:
            vals.append(100*(sums['target']/counts['target']-sums['control']/counts['control']))
    if len(vals)<draws//2: return None
    vals.sort()
    return [vals[int(.025*(len(vals)-1))],vals[int(.975*(len(vals)-1))]]


def metrics(rows: list[dict], controls: list[dict] | None=None) -> dict:
    n=len(rows); held=sum(e['outcome']=='held' for e in rows); broke=n-held
    ci=pct_ci(rows)
    result={'n':n,'held':held,'broke':broke,'held_pct':100*held/n if n else None,'monthly_block_ci95_held_pct':ci}
    if controls is not None:
        cn=len(controls); ch=sum(e['outcome']=='held' for e in controls)
        result['control_n']=cn; result['control_held_pct']=100*ch/cn if cn else None
        result['difference_vs_control_pp']=(100*(held/n-ch/cn) if n and cn else None)
        result['monthly_block_ci95_difference_pp']=diff_ci(rows,controls)
    return result


def self_test() -> None:
    assert nearest_power10(2.0)==1.0 and nearest_power10(4.0)==10.0
    assert nearest_power10(0.2)==0.1
    assert [round_tier(i) for i in range(4)]==['big','quarter','half','quarter']
    prev=Bar(0,90,90,90,90,1); current=Bar(BAR_SEC,90,101,89,99,1)
    round_levels=levels_touched(current,prev.c,4.0,'round')
    control_levels=levels_touched(current,prev.c,4.0,'control')
    assert (100.0,'big','from_below') in round_levels
    assert (100.5,'control','from_below') in control_levels
    assert settled_outcome(99,100,1,'from_below')=='held'
    assert settled_outcome(101,100,1,'from_below')=='broke'
    assert settled_outcome(101,100,1,'from_above')=='held'
    assert settled_outcome(99,100,1,'from_above')=='broke'
    bars=[]
    for day in range(16):
        for hour in range(0,24,4):
            t=day*86400+hour*3600
            bars.append(Bar(t,100,101,99,100,1))
    daily=daily_atr_by_date(bars)
    assert len(daily)==3 and abs(daily[date(1970,1,14)]-2)<1e-12
    tape=[]
    for day in range(16):
        for hour in range(0,24,4):
            t=day*86400+hour*3600
            if day==13 and hour==20: tape.append(Bar(t,100,100.4,99.6,99.8,1))
            elif day==14 and hour==0: tape.append(Bar(t,99.8,100.1,98.5,98.5,1))
            else: tape.append(Bar(t,100,100.4,99.6,100,1))
    events,_=scan_run(tape,'TEST')
    assert any(e['grid']=='round' and e['tier']=='big' and abs(e['level']-100)<1e-9 and e['outcome']=='held' for e in events)
    print('SELFTEST PASS: nearest-power-of-ten step, big/half/quarter tiers, round/control grids, directional hold/break symmetry, completed-day ATR and end-to-end held touch')


def main() -> None:
    if '--self-test' in sys.argv: self_test(); return
    self_test(); OUT.mkdir(parents=True,exist_ok=True)
    files=sorted(DATA.glob('*USD_240.csv'))
    if not files: raise SystemExit(f'no data files: {DATA}')
    manifest=[]; all_events=[]; totals={}
    for path in files:
        symbol=path.name.removesuffix('_240.csv'); bars=load_bars(path)
        manifest.append({'symbol':symbol,'bars':len(bars),'first':utc(bars[0].t),'last':utc(bars[-1].t),
                         'gaps':sum(bars[i].t-bars[i-1].t!=BAR_SEC for i in range(1,len(bars))),
                         'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
        for run in continuous_runs(bars):
            events,stats=scan_run(run,symbol); all_events.extend(events)
            for k,v in stats.items(): totals[k]=totals.get(k,0)+v
    event_cols=['symbol','grid','tier','approach','period','touch_time','level','big_step','frozen_atr','outcome','outcome_offset']
    with (OUT/'events.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=event_cols); w.writeheader(); w.writerows(all_events)
    with (OUT/'manifest.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=['symbol','bars','first','last','gaps','sha256']); w.writeheader(); w.writerows(manifest)
    summary={}
    for split in ('train','validation','holdout'):
        ctrl=[e for e in all_events if e['period']==split and e['grid']=='control']
        for tier in ('all','big','half','quarter'):
            target=[e for e in all_events if e['period']==split and e['grid']=='round' and (tier=='all' or e['tier']==tier)]
            summary[f'{split}|round|{tier}|all']=metrics(target,ctrl)
            for approach in ('from_below','from_above'):
                rows=[e for e in target if e['approach']==approach]
                cr=[e for e in ctrl if e['approach']==approach]
                summary[f'{split}|round|{tier}|{approach}']=metrics(rows,cr)
        summary[f'{split}|control|all|all']=metrics(ctrl)
    payload={'generated_utc':datetime.now(timezone.utc).isoformat(),'data_dir':str(DATA),
             'published_rule_translation':{'big_step':'nearest power of ten to prior complete UTC daily ATR(14)',
             'tiers':'big multiples, half multiples and quarter multiples','control_grid_offset':'half a quarter-step',
             'reaction_distance_frozen_at_touch_atr':REACTION_ATR,'settle_bars_after_touch':SETTLE_BARS,
             'timeouts_excluded':True,'touch_requires_bar_intersection':True},
             'split_utc':{'train_before':'2023-01-01','validation_before':'2025-01-01','holdout_from':'2025-01-01'},
             'integrity':manifest,'event_totals':totals,'completed_event_rows':len(all_events),'metrics':summary}
    (OUT/'summary.json').write_text(json.dumps(payload,indent=2)+'\n')
    print('DATA',len(manifest),'markets',sum(x['bars'] for x in manifest),'bars; total gaps',sum(x['gaps'] for x in manifest))
    print('EVENT_TOTALS',totals,'COMPLETED_ROWS',len(all_events))
    for split in ('train','validation','holdout'):
        for tier in ('all','big','half','quarter'):
            m=summary[f'{split}|round|{tier}|all']
            c=summary[f'{split}|control|all|all']
            if m['n']:
                print('RESULT',split,'round',tier,'n',m['n'],'held/broke',m['held'],m['broke'],
                      'held_pct',round(m['held_pct'],3),'control_n',c['n'],'control_held_pct',round(c['held_pct'],3) if c['held_pct'] is not None else None,
                      'delta_pp',round(m['difference_vs_control_pp'],3) if m['difference_vs_control_pp'] is not None else None,
                      'delta_ci',m['monthly_block_ci95_difference_pp'])
    print('LEDGER',OUT/'events.csv','MANIFEST',OUT/'manifest.csv','SUMMARY',OUT/'summary.json')


if __name__=='__main__': main()
