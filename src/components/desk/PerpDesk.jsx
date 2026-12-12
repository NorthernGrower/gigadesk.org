import React from 'react';
import { Activity, Wallet } from 'lucide-react';
import PerpBoard from '@/components/dashboard/PerpBoard';
import { PerpEngineToggle } from '@/components/bot/ruleFields';
import StatCard from '@/components/common/StatCard';
import { fmtUsd } from '@/lib/format';

// The perp desk: a book of its own, beside the dollar and Bitcoin spot books.
// Its money is USDC margin on Hyperliquid, never the account's spot cash, and its
// positions are the venue's — so this page shows the venue's own board and the
// book's bankroll, and never a dollar or Bitcoin figure.
//
// It is honest about its state: the desk reads the venue with no key at all, and
// it places nothing until the perp order path is signed. So this is the paper
// desk of the perp book until that exists, and the banner says so.
export default function PerpDesk({ config, onSaved }) {
  const perp = (config || {}).perp_rules || {};
  const bankroll = Number((config || {}).perp_starting_usdc) || 0;
  const cash = Number((config || {}).perp_cash_usdc) || bankroll;
  const leverage = Number(perp.leverage) || 3;
  const riskPct = Number(perp.risk_per_trade_pct) || 1;
  const slots = Number(perp.max_open_positions) || 4;
  const engineOn = (config || {}).perp_short_engine === true;

  return (
    <div className="space-y-4">
      <div className="surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.16em] text-sky-300">Perp book</p>
            <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
              Hyperliquid perpetuals, on this book's own USDC margin — a book of its own, never the dollar or
              Bitcoin book's money, and the only place a perp figure is shown: the spot desks and the screener
              keep none of it. The venue is read with no key; a position is placed only by an API wallet,
              pasted under Settings → Connections.
            </p>
          </div>
          <span className="rounded-md border border-border px-2 py-1 text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
            paper
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Paper bankroll"
            value={`${bankroll.toLocaleString()} USDC`}
            sub="this book's own money"
            icon={Wallet}
          />
          <StatCard label="Free cash" value={`${cash.toLocaleString()} USDC`} sub="sized from this only" />
          <StatCard
            label="Risk a trade"
            value={`${riskPct}%`}
            sub={`${slots} slots at ${leverage}x`}
          />
          <StatCard
            label="Short engine"
            value={engineOn ? 'On' : 'Off'}
            sub={engineOn ? 'decides; places no order yet' : 'nothing of it runs'}
            tone={engineOn ? 'up' : undefined}
          />
        </div>
      </div>

      <PerpBoard />

      <div className="surface p-4">
        <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">The engine</p>
        <p className="mb-3 mt-1 text-[11px] leading-snug text-muted-foreground">
          One switch for the whole short strategy, built from six untouched coin sets: a short only in the ten
          bars after the coin breaks under its daily SMA200 with BTC under its own, and only on a
          volume-confirmed breakdown, a rejection at the 50-day or a death cross — 2xATR stop, 30-bar horizon.
        </p>
        <PerpEngineToggle config={config} onSaved={onSaved} />
      </div>

      <div className="surface p-4">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-sky-300" />
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">What this book cannot do yet</p>
        </div>
        <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <li>· It reads the venue — funding, open interest, mark and premium — with no key, so the board above is live.</li>
          <li>· It opens no position and closes none: a Hyperliquid order needs an EIP-712 signature from an approved API wallet, and this desk does not sign one yet.</li>
          <li>· Its equity, cash and results therefore stay at the paper bankroll above until that order path exists.</li>
          <li>
            · The spot books cannot trade it either: a perp order is refused by name at the order path, so no
            dollar or Bitcoin book can sell one — on any exchange.
          </li>
        </ul>
      </div>
    </div>
  );
}
