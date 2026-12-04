import React, { useEffect, useState } from 'react';
import {
  CartesianGrid,
  ComposedChart,
  Customized,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { format, parseISO } from 'date-fns';
import { base44 } from '@/api/base44Client';
import { fmtPct, fmtUsd } from '@/lib/format';

// shared across every panel instance and refresh: one history fetch per minute
// per desk, and callers arriving while a fetch is in flight wait on it instead
// of starting their own duplicate round-trip
const historyCaches = new Map();
const HISTORY_TTL = 60000;

function ensureHistory(desk, book = 'USD') {
  const key = `${desk}:${book}`;
  const cached = historyCaches.get(key);
  if (cached && Date.now() - cached.at < HISTORY_TTL) return Promise.resolve(cached);
  const pendingKey = `pending:${key}`;
  if (!historyCaches.has(pendingKey)) {
    historyCaches.set(
      pendingKey,
      (async () => {
        const btcBook = book === 'BTC';
        const closedPage = await base44.entities.Trade.filter(
          { status: 'closed', mode: desk === 'live' ? 'real' : 'paper' },
          { sort: 'closed_at', limit: 1000, fields: ['pnl_usd', 'closed_at', 'quote_asset', 'fx_usd'] },
        );
        const me = await base44.auth.me();
        // live candles are stored under a live-suffixed owner so the paper
        // history — and the paper desk reset — stay untouched, and each
        // Bitcoin book keeps its own key so a BTC candle never mixes with a
        // dollar one
        const candleOwner = btcBook
          ? desk === 'live'
            ? `${me?.id}|livebtc`
            : `${me?.id}|btc`
          : desk === 'live'
            ? `${me?.id}|live`
            : me?.id;
        const candlePage = await base44.entities.EquityCandle.filter(
          { owner: candleOwner },
          { sort: 'day', limit: 1000 },
        );
        // the dollar book and the Bitcoin book are different markets: a BTC
        // trade's dollars are not a dollar-book trade, and the other way round
        const closedItems = (closedPage.items || []).filter((t) =>
          btcBook ? t.quote_asset === 'BTC' : t.quote_asset !== 'BTC',
        );
        const value = { at: Date.now(), closedItems, candleItems: candlePage.items || [] };
        historyCaches.set(key, value);
        return value;
      })().finally(() => {
        historyCaches.delete(pendingKey);
      }),
    );
  }
  return historyCaches.get(pendingKey);
}

// a BTC book's figures are bitcoin, not dollars: enough decimals to see a day
// move on a holding of a few thousandths, and none beyond it
function fmtBtc(v) {
  const n = Number(v) || 0;
  const digits = Math.abs(n) >= 1 ? 4 : 8;
  return `${n.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '')} BTC`;
}

function Stat({ label, value, tone = 'neutral', hint }) {
  const tones = { up: 'text-primary', down: 'text-destructive', neutral: 'text-foreground' };
  return (
    <div>
      <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <p className={`num mt-1 text-base font-semibold ${tones[tone]}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function EquityTooltip({ active, payload, btc = false }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const fmt = btc ? fmtBtc : fmtUsd;
  return (
    <div className="rounded-xl border border-border bg-popover px-3 py-2 text-[11px] shadow-lg">
      <p className="font-heading font-medium">{p.label}</p>
      <p className="num mt-1 text-muted-foreground">
        O {fmt(p.open)} · C {fmt(p.close)}
      </p>
      <p className="num text-muted-foreground">
        H {fmt(p.high)} · L {fmt(p.low)}
      </p>
      {p.live ? <p className="mt-1 text-accent">Live position, marked to market</p> : null}
    </div>
  );
}

// Draws one candle per day over the line's own axis scales
function renderCandles(points) {
  return function CandleLayer(props) {
    const items = props.formattedGraphicalItems || [];
    const line = items.find((it) => it?.props?.points?.length);
    let xOf = null;
    let yScale = null;
    let bw = 16;

    if (line) {
      const pts = line.props.points;
      xOf = (i) => pts[i]?.x;
      yScale = line.yAxis?.scale || null;
      const step = pts.length > 1 ? Math.abs(pts[1].x - pts[0].x) : 28;
      bw = Math.min(16, Math.max(6, step * 0.55));
    }
    if (!xOf || !yScale) {
      const xMap = props.xAxisMap ? Object.values(props.xAxisMap)[0] : null;
      const yMap = props.yAxisMap ? Object.values(props.yAxisMap)[0] : null;
      if (!xMap?.scale || !yMap?.scale) return null;
      const xs = xMap.scale;
      const band = xs.bandwidth ? xs.bandwidth() : 28;
      bw = Math.min(16, Math.max(6, band * 0.55));
      xOf = (i) => {
        const x = xs(points[i]?.label);
        return x == null ? null : x + band / 2;
      };
      yScale = yMap.scale;
    }

    return (
      <g>
        {points.map((p, i) => {
          const cx = xOf(i);
          if (cx == null) return null;
          const up = p.close >= p.open;
          const color = up ? 'hsl(var(--primary))' : 'hsl(var(--destructive))';
          const yTop = yScale(Math.max(p.open, p.close));
          const yBot = yScale(Math.min(p.open, p.close));
          return (
            <g key={p.day}>
              <line
                x1={cx}
                x2={cx}
                y1={yScale(p.high)}
                y2={yScale(p.low)}
                stroke={color}
                strokeWidth={1.5}
                opacity={0.9}
              />
              <rect
                x={cx - bw / 2}
                y={yTop}
                width={bw}
                height={Math.max(2, yBot - yTop)}
                rx={2}
                fill={color}
                opacity={p.live ? 0.5 : 0.9}
              />
              {p.live ? (
                <>
                  <circle cx={cx} cy={yScale(p.close)} r={7} fill="hsl(var(--accent))" opacity={0.22} />
                  <circle cx={cx} cy={yScale(p.close)} r={3.2} fill="hsl(var(--accent))" />
                </>
              ) : null}
            </g>
          );
        })}
      </g>
    );
  };
}

export default function EquityPanel({
  startingBalance = 10000,
  dailyTargetPct = 2,
  liveEquity = null,
  desk = 'paper',
  // the book this chart belongs to: a Bitcoin desk reads its own candles, in
  // bitcoin, and a dollar desk its own, in dollars
  book = 'USD',
  btcRate = 0,
}) {
  const [state, setState] = useState({ loading: true, points: [], stats: null, error: null });
  // a reset from today re-reads the chart: bumping this re-runs the load, and
  // the shared cache entry is dropped first so the old history is not served
  const [reload, setReload] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');
  const btc = book === 'BTC';
  const fmtVal = btc ? fmtBtc : fmtUsd;

  useEffect(() => {
    let cancelled = false;

    // a closed trade's result in the book's own money: a BTC trade's dollars
    // divided by the rate it was sized at, so the chart reads bitcoin
    const rate = Number(btcRate) || 0;
    const bookPnl = (t) => {
      const raw = Number(t.pnl_usd) || 0;
      if (!btc) return raw;
      const fx = Number(t.fx_usd) || rate;
      return fx > 0 ? raw / fx : 0;
    };

    const load = async () => {
      // the effect re-fires on every bot cycle (liveEquity moves); reloading
      // two full history reads each cycle tripped the entity rate limit, so
      // at most one refresh per minute keeps the chart current without the
      // hammering
      try {
        // one shared history read per minute: the effect re-fires on every
        // bot cycle (liveEquity moves) and each reload used to re-fetch the
        // full closed-trade and candle histories, tripping the entity rate
        // limit — a short cache keeps the chart current without the storm
        const history = await ensureHistory(desk, book);
        const trades = history.closedItems;
        if (cancelled) return;

        // candles the bot saves once per day; when none exist yet the same
        // history is rebuilt by folding the closed trades day by day
        const todayKey = new Date().toISOString().slice(0, 10);
        const saved = history.candleItems.map((c) => ({
          day: c.day,
          label: c.day === todayKey ? 'Today' : format(parseISO(c.day), 'MMM d'),
          open: Number(c.open) || 0,
          high: Number(c.high) || 0,
          low: Number(c.low) || 0,
          close: Number(c.close) || 0,
          equity: Number(c.close) || 0,
          pnl: Number(c.realized) || 0,
          live: false,
        }));

        let points;
        const live = Number(liveEquity);
        if (saved.length) {
          const last = saved[saved.length - 1];
          if (last.day === todayKey) {
            if (Number.isFinite(live) && live > 0) {
              last.close = live;
              last.equity = live;
              last.high = Math.max(last.high, live);
              last.low = Math.min(last.low, live);
              last.live = true;
            }
          } else if (Number.isFinite(live) && live > 0) {
            const open = last.close;
            saved.push({
              day: todayKey,
              label: 'Today',
              open,
              close: live,
              high: Math.max(open, live),
              low: Math.min(open, live),
              equity: live,
              pnl: 0,
              live: true,
            });
          }
          points = saved;
        } else {
          // fold each closed trade into its day to build daily open / high / low / close
          const byDay = new Map();
          let running = Number(startingBalance) || 0;
          for (const t of trades) {
            const key = String(t.closed_at || '').slice(0, 10);
            if (!key) continue;
            const pnl = bookPnl(t);
            let day = byDay.get(key);
            if (!day) {
              day = { key, open: running, high: running, low: running, close: running, pnl: 0 };
              byDay.set(key, day);
            }
            running += pnl;
            day.close = running;
            day.high = Math.max(day.high, running);
            day.low = Math.min(day.low, running);
            day.pnl += pnl;
          }

          points = [...byDay.values()].map((d) => ({
            day: d.key,
            label: d.key === todayKey ? 'Today' : format(parseISO(d.key), 'MMM d'),
            open: d.open,
            close: d.close,
            high: d.high,
            low: d.low,
            equity: d.close,
            pnl: d.pnl,
            live: false,
          }));

          // today's live candle: the open is where the day started, the close is
          // where the whole position stands right now (cash + exposure + P&L)
          if (Number.isFinite(live) && live > 0) {
            const last = points[points.length - 1];
            if (last && last.day === todayKey) {
              last.close = live;
              last.equity = live;
              last.high = Math.max(last.high, live);
              last.low = Math.min(last.low, live);
              last.live = true;
            } else {
              const open = last ? last.close : Number(startingBalance) || 0;
              points.push({
                day: todayKey,
                label: 'Today',
                open,
                close: live,
                high: Math.max(open, live),
                low: Math.min(open, live),
                equity: live,
                pnl: 0,
                live: true,
              });
            }
          }
        }

        const wins = trades.filter((t) => bookPnl(t) > 0);
        const losses = trades.filter((t) => bookPnl(t) < 0);
        const grossProfit = wins.reduce((a, t) => a + bookPnl(t), 0);
        const grossLoss = losses.reduce((a, t) => a + bookPnl(t), 0);
        const net = grossProfit + grossLoss;

        setState({
          loading: false,
          error: null,
          points,
          stats: {
            net,
            trades: trades.length,
            wins: wins.length,
            losses: losses.length,
            winRate: wins.length + losses.length ? (wins.length / (wins.length + losses.length)) * 100 : 0,
            breakevens: trades.length - wins.length - losses.length,
            profitFactor: grossLoss ? grossProfit / Math.abs(grossLoss) : null,
            avgWin: wins.length ? grossProfit / wins.length : 0,
            avgLoss: losses.length ? grossLoss / losses.length : 0,
          },
        });

        } catch (error) {
          if (!cancelled) setState({ loading: false, points: [], stats: null, error: error.message });
        }
        };

    load();
    window.addEventListener('bot:tick', load);
    return () => {
      cancelled = true;
      window.removeEventListener('bot:tick', load);
    };
  }, [startingBalance, liveEquity, desk, book, btcRate, reload]);

  // The bar graph starts fresh today: every candle before today is deleted and
  // today's is seeded at the figure this desk stands at now, so the chart does
  // not jump from the starting balance. Trades and balances are never touched.
  const resetFromToday = async () => {
    const label = `${desk === 'live' ? 'live' : 'paper'} ${btc ? 'bitcoin' : 'dollar'}`;
    if (
      !window.confirm(
        `Reset the ${label} equity chart from today? Every candle before today is deleted and today's starts at the figure this desk shows now. Trades, balances and lessons are not touched.`,
      )
    )
      return;
    setResetting(true);
    setResetError('');
    try {
      // the freshest figure the panel has: the desk's live equity, else the
      // last point drawn
      const live = Number(liveEquity);
      const last = state.points.length ? Number(state.points[state.points.length - 1].equity) : NaN;
      const equity =
        Number.isFinite(live) && live > 0 ? live : Number.isFinite(last) && last > 0 ? last : null;
      const res = await base44.functions.invoke('resetEquityChart', { desk, book, equity });
      const data = res && res.data ? res.data : res;
      if (data && data.error) throw new Error(data.error);
      historyCaches.delete(`${desk}:${book}`);
      setState((prev) => ({ ...prev, loading: true }));
      setReload((n) => n + 1);
    } catch (err) {
      setResetError(err?.response?.data?.error || err.message || 'Could not reset the chart.');
    } finally {
      setResetting(false);
    }
  };

  const { stats, points, loading, error } = state;
  const net = stats?.net || 0;
  // realised P&L as a share of the desk's starting equity: the first candle's
  // open (the live desk has no paper starting balance — the exchange balance
  // can be unreadable, so the old fallback divided by $1 and showed ±469%)
  // NOTE: never "fix" this by dividing by a `|| 1` fallback — with no base
  // the percent must fall back to 0 or hide, or the panel shows ±469% again.
  const equityBase = (points[0]?.open ?? 0) || startingBalance || 0;

  const lows = points.map((p) => p.low);
  const highs = points.map((p) => p.high);
  const spread = points.length ? Math.max(...highs) - Math.min(...lows) : 0;
  // a dollar chart pads by ten dollars, a bitcoin one by a fraction of the
  // holding it is drawing — ten bitcoin of padding would flatten it to a line
  const pad = points.length ? (btc ? Math.max(spread * 0.1, Math.max(...highs) * 0.01 || 0.0001) : Math.max(spread * 0.1, 10)) : 0;
  const yDomain = points.length ? [Math.min(...lows) - pad, Math.max(...highs) + pad] : ['auto', 'auto'];

  return (
    <div className="surface p-4">
      <div className="flex items-center justify-between">
        <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
          {desk === 'live' ? 'Live' : 'Paper'} equity{btc ? ' · bitcoin' : ''}
        </p>
        <div className="flex items-center gap-2">
          <span className="num text-[11px] text-muted-foreground">target {fmtPct(dailyTargetPct)} / day</span>
          <button
            type="button"
            onClick={resetFromToday}
            disabled={resetting}
            className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-muted-foreground transition hover:text-foreground disabled:opacity-50"
          >
            {resetting ? 'Resetting…' : 'Reset from today'}
          </button>
        </div>
      </div>
      {resetError ? <p className="mt-2 text-[11px] text-destructive">{resetError}</p> : null}

      {loading ? (
        <p className="mt-4 text-sm text-muted-foreground">Adding up your closed trades…</p>
      ) : error ? (
        <p className="mt-4 text-sm text-destructive">{error}</p>
      ) : points.length === 0 ? (
        <div className="mt-4 space-y-1">
          <p className="num text-3xl font-semibold">{fmtVal(startingBalance)}</p>
          <p className="text-sm text-muted-foreground">
            No closed trades yet — the candles build as the bot takes profit or stops out.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-3 flex items-end justify-between">
            <div>
              <p className={`num text-3xl font-semibold ${net >= 0 ? 'text-primary' : 'text-destructive'}`}>
                {fmtVal(points[points.length - 1].equity)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                from {fmtVal(points[points.length - 1].open)} · realised {fmtVal(net)}
              </p>
            </div>
            <span className={`num text-sm ${net >= 0 ? 'text-primary' : 'text-destructive'}`}>
              {fmtPct(equityBase > 0 ? (net / equityBase) * 100 : 0)}
            </span>
          </div>

          <div className="mt-3 h-52 w-full min-w-0 overflow-hidden">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 6, right: 4, bottom: 0, left: 4 }}>
                <CartesianGrid stroke="hsl(var(--border))" strokeOpacity={0.3} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={24}
                />
                <YAxis
                  orientation="right"
                  domain={yDomain}
                  tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={62}
                  tickFormatter={(v) =>
                    btc ? Number(v).toFixed(5) : `$${Math.round(Number(v) / 100) / 10}k`
                  }
                />
                <Tooltip content={<EquityTooltip btc={btc} />} cursor={{ stroke: 'hsl(var(--border))' }} />
                <Line
                  type="monotone"
                  dataKey="equity"
                  stroke="hsl(var(--accent))"
                  strokeWidth={1.5}
                  dot={false}
                  isAnimationActive={false}
                />
                <Customized component={renderCandles(points)} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            Each candle is one day of equity (open, high, low, close) · the cyan line tracks where your position stands
            right now.
          </p>

          <div className="mt-2 grid grid-cols-2 gap-4 border-t border-border/60 pt-3 sm:grid-cols-4">
            <Stat
              label="Trades closed"
              value={stats.trades}
              hint={stats.breakevens ? `${stats.wins}W · ${stats.losses}L · ${stats.breakevens} flat` : `${stats.wins}W · ${stats.losses}L`}
            />
            <Stat label="Win rate" value={`${stats.winRate.toFixed(0)}%`} tone={stats.winRate >= 50 ? 'up' : 'neutral'} />
            <Stat label="Avg win" value={fmtVal(stats.avgWin)} tone="up" />
            <Stat
              label="Profit factor"
              value={stats.profitFactor ? stats.profitFactor.toFixed(2) : '—'}
              tone={stats.profitFactor && stats.profitFactor > 1 ? 'up' : 'down'}
              hint="gross win ÷ gross loss"
            />
          </div>
        </>
      )}
    </div>
  );
}