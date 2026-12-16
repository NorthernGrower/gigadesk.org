import React, { useState } from 'react';
import { ChevronDown, Scale } from 'lucide-react';

// Why the live USD desk and the paper USD desk can read differently, kept
// beside the rules the two desks are read against. Read-only: nothing here
// orders, sizes or changes a rule — it is the desk's own account of its two
// books, from a read of the cycle, the guard and the order path.
const DIFFERENCES = [
  {
    title: 'The live account pays fees and the spread; no desk shows them',
    body: 'Neither desk deducts a fee from its P&L, and the live account pays the venue\'s taker fee plus the spread on both sides of every trade — 0.68% a round trip by the app\'s own cost model. The live account loses that; the paper bankroll never pays it.',
  },
  {
    title: 'A live entry is priced later than its plan',
    body: 'The live order is re-priced at the live price just before it goes out, while its stop and target stay at the levels the scan set. The paper trade fills at the scan\'s own level. A setup whose price has already moved is bought further from its stop and closer to its target.',
  },
  {
    title: 'Only Binance reports the price a live close filled at',
    body: 'On Binance US the close is booked at the exchange\'s fill. Kraken, Bybit and KuCoin report no fill price, so the desk books the stop or target level instead — and a KuCoin buy\'s quantity is recorded from the scan\'s price, not the fill.',
  },
  {
    title: 'Live shorts exist only on Kraken and KuCoin',
    body: 'There a live short is a margin order at 2x, with margin fees while it is held. A Binance US or Bybit live desk takes longs only. The paper desk shorts on every venue as a plain simulated trade.',
  },
  {
    title: 'With the app closed, only the live desk is managed',
    body: 'The Desk Guard still enforces every live stop, the per-trade loss cap and the profit lock on its five-minute schedule. No paper position is checked or closed until the app is open again, so a move the app missed is not in the paper book.',
  },
  {
    title: 'The live desk sizes from the account; paper from its own bankroll',
    body: 'Live sizes from the exchange\'s spendable cash and any live cap, down to the $10 or venue minimum; paper sizes from its bankroll. The defaults are the same, but a rule saved on one rules page and not the other applies to that desk alone.',
  },
];

export default function LiveVsPaper() {
  const [open, setOpen] = useState(false);

  return (
    <div className="surface p-4">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-primary" />
          <span className="font-heading text-sm font-medium">Live vs paper</span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
        Both desks trade the same defaults and the same exit rule. These six are where the live USD desk can still trade
        differently from paper.
      </p>

      {open ? (
        <ol className="mt-3 space-y-2.5">
          {DIFFERENCES.map((item, index) => (
            <li key={item.title} className="rounded-lg border border-border/60 px-3 py-2">
              <p className="text-[12px] font-medium">
                <span className="num mr-1.5 text-muted-foreground">{index + 1}.</span>
                {item.title}
              </p>
              <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
