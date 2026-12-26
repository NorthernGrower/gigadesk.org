import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw, Save } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { roundTo } from '@/lib/market';
import { readConnections } from '@/lib/reads';
import { bookRuleKeys, bookRuleSet, lockRead } from '@/lib/bookRules';
import { bestRulesFor } from '@/lib/bestRules';
import { Field, Toggle, WarningsBox, deskRuleWarnings, riskFields, entryFields, exitFields, scanEngineFields, marginFields, pyramidFields, BtcBalanceNote, SectionTitle } from '@/components/bot/ruleFields';
import AiTraderRules from '@/components/bot/AiTraderRules';

const EXCHANGE_LABELS = {
  binance_us: 'Binance US',
  binance: 'Binance',
  bybit: 'Bybit',
  kucoin: 'KuCoin',
  kraken: 'Kraken',
};

// The live desk has a rules panel for each book. Both run the same engine and
// trade logic, but the dollar book saves into live_rules and the Bitcoin book
// into live_rules.live_btc_rules. One book's save never moves the other's.
export default function LiveRules({ config, onSaved, book = 'USD', btcBook = null, btcRate = 0, btcBlocked = null, dominance = null }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(null);
  const [connections, setConnections] = useState([]);
  const isBtc = book === 'BTC';

  // a rule never saved shows this book's own default, never another book's value
  const fromConfig = (c) => {
    const lr = bookRuleSet(c, 'live', book);
    // the lock the engine runs: an old saved switch (no keep setting saved
    // beside it) reads OFF here too, so the panel never shows it on
    const lock = lockRead(lr);
    return {
      real_orders_enabled: c?.real_orders_enabled ?? false,
      real_connection_id: c?.real_connection_id || lr.real_connection_id || '',
      live_cap_usd: isBtc ? 0 : lr.live_cap_usd ?? c?.live_rules?.live_cap_usd ?? 0,
      score_bar: lr.score_bar ?? 70,
      risk_per_trade_pct: lr.risk_per_trade_pct ?? 4,
      max_open_positions: lr.max_open_positions ?? 8,
      btc_use_pct: lr.btc_use_pct ?? 100,
      btc_cap_btc: lr.btc_cap_btc ?? 0,
      daily_target_pct: lr.daily_target_pct ?? 2,
      cooldown_minutes: lr.cooldown_minutes ?? 120,
      trailing_stop: lr.trailing_stop ?? true,
      trailing_trigger_pct: lr.trailing_trigger_pct ?? 3,
      trailing_distance_pct: lr.trailing_distance_pct ?? 1.5,
      profit_lock: lock.lockOn,
      legacy_lock: lock.legacy,
      lock_arm_pct: lock.lockArmPct,
      lock_keep_pct: lock.lockKeepPct,
      trading_style: lr.trading_style ?? 'mild',
      timeframe: lr.timeframe ?? '1h',
      market_cap_scope: lr.market_cap_scope ?? 'all',
      sentiment_watch: lr.sentiment_watch ?? true,
      confluence_v2: lr.confluence_v2 ?? true,
      engine_v2: lr.engine_v2 ?? true,
      v2_engine: lr.v2_engine === true,
      margin_engine: isBtc ? false : lr.margin_engine === true,
      margin_leverage: lr.margin_leverage ?? 2,
      max_trade_loss_pct: lr.max_trade_loss_pct ?? 20,
      pyramid: lr.pyramid === true,
      harmonic_algo: lr.harmonic_algo === true,
      always_take_top: lr.always_take_top === true,
      always_take_count: lr.always_take_count ?? 5,
      analyst_on: lr.analyst_on === true,
      ai_trader: lr.ai_trader === true,
      ai_trader_max_positions: lr.ai_trader_max_positions ?? 2,
      ai_trader_budget_pct: lr.ai_trader_budget_pct ?? 20,
      btc_markets: lr.btc_markets === true,
      v3_exit: lr.v3_exit === true,
      failed_exit: lr.failed_exit === true,
      failed_exit_r: lr.failed_exit_r ?? 0.25,
      failed_exit_bars: lr.failed_exit_bars ?? 2,
      pick_exit: lr.pick_exit !== false,
      pick_stop_cap_pct: lr.pick_stop_cap_pct ?? 5,
      pick_max_hold_hours: lr.pick_max_hold_hours ?? 96,
      harmonics: lr.harmonics === true,
      dominance: lr.dominance ?? true,
      // the owner's own notes, saved with the rules so a setting's intent and
      // the questions about it live beside the settings
      desk_notes: c?.desk_notes || '',
    };
  };
  const [live, setLive] = useState(() => fromConfig(config));

  // the form is loaded once per desk and book, never on every background poll:
  // a cycle that lands while the user is editing must not put the old values
  // back. A different config row or the other book still reloads it.
  const syncedFor = useRef('');
  useEffect(() => {
    if (!config) return;
    const key = `${config.id || ''}:${isBtc ? 'BTC' : 'USD'}`;
    if (syncedFor.current === key) return;
    syncedFor.current = key;
    setLive(fromConfig(config));
  }, [config, isBtc]);

  useEffect(() => {
    let alive = true;
    // every connection, not only the trading-enabled ones: a key whose switch is
    // off was missing from the list, so the account looked gone
    readConnections()
      .then((rows) => {
        if (alive) setConnections(rows);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // the switch is the connection's own and is stored on it: turning it on here
  // never asks for the key again. The desk may then send real orders through it,
  // its stops and exits included.
  const enableTrading = async (id) => {
    setSaving('trading');
    try {
      await base44.functions.invoke('checkExchangeConnection', { id, allow_trading: true, force: true });
      setConnections(await readConnections(true));
      toast({
        title: 'Live trading enabled',
        description: 'The desk may now send real orders through this key — a breached stop closes on the next pass.',
      });
      if (onSaved) onSaved();
    } catch (err) {
      toast({ title: 'Could not enable trading', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };
  const setLiveV = (key) => (value) => setLive((prev) => ({ ...prev, [key]: value }));
  const setLiveNum = (key) => (event) => setLive((prev) => ({ ...prev, [key]: event.target.value }));

  const saveLive = async () => {
    setSaving('live');
    try {
      const all = {
        score_bar: Math.max(0, roundTo(Number(live.score_bar), 1)),
        risk_per_trade_pct: roundTo(live.risk_per_trade_pct, 2),
        max_open_positions: Math.max(1, Math.round(Number(live.max_open_positions) || 1)),
        // the Bitcoin book's own share of the account's Bitcoin: 1-100, and 100
        // keeps today's behaviour of using all of it
        btc_use_pct: Math.max(1, Math.min(100, roundTo(Number(live.btc_use_pct) || 100, 0))),
        // the hard ceiling in BTC: 0 is no cap, and the share above still applies
        btc_cap_btc: Math.max(0, roundTo(Number(live.btc_cap_btc) || 0, 8)),
        daily_target_pct: roundTo(live.daily_target_pct, 2),
        cooldown_minutes: Math.max(0, Math.round(Number(live.cooldown_minutes) || 0)),
        trailing_stop: live.trailing_stop,
        trailing_trigger_pct: roundTo(live.trailing_trigger_pct, 2),
        trailing_distance_pct: roundTo(live.trailing_distance_pct, 2),
        profit_lock: live.profit_lock === true,
        // the arm the owner typed is the figure that runs: 0 never arms, and no
        // floor of ours overrides it — the panel warns, it does not change it
        lock_arm_pct: Number.isFinite(Number(live.lock_arm_pct)) ? Math.min(100, Math.max(0, roundTo(Number(live.lock_arm_pct), 1))) : 2,
        lock_keep_pct: Math.max(0, Math.min(100, roundTo(Number(live.lock_keep_pct), 0))),
        trading_style: live.trading_style,
        timeframe: live.timeframe,
        market_cap_scope: live.market_cap_scope,
        sentiment_watch: live.sentiment_watch,
        confluence_v2: live.confluence_v2,
        engine_v2: live.engine_v2,
        v2_engine: live.v2_engine === true,
        margin_engine: isBtc ? false : live.margin_engine,
        margin_leverage: Math.max(1, Math.min(5, Math.round(Number(live.margin_leverage) || 2))),
      max_trade_loss_pct: roundTo(live.max_trade_loss_pct, 1),
      pyramid: live.pyramid === true,
        harmonic_algo: live.harmonic_algo === true,
        always_take_top: live.always_take_top === true,
        always_take_count: Math.max(1, Math.min(10, Math.round(Number(live.always_take_count) || 5))),
        analyst_on: live.analyst_on === true,
        ai_trader: live.ai_trader === true,
        ai_trader_max_positions: Math.max(1, Math.min(10, Math.round(Number(live.ai_trader_max_positions) || 2))),
        ai_trader_budget_pct: Math.max(1, Math.min(100, roundTo(Number(live.ai_trader_budget_pct) || 20, 0))),
        btc_markets: live.btc_markets === true,
        v3_exit: live.v3_exit === true,
        failed_exit: live.failed_exit === true,
        failed_exit_r: roundTo(live.failed_exit_r, 2),
        failed_exit_bars: Math.max(1, Math.min(10, Math.round(Number(live.failed_exit_bars) || 2))),
        pick_exit: live.pick_exit !== false,
        pick_stop_cap_pct: Math.max(0, roundTo(live.pick_stop_cap_pct, 1)),
        pick_max_hold_hours: Math.max(0, Math.round(Number(live.pick_max_hold_hours) || 0)),
        harmonics: live.harmonics === true,
        dominance: live.dominance !== false,
      };
      const pick = Object.fromEntries(bookRuleKeys('live', book)
        // the BTC markets switch and the desk analyst belong to the whole desk,
        // and the Bitcoin share and cap are the Bitcoin book's own rules. The
        // top-pick mode and its count are the desk's rules too: they are read
        // the same on both books and written at the desk level below, never into
        // a book's own set
        .filter((key) => !['btc_markets', 'analyst_on', 'always_take_top', 'always_take_count', 'ai_trader', 'ai_trader_max_positions', 'ai_trader_budget_pct'].includes(key) && (isBtc || !['btc_use_pct', 'btc_cap_btc'].includes(key)) && all[key] != null)
        .map((key) => [key, all[key]]));
      // both books save into live_rules; the Bitcoin book under its own key, so
      // the dollar values it was seeded from stay exactly as they are. The
      // switches shared by the whole desk (real orders, the account, the BTC
      // markets toggle, the analyst) are written at the desk level.
      const saved = {
        ...(config.live_rules || {}),
        real_connection_id: live.real_connection_id || '',
        // the dollar cap is the dollar book's budget; the Bitcoin book spends the
        // account's own Bitcoin, so it never sets or clears it
        ...(isBtc ? {} : { live_cap_usd: roundTo(Number(live.live_cap_usd) || 0, 2) }),
        btc_markets: live.btc_markets === true,
        analyst_on: live.analyst_on === true,
        // the AI trader and its two limits are the live desk's own switches,
        // written at the desk level (live_rules) so the Bitcoin book never
        // carries a copy of them
        ai_trader: live.ai_trader === true,
        ai_trader_max_positions: Math.max(1, Math.min(10, Math.round(Number(live.ai_trader_max_positions) || 2))),
        ai_trader_budget_pct: Math.max(1, Math.min(100, roundTo(Number(live.ai_trader_budget_pct) || 20, 0))),
        // the top-pick mode and its count are the desk's rules, shown on both
        // books: a save from either book sets them for the desk. A copy of them
        // inside the Bitcoin book's own set is what stood that book down while
        // the panel said its picks were on
        always_take_top: live.always_take_top === true,
        always_take_count: Math.max(1, Math.min(10, Math.round(Number(live.always_take_count) || 5))),
        ...(isBtc ? { live_btc_rules: pick } : pick),
      };
      await base44.entities.BotConfig.update(config.id, {
        real_orders_enabled: live.real_orders_enabled,
        live_rules: saved,
        // notes are the desk's, not a book's: one box the owner and the agent
        // both read
        desk_notes: String(live.desk_notes || '').slice(0, 2000),
      });
      toast({ title: `${isBtc ? 'Bitcoin' : 'Dollar'} live rules saved`, description: 'The other book’s rules are untouched.' });
      // the form now holds what was saved: an old saved switch is written
      // with its settings on this save, so it no longer reads as an old row
      setLive((prev) => ({ ...prev, legacy_lock: false }));
      if (onSaved) onSaved();
    } catch (error) {
      toast({ title: 'Could not save', description: error.message, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  // rules-only reset: the best measured settings for THIS book. Real orders,
  // the connection, the dollar budget cap, the other book and every trade are
  // left exactly as they were.
  const resetRules = async () => {
    if (!window.confirm(`Reset the ${isBtc ? 'Bitcoin' : 'dollar'} live book's rules to the best measured settings? Only this book's strategy rules change — real orders, the exchange connection, the budget, trades and the other book are untouched.`)) return;
    setSaving('live');
    try {
      const best = bestRulesFor('live', book);
      // the same keys the Save button writes for this book, and nothing else
      const bestForBook = Object.fromEntries(
        bookRuleKeys('live', book)
          // the desk's own switches stay where they are: a book's reset never
          // moves the BTC markets switch, the analyst or the top-pick mode
          .filter((key) => !['btc_markets', 'analyst_on', 'always_take_top', 'always_take_count'].includes(key))
          .filter((key) => isBtc || !['btc_use_pct', 'btc_cap_btc'].includes(key))
          .filter((key) => best[key] != null)
          .map((key) => [key, best[key]]),
      );
      const liveRules = { ...(config.live_rules || {}) };
      if (isBtc) liveRules.live_btc_rules = { ...(liveRules.live_btc_rules || {}), ...bestForBook };
      else Object.assign(liveRules, bestForBook);
      await base44.entities.BotConfig.update(config.id, { live_rules: liveRules });
      setLive(fromConfig({ ...config, live_rules: liveRules }));
      toast({
        title: `${isBtc ? 'Bitcoin' : 'Dollar'} live rules reset`,
        description: 'V3 loose on; standalone harmonics and the harmonic weight off; 4% risk, 8 slots, 120m cooldown. Orders, connection and the other book are untouched.',
      });
      if (onSaved) onSaved();
    } catch (error) {
      toast({ title: 'Could not reset rules', description: error.message, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="surface space-y-4 p-4">
      <div>
        <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Live bot rules · {isBtc ? 'Bitcoin book' : 'Dollar book'}</p>
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
          These rules govern this live book only — the other book and the paper desk keep their own saved values. Both books run the same trade logic.
        </p>
      </div>

      {/* the account's Bitcoin belongs at the top of the Bitcoin book's rules:
          the share and cap below are meaningless without the holding they
          apply to, and this is the figure that decides whether an entry can
          fire at all. It shows whether or not real orders are switched on. */}
      {isBtc ? <BtcBalanceNote book={btcBook} rate={btcRate} blocked={btcBlocked} /> : null}

      <SectionTitle title="Account" hint="The exchange the live orders go to, and how much of it this book may spend." />
      <Toggle
        label="Real orders"
        hint="When on, live-qualified longs are sent as market orders to the chosen exchange. Auto opens them, approved proposals fire them."
        checked={live.real_orders_enabled}
        onChange={setLiveV('real_orders_enabled')}
      />
      {live.real_orders_enabled ? (
        <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <Field label="Exchange account" hint="Every verified spot connection appears here; one with trading off says so, and it can be turned on below. A perp connection is on the perp book's own page, never this desk's.">
            <Select value={live.real_connection_id || undefined} onValueChange={setLiveV('real_connection_id')}>
              <SelectTrigger>
                <SelectValue placeholder="Choose an account" />
              </SelectTrigger>
              <SelectContent>
                {connections.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label || EXCHANGE_LABELS[c.exchange] || c.exchange}
                    {c.testnet ? ' (testnet)' : ''}
                    {c.allow_trading !== true ? ' · trading off' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {/* the picked account's switch, said where the account is chosen: a
              key with trading off cannot send a real order, its own stop and
              exit included, and the switch is turned on here without the key */}
          {(() => {
            const picked = connections.find((c) => c.id === live.real_connection_id);
            if (!picked || picked.allow_trading === true) return null;
            const name = picked.label || EXCHANGE_LABELS[picked.exchange] || picked.exchange;
            return (
              <div className="space-y-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2">
                <p className="text-[11px] leading-snug text-amber-300">
                  {name} has trading switched off, so no real order can go through it — a breached stop or an exit
                  included. Turn it on here; the key is not asked for again.
                </p>
                <Button size="sm" variant="outline" disabled={saving === 'trading'} onClick={() => enableTrading(picked.id)}>
                  {saving === 'trading' ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}
                  Enable trading on {name}
                </Button>
              </div>
            );
          })()}
          <p className="text-[11px] leading-snug text-muted-foreground">
            Each real order is sized by Risk per trade % of the account's spendable balance, risked between entry and stop. Market orders only; real fills are tracked separately from the paper balance.
          </p>
          {isBtc ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label="Bitcoin balance to use %"
                  hint="How much of the account's spot Bitcoin this book may put to work. 100 uses all of it, 50 keeps half in reserve."
                >
                  <Input
                    className="num"
                    inputMode="decimal"
                    value={live.btc_use_pct}
                    onChange={setLiveNum('btc_use_pct')}
                  />
                </Field>
                <Field
                  label="Hard cap (BTC)"
                  hint="The most BTC the book may ever have deployed, whatever the share above allows. 0 means no cap."
                >
                  <Input
                    className="num"
                    inputMode="decimal"
                    value={live.btc_cap_btc}
                    onChange={setLiveNum('btc_cap_btc')}
                  />
                </Field>
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground">
                Both limits apply together and the smaller one wins: 100% of a 0.002 BTC holding under a 0.001 BTC cap
                deploys at most 0.001 BTC, and 25% of it deploys 0.0005 BTC. Positions already open are never resized —
                they change what new entries may spend. BTC markets are sized from that amount, take longs only, and never
                touch the dollar quote's cash.
              </p>
            </>
          ) : (
            <>
              <p className="text-[11px] leading-snug text-muted-foreground">
                BTC markets are sized from the account's own Bitcoin spot balance instead, and take longs only. The dollar quote's cash is never spent on one, so turning BTC markets on cannot starve the dollar desk.
              </p>
              <Field
                label="Live budget cap ($)"
                hint="The most exchange money real orders may put to work in total across all open positions. 0 means no limit."
              >
                <Input className="num" inputMode="decimal" value={live.live_cap_usd} onChange={setLiveNum('live_cap_usd')} />
              </Field>
            </>
          )}
        </div>
      ) : null}

      <SectionTitle title="Money" hint="What this book risks, how widely, and the money it may spend." />
      {riskFields(live, setLiveNum)}

      <SectionTitle title="Entries" hint="The score a setup must reach, and whether the best of the board is taken anyway." />
      {entryFields(live, setLiveNum, setLiveV)}

      <SectionTitle title="Reading the market" hint="Timeframe, coverage and the engines that score each setup." />
      {scanEngineFields(live, setLiveNum, setLiveV, dominance)}

      <SectionTitle title="Ways to trade" hint="Optional strategies that run beside the main engine. Each decides its own entries; their stops and targets stay fixed at the tested settings." />
      {pyramidFields(live, setLiveV)}
      {!isBtc ? marginFields(live, setLiveNum, setLiveV) : null}

      <SectionTitle title="Exits" hint="How an open trade is protected and when it is let go." />
      {exitFields(live, setLiveNum, setLiveV)}

      {!isBtc ? (
        <>
          <SectionTitle
            title="AI trader"
            hint="A discretionary trader that reads the desk's own data and manages its own live positions with judgment instead of the fixed scripts."
          />
          <AiTraderRules live={live} setLiveNum={setLiveNum} setLiveV={setLiveV} />
        </>
      ) : null}

      <WarningsBox warnings={deskRuleWarnings(live)} />

      {/* a comments box that saves with the rules: what the agent chose, and
          the questions it could not answer from the data. Editable — anything
          written here is read back on the next save. */}
      <div className="space-y-1.5">
        <Label htmlFor="desk-notes" className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
          Notes and questions
        </Label>
        <Textarea
          id="desk-notes"
          className="min-h-[76px] text-[12px]"
          value={live.desk_notes || ''}
          onChange={(e) => setLive((prev) => ({ ...prev, desk_notes: e.target.value }))}
          placeholder={
            'Selections this build made: profit lock OFF by default and per book (this book only — the other book keeps its own switch); arm 2% from the entry (1.5% is the hard floor, a little over the 0.68% round trip); keep 80% of the peak, so a 6% run books 4.8%; exit horizon 15 bars of the desk timeframe; max loss per trade 20%.\n' +
            'Your answers so far: arm from the entry, one switch per book with no bleed-over, a 1h arm that clears the fees, and 80% of the run locked.\n' +
            'Open questions: 1) should a 4h book default to 3% rather than 2%? 2) with the lock on, should the 15-bar horizon still close a trade that never armed — or hold it longer? Type the answers here and they save with the rules.'
          }
        />
      </div>

      <Button className="w-full" onClick={saveLive} disabled={saving === 'live'}>
        {saving === 'live' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
        Save {isBtc ? 'Bitcoin' : 'dollar'} live rules
      </Button>
      <Button variant="outline" className="w-full" onClick={resetRules} disabled={saving === 'live'}>
        <RotateCcw className="mr-2 h-4 w-4" />
        Reset rules to best settings
      </Button>
    </div>
  );
}