// Self-test for the exchange-edge handling in base44/shared/exchanges.ts.
//
// Cloudflare sits in front of Kraken. When its edge cannot reach the exchange
// it answers with a plain-text body ("error code: 526") instead of Kraken's
// JSON. That request never reached the account: no key was tried, no order was
// placed, and nothing counts toward Kraken's rate limiter. The desk treated it
// as a failed read, flipped the connection to "error" and showed the raw code,
// which stopped every new live entry over a blip the exchange never even saw.
//
// Run: deno run --allow-env vps/edge_selftest.ts
import {
  callJson,
  readAccount,
  backoffMinutes,
  backoffUntil,
  edgeUnreached,
  edgeFailed,
  isBackedOff,
  krakenReachable,
  pauseReason,
  everVerified,
  edgeRefused,
} from "../base44/shared/exchanges.ts";

let passed = 0;
const assert = (cond, label) => {
  if (!cond) {
    console.error(`FAILED: ${label}`);
    Deno.exit(1);
  }
  passed++;
};

// ---- a stubbed fetch: the real callJson / readAccount paths run offline
let calls = [];
let reply = [];
const stub = (responses) => {
  calls = [];
  reply = responses.slice();
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    // the last response repeats, so a persistent outage stays persistent
    const r = reply.length > 1 ? reply.shift() : reply[0];
    return new Response(r.body, { status: r.status, headers: r.ray ? { "cf-ray": r.ray } : {} });
  };
};
const stubOffline = () => {
  calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    throw new TypeError("error sending request for url");
  };
};

const EDGE_526 = { status: 526, body: "error code: 526" };
const EDGE_504 = { status: 504, body: "error code: 504" };
const KRAKEN_LOCKOUT = {
  status: 200,
  body: JSON.stringify({ error: ["EGeneral:Temporary lockout"], result: {} }),
};
const KRAKEN_BALANCE = {
  status: 200,
  body: JSON.stringify({ error: [], result: { ZUSD: "65.39", XXBT: "0.00117086" } }),
};
const KRAKEN_BAD_KEY = {
  status: 200,
  body: JSON.stringify({ error: ["EAPI:Invalid key"], result: {} }),
};

const KRAKEN_CFG = {
  exchange: "kraken",
  testnet: false,
  api_key: "testkey",
  api_secret: btoa("0123456789abcdef0123456789abcdef"),
  passphrase: "",
};

// ---- 1. the edge status sets: what is retried, what is only reported
assert(edgeUnreached(526), "526 is an edge refusal that never reached the exchange");
assert(edgeUnreached(520) && edgeUnreached(525), "520 and 525 are the same edge refusal");
assert(!edgeUnreached(504), "504 is not retried: the edge forwarded it, the exchange may have acted");
assert(!edgeUnreached(524), "524 is not retried for the same reason");
assert(!edgeUnreached(0), "a network error is never retried: the answer may have been lost");
assert(!edgeUnreached(200), "a served request is never retried");
assert(edgeFailed(526) && edgeFailed(504), "the edge's own page is recognised for the message");
assert(!edgeFailed(0) && !edgeFailed(200), "an offline fetch and a served request are not edge pages");

// ---- 2. a refused read is retried once and then succeeds
stub([EDGE_526, { status: 200, body: '{"error":[],"result":{}}' }]);
let res = await callJson("https://api.kraken.com/0/public/Time");
assert(res.ok, "a retried read succeeds on the second attempt");
assert(calls.length === 2, "exactly one retry, not a loop");

// ---- 3. an ambiguous edge page is never retried (no second order)
stub([EDGE_504]);
res = await callJson("https://api.kraken.com/0/private/AddOrder", { method: "POST" });
assert(!res.ok && calls.length === 1, "a 504 is reported without a retry, so no order is placed twice");

// ---- 4. a network error, a served error and a Kraken rejection: no retry
stubOffline();
res = await callJson("https://api.kraken.com/0/private/Balance", { method: "POST" });
assert(!res.ok && res.status === 0 && calls.length === 1, "an offline read is not retried");
stub([KRAKEN_BAD_KEY]);
res = await callJson("https://api.kraken.com/0/private/Balance", { method: "POST" });
assert(
  res.status === 200 && res.data.error[0] === "EAPI:Invalid key" && calls.length === 1,
  "a rejection the exchange answered is never retried",
);

