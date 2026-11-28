import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import BestBuyCard from '@/components/dashboard/BestBuyCard';
import BestWorstPositions from '@/components/dashboard/BestWorstPositions';

/**
 * The desk's top ranked setups: the best long and the best short, side by side,
 * so a one-sided tape cannot leave the desk looking at half the market. When a
 * cycle produces no fresh board rows, the desk falls back to the last stored
 * setups so a pick always stays on the desk; with none stored either, open
 * positions stay in focus instead.
 */
export default function TopPicks({
  rows = [],
  positions = [],
  targetPct = 2,
  onOpenChart,
  onAnalyze,
  allowStored = true,
  // a Bitcoin book takes longs only, so its desk shows only the long pick
  allowShorts = true,
}) {
  const [stored, setStored] = useState([]);
  const fresh = rows || [];
  const source = fresh.length ? fresh : allowStored ? stored || [] : [];

  useEffect(() => {
    // the stored fallback is a dollar-priced Signal row: on the Bitcoin book it
    // would put a dollar setup on a BTC desk, so that book never falls back
    if (fresh.length || !allowStored) return undefined;
    let alive = true;
    base44.entities.Signal
      .filter({ status: 'new' }, { sort: '-score', limit: 6 })
      .then((page) => {
        if (alive) setStored(page.items || []);
      })
      .catch(() => {
        if (alive) setStored([]);
      });
    return () => {
      alive = false;
    };
  }, [fresh.length, allowStored]);

  // the rows arrive in score order, so the first of each side is its best: the
  // card used to show the single highest score, whichever side that happened to
  // be, which left the desk looking at one direction only on a trending tape
  const bestOf = (side) =>
    source.find((row) => (side === 'long' ? row.side !== 'short' : row.side === 'short'));
  const wanted = [{ side: 'long', row: bestOf('long') }];
  if (allowShorts) wanted.push({ side: 'short', row: bestOf('short') });
  const shown = wanted.filter((pick) => pick.row);

  if (!shown.length) return <BestWorstPositions positions={positions} />;

  return (
    <div className={shown.length > 1 ? 'grid gap-4 sm:grid-cols-2' : undefined}>
      {shown.map((pick) => (
        <BestBuyCard
          key={pick.row.symbol || pick.side}
          row={pick.row}
          targetPct={targetPct}
          heading={pick.side === 'short' ? 'Best short right now' : 'Best long right now'}
          onOpenChart={() => onOpenChart(pick.row.symbol)}
          onAnalyze={() => onAnalyze(pick.row.symbol)}
        />
      ))}
    </div>
  );
}
