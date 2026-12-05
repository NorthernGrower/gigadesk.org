// A shared spot balance proves how many units are in the wallet, not which
// order or book owns them. Report discrepancies; never create a tradable lot,
// resize one, or book an exit/P&L from a balance snapshot.
import { asArray } from "./market.ts";
import { assetOf, bookOf, ownedQuantity, walletUnits } from "./holdings.ts";

export async function syncExchangePositions(base44, conn, balances, opts = {}) {
  const out = { imported: [], closed: [], adjusted: [], discrepancies: [], reason: null as string | null };
  if (!conn?.id || !opts.ownerId) return { ...out, reason: "No exchange connection or desk owner for the sync" };
  const tracked = new Map<string, { USD: number; BTC: number }>();
  let cursor;
  do {
    const page = await base44.asServiceRole.entities.Trade.filter(
      { created_by_id: opts.ownerId, mode: "real", status: "open" },
      { limit: 200, ...(cursor ? { cursor } : {}) },
    );
    for (const trade of asArray(page)) {
      if (trade.side === "short" || !trade.exchange_order_id || trade.exchange !== conn.exchange) continue;
      const symbol = assetOf(trade.symbol);
      if (!symbol || symbol === "BTC") continue;
      const lots = tracked.get(symbol) || { USD: 0, BTC: 0 };
      lots[bookOf(trade)] += ownedQuantity(trade);
      tracked.set(symbol, lots);
    }
    cursor = page?.next_cursor;
  } while (cursor);
  for (const [symbol, lots] of tracked) {
    const held = walletUnits(balances, symbol);
    if (Math.abs(held - lots.USD - lots.BTC) > 1e-8) {
      out.discrepancies.push({ symbol, wallet_quantity: held, usd_quantity: lots.USD, btc_quantity: lots.BTC });
    }
  }
  if (out.discrepancies.length) {
    out.reason = "Wallet quantities differ from recorded positions. No trade or P&L was changed; review the exchange fills.";
  }
  return out;
}
