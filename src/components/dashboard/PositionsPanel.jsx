import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import CoinAvatar from '@/components/common/CoinAvatar';
import SourceBadge from '@/components/common/SourceBadge';
import CloseAllButton from '@/components/dashboard/CloseAllButton';
import { EmptyState } from '@/components/common/States';
import { fmtPct, fmtPrice, fmtUsd } from '@/lib/format';

// What a position is aiming at, as its row prints it. A V3 position has no fixed
// target — it exits on its own 2xATR stop or at its 30-bar horizon — so it shows
// that plan rather than an empty target, which read as a broken figure. A top
// pick exits on its own plan (pickExit.ts): the scan's stop capped from the
// entry, a hold timer, and the profit lock once it arms.
function exitLine(p) {
  const target = Number(p.target_price);
  if (target > 0) return `target ${fmtPrice(target)}`;
  if (p.entry_source === 'top_pick') {
    const hours = Number(p.pick_max_hold_hours) || 0;
    const due = p.pick_deadline_at ? new Date(p.pick_deadline_at) : null;
    const when =
      due && Number.isFinite(due.getTime())
        ? due.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '';
    return hours > 0 ? `hold timer ${hours}h${when ? ` · by ${when}` : ''}` : 'profit lock';
  }
  if (p.v3) {
    const bars = Number(p.v3_horizon_bars) || 30;
    const day = Number(p.v3_days_held);
    return `V3 exit · ${bars} bars${Number.isFinite(day) ? ` · day ${day}` : ''}`;
  }
  return 'target —';
}

export default function PositionsPanel({
  positions = [],
  onClose,
  onCloseAll,
  closingId,
  closingAll = false,
  title = 'Open positions',
  hint,
}) {
  const navigate = useNavigate();

  return (
    <div className="surface p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{title}</p>
          {hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p> : null}
        </div>
        <div className="flex items-center gap-2">
          {onCloseAll && positions.length > 0 ? (
            <CloseAllButton count={positions.length} busy={closingAll} onConfirm={onCloseAll} />
          ) : null}
          <span className="num text-xs text-muted-foreground">{positions.length}</span>
        </div>
      </div>

      {positions.length === 0 ? (
        <div className="mt-3">
          <EmptyState
            title="Nothing open"
            description="Positions the bot opens — or the ones you take from a chart — show up here with live profit and loss."
          />
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {positions.map((p) => {
            const isShort = p.side === 'short';
            const Icon = isShort ? ArrowDownRight : ArrowUpRight;
            return (
              <div
                key={p.id || p.symbol}
                className={`rounded-xl border border-border/60 bg-secondary/20 p-3.5 ${p.id ? 'cursor-pointer transition-colors hover:border-primary/40' : ''}`}
                onClick={p.id ? () => navigate(`/trade/${p.id}`) : undefined}
                title={p.id ? 'Open the call card' : undefined}
              >
                {/* A row can carry its side, the rule that opened it, the
                    pair's own book and its pyramid legs — more than one phone
                    line. The badges wrap instead of running under the profit
                    block, and the profit block drops to its own line when it
                    has to. */}
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <CoinAvatar symbol={p.symbol} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-display text-sm font-semibold">{p.symbol}</p>
                        <span
                          className={`flex items-center gap-0.5 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] uppercase ${
                            isShort ? 'bg-destructive/15 text-destructive' : 'bg-primary/15 text-primary'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          {p.side}
                        </span>
                        {/* what opened it, on every row: the rule is read off
                            the trade itself, so V3, a top pick, the harmonic
                            tool, the gates, a manual buy and an imported
                            holding are all named rather than left to guess */}
                        <SourceBadge trade={p} />
                        {p.quote_asset === 'BTC' ? (
                          <span className="whitespace-nowrap rounded-full bg-secondary px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground" title="Priced on its Bitcoin market; entry, stop and target are in BTC">
                            BTC pair
                          </span>
                        ) : null}
                        {Number(p.adds) > 0 ? (
                          <span
                            className="whitespace-nowrap rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] uppercase text-primary"
                            title="Pyramiding: the bot added to this winner — half the opening size per leg, two legs at most"
                          >
                            +{Number(p.adds)} leg{Number(p.adds) > 1 ? 's' : ''}
                          </span>
                        ) : null}
                      </div>
                      <p className="num mt-0.5 text-[11px] text-muted-foreground">
                        {fmtPrice(p.entry_price)} → {fmtPrice(p.current_price)} · {fmtUsd(p.size_usd)}
                      </p>
                    </div>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-3">
                    <div className="text-right">
                      <p className={`num text-sm font-medium ${p.pnl_usd >= 0 ? 'text-primary' : 'text-destructive'}`}>
                        {fmtUsd(p.pnl_usd)}
                      </p>
                      <p className={`num text-[11px] ${p.pnl_usd >= 0 ? 'text-primary' : 'text-destructive'}`}>
                        {fmtPct(p.pnl_pct)}
                      </p>
                    </div>
                    {onClose ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1.5 px-2 text-[11px] hover:border-destructive/60 hover:text-destructive"
                        onClick={(e) => { e.stopPropagation(); onClose(p); }}
                        disabled={closingId === p.id || closingAll}
                        title={`Close ${p.symbol} at the live price`}
                      >
                        {closingId === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3" />}
                        Close
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-border/60">
                    <div
                      className={`h-full rounded-full ${p.pnl_usd >= 0 ? 'bg-primary' : 'bg-destructive'}`}
                      style={{ width: `${Math.max(0, Math.min(100, p.progress_pct || 0))}%` }}
                    />
                  </div>
                  <span
                    className="num min-w-0 shrink truncate text-[10px] text-muted-foreground"
                    title={
                      Number(p.target_price) > 0
                        ? undefined
                        : p.entry_source === 'top_pick'
                          ? 'A top pick exits on its own plan: the scan\'s stop capped from the entry, a hold timer that closes it unless the profit lock has armed, the profit lock when up and the per-trade loss cap when down'
                          : p.v3
                            ? 'V3 exits on its own plan: the 2xATR stop, or the 30-bar horizon — it takes no fixed target'
                            : 'This position has no fixed target'
                    }
                  >
                    {p.entry_source === 'top_pick'
                      ? `${Number(p.pick_stop) > 0 ? `stop ${fmtPrice(p.pick_stop)}` : 'max loss'}${Number(p.pick_stop) > 0 && Number(p.max_loss_pct) > 0 ? ` · max loss ${Number(p.max_loss_pct)}%` : ''}`
                      : `stop ${fmtPrice(p.stop_price)}`}
                    {Number(p.lock_price) > 0 ? ` · lock ${fmtPrice(p.lock_price)}` : ''} · {exitLine(p)}
                    {p.quote_asset === 'BTC' ? ' (BTC)' : ''}
                  </span>
                </div>
                {/* a stop that fired and could not be sent is said here, on the
                    row it belongs to: the exchange refused the close or the key
                    is not trading-enabled, and the position is still open */}
                {p.close_blocked ? (
                  <p className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-[11px] leading-snug text-destructive">
                    Stop could not be sent: {p.close_blocked}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}