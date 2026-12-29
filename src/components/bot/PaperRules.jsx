import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw, Save } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { pageItems, roundTo } from '@/lib/market';
import { fmtUsd } from '@/lib/format';
import { bookRuleKeys, bookRuleSet, lockRead } from '@/lib/bookRules';
import { bestRulesFor } from '@/lib/bestRules';
import { Field, Toggle, WarningsBox, deskRuleWarnings, riskFields, entryFields, exitFields, scanEngineFields, pyramidFields, SectionTitle, aiFields } from '@/components/bot/ruleFields';
import { AiTraderDeskToggle } from '@/components/bot/AiTraderRules';
// The margin engine is live-desk only — the paper panel never shows or saves it.
// The exchange holding is the live book's funding, so it is never shown here
// either: the paper book trades the bankroll below, and nothing of the account's.

// Each desk has a paper rules panel for each book. The books share the engine
// and the trade logic, but save their values separately: the dollar book into
// the config, the Bitcoin book into btc_rules.
export default function PaperRules({ config, onSaved, book = 'USD', btcRate = 0, dominance = null }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(null);
  const isBtc = book === 'BTC';

  const fromConfig = (c) => {
    const view = bookRuleSet(c, 'paper', book);
    // the lock the engine runs: an old saved switch (no keep setting saved
    // beside it) reads OFF here too, so the panel never shows it on
    const lock = lockRead(view);
    return {
      starting_btc: isBtc ? c?.btc_starting_btc ?? 0 : 0,
      starting_balance: isBtc ? c?.btc_starting_balance ?? 10000 : c?.starting_balance ?? 10000,
      profit_mode: view.profit_mode || 'compound',
      score_bar: view.score_bar ?? 70,
      // the owner's notes and the agent's questions: one box for the desk, as
      // on the live panel, so both books read the same record
      desk_notes: c?.desk_notes || '',
      risk_per_trade_pct: view.risk_per_trade_pct ?? 4,
      max_open_positions: view.max_open_positions ?? 8,
      daily_target_pct: view.daily_target_pct ?? 2,
      cooldown_minutes: view.cooldown_minutes ?? 120,
      trailing_stop: view.trailing_stop ?? true,
      // the profit lock belongs to the paper book too: a paper winner is kept
      // by the same rule a live one is
      profit_lock: lock.lockOn,
      legacy_lock: lock.legacy,
      lock_arm_pct: lock.lockArmPct,
      lock_keep_pct: lock.lockKeepPct,
      trailing_trigger_pct: view.trailing_trigger_pct ?? 3,
      trailing_distance_pct: view.trailing_distance_pct ?? 1.5,
      allow_shorts: view.allow_shorts ?? true,
      trading_style: view.trading_style || 'mild',
      timeframe: view.timeframe || '1h',
      market_cap_scope: view.market_cap_scope || 'all',
      sentiment_watch: view.sentiment_watch ?? true,
      confluence_v2: view.confluence_v2 !== false,
      engine_v2: view.engine_v2 !== false,
      v2_engine: view.v2_engine === true,
      max_trade_loss_pct: view.max_trade_loss_pct ?? 20,
      pyramid: view.pyramid === true,
      harmonic_algo: view.harmonic_algo === true,
      always_take_top: view.always_take_top === true,
      always_take_count: view.always_take_count ?? 5,
      analyst_on: view.analyst_on === true,
      btc_markets: view.btc_markets === true,
      v3_exit: view.v3_exit === true,
      failed_exit: view.failed_exit === true,
      failed_exit_r: view.failed_exit_r ?? 0.25,
      failed_exit_bars: view.failed_exit_bars ?? 2,
      pick_exit: view.pick_exit !== false,
      pick_stop_cap_pct: view.pick_stop_cap_pct ?? 5,
      pick_max_hold_hours: view.pick_max_hold_hours ?? 96,
      harmonics: view.harmonics === true,
      dominance: view.dominance ?? true,
    };
  };
  const [paper, setPaper] = useState(() => fromConfig(config));

  // the form is loaded once per desk and book, never on every background poll:
  // a cycle that lands while the user is editing must not put the old values
  // back. A different config row or the other book still reloads it.
  const syncedFor = useRef('');
  useEffect(() => {
    if (!config) return;
    const key = `${config.id || ''}:${isBtc ? 'BTC' : 'USD'}`;
    if (syncedFor.current === key) return;
    syncedFor.current = key;
    setPaper(fromConfig(config));
  }, [config, isBtc]);

  const setPaperV = (key) => (value) => setPaper((prev) => ({ ...prev, [key]: value }));
  const setPaperNum = (key) => (event) => setPaper((prev) => ({ ...prev, [key]: event.target.value }));

  // the values shared by both books, normalised exactly as the panel shows them
  const values = () => ({
    profit_mode: paper.profit_mode,
    score_bar: Math.max(0, roundTo(Number(paper.score_bar), 1)),
    risk_per_trade_pct: roundTo(paper.risk_per_trade_pct, 2),
    max_open_positions: Math.max(1, Math.round(Number(paper.max_open_positions) || 1)),
    daily_target_pct: roundTo(paper.daily_target_pct, 2),
    cooldown_minutes: Math.max(0, Math.round(Number(paper.cooldown_minutes) || 0)),
    trailing_trigger_pct: roundTo(paper.trailing_trigger_pct, 2),
    trailing_distance_pct: roundTo(paper.trailing_distance_pct, 2),
    trailing_stop: paper.trailing_stop,
    profit_lock: paper.profit_lock === true,
    // the arm the owner typed is the figure that runs: 0 never arms, and no
    // floor of ours overrides it — the panel warns, it does not change it
    lock_arm_pct: Number.isFinite(Number(paper.lock_arm_pct)) ? Math.min(100, Math.max(0, roundTo(Number(paper.lock_arm_pct), 1))) : 2,
    lock_keep_pct: Math.max(0, Math.min(100, roundTo(Number(paper.lock_keep_pct), 0))),
    allow_shorts: paper.allow_shorts,
    trading_style: paper.trading_style,
    timeframe: paper.timeframe,
    market_cap_scope: paper.market_cap_scope,
    sentiment_watch: paper.sentiment_watch,
    confluence_v2: paper.confluence_v2,
    engine_v2: paper.engine_v2,
    v2_engine: paper.v2_engine === true,
    max_trade_loss_pct: roundTo(paper.max_trade_loss_pct, 1),
    pyramid: paper.pyramid === true,
    harmonic_algo: paper.harmonic_algo === true,
    always_take_top: paper.always_take_top === true,
    always_take_count: Math.max(1, Math.min(10, Math.round(Number(paper.always_take_count) || 5))),
    analyst_on: paper.analyst_on === true,
    btc_markets: paper.btc_markets === true,
    v3_exit: paper.v3_exit === true,
    failed_exit: paper.failed_exit === true,
    failed_exit_r: roundTo(paper.failed_exit_r, 2),
    failed_exit_bars: Math.max(1, Math.min(10, Math.round(Number(paper.failed_exit_bars) || 2))),
    pick_exit: paper.pick_exit !== false,
    pick_stop_cap_pct: Math.max(0, roundTo(paper.pick_stop_cap_pct, 1)),
    pick_max_hold_hours: Math.max(0, Math.round(Number(paper.pick_max_hold_hours) || 0)),
    harmonics: paper.harmonics === true,
    dominance: paper.dominance !== false,
  });

  // only this book's keys are written; the other book's set is never touched.
  // The switches that belong to the whole desk (the BTC markets switch and the
  // desk analyst) stay at the desk level, so both book panels see the same one.
  const DESK_KEYS = ['btc_markets', 'analyst_on'];
  const pick = (keys, source) =>
    Object.fromEntries(
      keys.filter((key) => !DESK_KEYS.includes(key) && source[key] != null).map((key) => [key, source[key]]),
    );

  const savePaper = async () => {
    setSaving('paper');
    try {
      const all = values();
      if (isBtc) {
        const saved = pick(bookRuleKeys('paper', 'BTC'), all);
        // the top-pick mode and its count are the desk's rules, read the same
        // on both books: they are written at the desk level below instead,
        // because a copy of theirs inside this book's own set is what stood the
        // book down while the panel said its picks were on
        delete saved.always_take_top;
        delete saved.always_take_count;
        saved.starting_balance = roundTo(paper.starting_balance, 2);
        saved.profit_mode = paper.profit_mode;
        // the BTC bankroll is the rule: price it once here so the cash the book
        // spends and the cash the desk shows agree with the number just entered.
        // With positions still open the cash is left alone — a reset is the
        // explicit way to re-anchor a book that is mid-trade.
        const startBtc = Number(paper.starting_btc) > 0 ? Number(paper.starting_btc) : 0;
        const startUsd =
          startBtc > 0 && Number(btcRate) > 0 ? startBtc * Number(btcRate) : roundTo(paper.starting_balance, 2);
        let noOpenBtc = false;
        try {
          const open = await base44.entities.Trade.filter(
            { mode: 'paper', status: 'open', quote_asset: 'BTC' },
            { limit: 1 },
          );
          noOpenBtc = pageItems(open).length === 0;
        } catch {
          // unknown: leave the cash untouched rather than re-anchor blind
        }
        await base44.entities.BotConfig.update(config.id, {
          btc_rules: { ...(config.btc_rules || {}), ...saved },
          // the book's bankroll and the desk-level switches both live on the config
          btc_starting_btc: roundTo(startBtc, 8),
          btc_starting_balance: roundTo(startUsd, 2),
          ...(noOpenBtc && startBtc > 0 && Number(btcRate) > 0
            ? { btc_cash_balance: roundTo(startUsd, 2) }
            : {}),
          btc_markets: paper.btc_markets === true,
          analyst_on: paper.analyst_on === true,
          always_take_top: paper.always_take_top === true,
          always_take_count: Math.max(1, Math.min(10, Math.round(Number(paper.always_take_count) || 5))),
          // notes are the desk's, not a book's: one box both read
          desk_notes: String(paper.desk_notes || '').slice(0, 2000),
        });
      } else {
        const saved = pick(bookRuleKeys('paper', 'USD'), all);
        await base44.entities.BotConfig.update(config.id, {
          ...saved,
          starting_balance: roundTo(paper.starting_balance, 2),
          target_pct: roundTo(paper.daily_target_pct, 2),
          btc_markets: paper.btc_markets === true,
          analyst_on: paper.analyst_on === true,
          // notes are the desk's, not a book's: one box both read
          desk_notes: String(paper.desk_notes || '').slice(0, 2000),
        });
      }
      toast({ title: `${isBtc ? 'Bitcoin' : 'Dollar'} paper rules saved`, description: 'The other book’s rules are untouched.' });
      // the form now holds what was saved: an old saved switch is written
      // with its settings on this save, so it no longer reads as an old row
      setPaper((prev) => ({ ...prev, legacy_lock: false }));
      if (onSaved) onSaved();
    } catch (error) {
      toast({ title: 'Could not save', description: error.message, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  // rules-only reset: the best measured settings for THIS book. No trades,
  // balances, equity history, bankroll, desk switch or other book is touched.
  const resetRules = async () => {
    if (!window.confirm(`Reset the ${isBtc ? 'Bitcoin' : 'dollar'} paper book's rules to the best measured settings? Only this book's rules change — trades, balance, history and the other book are untouched.`)) return;
    setSaving('paper');
    try {
      const best = bestRulesFor('paper', book);
      // the same keys the Save button writes for this book, and nothing else.
      // The top-pick mode and its count are the desk's rules, so a book's reset
      // leaves them exactly where the panel has them
      const bestForBook = pick(bookRuleKeys('paper', book), best);
      delete bestForBook.always_take_top;
      delete bestForBook.always_take_count;
      if (isBtc) {
        await base44.entities.BotConfig.update(config.id, {
          btc_rules: { ...(config.btc_rules || {}), ...bestForBook },
        });
      } else {
        await base44.entities.BotConfig.update(config.id, bestForBook);
      }
      setPaper(fromConfig({ ...config, ...(isBtc ? { btc_rules: { ...(config.btc_rules || {}), ...bestForBook } } : bestForBook) }));
      toast({
        title: `${isBtc ? 'Bitcoin' : 'Dollar'} paper rules reset`,
        description: 'V3 loose on; standalone harmonics and the harmonic weight off; 4% risk, 8 slots, 120m cooldown. Only this book changed.',
      });
      if (onSaved) onSaved();
    } catch (error) {
      toast({ title: 'Could not reset rules', description: error.message, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  // full reset of THIS book only: wipes its paper trades, its equity history,
  // the lessons filed under its key and those trades' alerts, then puts its own
  // balance back to the starting amount. The other book and every live trade are
  // left exactly as they are — two markets on two bankrolls.
  const resetBalance = async () => {
    const other = isBtc ? 'dollar' : 'Bitcoin';
    if (!window.confirm(`Reset the ${isBtc ? 'Bitcoin' : 'dollar'} paper book? This deletes every ${isBtc ? 'Bitcoin' : 'dollar'}-book paper trade, its lessons and its equity history, and sets its balance back to the starting amount. The ${other} book and every live trade are untouched.`)) return;
    setSaving('paper');
    try {
      const res = await base44.functions.invoke('resetPaperTrading', { book: isBtc ? 'BTC' : 'USD' });
      const data = res.data || {};
      const balance = roundTo(data.starting_balance ?? paper.starting_balance, 2);
      const counts = data.counts || {};
      toast({
        title: `${isBtc ? 'Bitcoin' : 'Dollar'} paper book reset`,
        description: `${counts.paper_trades ?? 0} paper trades and ${counts.lessons ?? 0} lessons cleared. Balance back to ${
          isBtc
            ? `${roundTo(data.starting_btc ?? paper.starting_btc, 8)} BTC (${fmtUsd(balance)})`
            : fmtUsd(balance)
        }.`,
      });
      if (onSaved) onSaved();
    } catch (error) {
      toast({ title: 'Could not reset', description: error.message, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="surface space-y-4 p-4">
      <div>
        <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
          Paper bot rules · {isBtc ? 'Bitcoin book' : 'Dollar book'}
        </p>
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
          These rules govern this paper book only — the other book and the live desk keep their own saved values. Both books run the same trade logic.
        </p>
      </div>

      <SectionTitle title="AI trader" hint="The live desk's discretionary AI trader. It trades the live dollar book only and is shared by the whole desk." />
      <AiTraderDeskToggle config={config} onSaved={onSaved} />

      <SectionTitle title="Desk analyst" hint="The desk-wide, read-only AI commentary switch. It never opens or closes a trade." />
      {aiFields(paper, setPaperV)}

      <SectionTitle title="Money" hint="The paper bankroll and what this book risks on each trade." />
      <div className="grid grid-cols-2 gap-3">
        {isBtc ? (
          <Field label="Starting bankroll (BTC)" hint="Your paper Bitcoin book's bankroll in bitcoin. The desk translates it at the live BTC rate to size its trades; the dollar value below moves with BTC.">
            <Input className="num" inputMode="decimal" value={paper.starting_btc} onChange={setPaperNum('starting_btc')} />
            <p className="num text-[11px] text-muted-foreground">
              {Number(paper.starting_btc) > 0 && btcRate > 0
                ? `${fmtUsd(Number(paper.starting_btc) * btcRate)} at ${fmtUsd(btcRate)}/BTC`
                : 'Enter an amount to see its dollar value.'}
            </p>
          </Field>
        ) : null}
        <Field label={isBtc ? 'Fallback bankroll (USD)' : 'Starting balance'} hint={isBtc ? 'Used only when no BTC amount is set above.' : 'Your paper bankroll in USD.'}>
          <Input className="num" inputMode="decimal" value={paper.starting_balance} onChange={setPaperNum('starting_balance')} />
        </Field>
        <Field
          label="Profit handling"
          hint={
            paper.profit_mode === 'stack'
              ? 'Profits are set aside and only the starting capital (plus losses) stays in the pool.'
              : 'Booked profits roll back into the pool and grow future position sizes.'
          }
        >
          <Select value={paper.profit_mode} onValueChange={setPaperV('profit_mode')}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="compound">Compound profits</SelectItem>
              <SelectItem value="stack">Stack profits aside</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>

      {riskFields(paper, setPaperNum)}

      <SectionTitle title="Entries" hint="The score a setup must reach, and whether the best of the board is taken anyway." />
      {entryFields(paper, setPaperNum, setPaperV)}

      <Toggle
        label="Short trades"
        hint="Let the paper bot profit from breakdowns as well as breakouts."
        checked={paper.allow_shorts}
        onChange={setPaperV('allow_shorts')}
      />

      <SectionTitle title="Reading the market" hint="Timeframe, coverage and the engines that score each setup." />
      {scanEngineFields(paper, setPaperNum, setPaperV, dominance)}

      <SectionTitle title="Ways to trade" hint="Optional strategies that run beside the main engine. Each decides its own entries; their stops and targets stay fixed at the tested settings." />
      {pyramidFields(paper, setPaperV)}

      <SectionTitle title="Exits" hint="How an open trade is protected and when it is let go." />
      {exitFields(paper, setPaperNum, setPaperV)}

      {/* the perp book's rules are its own, on the PERP book's page — never a
          section of this spot book's form: the two books share no money, no
          positions and no settings. */}

      <WarningsBox warnings={deskRuleWarnings(paper)} />

      {/* the owner's own notes and the agent's open questions, saved with the
          rules so a setting's intent and the questions about it live beside it.
          One box for the desk, as on the live panel: both books read it. */}
      <div className="space-y-1.5">
        <Label htmlFor="paper-desk-notes" className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
          Notes and questions
        </Label>
        <Textarea
          id="paper-desk-notes"
          className="min-h-[76px] text-[12px]"
          value={paper.desk_notes || ''}
          onChange={(e) => setPaper((prev) => ({ ...prev, desk_notes: e.target.value }))}
          placeholder={'Selections, decisions and open questions live here. Type an answer or a question and it saves with the rules.'}
        />
      </div>

      <Button className="w-full" onClick={savePaper} disabled={saving === 'paper'}>
        {saving === 'paper' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
        Save {isBtc ? 'Bitcoin' : 'dollar'} paper rules
      </Button>
      <Button variant="outline" className="w-full" onClick={resetRules} disabled={saving === 'paper'}>
        <RotateCcw className="mr-2 h-4 w-4" />
        Reset rules to best settings
      </Button>
      <Button variant="outline" className="w-full border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={resetBalance} disabled={saving === 'paper'}>
        <RotateCcw className="mr-2 h-4 w-4" />
        Reset paper stats
      </Button>
    </div>
  );
}