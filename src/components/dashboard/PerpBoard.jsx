import React, { useEffect, useState } from 'react';
import { Flame, TrendingUp } from 'lucide-react';
import { perpBoard } from '@/lib/market';
import { fmtCompactUsd, fmtPct } from '@/lib/format';

// The venue's own board: funding extremes, the largest open interest and the
// biggest premium or discount against the spot price. One bulk read from the
// server (~235 perps in a single call, cached a minute), so this panel costs a
// request a minute whatever it shows.
//
// It is deliberately not a scan: no score, no setup and no order. It says what
// the derivatives market is paid to hold and where the crowding sits, which is
// what the desk's own spot scan then reads a coin against.

function Row({ label, value, sub, tone }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1.5">
      <div className="min-w-0">
        <p className="truncate text-xs font-medium">{label}</p>
        {sub ? <p className="num text-[10px] text-muted-foreground">{sub}</p> : null}
      </div>
      <p className={`num text-xs font-semibold ${tone || 'text-foreground'}`}>{value}</p>
    </div>
  );
}

export default function PerpBoard() {
  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = await perpBoard();
        if (alive) setBoard(data);
      } catch (err) {
        // the panel simply stays hidden: a spot desk never depends on it
        if (alive) setBoard({ error: err.message, rows: [] });
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="surface p-4 text-[11px] text-muted-foreground">Reading Hyperliquid's perp markets…</div>
    );
  }
  if (!board || !(board.rows || []).length) {
    return (
      <div className="surface p-4">
        <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Perpetuals</p>
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
          {board?.error || 'Hyperliquid listed no perps right now.'}
        </p>
      </div>
    );
  }

  const funding = board.fundingTop || [];
  const basis = (board.basisTop || []).filter((row) => row.basis_pct != null);
  const oi = board.oiTop || [];

  return (
    <div className="surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Flame className="h-3.5 w-3.5 text-accent" />
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
            Hyperliquid perpetuals
          </p>
        </div>
        <p className="text-[10px] text-muted-foreground">
          {board.listed || board.rows.length} perps
          {board.stale ? ' · last good read' : ''} · read only
        </p>
      </div>

      <div className="mt-3 grid gap-4 lg:grid-cols-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Funding, most extreme</p>
          <div className="mt-1 divide-y divide-border/40">
            {funding.map((row) => (
              <Row
                key={`f-${row.symbol}`}
                label={row.symbol}
                sub={row.funding_apr > 0 ? 'a long pays' : 'a long is paid'}
                value={`${row.funding_apr > 0 ? '+' : ''}${Number(row.funding_apr).toFixed(1)}%/yr`}
                tone={row.funding_apr > 0 ? 'text-destructive' : 'text-primary'}
              />
            ))}
          </div>
        </div>

        <div>
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Largest open interest</p>
          <div className="mt-1 divide-y divide-border/40">
            {oi.slice(0, 6).map((row) => (
              <Row
                key={`o-${row.symbol}`}
                label={row.symbol}
                sub={`${fmtPct(row.change24h)} today`}
                value={fmtCompactUsd(row.open_interest_usd)}
                tone={Number(row.change24h) >= 0 ? 'text-primary' : 'text-destructive'}
              />
            ))}
          </div>
        </div>

        <div>
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Furthest from spot</p>
          <div className="mt-1 divide-y divide-border/40">
            {basis.slice(0, 6).map((row) => (
              <Row
                key={`b-${row.symbol}`}
                label={row.symbol}
                sub={row.basis_pct > 0 ? 'perp above spot' : 'perp below spot'}
                value={`${row.basis_pct > 0 ? '+' : ''}${Number(row.basis_pct).toFixed(2)}%`}
                tone={row.basis_pct > 0 ? 'text-primary' : 'text-destructive'}
              />
            ))}
          </div>
        </div>
      </div>

      <p className="mt-3 border-t border-border/60 pt-2 text-[11px] leading-snug text-muted-foreground">
        <TrendingUp className="mr-1 inline h-3 w-3" />
        Hyperliquid trades perpetual futures and spot, with no options market. Funding is the venue's own hourly rate
        shown as a year; a negative rate is paid to the side that holds it. Keyless and read-only.
      </p>
    </div>
  );
}
