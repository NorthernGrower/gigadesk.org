import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { readAccount, accountValueUsd, backoffUntil, isBackedOff, keepBalances, krakenReachable, pauseReason, everVerified } from '../../shared/exchanges.ts';
import { encryptSecret, decryptSecret } from '../../shared/crypto.ts';

const SAFE_FIELDS = [
  "exchange",
  "label",
  "key_hint",
  "testnet",
  "allow_trading",
  "status",
  "status_message",
  "can_trade",
  "last_checked_at",
  "backoff_until",
  "balances",
  "balance_usd",
  "balance_updated_at",
];

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const id = String(body.id || '');
    if (!id) return Response.json({ error: 'Missing connection id' }, { status: 400 });

    // credential fields are hidden from every client-side read, so this read
    // goes through the service role — with an owner check, since the row
    // rules no longer apply here
    // a missing row rejects with a 404 instead of returning null, so only that
    // status becomes null: the guard below then answers "not found" for an id
    // that does not exist and for one that belongs to someone else, the same way
    const conn = await base44.asServiceRole.entities.ExchangeConnection
      .get(id)
      .catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    if (!conn || conn.created_by_id !== user.id) {
      return Response.json({ error: 'Connection not found' }, { status: 404 });
    }

    // the trading switch on the connection's own card: it is stored on the row,
    // so it is set here without asking for the key again — a key is never
    // re-pasted to turn trading back on. Read before the pause below, because a
    // paused row must still be able to turn its switch off.
    const wantTrading = typeof body.allow_trading === 'boolean' ? body.allow_trading : null;
    if (wantTrading !== null) {
      await base44.entities.ExchangeConnection.update(id, { allow_trading: wantTrading });
      conn.allow_trading = wantTrading;
    }

    // a key in backoff is left alone: every retry during the pause counts
    // toward the exchange-side lockout and keeps it alive. The saved balance
    // and status travel back unchanged instead. A manual verify (force) is
    // the user's own click and may proceed — but at most once a minute: every
    // signed read during a lockout extends it, so a forced check in a loop is
    // answered from the saved row instead of being sent.
    const sinceCheckMs = conn.last_checked_at ? Date.now() - Date.parse(conn.last_checked_at) : Infinity;
    const forcedNow = body.force === true && sinceCheckMs >= 60000;
    if (isBackedOff(conn) && !forcedNow) {
      const safePaused = { id };
      for (const f of SAFE_FIELDS) safePaused[f] = conn[f];
      return Response.json({
        connection: safePaused,
        account: { ok: false, message: conn.status_message || 'Paused after a failed read', balances: [] },
        paused: true,
      });
    }

    const apiKey = await decryptSecret(conn.api_key || '');
    const cfg = {
      exchange: conn.exchange,
      testnet: Boolean(conn.testnet),
      api_key: apiKey,
      api_secret: await decryptSecret(conn.api_secret),
      passphrase: await decryptSecret(conn.passphrase || ''),
    };
    const account = await readAccount(cfg);

    // A failed read is ambiguous: the exchange's edge refusing the request and
    // the exchange rejecting the key look the same, and the two need opposite
    // fixes — wait and retry, or replace the key. The public Time feed needs no
    // key, so its answer is read beside the failure and decides the pause's
    // length. Diagnostic only: it never changes what the read itself found.
    //
    // The probe is Kraken's own public feed, so it is asked only about a Kraken
    // connection: printing Kraken's verdict beside another venue's refusal named
    // an exchange the account is not on.
    let detail = account.message;
    if (!account.ok && conn.exchange === 'kraken') {
      try {
        detail = `${account.message} — ${await krakenReachable()}`;
      } catch (e) {
        // a failed probe must never change what the check reports
      }
    }
    // A refusal at the exchange's edge never reached the exchange: nothing was
    // sent and the key was never tried, so it is neither a verified key nor a
    // rejected one. Flipping the row to 'error' over that blip stopped every
    // new live entry, and the edge's raw code on the desk told a user nothing
    // but that something had gone wrong. It gets plain words instead.
    const transient = !account.ok && account.transient === true;
    // a refusal says nothing about a key nothing has verified yet either: it
    // waits for a read that reaches the exchange rather than trading on a
    // guess, while a key that was verified keeps its standing
    const verified = everVerified(conn);
    const statusMessage = transient ? pauseReason(conn.label || conn.exchange, detail) : account.message;

    const patch = {
      // upgrade credentials stored before encryption existed (legacy rows)
      ...(String(conn.api_key || '').startsWith('enc1:') && String(conn.api_secret || '').startsWith('enc1:')
        ? {}
        : {
            api_key: await encryptSecret(apiKey),
            api_secret: await encryptSecret(await decryptSecret(conn.api_secret || '')),
            ...(conn.passphrase && !String(conn.passphrase).startsWith('enc1:')
              ? { passphrase: await encryptSecret(await decryptSecret(conn.passphrase)) }
              : {}),
          }),
      // an edge refusal (Cloudflare) never reached the exchange, so it says
      // nothing about the key: a verified key is recorded as its own state
      // and keeps trading instead of flipping to 'error' — which stopped
      // every new live entry over a hiccup the exchange never even saw
      status: account.ok ? 'connected' : transient && verified ? 'unreachable' : 'error',
      // the plain words the desk shows: the diagnostic (the edge's code and the
      // probe's verdict) is folded into the pause below, never shown to a user
      status_message: statusMessage.slice(0, 600),
      can_trade: account.canTrade,
      last_checked_at: new Date().toISOString(),
      // a failed read reports no holdings at all: writing that empty list over
      // the last good one erased the exchange's Bitcoin from the connection,
      // and the next login read a wiped balance (0 BTC) instead of the holding.
      // Only a successful read may replace the saved balances.
      ...(account.ok ? { balances: keepBalances(account.balances) } : {}),
      // save the fresh balance so the desk keeps a figure when a later
      // read fails; a failed read backs the key off so the saver and the
      // desk stop retrying it into a longer exchange-side lockout
      ...(account.ok
        ? {
            // total account value (every holding priced) — sizing reads the
            // cash in `balances`, never this figure
            balance_usd: await accountValueUsd(cfg, account.balances),
            balance_updated_at: new Date().toISOString(),
            backoff_until: null,
          }
        : {
            // the pause follows the probe's verdict: a refusal at the edge is
            // worth a minute, but an app that cannot reach the exchange at all
            // is left alone until the route changes
            backoff_until: backoffUntil(detail),
          }),
    };
    await base44.entities.ExchangeConnection.update(id, patch);

    const merged = { ...conn, ...patch };
    const safe = { id };
    for (const f of SAFE_FIELDS) safe[f] = merged[f];
    return Response.json({
      connection: safe,
      account: { ok: account.ok, message: account.message, balances: keepBalances(account.balances) },
    });
  } catch (error) {
    return Response.json({ error: (error && error.message) || 'Could not check the connection' }, { status: 500 });
  }
}