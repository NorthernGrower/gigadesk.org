import React from 'react';

// The perp beside a spot coin, from Hyperliquid's public read: its mark, the
// funding the venue charges a position, the open interest and the premium over
// this coin's spot price. Read-only and keyless — nothing here places an order.
//
// Funding is the venue's hourly rate annualised: a positive rate is what a long
// pays to hold, a negative one is what a short pays (so a long is paid it). The
// two sides are coloured by who pays, not by whether the number is good.
export default function PerpPanel({ perp }) {
  if (!perp) return null;
  const apr = Number(perp.funding_apr) || 0;
  const longPays = apr > 0;
  const basis = perp.basis_pct;

  return (
    <div className="surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Perpetual</p>
          <p className="mt-0.5 text-sm font-semibold">Hyperliquid · {perp.max_leverage}x max</p>
        </div>
        <span className="rounded-md border border-border px-2 py-1 text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
          read only
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Mark</p>
          <p className="num mt-1 text-base font-semibold">{Number(perp.mark).toLocaleString()}</p>
          {basis != null ? (
            <p className={`num mt-0.5 text-[11px] ${Number(basis) >= 0 ? 'text-primary' : 'text-destructive'}`}>
              {Number(basis) > 0 ? '+' : ''}{Number(basis).toFixed(2)}% vs spot
            </p>
          ) : null}
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Funding (a year)</p>
          <p className={`num mt-1 text-base font-semibold ${longPays ? 'text-destructive' : 'text-primary'}`}>
            {apr > 0 ? '+' : ''}{apr.toFixed(2)}%
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {longPays ? 'a long pays it to hold' : 'a long is paid to hold'}
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border/60 pt-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Open interest</p>
          <p className="num mt-0.5 text-xs">
            ${Math.round(Number(perp.open_interest_usd) || 0).toLocaleString()}
          </p>
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">24h volume</p>
          <p className="num mt-0.5 text-xs">${Math.round(Number(perp.volume24h) || 0).toLocaleString()}</p>
        </div>
      </div>

      <p className="mt-3 text-[11px] leading-snug text-muted-foreground">
        Hyperliquid trades perpetual futures and spot — it has no options market. Funding is the venue's own hourly
        rate, shown here as a year.
      </p>
    </div>
  );
}
