// One live order, one identity.
//
// The client order id a venue is given used to be derived from the minute the
// request was made, so a retry after a timeout that crossed a minute became a
// *different* order: the exchange happily opened the position twice. Here the id is
// derived from the order's own identity — the desk, the book, the purpose, the
// coin, the side and the setup it belongs to — so a retry is the same order to
// the venue however long the retry took, and the venue's own duplicate-client-id
// check is what stops the second one.
//
// A ledger row (the OrderIntent entity) records what happened to each intent:
// claimed before the send, then placed, rejected or unknown. A second pass over the
// same position can therefore never send a second order, and an outcome that was
// never answered is recorded as unknown rather than quietly retried blind.

const PURPOSES = new Set(["entry", "add", "close"]);

/** A stable 32-bit FNV-1a hash as eight hex characters. */
export function hash8(text) {
  let h = 0x811c9dc5;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16).padStart(8, "0").slice(-8);
}

/**
 * The client order id for one intent, and the ledger key that names it. It is
 * lowercase letters, digits and dashes only, and never longer than 32 characters,
 * which is inside every supported venue's limit (Binance 36, Bybit 36, KuCoin 40).
 */
export function intentKey(input) {
  const o = input || {};
  const purpose = PURPOSES.has(String(o.purpose)) ? String(o.purpose) : "entry";
  const desk = String(o.desk) === "live" ? "l" : "p";
  const book = String(o.book) === "BTC" ? "b" : "u";
  const symbol = String(o.symbol || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10)
    .toLowerCase();
  const side = String(o.side) === "sell" || String(o.side) === "short" ? "s" : "b";
  // the setup the order belongs to: a signal id, a trade id, an entry bar, plus
  // the size it was planned at, so two different orders never share an id
  const seat = `${o.identity || ""}|${Math.round(Number(o.amount) || 0)}`;
  return `gd-${purpose[0]}${desk}${book}-${symbol || "x"}-${hash8(`${purpose}|${side}|${seat}`)}`;
}

/** How long an in-flight claim blocks a second send. */
export const INTENT_BLOCK_MS = 5 * 60 * 1000;

/**
 * Whether an existing ledger row already covers this intent. A placed order always
 * blocks; an in-flight claim blocks until it is stale; a rejected or an unknown
 * intent may be retried — the retry reuses the same client order id, so the venue
 * dedupes it if the first one did land.
 */
export function intentBlocks(rows, key, nowMs = Date.now()) {
  const mine = (rows || []).filter((r) => r && r.key === key);
  const placed = mine.find((r) => r.state === "placed");
  if (placed)
    return {
      blocked: true,
      reason: `this order was already placed${placed.order_id ? ` (${placed.order_id})` : ""}`,
      row: placed,
    };
  const inFlight = mine.find(
    (r) => r.state === "pending" && nowMs - Date.parse(r.claimed_at || 0) < INTENT_BLOCK_MS,
  );
  if (inFlight)
    return { blocked: true, reason: "this order is already being sent", row: inFlight };
  return { blocked: false, reason: null, row: null };
}

/**
 * Whether a refusal means "we do not know what the exchange did" rather than "the
 * exchange said no". An unknown outcome must never be treated as a clean failure:
 * it is recorded as unknown, and the next attempt reuses the same client order id.
 */
export function isUnknownOutcome(message) {
  const m = String(message || "").toLowerCase();
  if (!m) return true;
  return (
    m.includes("no response") ||
    m.includes("timed out") ||
    m.includes("timeout") ||
    m.includes("network") ||
    m.includes("econn") ||
    m.includes("socket") ||
    m.includes("fetch failed")
  );
}

/**
 * Claims an intent in the ledger before anything is sent. A ledger that cannot be
 * read never blocks an order: the desk behaves exactly as it did before, and the
 * only thing missing is the duplicate guard — never a close that cannot fire.
 */
export async function claimOrderIntent(base44, intent) {
  const key = intent.key || intentKey(intent);
  const row = {
    key,
    state: "pending",
    desk: String(intent.desk) === "live" ? "live" : "paper",
    book: String(intent.book) === "BTC" ? "BTC" : "USD",
    purpose: PURPOSES.has(String(intent.purpose)) ? String(intent.purpose) : "entry",
    symbol: String(intent.symbol || "").toUpperCase(),
    side: String(intent.side) === "sell" || String(intent.side) === "short" ? "sell" : "buy",
    identity: String(intent.identity || ""),
    amount: Number(intent.amount) || 0,
    trade_id: intent.trade_id || null,
    exchange: intent.exchange || null,
    // only a real owner is written: a null owner is refused by the entity, and
    // that refusal must never be read as "this order was already sent"
    ...(intent.created_by_id ? { created_by_id: intent.created_by_id } : {}),
    claimed_at: new Date().toISOString(),
  };
  try {
    const existing = await base44.asServiceRole.entities.OrderIntent.filter({ key }, { limit: 5 });
    const verdict = intentBlocks(existing, key);
    if (verdict.blocked)
      return { allow: false, key, id: verdict.row ? verdict.row.id : null, reason: verdict.reason, row: verdict.row };
    const created = await base44.asServiceRole.entities.OrderIntent.create(row);
    return { allow: true, key, id: created.id, reason: null, row: created };
  } catch (err) {
    // never fail closed on the ledger itself: an entity that cannot be read must
    // not stop a live close. The stable client order id still protects the venue.
    console.log(`order intent ledger unavailable: ${String((err && err.message) || err)}`);
    return { allow: true, key, id: null, reason: null, row: null };
  }
}

/** Records what happened to a claimed intent. */
export async function settleOrderIntent(base44, claim, result) {
  if (!claim || !claim.id) return;
  const ok = result && result.ok === true;
  const state = ok ? "placed" : isUnknownOutcome(result && result.message) ? "unknown" : "rejected";
  await base44.asServiceRole.entities.OrderIntent
    .update(claim.id, {
      state,
      order_id: (result && result.order_id) || "",
      message: String((result && result.message) || "").slice(0, 240),
      resolved_at: new Date().toISOString(),
    })
    .catch(() => {});
}

/**
 * Sends one order under its intent: claim it, send with the intent's client order
 * id, then record the outcome. Returns the venue's own result plus the client id
 * that was used, and `blocked: true` when the intent was already sent.
 */
export async function sendWithIntent(base44, intent, send) {
  const claim = await claimOrderIntent(base44, intent);
  if (!claim.allow)
    return { ok: false, blocked: true, message: claim.reason || "this order was already sent", client_id: claim.key };
  let result;
  try {
    result = await send(claim.key);
  } catch (err) {
    const message = String((err && err.message) || err);
    await settleOrderIntent(base44, claim, { ok: false, message });
    return { ok: false, unknown: true, message, client_id: claim.key };
  }
  await settleOrderIntent(base44, claim, result);
  return { ...(result || { ok: false, message: "no result from the exchange" }), client_id: claim.key };
}