// ---- 5. the account read names an edge refusal plainly and marks it transient
stub([EDGE_526]);
const acct = await readAccount(KRAKEN_CFG);
assert(acct.ok === false, "a refused read is not a successful read");
assert(acct.transient === true, "the refusal is transient, so a verified key keeps its status");
assert(/Cloudflare 526/.test(acct.message), "the message names the edge and its code");
assert(!/^Kraken error:/.test(acct.message), "an edge refusal is never shown as a rejected key");
assert(Array.isArray(acct.balances) && acct.balances.length === 0, "no holdings are reported by a refusal");

// ---- 6. the backoff for a refusal is a minute, not the three a failure gets
assert(backoffMinutes(acct.message) === 1, "an edge refusal pauses one minute, not three");
const until = Date.parse(backoffUntil(acct.message));
assert(
  until - Date.now() > 30 * 1000 && until - Date.now() <= 61 * 1000,
  "the retry lands in about a minute",
);
assert(isBackedOff({ backoff_until: backoffUntil(acct.message) }), "the desk honours that pause");

// ---- 7. a lockout still pauses long enough for Kraken's lock to clear
stub([KRAKEN_LOCKOUT]);
const locked = await readAccount(KRAKEN_CFG);
assert(locked.ok === false && !locked.transient, "a lockout is not an edge refusal");
assert(/temporarily locked/i.test(locked.message), "the lockout is still named in plain English");
assert(backoffMinutes(locked.message) === 16, "a lockout still pauses sixteen minutes");

// ---- 8. a served account read is unchanged: balances, Bitcoin included
stub([KRAKEN_BALANCE]);
const good = await readAccount(KRAKEN_CFG);
assert(good.ok === true, "a served read still verifies the key");
assert(
  good.balances.some((b) => b.asset === "BTC" && b.total > 0),
  "the Bitcoin holding still arrives as BTC",
);
assert(backoffMinutes(good.message) === 3, "a served read never names a pause");

// ---- 9. a refusal that persists is bounded, and the probe names the side
stub([EDGE_526]);
res = await callJson("https://api.kraken.com/0/public/Time");
assert(!res.ok && calls.length === 3, "a persistent refusal is tried three times, then reported");

// ---- 10. the probe separates the edge from the exchange in plain words
stub([{ status: 200, body: JSON.stringify({ error: [], result: { unixtime: 1 } }), ray: "8f2a1b-KIX" }]);
const reachOk = await krakenReachable();
assert(
  /answers this app's public data \(200 in \d+ms\)/.test(reachOk),
  "a served public read says Kraken answers from this app",
);
assert(/8f2a1b-KIX/.test(reachOk), "the probe names the edge that answered");

stub([EDGE_526]);
const reachEdge = await krakenReachable();
assert(
  /refused at the edge from this app too/.test(reachEdge),
  "a refused public read names the edge, so the key was never tried",
);
assert(/52[0-6]/.test(reachEdge), "the probe reports the edge's own status");

// ---- 11. the pause follows the probe: an app that cannot reach the exchange
// at all is left alone until the route changes, not retried every cycle
const edgeOnly =
  "The edge refused the request before it reached Kraken (Cloudflare 526) — nothing was sent, and the desk retries on a later cycle";
const edgeAndBlocked =
  `${edgeOnly} — Kraken's public data is refused at the edge from this app too (526 in 4701ms) (Cloudflare ray a640fecd38b2cb73-PDX) — the request never reaches the exchange, so the key was never tried`;
const edgeButReachable =
  `${edgeOnly} — Kraken answers this app's public data (200 in 340ms) (Cloudflare ray 8f2a1b-KIX)`;
