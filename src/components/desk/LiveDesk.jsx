import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Landmark,
  Layers,
  Loader2,
  PauseCircle,
  PlayCircle,
  Wallet,
  XCircle,
} from 'lucide-react';
import StatCard from '@/components/common/StatCard';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import MarketPulse from '@/components/dashboard/MarketPulse';
import PositionsPanel from '@/components/dashboard/PositionsPanel';
import EquityPanel from '@/components/dashboard/EquityPanel';
import SmartMoneyPanel from '@/components/dashboard/SmartMoneyPanel';
import TodayProgress from '@/components/dashboard/TodayProgress';
import TopPicks from '@/components/desk/TopPicks';
import DayMovers from '@/components/desk/DayMovers';
import RecentCloses from '@/components/desk/RecentCloses';
import { bookRuleSet } from '@/lib/bookRules';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { base44 } from '@/api/base44Client';
import useSavedBalance from '@/hooks/useSavedBalance';
import { emitBotTick, runBot, tradeAction } from '@/lib/market';
import { edgeRefused } from '@/lib/live';
import { fmtPct, fmtUsd } from '@/lib/format';
import { formatDistanceToNowStrict } from 'date-fns';

const ago = (iso) => {
  if (!iso) return 'never';
  try {
    return `${formatDistanceToNowStrict(new Date(iso))} ago`;
  } catch {
    return 'unknown';
  }
};

// A failure now carries the exchange's own words plus a probe's verdict, which
// is far too long for a one-line pill: the first part stands in for it, and the
// whole message stays on the exchange card under Settings.
const brief = (text, max = 110) => {
  const said = String(text || '');
  return said.length > max ? `${said.slice(0, max - 1).trimEnd()}…` : said;
};

