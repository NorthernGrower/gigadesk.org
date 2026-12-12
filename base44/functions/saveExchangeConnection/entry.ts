import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { EXCHANGES, readAccount, keepBalances, krakenReachable, pauseReason, everVerified } from '../../shared/exchanges.ts';
import { encryptSecret } from '../../shared/crypto.ts';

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
  "balances",
];

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const exchange = String(body.exchange || '');
    const meta = EXCHANGES[exchange];
    if (!meta) return Response.json({ error: 'Pick one of the supported exchanges' }, { status: 400 });

    // pasted credentials often carry stray whitespace or line breaks — a
    // break inside the secret makes the signature fail every time, so strip
    // all whitespace before anything signs with it
    //
    // A Hyperliquid connection is an address rather than a key: nothing is
    // signed to read an account there, so no secret is asked for and none is
    // needed. The address is lowercased because the venue parses a mixed-case
    // address as bytes.
    const needsSecret = meta.needsSecret !== false;
    const pastedKey = String(body.api_key || '').replace(/\s+/g, '');
    const apiKey = needsSecret ? pastedKey : pastedKey.toLowerCase();
    const apiSecret = String(body.api_secret || '').replace(/\s+/g, '');
    const passphrase = String(body.passphrase || '').trim();
    if (!apiKey || (needsSecret && !apiSecret)) {
      return Response.json(
        { error: needsSecret ? 'Both the API key and the secret are required' : 'The wallet address is required' },
        { status: 400 },
      );
    }
    // the venue refuses an address that is not one, so it is refused here with
    // plain words instead of an account read that comes back empty
    if (!needsSecret && !/^0x[0-9a-f]{40}$/.test(apiKey)) {
      return Response.json(
        { error: 'That is not a wallet address — it is 0x followed by 40 hex characters' },
        { status: 400 },
      );
    }
    if (meta.needsPassphrase && !passphrase) {
      return Response.json({ error: 'KuCoin connections also need the API passphrase' }, { status: 400 });
    }
    const testnet = Boolean(body.testnet) && meta.testnet;
    const allowTrading = Boolean(body.allow_trading);

    const account = await readAccount({ exchange, testnet, api_key: apiKey, api_secret: apiSecret, passphrase });

    // A failed read is ambiguous: the exchange's edge refusing the request and
    // the exchange rejecting the key read the same, and the two need opposite
    // fixes — wait and retry, or paste a different key. The public Time feed
    // needs no key, so its answer is read beside the failure and decides the
    // pause's length. Diagnostic only: it never changes what the read found.
    //
    // The probe is Kraken's own public feed, so it is asked only about a Kraken
    // connection: printing Kraken's verdict beside another venue's refusal named
    // an exchange the account is not on, and its verdict also set that venue's
    // pause off the wrong exchange's words.
    let detail = account.message;
    if (!account.ok && exchange === 'kraken') {
      try {
        detail = `${account.message} — ${await krakenReachable()}`;
      } catch (e) {
        // a failed probe must never change what the save reports
      }
    }

    // the row this save replaces, read before the patch: a re-saved key keeps
    // the status and the saved holdings it already had when the read fails
    const existing = await base44.entities.ExchangeConnection.filter({ exchange }, { limit: 10 });
    const mine = (existing.items || []).find((c) => c.created_by_id === user.id) || null;

    // re-saving the same exchange's key never switches its trading off: the form
    // starts with the switch off, so re-pasting a key to fix a read (or after a
    // token change) saved a connection that had always traded as
    // trading-disabled, and every close was then refused with "Kraken has trading
    // disabled". Turning it off is the card's own switch, which says so.
    const allowTradingNow = allowTrading || (mine && mine.allow_trading === true);

    const label = (String(body.label || '').trim() || meta.name).slice(0, 60);
    // a refusal at the exchange's edge never reached the exchange: nothing was
    // sent and the key was never tried, so it is saved with plain words — one
    // Cloudflare blip during a re-save must not read as a rejected key, and
    // its raw code is no explanation a user can use. A key that was verified
    // keeps its standing; a key nothing has verified yet stays unverified,
    // because the refusal says nothing about it either way.
    const transient = !account.ok && account.transient === true;
    const verified = everVerified(mine);

    const patch = {
      exchange,
      api_key: await encryptSecret(apiKey),
      api_secret: await encryptSecret(apiSecret),
      passphrase: await encryptSecret(passphrase),
      label,
      testnet,
      allow_trading: Boolean(allowTradingNow),
      status: account.ok ? 'connected' : transient && verified ? 'unreachable' : 'error',
      status_message: (transient ? pauseReason(label, detail) : account.message).slice(0, 600),
      can_trade: account.canTrade,
      // a perp connection's hint is its address, which is public anyway: a
      // masked tail would say nothing about which wallet was connected
      key_hint: needsSecret
        ? apiKey.length > 6
          ? `••••${apiKey.slice(-4)}`
          : '••••'
        : `${apiKey.slice(0, 6)}…${apiKey.slice(-4)}`,
      last_checked_at: new Date().toISOString(),
      // a failed read reports no holdings at all, and writing that empty list
      // over the saved one erased the exchange's Bitcoin from the connection,
      // so the desk then read a wiped balance. Only a successful read replaces
      // the saved holdings.
      ...(account.ok ? { balances: keepBalances(account.balances) } : {}),
    };

    const record = mine
      ? await base44.entities.ExchangeConnection.update(mine.id, patch)
      : await base44.entities.ExchangeConnection.create(patch);

    const safe = { id: record.id };
    for (const f of SAFE_FIELDS) safe[f] = record[f];
    return Response.json({
      connection: safe,
      account: { ok: account.ok, message: account.message, can_trade: account.canTrade, balances: keepBalances(account.balances) },
    });
  } catch (error) {
    return Response.json({ error: (error && error.message) || 'Could not save the connection' }, { status: 500 });
  }
}