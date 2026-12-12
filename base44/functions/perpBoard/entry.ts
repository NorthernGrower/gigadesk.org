import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { hlMarkets } from '../../shared/hyperliquid.ts';
import { perpBasisPct } from '../../shared/perp.ts';
import { fetchLivePrices, round } from '../../shared/market.ts';

// The desk's perp board: every Hyperliquid perp's funding, open interest and
// premium over the spot price this desk already reads. One bulk read covers the
// whole venue (weight 20, cached for a minute), so the board costs a request a
// minute whatever it shows.
//
// Keyless and read-only: no connection, no address and no order path. It is the
// same snapshot the coin page and the screener read, so all three surfaces agree.
const TOP_ROWS = 24;
// the funding extremes are read from every coin, not only the largest ones: the
// most extreme rate on the venue is usually a small coin
const EXTREMES = 8;
// how many symbols' spot prices are priced for the basis. One batched call
// covers 100 symbols, so this stays inside a single request
const BASIS_SYMBOLS = 60;

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const testnet = body.testnet === true;
    const board = await hlMarkets({ testnet, db: base44.asServiceRole });
    if (!board.rows.length) {
      return Response.json({
        rows: [],
        fundingTop: [],
        oiTop: [],
        basisTop: [],
        updatedAt: new Date().toISOString(),
        error: board.message || 'Hyperliquid listed no perps right now',
      });
    }

    // the spot price of the same coin, from the feed the scan already uses: a
    // perp's premium is only meaningful against its own coin's spot price, and
    // a coin the feed cannot price keeps no basis rather than a figure off a
    // stale mark
    const byVolume = [...board.rows].sort((a, b) => b.open_interest_usd - a.open_interest_usd);
    const wanted = byVolume.slice(0, BASIS_SYMBOLS).map((row) => row.symbol);
    const spots = await fetchLivePrices(wanted).catch(() => new Map());
    const withBasis = board.rows.map((row) => {
      const spot = Number(spots.get(row.symbol)) || 0;
      return { ...row, spot_price: round(spot, 8), basis_pct: spot > 0 ? perpBasisPct(row.mark, spot) : null };
    });

    const rows = withBasis
      .slice()
      .sort((a, b) => b.open_interest_usd - a.open_interest_usd)
      .slice(0, TOP_ROWS)
      .map((row) => ({ ...row, rank: 0 }))
      .map((row, index) => ({ ...row, rank: index + 1 }));

    // the two extremes, in the venue's own percent a year: a negative rate is
    // the venue paying that side to hold the position
    const priced = withBasis.filter((row) => row.funding_apr !== 0);
    const fundingTop = [...priced]
      .sort((a, b) => Math.abs(b.funding_apr) - Math.abs(a.funding_apr))
      .slice(0, EXTREMES);

    // a premium needs a spot price on both sides of it, so a coin the feed does
    // not price is left out of the basis list rather than shown at zero
    const basisTop = withBasis
      .filter((row) => row.basis_pct != null && Math.abs(row.basis_pct) > 0)
      .sort((a, b) => Math.abs(b.basis_pct) - Math.abs(a.basis_pct))
      .slice(0, EXTREMES);

    return Response.json({
      rows,
      fundingTop,
      oiTop: rows,
      basisTop,
      listed: withBasis.length,
      spread: {
        cheapest: [...priced].sort((a, b) => a.funding_apr - b.funding_apr)[0] || null,
        dearest: [...priced].sort((a, b) => b.funding_apr - a.funding_apr)[0] || null,
      },
      venue: 'hyperliquid',
      testnet,
      updatedAt: new Date().toISOString(),
      // a read that fell back to the desk's own last snapshot says so: its
      // marks are as old as that snapshot, not a minute
      error: board.ok ? null : board.message,
      stale: board.stale === true,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
