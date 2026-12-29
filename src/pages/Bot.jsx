import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import PositionsPanel from '@/components/dashboard/PositionsPanel';
import BotControls from '@/components/bot/BotControls';
import ProposedTrades from '@/components/bot/ProposedTrades';
import RiskSettings from '@/components/bot/RiskSettings';
import LearnedPanel from '@/components/bot/LearnedPanel';
import LiveVsPaper from '@/components/bot/LiveVsPaper';
import AnalystPanel from '@/components/bot/AnalystPanel';
import AiTraderPanel from '@/components/bot/AiTraderPanel';
import { ErrorNotice, LoadingBlock } from '@/components/common/States';
import { bookRuleSet } from '@/lib/bookRules';
import { useToast } from '@/components/ui/use-toast';
import { Button } from '@/components/ui/button';
import { fmtPrice, fmtUsd } from '@/lib/format';
import useSavedBalance from '@/hooks/useSavedBalance';
import { onTradesChange } from '@/lib/live';
import { emitBotTick, ensureBotConfig, getLastBot, runBot, tradeAction } from '@/lib/market';
import { readProposed, forgetRead } from '@/lib/reads';

export default function Bot() {
  const { toast } = useToast();
  const [config, setConfig] = useState(null);
  const [bot, setBot] = useState(null);
  const [proposed, setProposed] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [closingId, setClosingId] = useState(null);
  const [closingAll, setClosingAll] = useState(false);
  const [error, setError] = useState(null);
  const [bookMode, setBookMode] = useState(null);

  // live-desk balance mechanism: the saved connection balance, re-read from
  // the exchange every minute — light bot cycles never refresh it themselves
  const connectionId = bot?.config?.real_connection_id || bot?.live?.connection?.id || null;
  const savedBalance = useSavedBalance(connectionId, bot?.live?.connection);

  const loadProposed = async () => {
    // one reader for the proposals: the tick, the load and the trade listener
    // all ask for the same list, and each of them used to spend a request
    const rows = await readProposed();
    setProposed(rows);
  };

  // a light pass reads no board, so its scan figures are empty: the desk keeps
  // the last full pass's numbers for that line rather than blanking them and
  // reading as a bot that never looked at a coin
  const [lastFull, setLastFull] = useState(null);
  const keepScan = (data) => {
    if (data && data.light !== true) setLastFull(data);
    return data;
  };

  const cycle = async (light = false) => {
    setRunning(true);
    setError(null);
    try {
      const data = keepScan(await runBot(light));
      setBot(data);
      if (data.config) setConfig(data.config);
      await loadProposed();
      emitBotTick(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
      setLoading(false);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      // revisits render the last cycle immediately; the light refresh below updates it
      const cached = getLastBot();
      if (cached) {
        setBot(cached);
        if (cached.config) setConfig(cached.config);
        setLoading(false);
      }
      try {
        const cfg = await ensureBotConfig();
        if (!alive) return;
        setConfig(cfg);
      } catch (err) {
        if (alive) setError(err.message);
      }
      cycle(true);
    })();

    const onTick = (event) => {
      const data = event.detail;
      if (!data) return;
      setBot(keepScan(data));
      if (data.config) setConfig(data.config);
      loadProposed();
      setRunning(false);
    };
    window.addEventListener('bot:tick', onTick);

    // live updates: a changed trade refreshes positions and proposals
    // (a cooldown keeps the bot's own mark-to-market writes from fanning out)
    let lastLiveRefresh = 0;
    const stopLive = onTradesChange(() => {
      if (Date.now() - lastLiveRefresh < 15000) return;
      lastLiveRefresh = Date.now();
      runBot(true)
        .then((data) => {
          if (!alive) return;
          setBot(keepScan(data));
          if (data.config) setConfig(data.config);
          loadProposed();
        })
        .catch(() => {});
    });

    return () => {
      alive = false;
      window.removeEventListener('bot:tick', onTick);
      stopLive();
    };
  }, []);

  const changeMode = async (mode) => {
    try {
      await base44.entities.BotConfig.update(config.id, { mode });
      setConfig((prev) => ({ ...prev, mode }));
      toast({ title: `Bot set to ${mode === 'auto' ? 'fully automatic' : mode === 'approve' ? 'approve each trade' : 'signals only'}` });
    } catch (err) {
      toast({ title: 'Could not change the mode', description: err.message, variant: 'destructive' });
    }
  };

  const toggleAutoRun = async (value) => {
    try {
      await base44.entities.BotConfig.update(config.id, { auto_run: value });
      setConfig((prev) => ({ ...prev, auto_run: value }));
    } catch (err) {
      toast({ title: 'Could not update the schedule', description: err.message, variant: 'destructive' });
    }
  };

  const handleProposal = async (action, tradeId) => {
    setBusyId(tradeId);
    try {
      await tradeAction(action, tradeId);
      // the list this page reads is shared: a proposal just taken is stale there
      forgetRead('trades:proposed');
      toast({ title: action === 'approve' ? 'Position opened' : 'Proposal skipped' });
      await cycle(true);
    } catch (err) {
      toast({ title: 'Could not update the proposal', description: err.message, variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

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
      await cycle(true);
    } catch (err) {
      toast({ title: 'Could not close the position', description: err.message, variant: 'destructive' });
    } finally {
      setClosingId(null);
    }
  };

  const closeAll = async () => {
    setClosingAll(true);
    try {
      // close-everything closes the book this desk is showing, never both
      const result = await tradeAction('close_all', '', { book: isBtc ? 'BTC' : 'USD' });
      toast({
        title: result.closed ? `Closed ${result.closed} position${result.closed === 1 ? '' : 's'}` : 'Nothing to close',
        description: result.closed ? `${fmtUsd(result.pnl_usd)} booked into your journal` : undefined,
      });
      await cycle(true);
    } catch (err) {
      toast({ title: 'Could not close every position', description: err.message, variant: 'destructive' });
    } finally {
      setClosingAll(false);
    }
  };

  const turnOffAiTrader = async () => {
    if (!config?.id) return;
    try {
      const liveRules = { ...(config.live_rules || {}), ai_trader: false };
      await base44.entities.BotConfig.update(config.id, { live_rules: liveRules });
      setConfig((prev) => (prev ? { ...prev, live_rules: liveRules } : prev));
      toast({ title: 'AI trader off', description: 'It will make no further AI calls or trades.' });
    } catch (err) {
      toast({ title: 'Could not turn off the AI trader', description: err.message, variant: 'destructive' });
    }
  };

  const turnOffAnalyst = async () => {
    if (!config?.id) return;
    try {
      const patch = { analyst_on: false };
      if (config.live_rules) patch.live_rules = { ...config.live_rules, analyst_on: false };
      await base44.entities.BotConfig.update(config.id, patch);
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              analyst_on: false,
              live_rules: prev.live_rules ? { ...prev.live_rules, analyst_on: false } : prev.live_rules,
            }
          : prev,
      );
      toast({ title: 'Desk analyst off', description: 'No more AI commentary calls will be made from this desk.' });
    } catch (err) {
      toast({ title: 'Could not turn off the desk analyst', description: err.message, variant: 'destructive' });
    }
  };

  if (loading && !bot) return <LoadingBlock label="Loading bot stats and rules" />;

  // the page follows the desk: the paper desk shows paper stats and paper
  // positions, the live desk keeps its exchange-reported view
  const desk = config?.active_desk === 'live' ? 'live' : 'paper';
  const aiTraderOn = config?.live_rules?.ai_trader === true;
  const analystOn = desk === 'live' ? config?.live_rules?.analyst_on === true : config?.analyst_on === true;
  const integrationLimit = Boolean(error && /limit of integrations/i.test(error));
  // the bot page follows the desk's book: the rules panel shows only that book's
  // rules. The desk's own switch saves active_book, so a reload keeps the choice.
  const currentBook = config?.active_book === 'BTC' ? 'BTC' : 'USD';
  const book = bookMode || currentBook;
  const isBtc = book === 'BTC';
  // the board figures and the books' own last reasons come from the last full
  // pass: a light refresh reads no board, and its empty numbers would blank the
  // desk's scan line and its reason
  const scan = bot && bot.light !== true ? bot : lastFull || bot;
  // the Bitcoin book's hard cap is set in BTC, and the stats row reads in
  // dollars: it is shown at the live rate, so "no cap" only ever means none
  const btcCapUsd =
    (Number(bot?.btc_markets?.book?.cap_btc) || 0) * (Number(bot?.btc_markets?.btc_usd) || 0);
  // the live Bitcoin book's exchange holding: the cycle's own read first, then
  // the one-minute saved read, so the box never falls to $0 between cycles
  const btcRateNow = Number(bot?.btc_markets?.btc_usd) || 0;
  const btcBookBalanceBtc =
    Number(bot?.btc_markets?.book?.balance_btc) || Number(savedBalance?.btc) || 0;
  const btcBookBalanceUsd =
    Number(bot?.btc_markets?.book?.balance_usd) > 0
      ? Number(bot.btc_markets.book.balance_usd)
      : btcBookBalanceBtc * btcRateNow;

  const changeBook = async (next) => {
    setBookMode(next);
    try {
      if (config?.id) {
        const patch = { active_book: next };
        await base44.entities.BotConfig.update(config.id, patch);
        setConfig((prev) => (prev ? { ...prev, ...patch } : prev));
      }
    } catch {
      // the page still shows the chosen book for this session
    }
    // a full cycle is the one that scans the BTC board: run it now, so the
    // book the user just chose fills with its pairs instead of waiting
    if (next === 'BTC') cycle(false);
  };

  return (
    <div className="space-y-4">
      {integrationLimit ? (
        <div className="space-y-2">
          <ErrorNotice
            message="The app has reached its monthly integration limit, so the bot cycle did not run. Turn off the AI trader or desk analyst below to stop AI integration calls; the limit resets monthly."
            onRetry={() => cycle(false)}
          />
          <div className="flex flex-wrap gap-2">
            {aiTraderOn ? (
              <Button size="sm" onClick={turnOffAiTrader}>
                Turn off AI trader
              </Button>
            ) : null}
            {analystOn ? (
              <Button size="sm" variant="outline" onClick={turnOffAnalyst}>
                Turn off desk analyst
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() => document.getElementById('ai-trader')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              Open AI switch
            </Button>
          </div>
        </div>
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => cycle(false)} />
      ) : null}

      <BotControls
        config={config}
        running={running}
        onModeChange={changeMode}
        onToggleAutoRun={toggleAutoRun}
        onRunNow={() => cycle(false)}
        desk={desk}
        book={book}
        onBookChange={changeBook}
        stats={
          desk === 'paper'
            ? {
                balance: isBtc ? bot?.btc_markets?.book?.cash : bot?.cash,
                balanceBtc: isBtc && Number(bot?.btc_markets?.btc_usd) > 0
                  ? (Number(bot?.btc_markets?.book?.cash) || 0) / Number(bot.btc_markets.btc_usd)
                  : null,
                exposure: isBtc
                  ? (bot?.positions || [])
                      .filter((p) => (p.mode || 'paper') === 'paper' && p.quote_asset === 'BTC')
                      .reduce((a, p) => a + (Number(p.size_usd) || 0), 0)
                  : bot?.exposure,
                unrealized: isBtc ? bot?.btc_markets?.book?.unrealized : bot?.unrealized,
                realizedToday: isBtc ? bot?.btc_markets?.book?.realized_today : bot?.realized_today,
                // the same figure in the money that book holds, so the box can
                // lead in bitcoin with the dollar value under it
                realizedTodayBtc:
                  isBtc && btcRateNow > 0
                    ? (Number(bot?.btc_markets?.book?.realized_today) || 0) / btcRateNow
                    : null,
                dailyGoal: isBtc
                  ? (Number(bot?.btc_markets?.book?.starting_balance) || 0) *
                    (Number(bookRuleSet(config, 'paper', 'BTC')?.daily_target_pct) || 2) / 100
                  : bot?.daily_goal,
                openCount: isBtc ? bot?.btc_markets?.book?.open_paper : bot?.open_count,
                scanned: isBtc ? scan?.btc_markets?.scanned : scan?.scanned,
                v3: isBtc ? bot?.btc_markets?.v3 : bot?.v3,
              }
            : {
                balance: isBtc ? btcBookBalanceUsd : savedBalance?.usd != null ? savedBalance.usd : bot?.live?.balance_usd,
                balanceBtc: isBtc ? btcBookBalanceBtc : null,
                balanceStale: !isBtc && bot?.live?.balance_stale && savedBalance?.usd == null,
                balanceError: isBtc ? null : bot?.live?.balance_error,
                exposure: isBtc ? bot?.btc_markets?.book?.live_exposure : bot?.live?.exposure,
                cap: isBtc ? btcCapUsd : bot?.live?.cap_usd,
                budget: isBtc
                  ? btcCapUsd > 0
                    ? Math.max(0, btcCapUsd - (Number(bot?.btc_markets?.book?.live_exposure) || 0))
                    : null
                  : bot?.live?.budget_left,
                unrealized: isBtc ? bot?.btc_markets?.book?.live_unrealized : bot?.live?.unrealized,
                realizedToday: isBtc ? bot?.btc_markets?.book?.live_realized_today : bot?.live?.realized_today,
                // and the live Bitcoin book's realised today in bitcoin too
                realizedTodayBtc:
                  isBtc && btcRateNow > 0
                    ? (Number(bot?.btc_markets?.book?.live_realized_today) || 0) / btcRateNow
                    : null,
                openCount: isBtc ? bot?.btc_markets?.book?.open_live : bot?.live?.open_count,
                scanned: isBtc
                  ? scan?.btc_markets?.live_board?.scanned ?? scan?.btc_markets?.scanned
                  : scan?.scanned,
                enabled: bot?.live?.enabled,
                v3: isBtc ? bot?.btc_markets?.v3 : bot?.v3,
              }
        }
      />

      {isBtc && bot?.btc_markets?.venue_reason ? (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] leading-snug text-amber-300">
          {bot.btc_markets.venue_reason}
        </p>
      ) : null}
      {/* why this desk's book took nothing last pass, in the book's own words:
          the paper book's reason and the live book's are separate, so the page
          never explains one book with the other's gate */}
      {isBtc && (desk === 'paper' ? scan?.btc_markets?.paper_blocked_reason : scan?.btc_markets?.blocked_reason) ? (
        <p className="rounded-xl border border-border/60 bg-secondary/20 px-3 py-2 text-[11px] leading-snug text-muted-foreground">
          Last pass: {desk === 'paper' ? scan.btc_markets.paper_blocked_reason : scan.btc_markets.blocked_reason}
        </p>
      ) : null}
      {isBtc && !bot?.btc_markets?.on ? (
        <p className="rounded-xl border border-border/60 bg-secondary/20 px-3 py-2 text-[11px] leading-snug text-muted-foreground">
          The BTC book is not enabled for this desk yet. Turn on “BTC markets” under the rules below, or run a full cycle — the paper desk enables it when you select the BTC book.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {/* the proposals belong to the book the page is showing: a
              Bitcoin-market proposal is not the dollar desk's to approve, and
              a dollar one is not the Bitcoin book's — the same split the
              positions below already make */}
          <ProposedTrades
            trades={proposed.filter((t) => (isBtc ? t.quote_asset === 'BTC' : t.quote_asset !== 'BTC'))}
            onAction={handleProposal}
            busyId={busyId}
          />
          <PositionsPanel
            title={isBtc ? 'Bitcoin book positions' : desk === 'paper' ? 'Paper positions' : 'Live positions'}
            positions={(desk === 'paper'
              ? (bot?.positions || []).filter((p) => (p.mode || 'paper') === 'paper')
              : bot?.live?.positions || []
            ).filter((p) => (isBtc ? p.quote_asset === 'BTC' : p.quote_asset !== 'BTC'))}
            onClose={closePosition}
            onCloseAll={closeAll}
            closingId={closingId}
            closingAll={closingAll}
            hint={
              desk === 'paper'
                ? isBtc ? 'Open Bitcoin-book paper positions, marked to market every cycle.' : 'Open paper positions, marked to market every cycle.'
                : isBtc ? 'Exchange-reported Bitcoin-book positions, marked to market every cycle.' : 'Exchange-reported live positions, marked to market every cycle.'
            }
          />
        </div>
        <div className="space-y-4">
          <LearnedPanel />
          <AnalystPanel desk={desk} config={config} />
          {desk === 'live' && !isBtc ? <AiTraderPanel config={config} /> : null}
          <div id="risk-rules">
            <RiskSettings
              config={config}
              onSaved={() => cycle(true)}
              desk={desk}
              book={book}
              btcBook={bot?.btc_markets?.book || null}
              btcRate={Number(bot?.btc_markets?.btc_usd) || 0}
              btcBlocked={bot?.btc_markets?.blocked_reason || null}
              dominance={bot?.dominance || null}
            />
          </div>
          {/* where the two desks can still read differently, beside the rules
              they are measured against: read-only, and the full read of the
              cycle, guard and order path is in the chat's report */}
          <LiveVsPaper />
        </div>
      </div>
    </div>
  );
}