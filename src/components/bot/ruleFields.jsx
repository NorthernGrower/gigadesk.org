import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { base44 } from '@/api/base44Client';
import { useToast } from '@/components/ui/use-toast';
import { TIMEFRAMES, TIERS } from '@/lib/market';
import { fmtUsd } from '@/lib/format';

export function Field({ label, hint, children }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">{label}</Label>
      {children}
      {hint ? <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function Toggle({ label, hint, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-border/60 bg-secondary/20 px-3 py-2.5">
      <div>
        <p className="text-xs font-medium">{label}</p>
        {hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

// A heading between groups of rules: money, entries, engines, exits and tools
// each sit together on the panel instead of being mixed through one long list.
export function SectionTitle({ title, hint }) {
  return (
    <div className="space-y-0.5 pt-1">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{title}</p>
      {hint ? <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

// What the exchange account holds in Bitcoin, as the last bot cycle read it,
// and what the Bitcoin book's own share and cap allow of it. Shown at the top
// of the rules panel on both desks, so the book never asks how much to spend
// without saying how much there is — and, on the live desk, why no Bitcoin
// entry could fire.
export function BtcBalanceNote({ book, rate = 0, blocked = null, note }) {
  const held = Number((book || {}).balance_btc) || 0;
  const usable = Number((book || {}).usable_btc) || 0;
  const pct = Math.max(1, Math.min(100, Number((book || {}).use_pct) || 100));
  const cap = Number((book || {}).cap_btc) || 0;
  return (
    <div className="rounded-xl border border-border/60 bg-secondary/20 px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Bitcoin on the exchange</p>
        <p className="num text-[11px] text-muted-foreground">
          {pct}% usable{cap > 0 ? ` · cap ${cap} BTC` : ''}
        </p>
      </div>
      <p className="num mt-1 text-base font-semibold">
        {held > 0 ? `${held} BTC` : '0 BTC'}
        {held > 0 && rate > 0 ? (
          <span className="ml-2 text-[11px] font-normal text-muted-foreground">
            {fmtUsd(held * rate)} at {fmtUsd(rate)}
          </span>
        ) : null}
      </p>
      <p className="text-[11px] leading-snug text-muted-foreground">
        {note ||
          (usable > 0
            ? `${usable} BTC may be put to work at that share and cap.`
            : held > 0
              ? 'Nothing usable at that share and cap.'
              : 'No Bitcoin on the exchange, so no Bitcoin-market entry can fire.')}
      </p>
      {blocked ? (
        <p className="mt-1.5 rounded-lg border border-amber-400/30 bg-amber-400/5 px-2 py-1.5 text-[11px] leading-snug text-amber-300">
          Last cycle: {blocked}
        </p>
      ) : null}
    </div>
  );
}

// What Bitcoin's share of the board is, and which way it moved over the day:
// the axis the alt entries are weighted on. Shown next to the switches so a
// desk sees the reading its score came from instead of trusting a number it
// never sees.
export function DominanceNote({ market }) {
  const pct = Number(market && market.pct);
  if (!(pct > 0)) return null;
  const change = market && market.change_24h != null ? Number(market.change_24h) : null;
  const points = Number(market && market.points) || 0;
  const falling = change != null && change < 0;
  return (
    <div className="rounded-xl border border-border/60 bg-secondary/20 px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Bitcoin dominance</p>
        <p className="text-[11px] text-muted-foreground">last cycle</p>
      </div>
      <p className="num mt-1 text-base font-semibold">
        {pct.toFixed(2)}%
        {change != null ? (
          <span className={`ml-2 text-[11px] font-normal ${falling ? 'text-emerald-400' : 'text-amber-400'}`}>
            {falling ? 'down' : 'up'} {Math.abs(change).toFixed(2)} pts in 24h
          </span>
        ) : null}
      </p>
      <p className="text-[11px] leading-snug text-muted-foreground">
        {change == null
          ? 'No reading from a day ago yet, so no weight is applied. It needs one cycle roughly a day apart before it can say which way the share is going.'
          : `${falling ? 'Falling' : 'Climbing'} — alts travel ${falling ? 'better' : 'worse'} in this tape. A long carries ${
              points > 0 ? '+' : ''
            }${points} to its score, a short the same amount the other way. A weight on the order setups are taken in, never a signal on its own.`}
      </p>
    </div>
  );
}

export function WarningsBox({ warnings }) {
  if (!warnings.length) return null;
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-400">Trading blocker check</p>
      <ul className="mt-1.5 space-y-1.5">
        {warnings.map((text, i) => (
          <li key={i} className="text-[11px] leading-snug text-amber-200/90">{text}</li>
        ))}
      </ul>
    </div>
  );
}

// The coin score the engine trades at: a dropdown with 70 — the backtested
// most profitable bar — as its default, plus an inline warning the moment
// any other number is picked.
export function ScoreBarField({ form, setNum }) {
  const value = Number(form.score_bar);
  const options = Array.from(new Set([40, 50, 55, 60, 65, 70, 75, 80, value]))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  return (
    <Field
      label="Entry score bar"
      hint="The minimum coin score the engine trades, and the bar its top picks must clear too — with top picks on, nothing under this score opens. 70 is the default. Lowering it also eases the trend and volume gates automatically — no other settings to touch."    >
      <Select
        value={String(Number.isFinite(value) ? value : 70)}
        onValueChange={(v) => setNum('score_bar')({ target: { value: v } })}
      >
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((n) => (
            <SelectItem key={n} value={String(n)}>
              {n === 70 ? '70 (backtested optimum)' : String(n)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {Number.isFinite(value) && value !== 70 ? (
        <p className="text-[11px] leading-snug text-amber-400">
          Warning: 70 is the backtested most profitable score bar. Picking {value} takes more trades with weaker setups.
        </p>
      ) : null}
    </Field>
  );
}

// Entry gates are managed by the bot; only user-controlled risk is warned here.
export function deskRuleWarnings(rules) {
  const w = [];
  if ((Number(rules.risk_per_trade_pct) || 0) > 15)
    w.push(`Risk per trade ${rules.risk_per_trade_pct}% is very high — a short run of stops can halve the desk.`);
  // the bar is what selects top picks when that mode is on, so a book set to
  // anything other than 70 should say so plainly
  if (rules.score_bar != null && Number(rules.score_bar) !== 70)
    w.push(`Score bar ${Number(rules.score_bar)} differs from the tested optimum of 70. With top picks on, nothing under this score is bought; with it off, V3's daily gates decide the entries.`);
  // the standalone harmonic tool no longer has a switch on this panel: a book
  // still carrying the old one is running a strategy that measured break-even
  // at best, so it is named here and the reset is the way out
  if (rules.harmonic_algo === true)
    w.push('Standalone harmonic patterns are no longer a switch on this panel, and this book still has them on. They measured +0.11% per trade at base costs and −0.51% at realistic ones over 110 out-of-sample trades — Reset rules switches them off.');
  // an old saved switch with no keep setting saved beside it reads OFF in the
  // cycle and the guard — the panel shows it off and says why, so it can never
  // show a lock that is not running. Ticking it and Save writes its settings
  if (rules.legacy_lock === true)
    w.push('The profit lock was switched on by an old build and carries no keep setting with it — it reads OFF, so no trade is locked. Tick Profit lock on again and Save to run it.');
  return w;
}

/**
 * The perp book's one switch. It is its own component because the perp rules are
 * the desk's, not a book's: it reads and writes `perp_short_engine` on the config
 * itself, so it never rides on a paper or live book's form state.
 *
 * The switch is honest about what it does today: the strategy decides, and no
 * order goes out until the perp order path signs one.
 */
export function PerpEngineToggle({ config, onSaved }) {
  const { toast } = useToast();
  const [on, setOn] = React.useState(config?.perp_short_engine === true);
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    setOn(config?.perp_short_engine === true);
  }, [config?.id, config?.perp_short_engine]);

  const change = async (next) => {
    if (!config?.id) return;
    setSaving(true);
    setOn(next);
    try {
      await base44.entities.BotConfig.update(config.id, { perp_short_engine: next });
      if (onSaved) onSaved();
      toast({
        title: next ? 'Combined short engine on' : 'Combined short engine off',
        description: next
          ? 'The perp book will short a fresh break under the daily SMA200 on a volume-confirmed breakdown, a rejection at the 50-day or a death cross. It places no order until the Hyperliquid order path is signed.'
          : 'Nothing of the perp short engine runs.',
      });
    } catch (error) {
      setOn(!next);
      toast({ title: 'Could not save', description: error.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Toggle
      label="Combined short engine (perps)"
      hint="One switch for the whole short strategy, built from the studies on six untouched coin sets: a short only in the ten bars after the coin breaks under its daily SMA200 with BTC under its own, and only on a volume-confirmed breakdown, a rejection at the 50-day or a death cross — 2xATR stop, 30-bar horizon. Being under the SMA200 alone was worth nothing, so it is not the gate. Off by default. It decides but places no order yet: a Hyperliquid order needs an approved API wallet's signature, which this desk does not sign."
      checked={on}
      onChange={saving ? () => {} : change}
    />
  );
}

// Money: how much the desk risks and how far it spreads that risk. These four
// belong together, ahead of any entry or engine choice.
export function riskFields(form, setNum) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Risk per trade %" hint="Share of the balance risked between entry and stop.">
        <Input className="num" inputMode="decimal" value={form.risk_per_trade_pct} onChange={setNum('risk_per_trade_pct')} />
      </Field>
      <Field label="Max open positions">
        <Input className="num" inputMode="numeric" value={form.max_open_positions} onChange={setNum('max_open_positions')} />
      </Field>
      <Field label="Daily target %" hint="Your daily progress goal. It does not block new entries.">
        <Input className="num" inputMode="decimal" value={form.daily_target_pct} onChange={setNum('daily_target_pct')} />
      </Field>
      <Field label="Cooldown (minutes)" hint="How long a coin is left alone after a trade closes.">
        <Input className="num" inputMode="numeric" value={form.cooldown_minutes} onChange={setNum('cooldown_minutes')} />
      </Field>
    </div>
  );
}

// The AI trader switch is desk-wide, so it sits at the top of every rules panel
// instead of being buried among the scan engines. Turning it off stops every AI
// integration call; the trading rules and the bot's own cycles do not need it.
export function aiFields(form, setV) {
  return (
    <div id="ai-trader">
      <Toggle
        label="Desk analyst (AI commentary)"
        hint="Read-only AI commentary on this desk. Once a day it writes a short note from the desk's own trades and rules, the scanner's setups, BTC's tape and your watchlist. It cannot place, close, size or approve a trade. It is the switch that makes AI integration calls — turn it off if the app reports the monthly integration limit."
        checked={form.analyst_on === true}
        onChange={setV('analyst_on')}
      />
    </div>
  );
}

// What the desk buys: the score a setup must reach, and the top-pick option for
// buying the best of the board even when a setup misses the gates.
export function entryFields(form, setNum, setV) {
  return (
    <>
      <ScoreBarField form={form} setNum={setNum} />
      <Toggle
        label="Always take the top picks"
        hint={`Buys only this book's ${Number(form.always_take_count) || 5} highest scoring coins, on the cycle it is switched on — no waiting for price to pull back to its average. Only coins at or over the entry score bar above are bought; if none clears the bar, nothing opens. That number is the total this desk and book keep open, not one per cycle: with that many open nothing more is taken until one closes. Every other buy signal — the scored gates, the V3 plan and the harmonic tool — is overridden for that pass. A pick is no V3 entry: its exit is the top pick exit under Exits — the scan's stop capped from the entry, a hold timer, the profit lock on the way up and the per-trade loss cap on the way down; risk sizing is unchanged.`}
        checked={form.always_take_top === true}
        onChange={setV('always_take_top')}
      />
      {form.always_take_top === true ? (
        <Field
          label="How many top picks"
          hint="1 to 10, and this book's own number — the total open top picks for this desk and book. With that many open the desk takes nothing more until one closes. The other book and the other desk keep their own numbers; the book's free slots and risk brakes still apply."
        >
          <Input className="num" inputMode="numeric" value={form.always_take_count} onChange={setNum('always_take_count')} />
        </Field>
      ) : null}
    </>
  );
}

// Everything that decides how an open trade is managed lives together: its
// trailing stop, the profit lock that keeps a share of a run, and the hard loss
// The desk has ONE base exit rule: its stop, the per-trade loss cap below, and
// a 15-bar horizon. It used to offer a trailing stop, a break-even, a scale-out
// and a fixed target as well; each of those was replayed on the same entries and
// each made less, because the profit is the few runs that go far and an early
// exit turns them into ordinary ones. The owner's profit lock below is the one
// overlay that measured better, so it is the one still offered — and it is per
// book: switching it on here changes this book only.
export function exitFields(form, setNum, setV) {
  return (
    <>
      <p className="rounded-xl border border-border/60 bg-secondary/20 p-3 text-[11px] leading-snug text-muted-foreground">
        Base exit rule: a trade leaves at its stop, at the loss cap below, or 15 bars after it opened — 15 hours on
        the 1h scan, about two days on 4h, fifteen days on daily. The horizon is bars of the desk's own timeframe,
        never calendar days. A fixed target, break-even, a trailing stop and a scale-out were each tested on the same
        trades and each made less, even with the slot the exit frees for the next setup counted. The profit lock below
        is the one exception: on the same trades it came out ahead.
      </p>
      <Field
        label="Max loss per trade %"
        hint="The most one trade can lose, as a percent of what is deployed in it. A trade down this far is closed at market on the next bot cycle, even if its stop has not fired — the backstop for a stop that sits too wide. 0 turns it off."
      >
        <Input className="num" inputMode="decimal" value={form.max_trade_loss_pct} onChange={setNum('max_trade_loss_pct')} />
      </Field>
      <Toggle
        label="Profit lock"
        hint="Off by default. When on, a trade that runs is chased up: once it is up by the arm below, the stop moves up to keep that share of the best gain, and it overrides every other exit — the 15-bar horizon included. Measured on pretend trades over eleven Kraken daily pairs: armed at 6% and keeping all of the peak, +3.04% a trade at 0.70% a day against +2.71% at 0.31% with it off."
        checked={form.profit_lock === true}
        onChange={setV('profit_lock')}
      />
      {form.profit_lock === true ? (
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Arm at gain %"
            hint="How far in profit the trade must be before the lock takes over its stop, measured from the entry. The figure you set is the figure that runs; 0 means the lock never arms. Under 1.5% — a little over twice the 0.68% round trip — the lock arms inside the fees and books a 'profit' the exit eats, so watch that. 2% is the 1h number; 3–6% is where daily measured best."
          >
            <Input className="num" inputMode="decimal" value={form.lock_arm_pct} onChange={setNum('lock_arm_pct')} />
          </Field>
          <Field
            label="Keep % of the peak"
            hint="How much of the best gain the stop keeps. 80 locks 80% of the run — a trade that reaches 6% books 4.8% — which leaves room for a market maker's wick through the peak. 100 puts the stop at the peak, where any pullback books it; 50 keeps half, so a run can breathe."
          >
            <Input className="num" inputMode="decimal" value={form.lock_keep_pct} onChange={setNum('lock_keep_pct')} />
          </Field>
        </div>
      ) : null}
      <Toggle
        label="Failed-breakout exit (V3)"
        hint="Off by default. A V3 trade that has not reached the R below in its first bars and has closed back under the level it broke out of is closed at market, freeing the slot. Measured on 13 years of Kraken daily bars at $10k: +$62,233 against +$46,340, lower drawdown, and still ahead at 1.8x costs. Every threshold from 0.25R to 1R beat the control, so the numbers below are settings, not constants."
        checked={form.failed_exit === true}
        onChange={setV('failed_exit')}
      />
      {form.failed_exit === true ? (
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Spare it at R"
            hint="How much of one risk unit a trade must reach to be spared the exit. 0.25R measured best; 0.5R and 1R also beat the control, cutting more trades."
          >
            <Input className="num" inputMode="decimal" value={form.failed_exit_r} onChange={setNum('failed_exit_r')} />
          </Field>
          <Field
            label="Bars to show a gain"
            hint="How many daily bars a V3 trade gets to show a gain before the rule can close it. 2 measured best; 3 and 4 also beat the control."
          >
            <Input className="num" inputMode="numeric" value={form.failed_exit_bars} onChange={setNum('failed_exit_bars')} />
          </Field>
        </div>
      ) : null}
      <Toggle
        label="Top pick exit"
        hint="On by default. Every top pick gets the scan's own stop, capped at the distance below so a wide stop cannot risk too much, and a hold timer: once the hours below have passed and the profit lock has not armed, the pick is closed at market — so a losing pick cannot sit for days holding a slot. The per-trade loss cap above still applies on top, and the desk guard runs the same rule while the app is closed."
        checked={form.pick_exit !== false}
        onChange={setV('pick_exit')}
      />
      {form.pick_exit !== false ? (
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Pick stop cap %"
            hint="The furthest a pick's stop may sit from its entry. The scan's own stop is used when it is closer; 0 uses the scan stop as it is."
          >
            <Input className="num" inputMode="decimal" value={form.pick_stop_cap_pct ?? 5} onChange={setNum('pick_stop_cap_pct')} />
          </Field>
          <Field
            label="Hold timer (hours)"
            hint="How long a pick may be held before the timer closes it unless the profit lock has armed. 0 turns the timer off."
          >
            <Input className="num" inputMode="numeric" value={form.pick_max_hold_hours ?? 96} onChange={setNum('pick_max_hold_hours')} />
          </Field>
        </div>
      ) : null}
    </>
  );
}

// How the desk reads the market: timeframe, coverage and the engines that
// score what the scan sees. The three strategies sit together, each with the
// weight that reads beside it rather than buried in a separate area.
export function scanEngineFields(form, setNum, setV, market = null) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Trading style" hint="Timid picks stronger setups with smaller risk; aggressive takes more, bigger trades.">
          <Select value={form.trading_style} onValueChange={setV('trading_style')}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="timid">Timid</SelectItem>
              <SelectItem value="mild">Mild</SelectItem>
              <SelectItem value="aggressive">Aggressive</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Scan timeframe">
          <Select value={form.timeframe} onValueChange={setV('timeframe')}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIMEFRAMES.map((tf) => (
                <SelectItem key={tf.value} value={tf.value}>
                  {tf.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Market coverage">
          <Select value={form.market_cap_scope} onValueChange={setV('market_cap_scope')}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIERS.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      {market ? <DominanceNote market={market} /> : null}
      <p className="rounded-xl border border-border/60 bg-secondary/20 p-3 text-[11px] leading-snug text-muted-foreground">
        V3 decides this desk's entries: a 55-bar breakout or a Keltner thrust on a liquid pair, BTC above its 200-day
        average, and a survivor candle formation behind it. Long only, and it exits on its own plan — a 2xATR stop and a
        bar horizon. The score bar and the structure engine below order the board and explain a setup; they no longer open
        or block a trade. The only other switch here that opens one is the V2 entry engine.
      </p>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Toggle
          label="Structure engine v2"
          hint="Adds Fibonacci pullback zones, Elliott wave counts and multi-touch support/resistance to scoring, with stale-breakout discounts. Turn off to revert to the previous engine."
          checked={form.confluence_v2}
          onChange={setV('confluence_v2')}
        />
        <Toggle
          label="V2 entry engine"
          hint="The old structural rules as a strategy of their own: it takes its own setups off the scanned board — the higher timeframe agreeing, ADX 15 or better, the trade's DI pair owned, 3 confluences, no chasing and under 5% stretch — beside V3, the picks and the pattern tool, not instead of them. Each entry keeps the stop and target the scan planned, so your existing exits manage it. Off by default, and the desk's score bar still applies."
          checked={form.v2_engine === true}
          onChange={setV('v2_engine')}
        />
        <Toggle
          label="BTC dominance"
          hint="Bitcoin's share of the board, as a weight at most: while that share falls money is leaving Bitcoin for the alts, so a long gains 5 points and a short loses them — and the other way round while it climbs. It never opens a trade and never blocks one; the score only orders the setups the gates already accepted."
          checked={form.dominance !== false}
          onChange={setV('dominance')}
        />
        <Toggle
          label="Harmonic weight (V3)"
          hint="A harmonic pattern (Gartley, Bat, Butterfly, Crab, Cypher, Shark, 5-0 or Three Drives) whose reversal zone the price is sitting in adds 5 points to a V3 setup's score, and one pointing the other way takes 5 away. It never opens a trade on its own."
          checked={form.harmonics === true}
          onChange={setV('harmonics')}
        />
        {/* The standalone harmonic tool's own switch is gone: it was drawn here
            and again under "Ways to trade", which is the pair of identical rows
            the panel used to show, and it is measured break-even at best
            (+0.11% over 110 out-of-sample trades, −0.51% at realistic costs).
            The weight above is the one harmonic input that runs inside V3, the
            only strategy that cleared the promotion bar. A book still carrying
            the old switch is told so under the panel's warnings. */}
        {/* The desk analyst switch moved to the top of every rules panel
            (aiFields), so it is not buried here and cannot be missed on one
            book or one desk. */}
      </div>
    </>
  );
}

// Pyramiding: winners earn size — the bot adds to a trade that is up by the
// trigger, up to position max (twice the opening size). The 1.5% trigger is
// baked into the bot; each desk only turns the tool on or off.
export function pyramidFields(form, setV) {
  return (
    <Toggle
      label="Pyramiding"
      hint="The bot adds to a trade that is doing well: once it is up by 1.5%, half the opening size joins at market. Position max is twice the opening size (two adds). Stops and exits manage the whole position as usual."
      checked={form.pyramid === true}
      onChange={setV('pyramid')}
    />
  );
}

// The margin engine is a live-desk feature only: leveraged Kraken shorts have
// no place on the paper desk's rules panel.
export function marginFields(form, setNum, setV) {
  return (
    <>
      <Toggle
        label="Margin engine"
        hint="The optimizer's margin stack: 3R targets, 50% conviction candles, majors + AVAX only, placed through the Kraken margin account or KuCoin cross margin. Gains and losses both move faster."
        checked={form.margin_engine}
        onChange={setV('margin_engine')}
      />
      {form.margin_engine ? (
        <div className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-destructive">Margin engine warning</p>
          <p className="text-[11px] leading-snug text-destructive/90">
            Margin trades lose money faster: positions are leveraged, so a stop-out takes a bigger bite of the account than a spot trade, and the tighter 3R targets book losses sooner too. Only enable it with money you can afford to lose.
          </p>
          <Field label="Margin leverage" hint="Leverage shorts open at on Kraken (1-5); gains and losses both scale with it.">
            <Input className="num" inputMode="numeric" value={form.margin_leverage} onChange={setNum('margin_leverage')} />
          </Field>
        </div>
      ) : null}
    </>
  );
}