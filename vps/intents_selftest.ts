// Self-test for the order intent ledger. Run with
//   deno run --allow-read vps/intents_selftest.ts
//
// The failure this file exists for: a live order retried after a timeout that
// crossed a minute used to reach the venue as a *different* order, and the
// exchange opened the position twice. The intent key is the order's identity, not
// the clock, and the ledger refuses a second send of one that was placed.

import { hash8, intentKey, intentBlocks, isUnknownOutcome, INTENT_BLOCK_MS } from "../base44/shared/intents.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const base = {
  desk: "live",
  book: "USD",
  symbol: "ETH",
  side: "buy",
  purpose: "entry",
  identity: "sig-42",
  amount: 512.4,
};
const key = intentKey(base);

// ---- the same order is the same id, however long the retry took
assert(key === intentKey({ ...base }), "the same intent is the same client order id");
assert(/^gd-/.test(key), "the key is a client order id the venues accept");
assert(key.length <= 32, "and it fits every venue's 32-character limit");
assert(/^[a-z0-9._-]+$/.test(key), "with only the characters every venue allows");
assert(key === intentKey({ ...base, amount: 512.4 }), "a rounded amount never changes it");

// ---- a genuinely different order is a different id
assert(key !== intentKey({ ...base, identity: "sig-43" }), "another setup is another order");
assert(key !== intentKey({ ...base, amount: 900 }), "a re-sized order is its own intent");
assert(key !== intentKey({ ...base, side: "sell" }), "the two sides never share an id");
assert(key !== intentKey({ ...base, book: "BTC" }), "the two books never share an id");
assert(key !== intentKey({ ...base, purpose: "close" }), "a close is never the entry's id");
assert(key !== intentKey({ ...base, desk: "paper" }), "and the two desks are their own orders");

// ---- an odd or very long symbol still makes a usable id
const odd = intentKey({ ...base, symbol: "VERY-LONG SYMBOL!", identity: "x".repeat(80) });
assert(odd.length <= 32 && /^[a-z0-9._-]+$/.test(odd), "a long or odd symbol still makes a valid id");

// ---- the ledger: one send per intent
assert(intentBlocks([], key).blocked === false, "a first send is never blocked");
const placed = intentBlocks([{ key, state: "placed", order_id: "O-123" }], key);
assert(placed.blocked === true, "a placed order blocks the second send");
assert(/O-123/.test(placed.reason || ""), "and names the order that already went");
assert(
  intentBlocks([{ key, state: "pending", claimed_at: new Date().toISOString() }], key).blocked === true,
  "a send that is in flight blocks a second one",
);
const stale = new Date(Date.now() - INTENT_BLOCK_MS - 1000).toISOString();
assert(intentBlocks([{ key, state: "pending", claimed_at: stale }], key).blocked === false, "a stale claim may be retried");
assert(intentBlocks([{ key, state: "rejected" }], key).blocked === false, "a refusal may be retried");
assert(intentBlocks([{ key, state: "unknown" }], key).blocked === false, "and an unanswered send may be retried under the same id");
assert(intentBlocks([{ key: "gd-other", state: "placed" }], key).blocked === false, "another order never blocks this one");

// ---- an unanswered send is never read as a clean failure
assert(isUnknownOutcome("no response from Kraken") === true, "no answer is an unknown outcome");
assert(isUnknownOutcome("") === true, "an empty answer is unknown too");
assert(isUnknownOutcome("timed out after 10000ms") === true, "a timeout is an unknown outcome");
assert(isUnknownOutcome("Kraken said: EOrder:Insufficient funds") === false, "a refusal is a refusal");
assert(isUnknownOutcome("Order quantity below the market minimum") === false, "and so is a size the venue rejected");

// ---- the hash is stable and short
assert(hash8("abc") === hash8("abc") && hash8("abc") !== hash8("abd"), "the hash is stable and differs");
assert(/^[0-9a-f]{8}$/.test(hash8("anything")), "and is eight hex characters");

// ---- wiring: every live order path goes through an intent, and the order
// path honours the caller's client id
const cycle = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(/sendWithIntent\(\s*base44/.test(cycle), "the cycle sends live orders under an intent");
const guardSrc = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
assert(/sendWithIntent\(\s*base44/.test(guardSrc), "and so does the desk guard");
const action = Deno.readTextFileSync(new URL("../base44/functions/tradeAction/entry.ts", import.meta.url));
assert(/sendWithIntent\(\s*base44/.test(action), "and the proposal path");
const orders = Deno.readTextFileSync(new URL("../base44/shared/orders.ts", import.meta.url));
assert(/const supplied = String\(\(paramsIn \|\| \{\}\)\.clientId/.test(orders), "the order path takes a caller's client id");
assert(/const idem = supplied \|\| idemKey\(params\.symbol\)/.test(orders), "and keeps the minute key only as the fallback");

console.log(`\nintents selftest passed: ${checks} checks`);
