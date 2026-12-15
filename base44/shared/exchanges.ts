// Signed account reads for the supported exchanges. Server-side only: this
// module must never be imported from the frontend. Every outbound request is
// bounded by a 10s timeout and errors are returned, never thrown.
import { cacheGet, cacheSet, fetchJson, fetchLivePrices, round, krakenPublic, KRAKEN_HOST, krakenRelayUrl } from "./market.ts";
import { hlAccount } from "./hyperliquid.ts";

// Venues whose margin API this desk can actually place a short through: a
// short is a margin order, so a spot-only account (Binance US, Bybit spot)
// could never fill one.
export const SHORT_VENUES = new Set(["kraken", "kucoin"]);

export const enc = new TextEncoder();

const toHex = (buf) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export const toBase64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
};

export const b64ToBytes = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

async function hmac(secret, msg, hash) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(msg));
}

export const hmacHex = async (secret, msg, hash = "SHA-256") => toHex(await hmac(secret, msg, hash));
export const hmacB64 = async (secret, msg, hash = "SHA-256") => toBase64(await hmac(secret, msg, hash));

export const sha256Hex = async (msg) => toHex(await crypto.subtle.digest("SHA-256", enc.encode(msg)));

// Cloudflare sits in front of Kraken and answers a request that never reached
// the exchange with a plain-text body ("error code: 526"). 526 means its edge
// could not validate the exchange's origin certificate; 520-523 and 525 are the
// same kind of edge refusal. None of those ever reached the account: no order
// was placed, no key was tried, and none of them counts toward the exchange's
// rate limiter — so one retry a moment later is safe and usually lands on a
// different edge node. 504 and 524 are the opposite: the edge gave up after
// forwarding, so the exchange may have acted, and a retried order would be a
// second order — those are reported, never retried. A network error (status 0)
// is likewise never retried: the request may have arrived with the answer lost.
const EDGE_UNREACHED = new Set([520, 521, 522, 523, 525, 526]);
const EDGE_AMBIGUOUS = new Set([504, 524]);
export const edgeUnreached = (status) => EDGE_UNREACHED.has(Number(status));
export const edgeFailed = (status) =>
  EDGE_UNREACHED.has(Number(status)) || EDGE_AMBIGUOUS.has(Number(status));

async function callJsonOnce(url, init = {}, timeout = 10000) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (e) {
      // non-json body
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      text: text.slice(0, 200),
      // the edge's own name for the request, when Cloudflare answered it: it
      // separates a refusal at the edge from a key the exchange rejected
      ray: res.headers.get("cf-ray") || null,
    };
  } catch (e) {
    return { ok: false, status: 0, data: null, text: (e && e.message) || "network error", ray: null };
  }
}

// Two retries for an edge refusal, and nothing else: the request never reached
// the exchange, so a retry is the first one it sees — it costs no rate-limit
// slot and cannot duplicate an order. A refused read usually succeeds on the
// first retry, and the second covers an edge node that is refusing for longer.
// The retries never run for anything else: a 504 / 524 was forwarded, and a
// network error may have arrived with only the answer lost.
export async function callJson(url, init = {}) {
  const waits = [1200, 3000];
  let out = await callJsonOnce(url, init);
  for (const wait of waits) {
    if (out.ok || !edgeUnreached(out.status)) return out;
    await new Promise((r) => setTimeout(r, wait));
    out = await callJsonOnce(url, init);
  }
  // the edge refused on every retry, so Kraken is still unreachable from this
  // host: the owner's relay is tried once before the call is reported failed.
  // The same request, the same signature — it either reaches the exchange or it
  // does not, and a read or a close that never arrives is the worse outcome.
  const relay = krakenRelayUrl(url);
  if (!out.ok && edgeUnreached(out.status) && relay) {
    out = await callJsonOnce(relay, init);
  }
  return out;
}

export const EXCHANGES = {
  binance_us: { name: "Binance US", needsPassphrase: false, testnet: false },
  binance: { name: "Binance", needsPassphrase: false, testnet: true },
  bybit: { name: "Bybit", needsPassphrase: false, testnet: true },
  // KuCoin retired its public sandbox: every key is verified against the live
  // account, so a testnet toggle would only send reads to a dead host (which
  // answers with an opaque "error code: 1016")
  kucoin: { name: "KuCoin", needsPassphrase: true, testnet: false },
  kraken: { name: "Kraken", needsPassphrase: false, testnet: false },
  // Hyperliquid takes two things: the account's own 0x address (public, and the
  // only thing a read needs — weight 2, no signature), and an API (agent)
  // wallet's private key, which is the only thing that can place an order. The
  // save requires both and stores the key encrypted; the reads still use the
  // address alone, so a wrong key never stops the desk reading its own account.
  hyperliquid: { name: "Hyperliquid", needsPassphrase: false, testnet: true, needsSecret: true, isPerp: true },
};

// ---- Failure backoff: a failed signed read counts toward Kraken's lockout
// counter, so every background reader must leave the key alone for a while
// after a failure instead of retrying it into a longer lock
// Kraken's raw code ("EGeneral:Temporary lockout") has usually been mapped to
// plain English by the time it reaches here ("temporarily locked") — match
// both, so a locked key really pauses long enough for the lock to clear.
// An edge refusal (Cloudflare) is a different animal: the exchange never saw
// the request and never tried the key, so there is nothing to lock and a minute
// is enough for the next attempt to land on a different edge node.
export const backoffMinutes = (message) => {
  const said = String(message || "");
  if (/Temporary lockout|temporarily locked/i.test(said)) return 16;
  // the probe proved this app cannot reach the exchange at all — its keyless
  // public feed is refused too — so no retry can clear it, and a pause of
  // fifteen minutes stops the desk spending five seconds of every cycle on a
  // refusal that will not change until the route to the exchange does
  if (/refused at the edge from this app too/i.test(said)) return 15;
  if (/error code: ?52[0-6]/i.test(said) || /Cloudflare/i.test(said)) return 1;
  return 3;
};
export const isBackedOff = (conn) =>
  Boolean(conn && conn.backoff_until && Date.parse(conn.backoff_until) > Date.now());
