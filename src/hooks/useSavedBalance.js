import { useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { edgeRefused } from '@/lib/live';

// The desk-side balance mechanism, shared by the Live Desk and the Bot page:
// the connection's saved balance is re-read from the exchange via
// checkExchangeConnection every minute, so a figure stays on screen even when
// a bot cycle skips (or fails) its own live read. A rejected key is never
// re-polled — Kraken counts failed signed reads toward its lockout — but a key
// the exchange's edge refused is: Cloudflare refuses for a minute at a time,
// so the next read usually lands on another edge node and heals the connection,
// and that read is the only thing that lifts a row an old refusal stranded.
export default function useSavedBalance(connectionId, connection) {
  const [savedBalance, setSavedBalance] = useState(null);
  const statusRef = useRef(connection?.status);
  const refusedRef = useRef(false);
  const backoffRef = useRef(0);
  statusRef.current = connection?.status;
  refusedRef.current = edgeRefused(connection);

  useEffect(() => {
    if (!connectionId) return undefined;
    let alive = true;
    const check = async () => {
      // the row's own state is read on every render above: a rejected key
      // waits for a manual check, while an edge refusal is re-checked on the
      // minute (see the note at the top of this file)
      if (statusRef.current && statusRef.current !== 'connected' && !refusedRef.current) return;
      // a failed read backs the key off exchange-side; retrying during the
      // backoff keeps the lockout alive, so the desk waits it out
      if (backoffRef.current && Date.now() < backoffRef.current) return;
      try {
        const res = await base44.functions.invoke('checkExchangeConnection', { id: connectionId });
        const conn = res.data?.connection;
        if (conn?.backoff_until) backoffRef.current = Date.parse(conn.backoff_until);
        if (alive && conn) {
          const btcRow = (conn.balances || []).find((b) => String(b.asset || '').toUpperCase() === 'BTC');
          // this book's own cash, in the currency its orders settle in: the
          // account total beside it also prices the Bitcoin book's bitcoin
          const cashRow = (conn.balances || []).find((b) =>
            ['USD', 'USDT', 'USDC'].includes(String(b.asset || '').toUpperCase()),
          );
          setSavedBalance((prev) => ({
            usd: conn.balance_usd ?? prev?.usd ?? null,
            cashUsd: cashRow
              ? Number(cashRow.spot > 0 ? cashRow.spot : cashRow.total) || 0
              : prev?.cashUsd ?? null,
            // the exchange's Bitcoin holding stays on screen even when a bot
            // cycle skips its own read: without it the live BTC desk fell to 0.
            // KuCoin reports margin collateral in `total` but only `spot` can
            // fund an order — show the spendable figure the bot actually uses
            btc: btcRow ? Number(btcRow.spot > 0 ? btcRow.spot : btcRow.total) || 0 : prev?.btc ?? null,
            asOf: conn.balance_updated_at || prev?.asOf || null,
          }));
        }
      } catch {
        // a failed check keeps the last saved figure
      }
    };
    check();
    const timer = setInterval(check, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [connectionId]);

  return savedBalance;
}