assert(backoffMinutes(edgeOnly) === 1, "a refusal at the edge alone is worth a minute");
assert(backoffMinutes(edgeButReachable) === 1, "a reachable exchange keeps the retry to a minute");
assert(backoffMinutes(edgeAndBlocked) === 60, "an app that cannot reach the exchange waits an hour");
const blockedUntil = Date.parse(backoffUntil(edgeAndBlocked)) - Date.now();
assert(
  blockedUntil > 59 * 60 * 1000 && blockedUntil <= 61 * 60 * 1000,
  "that pause leaves the desk quiet for about an hour, so the address can cool",
);

// ---- 12. the desk's words for an edge refusal: plain, with no raw code and
// the wait the probe's verdict gives it — the desk used to show "(526 in 12ms)
// (Cloudflare ray …)", which a user read as a key that had failed
const refusalWords = pauseReason("Kraken", edgeOnly);
assert(
  !/\(52[0-6]/.test(refusalWords) && !/Cloudflare \d/.test(refusalWords) && !/in \d+m?s\)/.test(refusalWords),
  "the desk shows no raw edge code and no edge timing",
);
assert(/nothing was sent and your key was not tried/.test(refusalWords), "it says the key was never tried");
assert(/The edge in front of Kraken/.test(refusalWords), "it names the exchange the account is on");
assert(/in about a minute/.test(refusalWords), "a refusal at the edge alone is retried in about a minute");
const blockedWords = pauseReason("Kraken", edgeAndBlocked);
assert(
  /waits an hour before knocking again/.test(blockedWords),
  "an app that cannot reach the exchange says it stops knocking for an hour",
);
assert(/keeps trying its exits/.test(blockedWords), "and says its exits keep going meanwhile");
assert(!/\(52[0-6]/.test(blockedWords) && !/Cloudflare \d/.test(blockedWords), "and still shows no raw code");
assert(/The edge in front of the exchange/.test(pauseReason("", edgeOnly)), "a connection with no label names the exchange instead");

// ---- 13. a row flagged by an edge refusal before this state existed is lifted
// by the next refusal, not left stopped until a manual check it never needed
assert(everVerified({ status: "connected" }), "a verified row counts as verified");
assert(everVerified({ status: "unreachable" }), "and one already recorded as an edge refusal does too");
assert(
  everVerified({ status: "error", status_message: `Kraken error: ${edgeOnly}` }),
  "a row flagged by an edge refusal before this state existed is lifted",
);
assert(
  everVerified({
    status: "error",
    status_message: "The edge refused the request before it reached Kraken (Cloudflare 526) — nothing was sent, retrying in a minute",
  }),
  "the sentence the deployed build wrote before this change still counts as a refusal",
);
assert(
  everVerified({ status: "error", status_message: pauseReason("Kraken", edgeOnly) }),
  "as does one that already carries the plain words",
);
assert(
  !everVerified({
    status: "error",
    status_message:
      "Kraken error: Kraken rejected the API key — check it was copied in full — Kraken answers this app's public data (200 in 340ms) (Cloudflare ray 8f2a1b-KIX)",
  }),
  "a rejected key is never lifted, even when the probe's ray was recorded beside it",
);
assert(!everVerified({ status: "error" }), "and neither is a bare error");
assert(!everVerified(null), "and no row is no verified key");

// ---- 14. an edge refusal is not a lockout: a close never waits it out
// The refusal never reached the exchange, so nothing was sent and nothing
// counts — while a stop that waits out the pause sat open for as long as the
// edge kept refusing.
assert(edgeRefused({ status: "unreachable" }), "a row recorded as an edge refusal is one");
assert(edgeRefused({ status: "error", status_message: edgeOnly }), "as is a row flagged by one before this state existed");
assert(
  !edgeRefused({ status: "connected" }),
  "a verified row is not a refusal, so nothing here holds a close waiting",
);
assert(
  !edgeRefused({
    status: "error",
    status_message: "Kraken error: Kraken temporarily locked this key after repeated failed attempts — wait about 15 minutes, then reconnect",
  }),
  "a lockout still pauses its closes: a signed order placed into it extends the lock",
);
assert(
  !edgeRefused({ status: "error", status_message: "Kraken error: Kraken rejected the API key — check it was copied in full" }),
  "so does a rejected key",
);
assert(!edgeRefused(null), "and no row is no refusal");

console.log(`edge self-test: ${passed} assertions passed`);