// The live desk, laid out exactly as the paper desk is, showing one book at a
// time — the dollar market or the Bitcoin market, from the switch beside the
// desk switch. The book changes every figure on the page: its balance, its
// equity, its day, its positions, its top pick and its mood. In the Bitcoin
// book the balance is the Bitcoin the account holds with its dollar value, and
// its positions are the BTC-quoted ones, priced in bitcoin on their own pairs.
export default function LiveDesk({
  bot,
  pulse,
  book = 'USD',
  onClosePosition,
  onCloseAll,
  closingId,
  closingAll,
  onBackToPaper,
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [toggling, setToggling] = useState(false);
  // the Bitcoin desk's own sale: the account's bitcoin converted into the
  // account's dollars. Only this book can do it — the order path refuses the
  // same sale from the dollar book, so the button lives here and nowhere else.
  const [sellOpen, setSellOpen] = useState(false);
  const [sellAmount, setSellAmount] = useState('');
  const [selling, setSelling] = useState(false);

  const sellBtc = async () => {
    setSelling(true);
    try {
      const wanted = Number(sellAmount) || 0;
      const result = await tradeAction('sell_btc', '', wanted > 0 ? { btc: wanted } : {});
      toast({
        title: `Sold ${result.sold_btc} BTC`,
        description: `${fmtUsd(result.sold_usd)} into the account's cash at ${fmtUsd(result.price)}. The desk picks the new balances up on its next cycle.`,
      });
      setSellOpen(false);
      setSellAmount('');
    } catch (err) {
      toast({ title: 'Could not sell the bitcoin', description: err.message, variant: 'destructive' });
    } finally {
      setSelling(false);
    }
  };

  const live = bot?.live || {};
  const connection = live.connection;
  const btc = bot?.btc_markets || {};
  const btcBook = btc.book || {};
  const btcBoard = btc.board || {};
  const btcMode = book === 'BTC';
  const staleScan = bot?.updated_at ? Date.now() - Date.parse(bot.updated_at) > 10 * 60000 : true;
  const connectionId = bot?.config?.real_connection_id || connection?.id || null;
  // a saved balance the desk keeps on the connection, refreshed every minute
  // so a failed live read never blanks the figure — and so a row the edge's
  // refusal stranded is re-checked and lifted instead of staying red
  const savedBalance = useSavedBalance(connectionId, connection);
  const balanceUsd =
    live.balance_usd != null
      ? live.balance_usd
      : savedBalance?.usd != null
        ? savedBalance.usd
        : connection?.balance_usd != null
          ? connection.balance_usd
          : null;
  const balanceAsOf =
    live.balance_as_of || savedBalance?.asOf || connection?.balance_updated_at || connection?.last_checked_at || null;
  const liveDayPct = Number(bot?.config?.live_rules?.daily_target_pct ?? bot?.config?.daily_target_pct) || 2;
  // the Bitcoin book keeps its own daily target, separate from the dollar book's
  const btcDayPct = Number(bookRuleSet(bot?.config, 'live', 'BTC')?.daily_target_pct) || 2;

  // one book on the page at a time: a position belongs to the book its own
  // quote names, so nothing here mixes the dollar book with the Bitcoin one
  const bookPositions = (live.positions || []).filter((p) =>
    btcMode ? p.quote_asset === 'BTC' : (p.quote_asset || 'USD') !== 'BTC',
  );
  const btcRate = Number(btc.btc_usd) || Number(live.btc_rate) || 0;
  const btcBalance =
    Number(btcBook.balance_btc) ||
    Number(live.btc_balance) ||
    // the one-minute saved read is the last-resort copy: a light cycle that
    // skipped its own account read must never blank the holding
    Number(savedBalance?.btc) ||
    0;
  const btcBalanceUsd =
    btcBook.balance_usd != null
      ? Number(btcBook.balance_usd)
      : btcBalance * btcRate || Number(live.btc_balance_usd) || 0;
  const btcDailyGoal = btcBalanceUsd > 0 ? (btcBalanceUsd * btcDayPct) / 100 : 0;
  // the account total prices every holding, so this book's own dollars are
  // named beside it. The bitcoin stays the Bitcoin book's — reading the total as
  // cash here made it look as though the dollar desk had sold that bitcoin.
  const accountUsd =
    live.account_usd != null
      ? Number(live.account_usd)
      : balanceUsd != null
        ? Number(balanceUsd)
        : null;
  const cashUsd =
    live.cash_usd != null
      ? Number(live.cash_usd)
      : savedBalance?.cashUsd != null
        ? Number(savedBalance.cashUsd)
        : null;
  // the dollar book's own equity: its cash, the capital it has deployed in its
  // own positions, and their open P&L. The account total leads the balance
  // card — every holding priced — but it is not this book's equity: adding it
  // here made the dollar desk's equity include the bitcoin the Bitcoin book
  // holds. The deployed capital is this book's own, though: it was spent out of
  // this book's cash and is still its money, so leaving it out made equity
  // fall by the size of every position the desk opened.
  const usdExposure = Number(live.exposure) || 0;
  const usdEquity =
    cashUsd != null
      ? (cashUsd || 0) + usdExposure + (Number(live.unrealized) || 0)
      : balanceUsd != null
        ? (balanceUsd || 0) + usdExposure + (Number(live.unrealized) || 0)
        : null;

  const view = btcMode
    ? {
        // the account's Bitcoin leads the Bitcoin book: what it holds, and what
        // that is worth at the live rate
        balanceLabel: 'Bitcoin balance',
        balanceValue: btcBalance > 0 ? `${btcBalance} BTC` : '0 BTC',
        balanceSub:
          btcRate > 0
            ? `${fmtUsd(btcBalanceUsd)} at ${fmtUsd(btcRate)}`
            : btcBalance > 0
              // the holding is real, its dollar value is what is missing: say
              // that rather than print a confident $0.00
              ? 'dollar value unavailable — the BTC rate is missing this cycle'
              : 'no Bitcoin on the account yet',
        // the holding with what this book has deployed and their open P&L: the
        // deployed capital is still the account's money, so counting only the
        // cash left made equity drop by every position opened
        equity:
          Number(btcBook.equity_usd) ||
          btcBalanceUsd + (Number(btcBook.live_exposure) || 0) + (Number(btcBook.live_unrealized) || 0),
        realizedToday: Number(btcBook.live_realized_today) || 0,
        openCount: Number(btcBook.open_live) || 0,
        unrealized: Number(btcBook.live_unrealized) || 0,
        exposure: Number(btcBook.live_exposure) || 0,
        dailyGoal: btcDailyGoal,
        goalHit: btcDailyGoal > 0 && (Number(btcBook.live_realized_today) || 0) >= btcDailyGoal,
        startingBalance: btcBalanceUsd,
        top: btcBoard.top || [],
        summary: btcBoard.summary || null,
        medianChange24h: btcBoard.median_change_24h || 0,
        universe: btcBoard.universe || 0,
        scanned: btcBoard.scanned || 0,
        dayBest: btcBook.live_day_best,
        dayWorst: btcBook.live_day_worst,
        // the Bitcoin book trades the account's own bitcoin, so its trading
        // balance is that holding in dollars
        tradingBalance: btcBalanceUsd,
        tradingStart: null,
      }
    : {
        balanceLabel: 'Exchange balance',
        balanceValue: accountUsd != null ? fmtUsd(accountUsd) : '—',
        balanceSub:
          accountUsd != null
            ? [
                cashUsd != null ? `${fmtUsd(cashUsd)} cash` : null,
                // the bitcoin the total also prices, so the two add up to what
                // the exchange page shows and neither looks like the other
                btcBalance > 0 && btcRate > 0 ? `${btcBalance} BTC ≈ ${fmtUsd(btcBalanceUsd)}` : null,
                'exchange-reported',
                `saved ${ago(balanceAsOf)}`,
              ]
                .filter(Boolean)
                .join(' · ')
            : 'unavailable — verify the connection',
        equity: usdEquity,
        realizedToday: Number(live.realized_today) || 0,
        openCount: live.open_count ?? 0,
        unrealized: Number(live.unrealized) || 0,
        exposure: Number(live.exposure) || 0,
        dailyGoal: live.daily_goal ?? 0,
        goalHit: live.goal_hit === true,
        startingBalance: accountUsd || 0,
        top: bot?.top || [],
        summary: pulse?.summary ?? bot?.summary,
        medianChange24h: pulse ? pulse.median_change_24h : bot?.median_change_24h,
        universe: pulse ? pulse.universe : bot?.universe,
        scanned: bot?.scanned || 0,
        dayBest: live.day_best,
        dayWorst: live.day_worst,
        // the money this book is trading with: its cash plus its own open
        // positions, and what that was the first time the desk read it
        tradingBalance: live.trading_balance != null ? Number(live.trading_balance) : null,
        tradingStart: Number(live.trading_start) || 0,
      };
  const goalPct = view.dailyGoal ? (view.realizedToday / view.dailyGoal) * 100 : 0;
  // a dollar figure on the Bitcoin book is also shown in the money that book
  // actually holds: the BTC amount leads, the dollar value sits under it
  const btcAmount = (usd) => {
    const amount = Number(usd) || 0;
    if (!(btcRate > 0)) return null;
    return `${(amount / btcRate).toFixed(6).replace(/\.?0+$/, '')} BTC`;
  };

  const setPaused = async (paused) => {
    setToggling(true);
    try {
      if (bot?.config?.id) {
        await base44.entities.BotConfig.update(bot.config.id, { real_orders_enabled: !paused });
      }
      const fresh = await runBot(true);
      emitBotTick(fresh);
      toast({
        title: paused ? 'Live trading paused' : 'Live trading enabled',
        description: paused
          ? 'New live entries are stopped. Open real positions are still managed by your rules.'
          : 'Qualifying setups will now send real market orders to your exchange.',
      });
    } finally {
      setToggling(false);
    }
  };

  const connPill = () => {
    if (!connection)
      return (
        <Link to="/settings" className="flex items-center gap-1.5 text-[11px] text-amber-300 hover:underline">
          <XCircle className="h-3.5 w-3.5" /> No verified exchange — connect one in Settings
        </Link>
      );
    // a refusal at the exchange's edge never reached the exchange: the key is
    // not rejected and nothing is wrong with it, so the pill is amber and says
    // what happened in plain words — the exchange card under Settings carries
    // the same sentence in full, with no raw code to decode. A row an old
    // refusal stranded is read the same way, or the desk would keep printing
    // its raw code over a blip the exchange never even saw.
    if (edgeRefused(connection))
      return (
        <span className="flex items-center gap-1.5 text-[11px] text-amber-300">
          <PauseCircle className="h-3.5 w-3.5" /> {connection.label}: edge unreachable — nothing sent, retrying
        </span>
      );
    if (connection.status !== 'connected')
      return (
        <span className="flex items-center gap-1.5 text-[11px] text-rose-300">
          <XCircle className="h-3.5 w-3.5" /> {connection.label}: {brief(connection.status_message || connection.status)}
        </span>
      );
    return (
      <span className="flex items-center gap-1.5 text-[11px] text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" /> {connection.label}
        {connection.allow_trading ? '' : ' (view only)'} · synced {ago(connection.last_checked_at)}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* live only: the connection behind every figure on this page, and the
          double-confirmed control over whether new real orders may fire */}
      <div className="surface flex flex-wrap items-center justify-between gap-3 border-amber-400/20 p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-300 ring-1 ring-amber-400/30">
              Live desk
            </span>
            {connPill()}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Balances are exchange-reported, positions come from confirmed fills, and every position shows its
            exchange and pair. Stops are software-monitored exits your rules execute each cycle — and a breached
            stop or the per-trade loss cap is closed within five minutes by the desk guard, even while the app is
            closed.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {live.paused ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button size="sm" className="bg-emerald-500/90 text-black hover:bg-emerald-400" disabled={toggling}>
                  <PlayCircle className="h-4 w-4" /> Enable live trading
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Enable live trading?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Qualifying setups will send real market orders on{' '}
                    {connection?.label || 'your connected exchange'} under your risk rules and budget cap. New
                    entries stop the moment you pause again.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => setPaused(false)}>Enable</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button size="sm" variant="destructive" disabled={toggling}>
                  <PauseCircle className="h-4 w-4" /> Pause live trading
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Pause live trading?</AlertDialogTitle>
                  <AlertDialogDescription>
                    New live entries stop immediately. Nothing is sold — your open real positions keep being
                    managed by your stop, target and sentiment rules.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => setPaused(true)}>Pause entries</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onBackToPaper}>
            Back to Paper
          </Button>
        </div>
      </div>

      {live.balance_stale ? (
        <div className="rounded-xl border border-rose-400/30 bg-rose-400/5 p-3 text-[12px] text-rose-300">
          The last balance read failed — showing the saved balance
          {balanceAsOf ? ` from ${ago(balanceAsOf)}` : ''}
          . Figures below may be out of date. {live.balance_error || ''}
        </div>
      ) : null}

      {/* why a qualifying setup can't become an order: the account gate in the
          way is named here, never left as a hidden reason a pick vanished for */}
      {live.entry_blocked && !live.paused ? (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] leading-snug text-amber-300">
          {live.entry_blocked}
        </p>
      ) : null}

      {/* the money the bot can actually spend leads the desk: in the Bitcoin
          book that is the Bitcoin the account holds, with its dollar value */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard
          label={view.balanceLabel}
          value={view.balanceValue}
          sub={view.balanceSub}
          icon={btcMode ? Wallet : Landmark}
        />
        <StatCard
          label="Equity"
          value={view.equity == null ? '—' : fmtUsd(view.equity)}
          sub={btcMode ? 'holding, deployed and unrealised' : 'cash, deployed and unrealised'}
          icon={Wallet}
        />
        {/* the balance the desk is trading with, and where it started: cash
            plus this book's own positions, so the bitcoin in the same account
            never reads as this desk's money */}
        <StatCard
          label="Trading balance"
          value={view.tradingBalance == null ? '—' : fmtUsd(view.tradingBalance)}
          sub={
            view.tradingStart > 0 && view.tradingBalance != null
              ? `${view.tradingBalance >= view.tradingStart ? '+' : ''}${fmtUsd(view.tradingBalance - view.tradingStart)} since ${fmtUsd(view.tradingStart)}`
              : btcMode
                ? 'the account\u2019s bitcoin in dollars'
                : 'cash plus its own open positions'
          }
          tone={view.tradingStart > 0 && view.tradingBalance != null ? (view.tradingBalance >= view.tradingStart ? 'up' : 'down') : undefined}
          icon={Wallet}
        />
        <StatCard
          label={btcMode ? 'Today realised (BTC)' : 'Today realised'}
          value={btcMode ? btcAmount(view.realizedToday) || fmtUsd(view.realizedToday) : fmtUsd(view.realizedToday)}
          sub={
            btcMode
              ? `${fmtUsd(view.realizedToday)} · ${fmtPct(goalPct)} of ${btcAmount(view.dailyGoal) || fmtUsd(view.dailyGoal || 0)} target`
              : `${fmtPct(goalPct)} of your ${fmtUsd(view.dailyGoal || 0)} target`
          }
          tone={view.realizedToday >= 0 ? 'up' : 'down'}
        />
        <StatCard
          label="Open positions"
          value={view.openCount}
          sub={`${fmtUsd(view.exposure)} deployed`}
          icon={Layers}
        />
        <StatCard
          label="Unrealised"
          value={fmtUsd(view.unrealized)}
          sub={`${view.scanned || 0} coins scanned`}
          tone={view.unrealized >= 0 ? 'up' : 'down'}
        />
      </div>

      {/* the Bitcoin book's figures belong to the Bitcoin book: the dollar desk
          shows the dollar account only, so nothing here reads as part of it. The
          BTC markets switch is under Bot → Rules → Live rules. */}
      <TodayProgress
        realizedToday={view.realizedToday}
        dailyGoal={view.dailyGoal ?? 0}
        goalHit={view.goalHit}
        openCount={view.openCount}
        scanned={view.scanned}
        startingBalance={view.startingBalance || 0}
        btcRate={btcMode ? btcRate : 0}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <TopPicks
            rows={view.top}
            positions={bookPositions}
            targetPct={liveDayPct}
            allowStored={!btcMode}
            // the Bitcoin book takes longs only, so its desk shows one pick
            allowShorts={!btcMode}
            onOpenChart={(symbol) => navigate(`/coin/${symbol}${btcMode ? '?quote=BTC' : ''}`)}
            onAnalyze={(symbol) => navigate(`/coin/${symbol}?ai=1${btcMode ? '&quote=BTC' : ''}`)}
          />

          {btcMode ? (
            // the account's own Bitcoin, summarised above the same equity chart
            // the dollar desk has — drawn from this book's own candles
            <>
            <div className="surface p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] uppercase tracking-[0.16em] text-amber-300">Bitcoin account</p>
                {/* the switch that decides whether this book can trade at all:
                    showing it here means an idle Bitcoin book says why */}
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] uppercase ${
                    btc.live_on ? 'bg-primary/15 text-primary' : 'bg-secondary text-muted-foreground'
                  }`}
                >
                  {btc.live_on ? 'BTC markets on' : 'BTC markets off'}
                </span>
              </div>
              {/* why this book is idle, in the cycle's own words: the switch, the
                  venue, the key, the Bitcoin to spend, its slots, its brake, the
                  score bar or a pick waiting for approval. It was only on the Bot
                  page's rules panel, so an idle Bitcoin desk looked broken. */}
              {btc.blocked_reason ? (
                <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/5 px-2.5 py-1.5 text-[11px] leading-snug text-amber-300">
                  {btc.blocked_reason}
                </p>
              ) : null}
              <div className="mt-2 grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Bitcoin held</p>
                  <p className="num mt-1 text-base font-semibold">
                    {btcBalance > 0 ? `${btcBalance} BTC` : '0 BTC'}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Worth</p>
                  <p className="num mt-1 text-base font-semibold">{fmtUsd(btcBalanceUsd)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Deployed</p>
                  <p className="num mt-1 text-base font-semibold">{fmtUsd(view.exposure)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Positions</p>
                  <p className="num mt-1 text-base font-semibold">{view.openCount}</p>
                </div>
              </div>
              {/* the figure the entries are actually sized from, beside the
                  holding it comes out of: the share of the spot Bitcoin this
                  book may deploy, under its own cap */}
              {btc.spendable_btc != null ? (
                <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                  Usable for entries: {btc.spendable_btc} BTC
                  {btcRate > 0 ? ` (${fmtUsd(Number(btc.spendable_usd) || 0)})` : ''} ·{' '}
                  {Number(btc.use_pct) || 100}% of the holding
                  {Number(btc.cap_btc) > 0 ? `, capped at ${btc.cap_btc} BTC` : ''}
                </p>
              ) : null}
              {/* the Bitcoin longs on the board, best first, each with what became
                  of it, against the bar this book reads from its own rules. The
                  bar is never guessed: it is the one on the rules page, printed
                  beside the scores it was measured against. */}
              {btc.picks && btc.picks.length ? (
                <div className="mt-3 space-y-1 border-t border-border/50 pt-2">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    Bitcoin picks on the board · bar {btc.score_bar ?? '—'}
                  </p>
                  {btc.picks.map((p) => (
                    <p key={p.symbol} className="flex items-baseline justify-between gap-2 text-[11px]">
                      <span className={`num ${p.over_bar ? 'text-foreground' : 'text-muted-foreground'}`}>
                        {p.symbol} · {p.side || 'long'} · {p.score}
                      </span>
                      <span className="text-right text-muted-foreground">{p.outcome}</span>
                    </p>
                  ))}
                </div>
              ) : null}
              {/* Selling is this book's own action: the account's bitcoin is
                  what it is funded from, and the dollar desk is refused the
                  same sale by the order path itself. */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
                <p className="min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground">
                  Sell bitcoin for dollars at market. The dollars land in the account's cash; this desk is the only one
                  allowed to do it.
                </p>
                <AlertDialog open={sellOpen} onOpenChange={setSellOpen}>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[11px]" disabled={!(btcBalance > 0) || selling}>
                      {selling ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      Sell BTC
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Sell bitcoin for dollars?</AlertDialogTitle>
                      <AlertDialogDescription>
                        A market sale of {sellAmount || 'all of it'} BTC on {connection?.label || 'your exchange'}. The bitcoin
                        leaves the account and the dollars arrive as its cash. A real order — it cannot be undone.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-1.5">
                      <Label className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">Bitcoin to sell</Label>
                      <Input
                        className="num"
                        inputMode="decimal"
                        value={sellAmount}
                        onChange={(e) => setSellAmount(e.target.value)}
                        placeholder={String(btcBalance)}
                      />
                      <p className="text-[11px] leading-snug text-muted-foreground">
                        You hold {btcBalance} BTC{btcRate > 0 ? ` (${fmtUsd(btcBalanceUsd)})` : ''}. Leave it blank to sell
                        all of it.
                      </p>
                    </div>
                    <AlertDialogFooter>
                      <AlertDialogCancel disabled={selling}>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        disabled={selling}
                        onClick={(e) => {
                          e.preventDefault();
                          sellBtc();
                        }}
                      >
                        {selling ? 'Selling…' : 'Sell'}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
            {/* the same equity chart the dollar desk has, drawn from this
                book's own candles in bitcoin: its holding plus its open legs'
                P&L, marked to market */}
            <EquityPanel
              desk="live"
              book="BTC"
              btcRate={btcRate}
              startingBalance={btcBalance}
              liveEquity={
                btcRate > 0
                  ? btcBalance +
                    ((Number(btcBook.live_exposure) || 0) + (Number(btcBook.live_unrealized) || 0)) / btcRate
                  : btcBalance
              }
              dailyTargetPct={btcDayPct}
            />
          </>
          ) : (
            <EquityPanel
              desk="live"
              startingBalance={view.startingBalance || 0}
              dailyTargetPct={liveDayPct}
              liveEquity={usdEquity}
            />
          )}

          <PositionsPanel
            positions={bookPositions}
            onClose={onClosePosition}
            onCloseAll={onCloseAll}
            closingId={closingId}
            closingAll={closingAll}
            hint={
              btcMode
                ? 'Your real Bitcoin-market positions — each is priced in BTC on its own pair. Closing sends a real sell on that pair.'
                : 'Your real positions on the exchange — each shows its exchange and pair. Closing sends a real sell order.'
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

      {/* live only, below the desk's shared layout: the exchange's own counts,
          the day's best and worst, and the last real closes */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <div className="surface p-3">
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Eligible markets</p>
          <p className="num mt-1 text-lg font-semibold">
            {live.eligible_markets != null ? live.eligible_markets.toLocaleString() : '—'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            active pairs verified on {connection?.label || 'the exchange'}
          </p>
        </div>
        <div className="surface p-3">
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Last scan</p>
          <p className={`num mt-1 text-lg font-semibold ${staleScan ? 'text-amber-300' : ''}`}>{ago(bot?.updated_at)}</p>
          <p className="text-[11px] text-muted-foreground">
            {staleScan ? 'stale — waiting on the next full cycle' : 'fresh'}
          </p>
        </div>
      </div>

      <DayMovers best={view.dayBest} worst={view.dayWorst} />

      <RecentCloses mode="real" quote={book} />
    </div>
  );
}
