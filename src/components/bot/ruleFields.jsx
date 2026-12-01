import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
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
      hint="The minimum coin score the engine trades. 70 is the default. Lowering it also eases the trend and volume gates automatically — no other settings to touch."
    >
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
  if (rules.score_bar != null && Number(rules.score_bar) !== 70)
    w.push(`Score bar ${Number(rules.score_bar)} differs from the tested optimum of 70: the backtested champion (77.8% win rate, profit factor 23.6 over 6 months) only traded score-70+ setups. Lower bars take more trades with weaker setups.`);
  if (rules.champion_engine !== false && rules.btc_gate === false)
    w.push('Warning: the BTC regime gate is off. It is part of the backtested champion stack, so turning it off can reduce profitability — longs will trade in any BTC tape, including risk-on ones the champion skipped.');
  // the standalone harmonic tool no longer has a switch on this panel: a book
  // still carrying the old one is running a strategy that measured break-even
  // at best, so it is named here and the reset is the way out
  if (rules.harmonic_algo === true)
    w.push('Standalone harmonic patterns are no longer a switch on this panel, and this book still has them on. They measured +0.11% per trade at base costs and −0.51% at realistic ones over 110 out-of-sample trades — Reset rules switches them off.');
  return w;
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
      <Field
        label="Correlation cap %"
        hint="The open positions whose daily chart moves with a new entry may take at most this share of the book — eight coins that move together are one wager, however many slots they fill. It only ever refuses a new entry, and a chart it cannot read never blocks one. 0 turns it off."
      >
        <Input className="num" inputMode="decimal" value={form.correlation_cap_pct} onChange={setNum('correlation_cap_pct')} />
      </Field>
      <Field
        label="Correlation threshold"
        hint="How closely two daily charts must move together before the cap counts them as one bet. 0.7 means they move as one; 0.9 only near-identical charts."
      >
        <Input className="num" inputMode="decimal" value={form.correlation_threshold} onChange={setNum('correlation_threshold')} />
      </Field>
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
        hint={`Buys the ${Number(form.always_take_count) || 5} highest scoring coins each cycle even when they miss the entry gates. Stops, targets, trailing and risk sizing are unchanged — it changes what is bought, not how it is managed.`}
        checked={form.always_take_top === true}
        onChange={setV('always_take_top')}
      />
      {form.always_take_top === true ? (
        <Field label="How many top picks" hint="1 to 10. Still limited by free slots and the desk's risk brakes.">
          <Input className="num" inputMode="numeric" value={form.always_take_count} onChange={setNum('always_take_count')} />
        </Field>
      ) : null}
    </>
  );
}