export const backoffUntil = (message) =>
  new Date(Date.now() + backoffMinutes(message) * 60000).toISOString();

/**
 * What the desk says about a read the exchange's edge refused (Cloudflare's 526
 * and its neighbours), in plain words: nothing was sent, the key was never
 * tried, and the wait the probe's verdict gives it. The refusal says nothing
 * about the key, so the desk must never read it as a rejected one — and the
 * edge's own code and timing are diagnostics, never the words a user has to
 * decode ("(526 in 12ms) (Cloudflare ray …)" told them only that something
 * had gone wrong). Callers pass the diagnostic message, which decides the wait.
 */
export const pauseReason = (label, message) => {
  const minutes = backoffMinutes(message);
  // the desk's exits keep going whichever pause this is: a close is a stop, and
  // a position must never sit open behind a pause the exchange never caused
  const wait =
    minutes <= 1
      ? "The desk is retrying in about a minute"
      : minutes >= 15
        ? "The desk keeps trying its exits and reads the account again once this app can reach the exchange"
        : `The desk is retrying in about ${minutes} minutes`;
  return `The edge in front of ${label || "the exchange"} could not be reached from this app — nothing was sent and your key was not tried. ${wait}.`;
};

// The words a stored row carries when its last read was refused at the edge:
// the refusal's own message from before this state existed, and the plain one
// this desk writes now. A rejected key's message never contains either.
const EDGE_REFUSAL_TEXT = /refused the request before it reached|could not be reached from this app/i;

/**
 * Whether a connection's last signed read was refused at the exchange's edge
 * (Cloudflare's 526 and its neighbours), a row flagged before that state
 * existed included. The refusal never reached the exchange, so nothing was sent
 * and the key was never tried: a close attempted through it costs no
 * rate-limit slot, cannot duplicate an order and cannot extend a lockout, which
 * is why a stop must never wait out the pause the refusal sets.
 */
export const edgeRefused = (row) =>
  Boolean(row) &&
  (row.status === "unreachable" ||
    (row.status === "error" && EDGE_REFUSAL_TEXT.test(String(row.status_message || ""))));

/**
 * Whether a stored connection holds a key that was verified, so a refusal at
 * the exchange's edge may be recorded as 'unreachable' instead of flipping it
 * to 'error'. Rows flagged before that state existed recorded the edge
 * refusal in their own message: the key was never tried then either, so they
 * count as verified and are lifted by the next refusal, instead of leaving the
 * desk stopped over a blip until the user thinks to check by hand.
 */
export const everVerified = (row) =>
  Boolean(row) && (row.status === "connected" || edgeRefused(row));

// Two readers hitting the same key within seconds can trip the exchange's
// rate limiter, so a balance read that just happened is good enough
export const balanceJustRead = (conn) =>
  Boolean(conn && conn.balance_updated_at && Date.now() - Date.parse(conn.balance_updated_at) < 10000);

/**
 * Whether Kraken answers this app's own outbound requests at all, in plain
 * words. A failed signed read is ambiguous on screen: the edge refusing the
 * request and the exchange rejecting the key look identical, and the two need
 * opposite fixes — wait and retry, or replace the key. The public Time feed
 * needs no key, so its answer separates them, and Cloudflare's ray names the
 * edge that answered. Never throws.
 */
export async function krakenReachable() {
  const started = Date.now();
  // the probe waits its turn with every other Kraken call: a refused address
  // is refused partly because its counters stay hot, and a probe that arrives
  // as its own burst keeps them hot
  const res = await withKrakenSlot(() => callJson(`${KRAKEN_HOST}/0/public/Time`));
  const ms = Date.now() - started;
  const edge = res.ray ? ` (Cloudflare ray ${res.ray})` : "";
  if (res.ok && res.data && Array.isArray(res.data.error) && res.data.error.length === 0)
    return `Kraken answers this app's public data (200 in ${ms}ms)${edge}`;
  if (edgeFailed(res.status))
    return `Kraken's public data is refused at the edge from this app too (${res.status} in ${ms}ms)${edge} — the request never reaches the exchange, so the key was never tried`;
  return `Kraken's public data answered ${res.status || "nothing"} in ${ms}ms${edge}`;
}

export async function readAccount(cfg) {
  if (cfg.exchange === "bybit") return bybitAccount(cfg);
  if (cfg.exchange === "kucoin") return kucoinAccount(cfg);
  if (cfg.exchange === "kraken") return krakenAccount(cfg);
  // a Hyperliquid connection has its own reader: falling through to Binance's
  // would send one venue's address to another exchange and read it as a refusal
  if (cfg.exchange === "hyperliquid") return hyperliquidAccount(cfg);
  return binanceAccount(cfg);
}

/**
 * A Hyperliquid perp account, from its own address: no key is involved, so a
 * read either answers (the venue's own equity and positions) or the address is
 * not an account there. The balances are the perp wallet's USDC — the money an
 * order can spend — never a spot holding, so the wallet sync must leave this
 * connection alone (a USDC row imported as a trade would be a dollar position
 * the desk never opened).
 */
