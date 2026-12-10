import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { useToast } from '@/components/ui/use-toast';
import ConnectionForm from './ConnectionForm';
import ConnectionCard from './ConnectionCard';

const SAFE_FIELDS = ['exchange', 'label', 'key_hint', 'testnet', 'allow_trading', 'status', 'status_message', 'can_trade', 'last_checked_at', 'balances'];

export default function ConnectionsManager({ showSafety = false }) {
  const { toast } = useToast();
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const page = await base44.entities.ExchangeConnection.filter({}, { sort: '-created_date', limit: 50, fields: SAFE_FIELDS });
      setConnections(page.items || []);
      setError('');
    } catch (e) {
      setError((e && e.message) || 'Could not load your connections.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const upsert = (conn) => {
    if (!conn) return;
    setConnections((list) => [conn, ...list.filter((c) => c.id !== conn.id)]);
  };

  // the trading switch is the connection's own, and it is set without the key:
  // a key that was saved with trading off is turned on here, never re-pasted
  const handleTrading = async (conn) => {
    setBusyId(conn.id);
    const next = conn.allow_trading !== true;
    try {
      const res = await base44.functions.invoke('checkExchangeConnection', {
        id: conn.id,
        allow_trading: next,
        // the switch is its own write: a paused row may still be flipped
        force: true,
      });
      const data = res && res.data ? res.data : res;
      if (data.connection) upsert(data.connection);
      else setConnections((list) => list.map((c) => (c.id === conn.id ? { ...c, allow_trading: next } : c)));
      toast({
        title: next ? 'Live trading enabled' : 'Live trading disabled',
        description: next
          ? 'The desk may send real orders through this key — its stops and exits included.'
          : 'No real order will go out through this key; open positions keep being managed by the desk.',
        variant: next ? undefined : 'destructive',
      });
    } catch (e) {
      toast({ title: 'Could not change trading', description: (e && e.message) || '', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCheck = async (conn) => {
    setBusyId(conn.id);
    try {
      // force: a manual verify may proceed during a backoff pause
      const res = await base44.functions.invoke('checkExchangeConnection', { id: conn.id, force: true });
      const data = res && res.data ? res.data : res;
      upsert(data.connection);
      // a refusal at the exchange's edge is not a failed check: the request
      // never reached the exchange and the key was never tried, so it reads as
      // a pause with plain words rather than a red failure
      const okNow = Boolean(data.account && data.account.ok);
      const refused = Boolean(data.connection && data.connection.status === 'unreachable');
      toast({
        title: okNow ? 'Connection verified' : refused ? 'The exchange\u2019s edge is unreachable' : 'Check failed',
        description: (data.account && data.account.message) || '',
        variant: okNow || refused ? undefined : 'destructive',
      });
    } catch (e) {
      toast({ title: 'Check failed', description: (e && e.message) || '', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const handleConvert = async (conn) => {
    setBusyId(conn.id);
    try {
      const res = await base44.functions.invoke('convertToUsdt', { id: conn.id, action: 'execute' });
      const data = res && res.data ? res.data : res;
      toast({
        title: data && data.ok ? 'Converted to USD' : 'Convert failed',
        description: (data && data.message) || '',
        variant: data && data.ok ? undefined : 'destructive',
      });
      if (data && Array.isArray(data.balances)) {
        setConnections((list) => list.map((c) => (c.id === conn.id ? { ...c, balances: data.balances, status: 'connected' } : c)));
      }
    } catch (e) {
      toast({ title: 'Convert failed', description: (e && e.message) || '', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (conn) => {
    setBusyId(conn.id);
    try {
      await base44.entities.ExchangeConnection.delete(conn.id);
      setConnections((list) => list.filter((c) => c.id !== conn.id));
      toast({ title: `${conn.label || 'Connection'} removed` });
    } catch (e) {
      toast({ title: 'Could not remove the connection', description: (e && e.message) || '', variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[380px_1fr]">
      <div className="grid gap-5">
        <ConnectionForm onSaved={upsert} />
        {showSafety && (
          <div className="surface p-5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 ring-1 ring-primary/30">
                <ShieldCheck className="h-4 w-4 text-primary" />
              </span>
              <h3 className="font-heading text-sm font-semibold">Key safety</h3>
            </div>
            <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              <li>• Create keys with withdrawals disabled and, where offered, an IP allowlist.</li>
              <li>• Connection details are scoped to your account and the keys are never shown again after saving.</li>
              <li>• Live trading stays off until you switch it on for a connection.</li>
              <li>• A withdraw-only key is enough: the bot places orders, never withdrawals.</li>
            </ul>
          </div>
        )}
      </div>

      <div className="grid gap-4">
        {loading ? (
          <div className="surface grid min-h-40 place-items-center text-sm text-muted-foreground">Loading connections…</div>
        ) : error ? (
          <div className="surface p-6 text-sm text-destructive">{error}</div>
        ) : connections.length === 0 ? (
          <div className="surface grid min-h-40 place-items-center p-6 text-center text-sm text-muted-foreground">
            No connections yet. Add an exchange key to get started.
          </div>
        ) : (
          connections.map((conn) => (
            <ConnectionCard key={conn.id} conn={conn} busy={busyId === conn.id} onCheck={handleCheck} onRemove={handleRemove} onConvert={handleConvert} onTrading={handleTrading} />
          ))
        )}
      </div>
    </div>
  );
}