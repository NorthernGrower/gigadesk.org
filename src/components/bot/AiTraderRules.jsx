import React from 'react';
import { Input } from '@/components/ui/input';
import { base44 } from '@/api/base44Client';
import { useToast } from '@/components/ui/use-toast';
import { Field, Toggle } from '@/components/bot/ruleFields';

// The AI trader's own settings on the live dollar book: the switch and how many
// positions it may hold. It shares the desk's cash and budget cap with the bot.
// Saved with the live rules at the desk level (live_rules), like the analyst.
export default function AiTraderRules({ live, setLiveNum, setLiveV }) {
  const on = live.ai_trader === true;
  return (
    <div className="space-y-3">
      <Toggle
        label="AI trader"
        hint="When on, the AI trader reviews the live dollar book every 20 minutes and may open, close and move the stop on its own positions. Press Save below to apply."
        checked={on}
        onChange={setLiveV('ai_trader')}
      />
      {on ? (
        <>
          <Field label="Positions it may hold" hint="The most live positions the AI trader may have open at once, 1 to 10.">
            <Input
              className="num"
              inputMode="numeric"
              value={live.ai_trader_max_positions}
              onChange={setLiveNum('ai_trader_max_positions')}
            />
          </Field>
          <p className="text-[11px] leading-snug text-muted-foreground">
            It shares the desk's free cash and live budget cap with the bot, and never sells a holding to raise cash. A buy
            needs enough free cash to meet Kraken's minimum order. Its positions are not closed by the bot's exits, only by
            the trader or the per-trade loss cap. Reviews use a stronger model and cost more credits.
          </p>
        </>
      ) : null}
    </div>
  );
}

// The same AI trader switch, readable and writable from any rules panel. It is
// a live-desk setting (live_rules.ai_trader), so a paper page finds and stops it
// without switching desks. The live panel still edits its position limit below.
export function AiTraderDeskToggle({ config, onSaved }) {
  const { toast } = useToast();
  const [on, setOn] = React.useState(config?.live_rules?.ai_trader === true);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setOn(config?.live_rules?.ai_trader === true);
  }, [config?.id, config?.live_rules?.ai_trader]);

  const change = async (next) => {
    if (!config?.id) return;
    setSaving(true);
    setOn(next);
    try {
      await base44.entities.BotConfig.update(config.id, {
        live_rules: { ...(config.live_rules || {}), ai_trader: next },
      });
      toast({
        title: next ? 'AI trader on' : 'AI trader off',
        description: next
          ? 'It reviews the live dollar book every 20 minutes and may trade its own positions.'
          : 'It will make no further AI calls or trades.',
      });
      if (onSaved) onSaved();
    } catch (error) {
      setOn(!next);
      toast({ title: 'Could not change the AI trader', description: error.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Toggle
      label="AI trader (live dollar book)"
      hint="The discretionary AI trader reviews the live dollar book every 20 minutes and may open, close or move the stop on its own positions. It is a live-desk setting, shared by the whole desk; its position limit is in Live rules. Turn it off to stop its AI calls and new trades."
      checked={on}
      onChange={saving ? () => {} : change}
    />
  );
}