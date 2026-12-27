import React from 'react';
import { Input } from '@/components/ui/input';
import { Field, Toggle } from '@/components/bot/ruleFields';

// The AI trader's own settings on the live dollar book: the switch, how many
// positions it may hold and the share of the account's free cash its slice is.
// Saved with the live rules at the desk level (live_rules), like the analyst.
export default function AiTraderRules({ live, setLiveNum, setLiveV }) {
  const on = live.ai_trader === true;
  return (
    <div className="space-y-3">
      <Toggle
        label="AI trader"
        hint="When on, the AI trader reviews the live desk on its own schedule and may open, close and move the stop on its own positions — with judgment instead of the fixed scripts. It never touches the bot's positions. Off means no review and no model call."
        checked={on}
        onChange={setLiveV('ai_trader')}
      />
      {on ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Positions it may hold" hint="The most live positions the AI trader may have open at once, 1 to 10.">
              <Input
                className="num"
                inputMode="numeric"
                value={live.ai_trader_max_positions}
                onChange={setLiveNum('ai_trader_max_positions')}
              />
            </Field>
            <Field label="Share of account it may use %" hint="The most of the account's total value its open positions may take. 20 uses a fifth; when free cash is short the desk sells a slice of an unmanaged holding to fund the buy.">
              <Input
                className="num"
                inputMode="decimal"
                value={live.ai_trader_budget_pct}
                onChange={setLiveNum('ai_trader_budget_pct')}
              />
            </Field>
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            Spot longs only, one position per coin, a stop on every entry. Its positions are tagged AI trader and the bot's
            stop, target, trailing, profit lock and horizon never close them — the trader is their exit, with the per-trade
            loss cap as the only backstop. Each review uses a stronger model than the desk analyst and costs more credits.
          </p>
        </>
      ) : null}
    </div>
  );
}