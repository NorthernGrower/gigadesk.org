import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { base44 } from '@/api/base44Client';

const ACTION_LABEL = { open: 'Opened', close: 'Closed', stop: 'Moved stop', fund: 'Sold' };

// The AI trader's own journal on the journal page: every review it ran on the
// live desk, in its words — including the reviews where it chose to do nothing.
export default function AiTraderLog() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await base44.entities.AiTraderDecision.filter({ desk: 'live' }, { sort: '-ran_at', limit: 10 });
        if (alive) setRows(Array.isArray(res) ? res : res?.items || []);
      } catch (err) {
        if (alive) setError(err.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="surface space-y-2.5 p-4">
      <div className="flex items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 text-primary" />
        <p className="font-heading text-xs font-medium">AI trader reasoning</p>
      </div>
      {loading ? (
        <p className="text-[11px] text-muted-foreground">Reading its journal…</p>
      ) : error ? (
        <p className="text-[11px] text-destructive">{error}</p>
      ) : !rows.length ? (
        <p className="text-[11px] leading-snug text-muted-foreground">
          No reviews yet. The AI trader reviews the live desk every 20 minutes once it is switched on under AI trader in the
          live rules, and its reasoning on every trade it executes is logged on the trade itself.
        </p>
      ) : (
        <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
          {rows.map((row) => {
            const actions = Array.isArray(row.actions) ? row.actions : [];
            return (
              <div key={row.id} className="space-y-1 border-t border-border/50 pt-2 first:border-t-0 first:pt-0">
                <p className="num text-[10px] text-muted-foreground">
                  {row.ran_at ? new Date(row.ran_at).toLocaleString() : ''} ·{' '}
                  {actions.length ? `${actions.length} action${actions.length === 1 ? '' : 's'}` : 'no action'}
                </p>
                {row.reasoning ? (
                  <p className="whitespace-pre-line text-[11px] leading-relaxed text-muted-foreground">{row.reasoning}</p>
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}