import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Layers, Wallet } from 'lucide-react';
import TopPicks from '@/components/desk/TopPicks';
import EquityPanel from '@/components/dashboard/EquityPanel';
import MarketPulse from '@/components/dashboard/MarketPulse';
import PositionsPanel from '@/components/dashboard/PositionsPanel';
import SmartMoneyPanel from '@/components/dashboard/SmartMoneyPanel';
import TodayProgress from '@/components/dashboard/TodayProgress';
import LiveDesk from '@/components/desk/LiveDesk';
import BookSwitch from '@/components/desk/BookSwitch';
import PerpDesk from '@/components/desk/PerpDesk';
import { bookRuleSet } from '@/lib/bookRules';
import DayMovers from '@/components/desk/DayMovers';
import RecentCloses from '@/components/desk/RecentCloses';
import StatCard from '@/components/common/StatCard';
import { ErrorNotice, LoadingBlock } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/components/ui/use-toast';
import { base44 } from '@/api/base44Client';
import { onTradesChange } from '@/lib/live';
import { emitBotTick, getLastBot, getLastPulse, lastBotAgeMs, rememberPulse, requestBotRun, runBot, scanMarket, tradeAction, withPreviousBoard } from '@/lib/market';
import { fmtUsd, fmtPct, fmtPrice } from '@/lib/format';

// The book a saved value names: the dollar book, the Bitcoin book, or the perp
// book on Hyperliquid. A value the desk does not know falls back to the dollar
// book, so a stale row never opens a page that does not exist.
const bookOf = (value) => (value === 'BTC' ? 'BTC' : value === 'PERP' ? 'PERP' : 'USD');

