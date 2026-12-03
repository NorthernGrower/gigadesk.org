import React from 'react';
import { CheckCircle2, MinusCircle } from 'lucide-react';

// The check on one coin, as the bot would read it. The desk trades V3, so this
// reports the daily gates the cycle reads for this coin — and never the scored
// bar, which orders the board and no longer opens or blocks a trade.
export default function BotRuleCheck({ snapshot, config }) {
  if (!snapshot || !config) return null;

  const check = snapshot.entry_check;
  if (!check) return null;
  const qualifies = !check.reason;
  const checks = [
    { label: 'V3 is this desk’s entry policy: its daily gates decide every trade', pass: true },
    { label: 'Daily target is a progress goal, not an entry gate', pass: true },
    {
      label: check.reason || `Daily V3 gates passed on the ${check.desk} desk`,
      pass: qualifies,
    },
  ];

  return (
    <div className="surface p-4">
      <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Would your bot take this?</p>
      <ul className="mt-2.5 space-y-1.5">
        {checks.map((item) => (
          <li key={item.label} className="flex items-center gap-2 text-xs">
            {item.pass ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
            ) : (
              <MinusCircle className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className={item.pass ? 'text-foreground/90' : 'text-muted-foreground'}>{item.label}</span>
          </li>
        ))}
      </ul>
      <p className={`mt-2.5 text-[11px] ${qualifies ? 'text-primary' : 'text-muted-foreground'}`}>
        {qualifies
          ? config.mode === 'auto'
            ? 'This setup clears V3’s daily gates — the bot can open it when funds, cooldown and a position slot allow.'
            : config.mode === 'approve'
              ? 'This setup clears V3’s daily gates — it will come to you for approval.'
              : 'This setup clears V3’s daily gates, but the bot is set to signals only.'
          : 'This one falls short of V3’s daily gates, so the bot will pass on it.'}
      </p>
    </div>
  );
}