async function hyperliquidAccount(cfg) {
  const account = await hlAccount(cfg.api_key, { testnet: Boolean(cfg.testnet) });
  if (!account.ok) {
    return { ok: false, canTrade: null, message: account.message, balances: [] };
  }
  return {
    ok: true,
    // the venue's own answer: an account with no positions cannot open one, so
    // nothing here reads as a permission it was not granted
    canTrade: null,
    message: account.positions.length
      ? `Key verified with a live account read: ${account.message}`
      : "Key verified with a live account read",
    balances: sortBalances(account.balances || []),
  };
}

const sortBalances = (list) =>
  list.filter((b) => b.total > 0).sort((a, b) => b.total - a.total);

/**
 * The base assets with an active spot pair on one exchange, for keeping the
 * bot's scan inside what the connected account can actually trade (10 min
 * cache). Returns null when the listing feed is unavailable — the caller then
 * scans the default universe rather than scanning nothing.
 */
export async function fetchListedSymbols(cfg, quotes = null) {
  try {
    const key = `listed:${cfg.exchange}:${cfg.testnet ? "testnet" : "live"}:${(quotes || []).slice().sort().join(",")}`;
    const cached = cacheGet(key);
    if (cached) return cached;

    let set = null;
    // optional narrowing to the quote currency the account actually funds
    // orders with (USD, USDT or USDC) — null keeps the exchange's default
    const wanted = quotes && quotes.length ? quotes.map((q) => String(q).toUpperCase()) : null;
    if (cfg.exchange === "binance" || cfg.exchange === "binance_us") {
      const base = cfg.testnet
        ? "https://testnet.binance.vision"
        : cfg.exchange === "binance_us"
          ? "https://api.binance.us"
          : "https://api.binance.com";
      const res = await callJson(`${base}/api/v3/exchangeInfo`);
      const rows = ((res.data || {}).symbols) || [];
      // the bot's data feed and order pairs quote in USDT (USD on Binance US)
      const quotesList = wanted || (cfg.exchange === "binance_us" ? ["USD", "USDT"] : ["USDT"]);
      set = new Set(
        rows
          .filter((s) => s.status === "TRADING" && quotesList.includes(s.quoteAsset))
          .map((s) => String(s.baseAsset || "").toUpperCase())
          .filter(Boolean),
      );
    } else if (cfg.exchange === "bybit") {
      const base = cfg.testnet ? "https://api-testnet.bybit.com" : "https://api.bybit.com";
      set = new Set();
      let cursor = "";
      for (let page = 0; page < 5; page++) {
        const res = await callJson(
          `${base}/v5/market/instruments-info?category=spot&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        const result = (res.data || {}).result || {};
        for (const s of result.list || []) {
          for (const q of wanted || ["USDT"]) {
            if (s.status === "Trading" && String(s.symbol || "").endsWith(q))
              set.add(String(s.symbol).slice(0, -q.length).toUpperCase());
          }
        }
        cursor = result.nextPageCursor || "";
        if (!cursor) break;
      }
    } else if (cfg.exchange === "kucoin") {
      const base = "https://api.kucoin.com";
      const res = await callJson(`${base}/api/v1/market/allTickers`);
      const tickers = ((res.data || {}).ticker) || [];
      set = new Set(
        tickers
          .map((t) => String(t.symbol || ""))
          .filter((s) => (wanted || ["USDT"]).some((q) => s.endsWith(`-${q}`)))
          .map((s) => s.split("-")[0].toUpperCase())
          .filter(Boolean),
      );
    } else if (cfg.exchange === "kraken") {
      const res = await callJson(`${KRAKEN_HOST}/0/public/AssetPairs`);
      const pairs = Object.values(((res.data || {}).result) || {});
      // Kraken spells Bitcoin's quote both ways across its pair list, and a
      // wrong spelling here becomes an EMPTY symbol set — which the scan then
      // honours as "nothing is listed", silently closing a whole book
      const rawQuotes = new Set(
        (wanted || ["USDT"]).flatMap((q: string) => {
          if (q === "BTC") return ["XXBT", "XBT"];
          if (q === "USD") return ["ZUSD"];
          if (q === "EUR") return ["ZEUR"];
          if (q === "GBP") return ["ZGBP"];
          return [q];
        }),
      );
      set = new Set(
        pairs
          .filter((p) => p && rawQuotes.has(p.quote))
          .map((p) => krakenAsset(p.base).toUpperCase())
          .filter(Boolean),
      );
    }
    if (set && set.size) return cacheSet(key, set, 10 * 60 * 1000);
    return set;
  } catch (err) {
    console.log(`listed symbols for ${cfg.exchange} failed: ${err && err.message}`);
    return null;
  }
}

/**
 * Exchange trading constraints per pair: minimum order size, quantity step and
 * minimum order value, so orders are rounded to what the exchange accepts
 * (10 min cache). Returns null when the feed is unavailable — orders then fall
 * back to the desk's own rounding.
 */
export async function fetchMarketConstraints(cfg) {
  try {
    const key = `constraints:${cfg.exchange}:${cfg.testnet ? "testnet" : "live"}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    const map = new Map();
    if (cfg.exchange === "binance" || cfg.exchange === "binance_us") {
      const base = cfg.testnet
        ? "https://testnet.binance.vision"
        : cfg.exchange === "binance_us"
          ? "https://api.binance.us"
          : "https://api.binance.com";
      const res = await callJson(`${base}/api/v3/exchangeInfo`);
      for (const s of ((res.data || {}).symbols) || []) {
        if (s.status !== "TRADING") continue;
        const filters = s.filters || [];
        const lot = filters.find((f) => f.filterType === "LOT_SIZE") || {};
        const notion = filters.find((f) => f.filterType === "MIN_NOTIONAL" || f.filterType === "NOTIONAL") || {};
        map.set(s.symbol, {
          minQty: Number(lot.minQty) || null,
          qtyStep: Number(lot.stepSize) || null,
          minNotional: Number(notion.minNotional) || null,
        });
      }
    } else if (cfg.exchange === "bybit") {
      const base = cfg.testnet ? "https://api-testnet.bybit.com" : "https://api.bybit.com";
      let cursor = "";
      for (let page = 0; page < 5; page++) {
        const res = await callJson(
          `${base}/v5/market/instruments-info?category=spot&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        const result = (res.data || {}).result || {};
        for (const s of result.list || []) {
          const lot = s.lotSizeFilter || {};
          map.set(String(s.symbol || ""), {
            minQty: Number(lot.minOrderQty) || null,
            qtyStep: Number(lot.qtyStep) || null,
            minNotional: Number(lot.minNotionalValue) || null,
          });
        }
        cursor = result.nextPageCursor || "";
        if (!cursor) break;
      }
    } else if (cfg.exchange === "kucoin") {
      const base = "https://api.kucoin.com";
      const res = await callJson(`${base}/api/v1/symbols`);
      for (const s of Array.isArray(res.data) ? res.data : []) {
        if (s.enableTrading === false) continue;
        const pair = `${String(s.baseCurrency || "").toUpperCase()}${String(s.quoteCurrency || "").toUpperCase()}`;
        map.set(pair, {
          minQty: Number(s.baseMinSize) || null,
          qtyStep: Number(s.baseIncrement) || null,
          minNotional: Number(s.quoteMinSize) || null,
        });
      }
    } else if (cfg.exchange === "kraken") {
      const res = await callJson(`${KRAKEN_HOST}/0/public/AssetPairs`);
      const pairs = Object.values(((res.data || {}).result) || {});
      for (const p of pairs) {
        if (!p) continue;
        const quote = { ZUSD: "USD", USDT: "USDT", USDC: "USDC", XXBT: "BTC", XBT: "BTC" }[p.quote];
        if (!quote) continue;
        map.set(`${krakenAsset(p.base).toUpperCase()}${quote}`, {
          minQty: Number(p.ordermin) || null,
          qtyStep: 10 ** -(Number(p.lot_decimals) || 8),
          minNotional: null,
        });
      }
    }
    if (map.size) return cacheSet(key, map, 10 * 60 * 1000);
    return null;
  } catch (err) {
    console.log(`market constraints for ${cfg.exchange} failed: ${err && err.message}`);
    return null;
  }
}

// ---- Binance / Binance US (HMAC-SHA256 over the query string) ----
async function binanceAccount(cfg) {
  const base = cfg.testnet
    ? "https://testnet.binance.vision"
    : cfg.exchange === "binance_us"
      ? "https://api.binance.us"
      : "https://api.binance.com";
  const qs = `timestamp=${Date.now()}&recvWindow=10000`;
  const signature = await hmacHex(cfg.api_secret, qs);
  const res = await callJson(`${base}/api/v3/account?${qs}&signature=${signature}`, {
    headers: { "X-MBX-APIKEY": cfg.api_key },
  });
  const data = res.data || {};
  if (Array.isArray(data.balances)) {
    return {
      ok: true,
      canTrade: data.canTrade === true,
      message: "Key verified with a live account read",
      balances: sortBalances(
        data.balances.map((b) => ({
          asset: b.asset,
          total: (Number(b.free) || 0) + (Number(b.locked) || 0),
        })),
      ),
    };
  }
  const code = data.code;
  const message =
    code === -2014 || code === -2015
      ? `The exchange rejected this key (${data.msg || "invalid key, wrong permissions, or IP restrictions"})`
      : (data.msg && `${base} said: ${data.msg}`) || res.text || "no response from the exchange";
  return { ok: false, canTrade: null, message, balances: [] };
}

// ---- Bybit v5 (HMAC-SHA256 over timestamp + key + recvWindow + query) ----
async function bybitAccount(cfg) {
  const base = cfg.testnet ? "https://api-testnet.bybit.com" : "https://api.bybit.com";
  const attempt = async (accountType) => {
    const ts = String(Date.now());
    const recv = "10000";
    const query = `accountType=${accountType}`;
    const sign = await hmacHex(ts + cfg.api_key + recv + query, cfg.api_secret);
    return callJson(`${base}/v5/account/wallet-balance?${query}`, {
      headers: {
        "X-BAPI-API-KEY": cfg.api_key,
        "X-BAPI-TIMESTAMP": ts,
        "X-BAPI-RECV-WINDOW": recv,
        "X-BAPI-SIGN": sign,
      },
    });
  };
  let res = await attempt("UNIFIED");
  const firstCode = (res.data || {}).retCode;
  if (firstCode !== 0) {
    const retry = await attempt("SPOT");
    if ((retry.data || {}).retCode === 0) res = retry;
  }
  const data = res.data || {};
  const list = ((data.result || {}).list || [])[0];
  if (data.retCode === 0 && list) {
    return {
      ok: true,
      canTrade: null,
      message: "Key verified with a live account read",
      balances: sortBalances(
        (list.coin || []).map((c) => ({ asset: c.coin, total: Number(c.walletBalance) || 0 })),
      ),
    };
  }
  return {
    ok: false,
    canTrade: null,
    message: `Bybit error: ${data.retMsg || res.text || "no response from the exchange"}`,
    balances: [],
  };
}

// ---- KuCoin (HMAC-SHA256 base64 signatures + encrypted passphrase) ----
// KuCoin splits funds across wallets: spot sits in the main and trade accounts,
// a cross-margin account holds short collateral. The default account list
// returns one row per currency per wallet type, so reading it flat made the desk
// see a slice of each currency (funding sized off a partial balance) and hid the
// margin account entirely. Both are read here and merged per currency:
// `total` is the whole holding shown on the desk, `spot` the part an order can
// spend without moving funds first.
// KuCoin's raw codes are terse; map the common ones to plain advice.
const KUCOIN_MESSAGES = {
  "400001": "KuCoin rejected the API key — check it was copied in full",
  "400002": "KuCoin rejected the signature — the API secret looks wrong or incomplete",
  "400003": "KuCoin rejected the API passphrase, or the key was created for a different KuCoin site",
  "400004": "KuCoin rejected the API key version — the desk signs with the key's own version; if this keeps appearing, recreate the key",
  "400005": "KuCoin does not recognise this API key — check it was copied in full",
  "400006": "KuCoin rejected the request's IP address — add the desk's IP to the key's whitelist, or remove the whitelist",
  "400007": "The key is missing permission to read the account (enable General permission on the key)",
};

/**
 * KuCoin signs with the key's OWN version: versions 2 and 3 use the identical
 * scheme (HMAC-SHA256 base64 signature, passphrase encrypted with the secret),
 * only the KC-API-KEY-VERSION header has to match the key that was created.
 * A mismatch comes back as 400004, so callers sign for one version and retry
 * once with the other.
 */
export async function kucoinAuthHeaders(cfg, method, path, body, version = "2") {
  const ts = String(Date.now());
  const sign = await hmacB64(cfg.api_secret, ts + method + path + (body || ""));
  // The passphrase is the one the user typed when creating the key (KuCoin's
  // authentication docs: "Encrypt passphrase with HMAC-sha256 via API-Secret,
  // encode by base64"), and every key version signs it the same way — only
  // the KC-API-KEY-VERSION header differs. Sending the typed passphrase
  // unhashed for version 3 keys is what comes back as "Invalid
  // KC-API-PASSPHRASE".
  const pass = await hmacB64(cfg.api_secret, cfg.passphrase || "");
  return {
    "KC-API-KEY": cfg.api_key,
    "KC-API-SIGN": sign,
    "KC-API-TIMESTAMP": ts,
    "KC-API-PASSPHRASE": pass,
    "KC-API-KEY-VERSION": version,
  };
}

async function kucoinAccount(cfg) {
  const base = "https://api.kucoin.com";
  // the key's own version decides the header, and most keys created today are
  // version 3: sign for 2 first, then retry once with 3 when KuCoin says the
  // version does not match
  let version = "2";
  const get = async (path, v = version) =>
    callJson(base + path, { headers: await kucoinAuthHeaders(cfg, "GET", path, "", v) });
  let res = await get("/api/v1/accounts");
  let data = res.data || {};
  if (String(data.code || "") === "400004") {
    version = "3";
    res = await get("/api/v1/accounts");
    data = res.data || {};
  }
  if (data.code !== "200000" || !Array.isArray(data.data)) {
    console.log(`kucoin accounts read: key version tried ${version}, code ${String(data.code)} msg ${String(data.msg)}`);
    // 400004 covers both a version mismatch and a bad passphrase, so KuCoin's
    // own wording decides which advice applies
    const said = String(data.msg || "").toUpperCase();
    const detail = said.includes("PASSPHRASE")
      ? "KuCoin rejected the API passphrase — paste the exact phrase you typed when you created the key"
      : said.includes("KEY-VERSION")
        ? "KuCoin rejected the key version — the key was created under a different version, so recreate it and paste its passphrase"
        : KUCOIN_MESSAGES[String(data.code || "")] || data.msg || data.code || res.text || "no response from the exchange";
    return {
      ok: false,
      canTrade: null,
      message: `KuCoin error: ${detail}`,
      balances: [],
    };
  }
  const totals = new Map();
  for (const a of data.data) {
    const asset = String(a.currency || "").toUpperCase();
    if (!asset) continue;
    const row = totals.get(asset) || { asset, spot: 0, total: 0 };
    const amount = Number(a.total) || 0;
    row.spot += amount;
    row.total += amount;
    totals.set(asset, row);
  }
  // cross-margin wallet (best effort: a key without margin permission still
  // returns a correct spot balance)
  try {
    const margin = await get("/api/v1/accounts?type=margin");
    const m = margin.data || {};
    if (m.code === "200000" && Array.isArray(m.data)) {
      for (const a of m.data) {
        const asset = String(a.currency || "").toUpperCase();
        if (!asset) continue;
        const row = totals.get(asset) || { asset, spot: 0, total: 0 };
        // margin rows report gross holdings beside the borrowed amount: only
        // the net is the account's own money, so a short's borrowed asset never
        // inflates the value the desk shows
        row.total += Math.max(0, (Number(a.total) || 0) - (Number(a.liability) || 0));
        totals.set(asset, row);
      }
    }
  } catch (err) {
    console.log(`kucoin margin accounts unavailable: ${err && err.message}`);
  }
  return {
    ok: true,
    canTrade: null,
    message: "Key verified with a live account read",
    balances: sortBalances(
      [...totals.values()].map((b) => ({
        asset: b.asset,
        total: round(b.total, 8),
        spot: round(b.spot, 8),
      })),
    ),
  };
}

// ---- Kraken (HMAC-SHA512 over path + sha256(nonce + body)) ----
const KRAKEN_ASSETS = {
  XXBT: "BTC",
  XBT: "BTC",
  XETH: "ETH",
  XXDG: "DOGE",
  XDG: "DOGE",
  ZUSD: "USD",
  ZEUR: "EUR",
  ZCAD: "CAD",
  ZGBP: "GBP",
  XXRP: "XRP",
  XLTC: "LTC",
  XXLM: "XLM",
  XZEC: "ZEC",
  SOL: "SOL",
};

export const krakenAsset = (a) => KRAKEN_ASSETS[a] || a;

// Kraken rejects any request whose nonce is not strictly above the previous
// one — two signed calls landing in the same millisecond would collide, and
// every rejection counts toward the temporary lockout. Bump past whatever
// this server last issued.
let lastKrakenNonce = 0;
export const krakenNonce = () =>
  (lastKrakenNonce = Math.max(Date.now() * 1000, lastKrakenNonce + 1));

// Kraken's signature is HMAC-SHA512 over the URI path plus the RAW bytes of
// sha256(nonce + post body). Encoding the digest as a hex string made every
// signed request fail (EAPI:Invalid key), and the desk's repeated connection
// checks then piled the failures into EGeneral:Temporary lockout.
export async function krakenSign(secretB64, path, nonce, body) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(nonce + body)));
  const pathBytes = enc.encode(path);
  const msg = new Uint8Array(pathBytes.length + digest.length);
  msg.set(pathBytes);
  msg.set(digest, pathBytes.length);
  const key = await crypto.subtle.importKey("raw", b64ToBytes(secretB64), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return toBase64(await crypto.subtle.sign("HMAC", key, msg));
}

// Kraken's raw error codes are terse; map the common ones to plain advice.
export const KRAKEN_MESSAGES = {
  "EAPI:Invalid key": "Kraken rejected the API key — check it was copied in full",
  "EAPI:Invalid signature": "Kraken rejected the signature — the API secret looks wrong or incomplete",
  "EAPI:Invalid nonce": "Kraken rejected the request as repeated or too old — try again in a moment",
  "EAPI:Invalid permission": "The key is missing the permission to read account funds (enable Query Funds on the key)",
  "EGeneral:Permission denied": "The key is missing permission to read the account balance",
  "EGeneral:Temporary lockout": "Kraken temporarily locked this key after repeated failed attempts — wait about 15 minutes, then reconnect",
};

// Serialize every signed Kraken call this process makes and space them a
// little apart: when the user returns after time away the desk fires a burst
// of signed reads and orders at once, and two landing in the same instant
// get handed the same nonce (or land inside Kraken's per-key request window)
// — each rejection counts toward Kraken's 15-minute temporary lockout.
// Kraken's limiter refills its per-key counter roughly one request every
// 0.3-1s (tier-dependent) and every rejected call still counts — a fast
// spacing full of rejected pages spirals into a temporary lockout. 1.5s
// keeps sustained traffic (the hourly history pull included) under it.
const KRAKEN_SPACING_MS = 1500;
let krakenChain = Promise.resolve();
let lastKrakenSentAt = 0;
export async function withKrakenSlot(task) {
  const slot = krakenChain.then(async () => {
    const gap = lastKrakenSentAt + KRAKEN_SPACING_MS - Date.now();
    if (gap > 0) await new Promise((r) => setTimeout(r, gap));
    lastKrakenSentAt = Date.now();
  });
  krakenChain = slot.catch(() => {});
  await slot;
  return task();
}

export async function krakenSignedCall(cfg, path, extraBody = "") {
  // a nonce-rejected call was refused before Kraken processed it, never
  // executed, so retrying with a strictly higher nonce is safe
  for (let attempt = 0; ; attempt++) {
    const res = await withKrakenSlot(async () => {
      const nonce = krakenNonce() + attempt * 1000000;
      const body = `nonce=${nonce}${extraBody}`;
      const sign = await krakenSign(cfg.api_secret, path, String(nonce), body);
      return callJson(`${KRAKEN_HOST}${path}`, {
        method: "POST",
        headers: {
          "API-Key": cfg.api_key,
          "API-Sign": sign,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
    });
    const failed = res.data && Array.isArray(res.data.error) ? res.data.error : [];
    if (failed.includes("EAPI:Invalid nonce") && attempt < 2) continue;
    return res;
  }
}

async function krakenCall(cfg, nonce) {
  return krakenSignedCall(cfg, "/0/private/Balance");
}

async function krakenAccount(cfg) {
  // two server processes can mint the same millisecond nonce and Kraken
  // rejects the second as repeated (and counts it toward the lockout), so a
  // nonce rejection is retried once with a strictly higher value
  let res = await krakenCall(cfg, String(krakenNonce()));
  let data = res.data || {};
  let failed = Array.isArray(data.error) ? data.error : [];
  if (failed.includes("EAPI:Invalid nonce")) {
    res = await krakenCall(cfg, String(krakenNonce() + 1000000));
    data = res.data || {};
    failed = Array.isArray(data.error) ? data.error : [];
  }
  if (res.data && data.result && failed.length === 0) {
    return {
      ok: true,
      canTrade: null,
      message: "Key verified with a live account read",
      balances: sortBalances(
        Object.entries(data.result)
          .filter(([asset]) => !asset.startsWith(".") && !asset.includes(".HOLD"))
          .map(([asset, amount]) => ({ asset: krakenAsset(asset), total: Number(amount) || 0 })),
      ),
    };
  }
  const code = failed[0] || "";
  // The exchange's own edge refused the request before it ever reached Kraken:
  // the key was never tried and nothing was sent or changed, so this is not a
  // rejected key and must never pause the desk's trading. Named plainly, with
  // no raw code, and marked transient so a caller keeps the verified status.
  if (!code && edgeFailed(res.status)) {
    return {
      ok: false,
      transient: true,
      canTrade: null,
      message:
        `The edge refused the request before it reached Kraken (Cloudflare ${res.status}) — nothing was sent, and the desk retries on a later cycle`,
      balances: [],
    };
  }
  return {
    ok: false,
    canTrade: null,
    message: `Kraken error: ${KRAKEN_MESSAGES[code] || code || res.text || "no response from the exchange"}`,
    balances: [],
  };
}

// Quote-currency variants an exchange may hold a cash balance in. The first
// asset each exchange lists is its native quote; the rest are accepted
// substitutes so a user funded in a different stable still gets a balance.
export const QUOTE_ALIASES = {
  binance_us: ["USD", "USDT", "USDC"],
  binance: ["USDT", "USDC", "USD"],
  bybit: ["USDT", "USDC", "USD"],
  kucoin: ["USDT", "USDC", "USD"],
  kraken: ["USD", "USDT", "USDC"],
  // a perp account is funded in USDC: it is the only asset that collateralises
  // a position there, so it is read first and never reordered
  hyperliquid: ["USDC", "USDT", "USD"],
};

/**
 * Picks the quote balance from an account read and converts it to USD.
 * Preference order: the exchange's native quote (e.g. USD on Kraken /
 * Binance US), then the other dollar stables, then other fiat the account
 * may be funded in (CAD, EUR, GBP — converted at the live rate). Returns
 * 0 only when the account holds none of them.
 */
export async function pickQuoteBalance(balances = [], exchange) {
  const list = (balances || []).map((b) => ({
    asset: String(b.asset || "").toUpperCase().replace(/[^A-Z0-9]/g, ""),
    total: Number(b.total) || 0,
  }));
  const order = [
    ...(QUOTE_ALIASES[exchange] || []),
    "USDT", "USDC", "USD",
    "CAD", "EUR", "GBP",
  ];
  const seen = new Set();
  for (const asset of order) {
    if (seen.has(asset)) continue;
    seen.add(asset);
    const row = list.find((b) => b.asset === asset && b.total > 0);
    if (!row) continue;
    const rate = await fiatToUsdRate(asset);
    return Math.round(row.total * rate * 100) / 100;
  }
  // nothing named exactly like a known quote: accept a suffix variant so an
  // unexpected naming (e.g. USDC_MERGED) still shows a balance
  const fallback = list
    .filter((b) => /^(USD|USDT|USDC|CAD|EUR|GBP)[0-9A-Z]*$/.test(b.asset) && b.total > 0)
    .sort((a, b) => b.total - a.total)[0];
  if (!fallback) return 0;
  const rate = await fiatToUsdRate(fallback.asset.slice(0, 3));
  return Math.round(fallback.total * rate * 100) / 100;
}

/**
 * The balance held in the exchange's native quote asset — the currency its
 * pairs actually settle in (USD on Kraken / Binance US, USDT elsewhere).
 * Fiat held in another currency (e.g. CAD on Kraken) converts into a display
 * figure but can never fund an order there, so ordering paths must read this,
 * not the converted balance. Returns 0 when the account holds none.
 */
export async function pickNativeQuoteBalance(balances = [], exchange) {
  const native = (QUOTE_ALIASES[exchange] || ["USDT"])[0];
  const row = (balances || []).find(
    (b) => String(b.asset || "").toUpperCase() === native && spendable(b) > 0,
  );
  return row ? Math.round(spendable(row) * 100) / 100 : 0;
}

/**
 * What an order can actually spend of a holding: the spot wallets when the
 * venue reports them separately (KuCoin keeps margin collateral in its own
 * wallet), else the whole holding.
 */
const spendable = (b) => {
  const spot = Number(b && b.spot);
  if (Number.isFinite(spot) && spot > 0) return spot;
  return Number(b && b.total) || 0;
};

/**
 * The asset the account can actually fund orders with, in preference order:
 * the exchange's native quote, then the other stables its pairs settle in —
 * USD, then USDT on Kraken. Fiat in another currency (CAD, EUR, GBP) can
 * never fund an order there. Returns null when the account holds none.
 */
export function pickFundingQuote(balances = [], exchange) {
  const order = exchange === "kraken" ? ["USD", "USDT", "USDC"] : (QUOTE_ALIASES[exchange] || ["USDT"]);
  for (const asset of order) {
    const row = (balances || []).find(
      (b) => String(b.asset || "").toUpperCase() === asset && spendable(b) > 0,
    );
    if (row) return { asset, amount: Math.round(spendable(row) * 100) / 100 };
  }
  return null;
}

/**
 * The balance rows worth keeping on a connection. Every balance read stores its
 * list so a later cycle can size from it and the desk can still show a figure
 * when a read fails, and that stored list is capped for size — but the cap must
 * never drop the rows that fund a book. It did: the list is ordered by unit
 * count, so a Bitcoin holding (0.0004 BTC carries one of the smallest counts of
 * any asset) fell outside a plain "largest first" cut, and the desk then read a
 * zero Bitcoin balance, showed 0 BTC, and refused every BTC-market entry. The
 * Bitcoin row therefore always survives the cap, whatever its size.
 */
export function keepBalances(list: any[] = [], limit = 24) {
  const rows = (list || []).filter((b: any) => b && (Number(b.total) > 0 || Number(b.spot) > 0));
  const kept = rows.slice(0, Math.max(1, limit));
  for (const row of rows) {
    if (!kept.includes(row) && String(row.asset || "").toUpperCase() === "BTC") kept.push(row);
  }
  return kept;
}

/**
 * The Bitcoin the account holds in its spot wallet — the currency a Kraken
 * BTC-quoted order settles in. `spendable` is the spot wallet, so margin
 * collateral never funds a spot buy. Bitcoin values are tiny, so the figure
 * keeps satoshi precision instead of the two decimals a dollar balance uses.
 * Returns 0 when the account holds none.
 */
export function pickBtcBalance(balances = []) {
  const row = (balances || []).find(
    (b) => String(b.asset || "").toUpperCase() === "BTC" && spendable(b) > 0,
  );
  return row ? Math.round(spendable(row) * 100000000) / 100000000 : 0;
}

/**
 * The dollar price of bitcoin, as the account's own venue quotes it. Every
 * dollar figure this desk derives from the account's holding was priced off
 * another exchange's dollar market, so the value shown for the bitcoin sat a few
 * tenths off the figure the user sees in the exchange app itself — and a
 * difference in the opposite direction read as money that had moved. The venue
 * that holds the bitcoin prices it: Kraken names the pair XBTUSD and answers
 * under XXBTZUSD. Another venue, or a refused read, falls back to the dollar
 * market's last price. Keyless, read-only, cached for a minute.
 */
export async function btcUsdRate(exchange) {
  const key = `btc_usd_rate:${String(exchange || "any")}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  if (String(exchange || "") === "kraken") {
    try {
      const res = await krakenPublic(`${KRAKEN_HOST}/0/public/Ticker?pair=XBTUSD`, 8000);
      const rows = (res && res.result) || {};
      const first = Object.values(rows)[0] as any;
      const px = Number(first && first.c && first.c[0]) || 0;
      if (px > 0) return cacheSet(key, px, 60000);
    } catch (err) {
      console.log(`kraken bitcoin price failed: ${err && err.message}`);
    }
  }
  const px = Number((await fetchLivePrices(["BTC"], "USDT").catch(() => new Map())).get("BTC")) || 0;
  return px > 0 ? cacheSet(key, px, 60000) : 0;
}

/**
 * The account's TOTAL value in USD: every holding priced, not just the quote
 * cash — so the desk's balance matches what the exchange app shows. Kraken
 * prices the whole account itself on TradeBalance ("eb", combined balance of
 * every currency converted to the requested asset), which is the durable
 * source: no external price feed to go stale. Other exchanges (and a Kraken
 * fallback) value each asset: quote stables 1:1, fiat at the FX rate, crypto
 * at live exchange prices — an asset no feed prices contributes 0.
 */
export async function accountValueUsd(cfg, balances = [], opts = {}) {
  if (cfg && cfg.exchange === "kraken" && !opts.skipSigned) {
    const res = await krakenSignedCall(cfg, "/0/private/TradeBalance", "&asset=ZUSD");
    const data = res.data || {};
    const failed = Array.isArray(data.error) ? data.error : [];
    const eb = data.result ? Number(data.result.eb) : NaN;
    if (failed.length === 0 && Number.isFinite(eb)) return Math.round(eb * 100) / 100;
    // the endpoint can be refused (key permission, transient) — fall through
    // to per-asset pricing rather than showing nothing
  }
  const list = (balances || [])
    .map((b) => ({
      asset: String(b.asset || "").toUpperCase().replace(/[^A-Z0-9]/g, ""),
      total: Number(b.total) || 0,
    }))
    .filter((b) => b.total > 0);
  if (!list.length) return 0;
  let total = 0;
  const crypto = [];
  for (const b of list) {
    if (["USD", "USDT", "USDC"].includes(b.asset)) total += b.total;
    else if (["CAD", "EUR", "GBP"].includes(b.asset)) total += b.total * (await fiatToUsdRate(b.asset));
    else crypto.push(b);
  }
  if (crypto.length) {
    const prices = await fetchLivePrices(crypto.map((b) => b.asset), "USDT");
    for (const b of crypto) total += b.total * (prices.get(b.asset) || 0);
  }
  return Math.round(total * 100) / 100;
}

// USD conversion rate for fiat quote currencies, cached for an hour.
const FIAT = new Set(["CAD", "EUR", "GBP"]);
const fiatToUsdRate = async (asset) => {
  if (!FIAT.has(asset)) return 1; // USD and dollar stables are 1:1
  const key = `fx_${asset}`;
  const cached = cacheGet(key);
  if (cached != null) return cached;
  try {
    const res = await fetch(`https://api.frankfurter.app/latest?from=${asset}&to=USD`, {
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    const rate = Number(data?.rates?.USD);
    if (rate > 0 && isFinite(rate)) return cacheSet(key, rate, 60 * 60 * 1000);
  } catch {
    // offline or blocked: fall through
  }
  return 1; // fail-open so a dead FX source never zeroes the balance
};