export default function Dashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const [bot, setBot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [closingId, setClosingId] = useState(null);
  const [closingAll, setClosingAll] = useState(false);
  const botRef = useRef(null);
  // The saved desk and book are adopted once per config, never on every poll.
  // A cycle that read the config a moment before a switch landed handed the
  // page the old book, and the next cycle handed the new one — which is what
  // changed the currency under the reader mid-scroll. After that first
  // adoption the page keeps the view it is showing, and each switch records
  // its own choice so a late read can never undo it.
  const deskAdopted = useRef('');
  const bookAdopted = useRef('');
  const [deskMode, setDeskMode] = useState('paper');
  // which book the page shows: the dollar market or the Bitcoin market. The two
  // are separate books, so this is not a filter — every figure follows it.
  const [bookMode, setBookMode] = useState('USD');
  const [confirmLive, setConfirmLive] = useState(false);
  // the market pulse refreshes on its own schedule (every 15 minutes), so its
  // stats never depend on when the bot's own cycle last scanned
  const [pulse, setPulse] = useState(null);

  useEffect(() => {
    let alive = true;

    const load = async () => {
      // any earlier scan (this session or the last one) renders immediately
      const cached = getLastBot(Number.POSITIVE_INFINITY);
      if (cached) {
        setBot(cached);
        // the snapshot carries the saved desk and the saved book as well:
        // adopting both here opens the page where it was left, and marks them
        // as taken. Reading them only from a later read left the page on the
        // defaults instead, then flipped it — a minute into the visit, halfway
        // down the reader's scroll, and the live desk of the other book is
        // exactly what appeared.
        if (cached?.config?.id) {
          deskAdopted.current = cached.config.id;
          bookAdopted.current = cached.config.id;
          if (cached.config.active_desk === 'live' || cached.config.active_desk === 'paper') {
            setDeskMode(cached.config.active_desk);
          }
          setBookMode(bookOf(cached.config.active_book));
        }
        setLoading(false);
      }

      // the desk never waits on a full cycle — a full cycle scans 60 coins,
      // re-reads open charts and syncs the exchange, which is why the desk
      // used to sit on its spinner. The fast pass returns positions and
      // stats in seconds; the board refreshes quietly behind it.
      const apply = (data, full) => {
        if (!alive) return;
        setBot((prev) =>
          full || !prev
            ? { ...data, btc_markets: withPreviousBoard(data.btc_markets, prev?.btc_markets) }
            : {
                ...data,
                top: data.top?.length ? data.top : prev?.top || [],
                summary: data.summary ? data.summary : prev?.summary || null,
                universe: data.universe || prev?.universe || 0,
                median_change_24h: data.summary ? data.median_change_24h : prev?.median_change_24h ?? 0,
                scanned: data.scanned || prev?.scanned || 0,
                // a light pass carries no Bitcoin board: the book keeps the
                // last scan's picks instead of going blank on every refresh
                btc_markets: withPreviousBoard(data.btc_markets, prev?.btc_markets),
              },
        );
        const cfgId = data?.config?.id || '';
        const desk = data?.config?.active_desk;
        // the saved desk and book are taken once, when this page first sees the
        // config — never again while it is open. Re-applying them on every poll
        // is what changed the currency under the reader: a cycle that read the
        // config a moment before a switch landed put the old book back, and the
        // next one put the new, so the desk flipped mid-scroll.
        if (cfgId && deskAdopted.current !== cfgId) {
          deskAdopted.current = cfgId;
          if (desk === 'live' || desk === 'paper') setDeskMode(desk);
        }
        // the saved book is taken from the first read of any kind — the
        // snapshot above, the fast pass or a full cycle. Waiting for a full
        // cycle left the page on the default dollar book and then flipped it
        // to the Bitcoin one a minute later, under the reader, mid-scroll.
        if (cfgId && bookAdopted.current !== cfgId) {
          bookAdopted.current = cfgId;
          setBookMode(data?.config?.active_book === 'BTC' ? 'BTC' : 'USD');
        }
      };

      runBot(true)
        .then((data) => apply(data, false))
        .catch((err) => {
          if (alive && !cached) setError(err.message);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
      // a full cycle scans 60 coins and takes the server up to a minute —
      // only launch one when the board is actually stale. The header runner
      // refreshes it every five minutes anyway, so revisiting the desk
      // within that window must not relaunch the minute-long scan.
      if (lastBotAgeMs() > 240000) {
        runBot(false)
          .then((data) => apply(data, true))
          .catch(() => {});
      }
    };

    const onTick = (event) => {
      const data = event.detail;
      if (!data) return;
      setBot((prev) => ({
        ...data,
        top: data.top?.length ? data.top : prev?.top || [],
        summary: data.summary || prev?.summary || null,
        universe: data.universe || prev?.universe || 0,
        median_change_24h: data.summary ? data.median_change_24h : prev?.median_change_24h ?? 0,
        scanned: data.scanned || prev?.scanned || 0,
        btc_markets: withPreviousBoard(data.btc_markets, prev?.btc_markets),
      }));
      // hold the loading state until a full scan reports, so the desk never flashes
      // "no setup" while the first market scan is still running
      if (data.summary) setLoading(false);
    };

    // market pulse: one scan right away (so the box shows stats even when the
    // bot cycle has none) and again every 15 minutes
    let alive2 = true;
    const refreshPulse = async () => {
      const cfg = botRef.current?.config;
      // the last pulse (15-minute life) survives page changes and reloads:
      // revisiting the desk re-renders it instead of rescanning the market
      const cachedPulse = getLastPulse();
      if (cachedPulse) {
        setPulse(cachedPulse);
        return;
      }
      try {
        const board = await scanMarket({
          timeframe: cfg?.timeframe || '1h',
          scope: cfg?.market_cap_scope || 'all',
          dailyTargetPct: Number(cfg?.daily_target_pct) || 2,
        });
        const next = {
          summary: board.summary || null,
          median_change_24h: board.medianChange24h,
          universe: board.universeCount,
          updated_at: new Date().toISOString(),
        };
        if (alive2) setPulse(next);
        rememberPulse(next);
      } catch (err) {
        // the last pulse stays on screen until the next scheduled refresh
      }
    };
    refreshPulse();
    const pulseTimer = setInterval(refreshPulse, 15 * 60 * 1000);

    load();
    window.addEventListener('bot:tick', onTick);

    // live stats: a changed trade refreshes the desk (a cooldown keeps the
    // bot's own mark-to-market writes from fanning out into more runs)
    let lastLiveRefresh = 0;
    const stopLive = onTradesChange(() => {
      if (Date.now() - lastLiveRefresh < 30000) return;
      lastLiveRefresh = Date.now();
      runBot(true)
        .then((data) => {
          if (alive) setBot(data);
        })
        .catch(() => {});
    });

    return () => {
      alive = false;
      alive2 = false;
      clearInterval(pulseTimer);
      window.removeEventListener('bot:tick', onTick);
      stopLive();
    };
  }, []);

  const closePosition = async (position) => {
    setClosingId(position.id);
    try {
      const res = await tradeAction('close', position.id);
      // the closed trade sends no alert the page reads, so the close says so
      // here — without it a good close looked like a button that did nothing
      toast({
        title: `${position.symbol} closed`,
        description: `${fmtUsd(res.pnl_usd)} booked at ${fmtPrice(res.exit_price)}.`,
      });
      const fresh = await runBot(true);
      setBot(fresh);
      emitBotTick(fresh);
    } catch (err) {
      setError(err.message);
    } finally {
      setClosingId(null);
    }
  };

  const closeAll = async () => {
    setClosingAll(true);
    try {
      // close-everything closes the book this desk is showing, never both: a
      // call that named none closed the Bitcoin book's positions from here
      const result = await tradeAction('close_all', '', { book: bookMode });
      const fresh = await runBot(true);
      setBot(fresh);
      emitBotTick(fresh);
      toast({
        title: result.closed ? `Closed ${result.closed} position${result.closed === 1 ? '' : 's'}` : 'Nothing to close',
        description: result.closed ? `${fmtUsd(result.pnl_usd)} booked into your journal` : undefined,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setClosingAll(false);
    }
  };

  const persistDesk = (desk) => {
    setDeskMode(desk);
    // this session's choice outranks any poll that read the config before the
    // save landed
    if (bot?.config?.id) deskAdopted.current = bot.config.id;
    window.dispatchEvent(new CustomEvent('desk:changed', { detail: desk }));
    if (bot?.config?.id) {
      base44.entities.BotConfig.update(bot.config.id, { active_desk: desk }).catch(() => {});
    }
  };

  // the header's Live/Paper button lands here with ?desk= — take it straight
  // to that desk (viewing the desk is safe, so no confirmation) and clean the
  // param so a later refresh follows the saved desk again
  useEffect(() => {
    const desk = new URLSearchParams(location.search).get('desk');
    if (desk !== 'live' && desk !== 'paper') return;
    // wait for the bot rules to land before switching: the choice is saved
    // against the config it belongs to, and the page keeps it from there
    if (!bot?.config?.id) return;
    navigate('/dashboard', { replace: true });
    if (deskMode !== desk) persistDesk(desk);
  }, [location.search, bot?.config?.id, deskMode]);

  const switchDesk = (desk) => {
    if (desk === 'live' && deskMode !== 'live') {
      setConfirmLive(true);
      return;
    }
    persistDesk(desk);
  };

  // the book is the page's own view, saved with the desk so a reload and a
  // second device come back to the same one. It changes every figure on the
  // page: the two books share a journal, never a set of numbers.
  const persistBook = (book) => {
    const next = book === 'BTC' ? 'BTC' : 'USD';
    setBookMode(next);
    // as on the desk: the choice is this session's, so a poll that read the
    // config before this save landed can never put the other book back
    if (bot?.config?.id) bookAdopted.current = bot.config.id;
    if (bot?.config?.id) {
      const patch = { active_book: next };
      base44.entities.BotConfig.update(bot.config.id, patch).catch(() => {});
    }
  };

  botRef.current = bot;

  if (loading)
    return (
      <LoadingBlock label="Setting up your desk — loading positions, setups and the market pulse" />
    );

  const config = bot?.config;
  const btcMode = bookMode === 'BTC';
  const btc = bot?.btc_markets || {};
  const btcBook = btc.book || {};
  const btcBoard = btc.board || {};
  const btcRate = Number(btc.btc_usd) || 0;
  // the Bitcoin book's free cash, in the currency it trades and in dollars
  const btcCashBtc = btcRate > 0 ? (Number(btcBook.cash) || 0) / btcRate : null;
  // one book on the page at a time: the dollar book or the Bitcoin book, never
  // a mixture, and this desk's own positions only — a live row belongs to the
  // live desk, and listing it here made the list longer than the count beside
  // it. A position belongs to the book its own quote names.
  const bookPositions = (bot?.positions || []).filter(
    (p) =>
      (p.mode || 'paper') === 'paper' &&
      (btcMode ? p.quote_asset === 'BTC' : (p.quote_asset || 'USD') !== 'BTC'),
  );
  const dailyTargetPct = Number(config?.daily_target_pct) || 2;
  // the Bitcoin book has its own daily target, so its goal is measured by its own rule
  const btcTargetPct = Number(bookRuleSet(config, 'paper', 'BTC')?.daily_target_pct) || 2;
  const btcDailyGoal = ((Number(btcBook.starting_balance) || 0) * btcTargetPct) / 100;
  const view = btcMode
    ? {
        equity: btcBook.equity || 0,
        cash: btcBook.cash || 0,
        realizedToday: btcBook.realized_today || 0,
        unrealized: btcBook.unrealized || 0,
        openCount: btcBook.open_paper || 0,
        // the book's own deployed figure from the cycle, not a sum of whatever
        // rows a light pass happened to price: a fast pass has no board, so the
        // position rows can be empty while the book still holds four positions
        exposure: Number(btcBook.exposure) || bookPositions.reduce((a, p) => a + (Number(p.size_usd) || 0), 0),
        startingBalance: btcBook.starting_balance || 0,
        startingBtc: Number(btcBook.starting_btc) > 0
          ? Number(btcBook.starting_btc)
          : Number(bot?.btc_markets?.btc_usd) > 0
            ? (Number(btcBook.starting_balance) || 0) / Number(bot.btc_markets.btc_usd)
            : null,
        dailyGoal: btcDailyGoal,
        goalHit: btcDailyGoal > 0 && (btcBook.realized_today || 0) >= btcDailyGoal,
        scanned: btcBoard.scanned || 0,
        summary: btcBoard.summary || null,
        medianChange24h: btcBoard.median_change_24h || 0,
        universe: btcBoard.universe || 0,
        top: btcBoard.top || [],
        dayBest: btcBook.day_best,
        dayWorst: btcBook.day_worst,
        realizedTotal: btcBook.realized_total || 0,
      }
    : {
        equity: bot?.equity || 0,
        cash: bot?.cash || 0,
        realizedToday: bot?.realized_today || 0,
        unrealized: bot?.unrealized || 0,
        openCount: bot?.open_count || 0,
        exposure: bot?.exposure || 0,
        startingBalance: Number(config?.starting_balance) || 10000,
        dailyGoal: bot?.daily_goal || 0,
        goalHit: bot?.goal_hit === true,
        scanned: bot?.scanned || 0,
        summary: pulse?.summary ?? bot?.summary,
        medianChange24h: pulse ? pulse.median_change_24h : bot?.median_change_24h,
        universe: pulse ? pulse.universe : bot?.universe,
        top: bot?.top || [],
        dayBest: bot?.day_best,
        dayWorst: bot?.day_worst,
        // the paper desk's own all-time booked result: the cycle sends its
        // closed dollar trades, so the card shows what the desk has realised
        realizedTotal: bot?.realized_total || 0,
      };
  const goalPct = view.dailyGoal ? (view.realizedToday / view.dailyGoal) * 100 : 0;
  // every dollar figure on the Bitcoin book is also shown in the currency that
  // book actually holds: the BTC amount leads, the dollar value sits under it
  const btcAmount = (usd) => {
    const amount = Number(usd) || 0;
    if (!(btcRate > 0)) return null;
    return `${(amount / btcRate).toFixed(6).replace(/\.?0+$/, '')} BTC`;
  };

  return (
    <div className="space-y-4">
      {error ? <ErrorNotice message={error} onRetry={requestBotRun} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-secondary/40 p-0.5">
          {[
            { value: 'paper', label: 'Paper' },
            { value: 'live', label: 'Live' },
          ].map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => switchDesk(opt.value)}
              className={`rounded-lg px-3 py-1.5 text-[11px] transition-colors ${
                deskMode === opt.value
                  ? opt.value === 'live'
                    ? 'bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/30'
                    : 'bg-primary/15 text-primary ring-1 ring-primary/30'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {deskMode === 'live' && bot?.live?.paused ? (
            <span className="text-[11px] text-muted-foreground">
              Live trading is paused — new live entries are stopped, open real positions stay managed.
            </span>
          ) : null}
          {/* the book switch, on the right of the desk switch: it changes
              every figure below it, never a filter over one set of numbers */}
          <BookSwitch value={bookMode} onChange={persistBook} />
        </div>
      </div>

      {/* the perp book is a book of its own, so it takes the whole page: its own
          money, its own positions and its own switch, never a filter over the
          spot figures. It is paper until the perp order path is signed, so both
          desks show the same paper book and the desk says so on the page. */}
      {bookMode === 'PERP' ? (
        <PerpDesk config={bot?.config} onSaved={requestBotRun} />
      ) : deskMode === 'live' ? (
        <LiveDesk
          bot={bot}
          pulse={pulse}
          book={bookMode}
          onClosePosition={closePosition}
          onCloseAll={closeAll}
          closingId={closingId}
          closingAll={closingAll}
          onBackToPaper={() => persistDesk('paper')}
        />
      ) : (
        <>
          {/* every figure below follows the switch: the dollar book or the
              Bitcoin book, never a mixture of the two */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard
              label={btcMode ? 'Equity (BTC)' : 'Equity'}
              value={btcMode ? btcAmount(view.equity) || fmtUsd(view.equity) : fmtUsd(view.equity)}
              sub={btcMode
                ? `${fmtUsd(view.equity)} · ${btcAmount(view.cash) || fmtUsd(view.cash)} free`
                : `${fmtUsd(view.cash)} free cash`}
              icon={Wallet}
            />
            {/* the balance the book is trading with, against what it started
                with — the same figure the live desk shows */}
            <StatCard
              label="Trading balance"
              value={fmtUsd(view.equity)}
              sub={
                Number(view.startingBalance) > 0
                  ? `${view.equity >= view.startingBalance ? '+' : ''}${fmtUsd(view.equity - view.startingBalance)} since ${fmtUsd(view.startingBalance)}`
                  : 'cash plus its own open positions'
              }
              tone={Number(view.startingBalance) > 0 ? (view.equity >= view.startingBalance ? 'up' : 'down') : undefined}
              icon={Wallet}
            />
            <StatCard
              label={btcMode ? 'Today realised (BTC)' : 'Today realised'}
              value={btcMode ? btcAmount(view.realizedToday) || fmtUsd(view.realizedToday) : fmtUsd(view.realizedToday)}
              sub={btcMode
                ? `${fmtUsd(view.realizedToday)} · ${fmtPct(goalPct)} of ${btcAmount(view.dailyGoal) || fmtUsd(view.dailyGoal)} target`
                : `${fmtPct(goalPct)} of your ${fmtUsd(view.dailyGoal)} target`}
              tone={view.realizedToday >= 0 ? 'up' : 'down'}
            />
            <StatCard
              label="Open positions"
              value={view.openCount}
              sub={btcMode
                ? `${btcAmount(view.exposure) || fmtUsd(view.exposure)} deployed`
                : `${fmtUsd(view.exposure)} deployed`}
              icon={Layers}
            />
            <StatCard
              label={btcMode ? 'Unrealised (BTC)' : 'Unrealised'}
              value={btcMode ? btcAmount(view.unrealized) || fmtUsd(view.unrealized) : fmtUsd(view.unrealized)}
              sub={btcMode
                ? `${fmtUsd(view.unrealized)} · ${view.scanned || 0} coins scanned`
                : `${view.scanned || 0} coins scanned`}
              tone={view.unrealized >= 0 ? 'up' : 'down'}
            />
          </div>

          {/* why this book took nothing, in the cycle's own words, right under
              its figures: the switch, the board, the score bar, V3's daily
              gates or a pick waiting for approval. A quiet Bitcoin book is then
              explained where it is looked at, not below the ledger */}
          {btcMode && bot?.light !== true && btc.paper_blocked_reason ? (
            <p className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] leading-snug text-amber-300">
              {btc.paper_blocked_reason}
            </p>
          ) : null}

          <TodayProgress
            realizedToday={view.realizedToday}
            dailyGoal={view.dailyGoal}
            goalHit={view.goalHit}
            openCount={view.openCount}
            scanned={view.scanned}
            startingBalance={view.startingBalance}
            btcRate={btcMode ? btcRate : 0}
          />

          {/* no perp figure on a spot desk: Hyperliquid's funding, open interest
              and premium live on the perp book alone, which the PERP switch
              opens. A spot book's page never shows the other venue's numbers. */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <TopPicks
                rows={view.top}
                positions={bookPositions}
                targetPct={dailyTargetPct}
                allowStored={!btcMode}
                // the paper Bitcoin book shorts when its own rules allow it, so
                // its desk shows the shorts it can take — the same list the
                // cycle buys from
                allowShorts
                onOpenChart={(symbol) => navigate(`/coin/${symbol}${btcMode ? '?quote=BTC' : ''}`)}
                onAnalyze={(symbol) => navigate(`/coin/${symbol}?ai=1${btcMode ? '&quote=BTC' : ''}`)}
              />

              {btcMode ? (
                // the Bitcoin book's own ledger, and the same equity chart the
                // dollar book gets — drawn from this book's candles in bitcoin
                <>
                <div className="surface p-4">
                  <p className="text-[10px] uppercase tracking-[0.16em] text-amber-300">
                    Bitcoin book
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Paper bankroll</p>
                      <p className="num mt-1 text-base font-semibold">
                        {view.startingBtc != null ? `${Number(view.startingBtc).toFixed(6).replace(/\.?0+$/, '')} BTC` : fmtUsd(view.startingBalance)}
                      </p>
                      {view.startingBtc != null ? (
                        <p className="num mt-0.5 text-[11px] font-normal text-muted-foreground">{fmtUsd(view.startingBalance)} at the live rate</p>
                      ) : null}
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Paper free cash</p>
                      <p className="num mt-1 text-base font-semibold">
                        {btcCashBtc != null
                          ? `${Number(btcCashBtc).toFixed(6).replace(/\.?0+$/, '')} BTC`
                          : fmtUsd(view.cash)}
                      </p>
                      {btcCashBtc != null ? (
                        <p className="num mt-0.5 text-[11px] font-normal text-muted-foreground">
                          {fmtUsd(view.cash)} at {fmtUsd(btcRate)}/BTC
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Realised (all)</p>
                      <p className={`num mt-1 text-base font-semibold ${Number(view.realizedTotal) >= 0 ? 'text-primary' : 'text-destructive'}`}>
                        {fmtUsd(view.realizedTotal || 0)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Open positions</p>
                      <p className="num mt-1 text-base font-semibold">{view.openCount}</p>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                    This is the Bitcoin book's own ledger — its own bankroll, cash, positions and results — and the
                    chart below is its own line, in bitcoin. The dollar book's equity chart is never shown here,
                    because it is a different book's line.
                  </p>
                  {/* why this book is idle, in the cycle's own words: the switch,
                      the board, the score bar, V3's daily gates or a pick waiting
                      for approval. Without it an idle paper BTC book reads as
                      broken, exactly as the live one did. */}
                  {btc.paper_blocked_reason ? (
                    <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/5 px-2.5 py-1.5 text-[11px] leading-snug text-amber-300">
                      {btc.paper_blocked_reason}
                    </p>
                  ) : null}
                  {/* the bar this book reads, from its own rules — never a
                      default: it is the figure its top picks are measured on */}
                  {btc.paper_score_bar != null ? (
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      Top picks and entries use this book's score bar: {btc.paper_score_bar}
                    </p>
                  ) : null}
                  {/* the board's Bitcoin picks, best first, each with what became
                      of it — the same list the live desk shows, so a quiet paper
                      BTC book names the step that stopped it */}
                  {btc.paper_picks && btc.paper_picks.length ? (
                    <div className="mt-2 space-y-1 border-t border-border/50 pt-2">
                      {btc.paper_picks.map((p) => (
                        <p key={p.symbol} className="flex items-baseline justify-between gap-2 text-[11px]">
                          <span className={`num ${p.over_bar ? 'text-foreground' : 'text-muted-foreground'}`}>
                            {p.symbol} · {p.side || 'long'} · {p.score}
                          </span>
                          <span className="text-right text-muted-foreground">{p.outcome}</span>
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
                <EquityPanel
                  desk="paper"
                  book="BTC"
                  btcRate={btcRate}
                  startingBalance={
                    view.startingBtc != null
                      ? Number(view.startingBtc)
                      : btcRate > 0
                        ? (Number(view.startingBalance) || 0) / btcRate
                        : 0
                  }
                  liveEquity={btcRate > 0 ? (Number(view.equity) || 0) / btcRate : 0}
                  dailyTargetPct={btcTargetPct}
                />
                </>
              ) : (
                <EquityPanel
                  startingBalance={view.startingBalance}
                  dailyTargetPct={dailyTargetPct}
                  liveEquity={bot?.equity}
                />
              )}

              <PositionsPanel
                positions={bookPositions}
                onClose={closePosition}
                onCloseAll={closeAll}
                closingId={closingId}
                closingAll={closingAll}
                hint={
                  btcMode
                    ? 'Bitcoin-market positions only, marked to market every cycle. Each is priced in BTC on its own pair.'
                    : 'Live profit and loss, marked to market every cycle.'
                }
              />

              <SmartMoneyPanel />
            </div>

            <div className="min-w-0 space-y-4">
              <MarketPulse
                summary={view.summary}
                medianChange24h={view.medianChange24h}
                universe={view.universe}
                updatedAt={pulse && !btcMode ? pulse.updated_at : bot?.updated_at}
              />
            </div>
          </div>

          {/* the same two blocks the live desk closes with, so the desks show
              the same items end to end */}
          <DayMovers best={view.dayBest} worst={view.dayWorst} />
          <RecentCloses mode="paper" quote={bookMode} />
        </>
      )}

      <AlertDialog open={confirmLive} onOpenChange={setConfirmLive}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Switch to the Live Desk?</AlertDialogTitle>
            <AlertDialogDescription>
              This desk shows your exchange-reported balances and confirmed real positions. New live entries only
              fire while live trading is enabled on the desk — enabling it places real market orders on your
              connected exchange. Your Paper Desk and its history stay untouched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay on Paper</AlertDialogCancel>
            <AlertDialogAction onClick={() => persistDesk('live')}>Open Live Desk</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}