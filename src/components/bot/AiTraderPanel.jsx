import React, { useEffect, useState } from 'react';
import { Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { aiTrader } from '@/lib/market';

const ACTION_LABEL = { open: 'Opened', close: 'Closed', stop: 'Moved stop', fund: 'Sold' };

// The AI trader's journal: what the desk's discretionary trader read and did on
// its own reviews, and a button to ask for one now. The switch lives in the
// live rules (AI trader); with it off the panel makes no server call at all.
export default function AiTraderPanel({ config }) {
  const on = config?.live_rules?.ai_trader === true;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const load = async () => {
    try {
      const res = await base44.entities.AiTraderDecision.filter({ desk: 'live' }, { sort: '-ran_at', limit: 10 });
      setRows(Array.isArray(res) ? res : res?.items || []);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    if (on) load();
    else setRows([]);
  }, [on]);

  const runNow = async () => {
    setLoading(true);
    setError(null);
    try {
      await aiTrader(true);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="surface space-y-2.5 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          <p className="font-heading text-xs font-medium">AI trader</p>
        </div>
        {on ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.5"
            onClick={runNow}
            disabled={loading}
            aria-label="Ask the AI trader to review now"
          >
            {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          </Button>
        ) : null}
      </div>

      {!on ? (
        <p className="text-[11px] text-muted-foreground">
          Off for the live desk — it has not run a review. Switch it on under AI trader in the live rules.
        </p>
      ) : error ? (
        <p className="text-[11px] text-destructive">{error}</p>
      ) : !rows.length ? (
        <p className="text-[11px] text-muted-foreground">
          No review yet — the trader checks in every 20 minutes, or press refresh.
        </p>
      ) : (
        <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
          {rows.map((row) => {
            const actions = Array.isArray(row.actions) ? row.actions : [];
            return (
              <div key={row.id} className="space-y-1 border-t border-border/50 pt-2 first:border-t-0 first:pt-0">
                <p className="num text-[10px] text-muted-foreground">
                  {row.ran_at ? new Date(row.ran_at).toLocaleString() : ''} ·{' '}
                  {actions.length ? `${actions.length} action${actions.length === 1 ? '' : 's'}` : 'no action'}
                </p>
                {row.reasoning ? (
                  <p className="whitespace-pre-line text-[11px] leading-snug text-muted-foreground">{row.reasoning}</p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    No journal entry this review{row.model_error ? ` (${row.model_error})` : ''}.
                  </p>
                )}
                {actions.map((a, i) => (
                  <p key={`${a.type}-${a.symbol}-${i}`} className="num text-[11px] text-muted-foreground">
                    <span className={a.ok ? 'text-foreground' : 'text-destructive'}>
                      {ACTION_LABEL[a.type] || a.type} {a.symbol}
                    </span>
                    {a.ok
                      ? a.type === 'open'
                        ? ` · ${a.usd} USD at ${a.entry} · stop ${a.stop}`
                        : a.type === 'close'
                          ? ` · exit ${a.exit} · ${a.pnl_usd} USD (${a.pnl_pct}%)`
                          : a.type === 'fund'
                            ? ` · ${a.usd} USD raised to fund a buy`
                            : ` · stop ${a.stop}`
                      : ` · refused: ${a.message || 'exchange said no'}`}
                  </p>
                ))}
                {row.limits ? (
                  <p className="num text-[10px] text-muted-foreground">
                    Slice: {row.limits.open_positions_of_yours ?? 0}/{row.limits.max_positions ?? 0} positions ·{' '}
                    {row.limits.deployed_usd ?? 0} of {row.limits.budget_usd ?? 0} USD at work
                  </p>
                ) : null}
              </div>
            );
          })}
          <p className="text-[10px] text-muted-foreground">
            It trades its own positions; the bot's exits never touch them.
          </p>
        </div>
      )}
    </div>
  );
}