// Everything that decides how an open trade is managed lives together: its
// trailing stop, the profit lock that keeps a share of a run, and the hard loss
// cap. All three apply to both desks; the live desk also has the five-minute
// guard running the same stop and lock while the app is closed.
export function exitFields(form, setNum, setV) {
  return (
    <>
      <Toggle
        label="Trailing stop"
        hint={`Locks in profit once a trade is up ${form.trailing_trigger_pct}%.`}
        checked={form.trailing_stop}
        onChange={setV('trailing_stop')}
      />
      {form.trailing_stop ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Arm trailing stop at" hint="The gain a trade must reach before the trail locks in.">
            <Select value={String(form.trailing_trigger_pct)} onValueChange={(v) => setV('trailing_trigger_pct')(Number(v))}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from(new Set([1, 1.5, 2, 3, 5, 7, 10, Number(form.trailing_trigger_pct)]))
                  .sort((a, b) => a - b)
                  .map((pct) => (
                    <SelectItem key={pct} value={String(pct)}>
                      {pct}% gain
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Trail distance %">
            <Input className="num" inputMode="decimal" value={form.trailing_distance_pct} onChange={setNum('trailing_distance_pct')} />
          </Field>
        </div>
      ) : null}
      <Field
        label="Max loss per trade %"
        hint="The most one trade can lose, as a percent of what is deployed in it. A trade down this far is closed at market on the next bot cycle, even if its stop has not fired. This also overrides V3's hold. 0 turns the guard off."
      >
        <Input className="num" inputMode="decimal" value={form.max_trade_loss_pct} onChange={setNum('max_trade_loss_pct')} />
      </Field>
      <Toggle
        label="Measured exit"
        hint="Runs the researched exit on this desk's own entries instead of its fixed target: a 2×ATR stop from the entry bar, no target, and a 30-bar horizon. Stops, trailing and the loss cap still close a trade first, on V3 and ordinary entries alike. Leave it off while you compare."
        checked={form.v3_exit === true}
        onChange={setV('v3_exit')}
      />
      <div className="space-y-3 rounded-xl border border-border/60 bg-secondary/20 p-3">
        <Toggle
          label="Profit lock"
          hint="Once a position is up by 2%, its stop is raised to keep half of the best price it reached — so a run books most of itself instead of riding back down. It only ever raises a stop, it applies to both desks, and on the live desk the five-minute guard runs the same rule while the app is closed."
          checked={form.profit_lock !== false}
          onChange={setV('profit_lock')}
        />
        {form.profit_lock !== false ? (
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Field label="Arm at gain %" hint="How far in profit a position must be before its stop is raised.">
              <Input className="num" inputMode="decimal" value={form.lock_arm_pct} onChange={setNum('lock_arm_pct')} />
            </Field>
            <Field
              label="Give back %"
              hint="How much of the best profit the lock allows back. 50 keeps half the move, 40 keeps more but exits sooner, 0 turns it off."
            >
              <Input className="num" inputMode="decimal" value={form.giveback_pct} onChange={setNum('giveback_pct')} />
            </Field>
          </div>
        ) : null}
      </div>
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
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Toggle
          label="Market tone watch"
          hint="Every full cycle re-reads the chart behind each open trade on this desk and closes ones the market has turned against."
          checked={form.sentiment_watch}
          onChange={setV('sentiment_watch')}
        />
        <Toggle
          label="Structure engine v2"
          hint="Adds Fibonacci pullback zones, Elliott wave counts and multi-touch support/resistance to scoring, with stale-breakout discounts. Turn off to revert to the previous engine."
          checked={form.confluence_v2}
          onChange={setV('confluence_v2')}
        />
        <Toggle
          label="Champion rules"
          hint="Keeps the champion's own layer: its target and break-even management, plus the BTC tape filter below. Turn it off and the V2 engine trades its own entries in any BTC tape, as it did before the champion."
          checked={form.champion_engine}
          onChange={setV('champion_engine')}
        />
        {form.champion_engine ? (
          <Toggle
            label="BTC regime gate"
            hint="The champion engine's tested tape filter: longs only open while BTC's 24h move is risk-off (under -1%). Turn off to let longs trade in any tape."
            checked={form.btc_gate}
            onChange={setV('btc_gate')}
          />
        ) : null}
        <Toggle
          label="BTC dominance"
          hint="Bitcoin's share of the board, as a weight at most: while that share falls money is leaving Bitcoin for the alts, so a long gains 5 points and a short loses them — and the other way round while it climbs. It never opens a trade and never blocks one; the score only orders the setups the gates already accepted."
          checked={form.dominance !== false}
          onChange={setV('dominance')}
        />
        <Toggle
          label="V3 algorithm"
          hint="Replaces the score bar on this desk with the researched daily gates: a 55-bar breakout or a Keltner thrust on a liquid pair, BTC above its 200-day average, and a survivor candle formation behind it. Long only; 2×ATR stop, no target, 30 daily bars."
          checked={form.v3_algo === true}
          onChange={setV('v3_algo')}
        />
        {form.v3_algo === true ? (
          <Toggle
            label="Harmonic weight (V3)"
            hint="A harmonic pattern (Gartley, Bat, Butterfly, Crab, Cypher, Shark, 5-0 or Three Drives) whose reversal zone the price is sitting in adds 5 points to a V3 setup's score, and one pointing the other way takes 5 away. It never opens a trade on its own."
            checked={form.harmonics === true}
            onChange={setV('harmonics')}
          />
        ) : null}
        {/* The standalone harmonic tool's own switch is gone: it was drawn here
            and again under "Ways to trade", which is the pair of identical rows
            the panel used to show, and it is measured break-even at best
            (+0.11% over 110 out-of-sample trades, −0.51% at realistic costs).
            The weight above is the one harmonic input that runs inside V3, the
            only strategy that cleared the promotion bar. A book still carrying
            the old switch is told so under the panel's warnings. */}
        <Toggle
          label="Desk analyst"
          hint="A read-only analyst on this desk: once a day it writes a short note from the desk's own trades and rules, plus the scanner's setups, BTC's tape, recent alerts and your watchlist. It cannot place, close, size or approve anything — it only tells you what it sees."
          checked={form.analyst_on === true}
          onChange={setV('analyst_on')}
        />
      </div>
      {form.v3_algo === true ? (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-[11px] leading-snug text-amber-300">
          V3 is on for this desk: entries come from its daily gates. Its protective stop, trailing and loss cap still
          close a trade before its 30-bar horizon; the fixed target, scale-out and pyramiding stay off V3 so the tested
          rule is unchanged. Measured on 63 out-of-sample trades at +8.42% per trade after modelled costs: promising,
          not proven. Run it on paper first.
        </p>
      ) : null}
      {form.analyst_on === true ? (
        <p className="rounded-xl border border-border/60 bg-secondary/20 px-3 py-2 text-[11px] leading-snug text-muted-foreground">
          The analyst writes a note under this desk's panels, once a day. It has no order path — it cannot open, close,
          size or approve a trade — and with the switch off nothing of it runs.
        </p>
      ) : null}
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

