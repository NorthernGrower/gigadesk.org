// Quote currencies a desk can trade. Everything the app measures — the scan,
// the scored engines, the risk rules, the journal — is in USD. A BTC-quoted
// position is measured on its own market, and its USD figures are the pair's
// move at the rate that was used, which is why every conversion lives here
// instead of being scattered through the bot cycle.

export const QUOTES = ["USD", "BTC"];

/** The quote a stored value means, defaulting to USD. */
export function quoteOf(value: any): string {
  return String(value || "").toUpperCase() === "BTC" ? "BTC" : "USD";
}

/** USD value of one unit of the quote at the given BTC rate. 0 when unusable. */
export function fxUsd(quote: any, btcUsd: any): number {
  if (quoteOf(quote) !== "BTC") return 1;
  const rate = Number(btcUsd) || 0;
  return rate > 0 ? rate : 0;
}

/** A USD price expressed in the quote. 0 when the rate is unusable. */
export function toQuote(priceUsd: any, quote: any, btcUsd: any): number {
  const px = Number(priceUsd) || 0;
  if (quoteOf(quote) !== "BTC") return px;
  const fx = fxUsd(quote, btcUsd);
  return fx > 0 ? px / fx : 0;
}

/** A quote price expressed in USD, at the rate supplied. */
export function toUsd(priceQuote: any, quote: any, fx: any): number {
  const px = Number(priceQuote) || 0;
  if (quoteOf(quote) !== "BTC") return px;
  const rate = Number(fx) || 0;
  return rate > 0 ? px * rate : 0;
}

/**
 * A price at the precision it actually needs. A fixed number of *decimals* is
 * the wrong unit for a price: six is right for a dollar pair and wrong for a
 * bitcoin one. ADA/XBT trades near 0.0000077 and DOGE/XBT near 0.0000013, so
 * six decimals moved their stop and their target onto the entry — the trade
 * opened already at its own target and the desk booked it as a cut at a sliver
 * of a gain. Eight decimals fails the same way once a pair quotes below 1e-7.
 * This keeps eight significant digits and never fewer than six decimals, so a
 * dollar pair rounds exactly as before and a bitcoin pair keeps its own scale.
 */
export function roundPrice(px: any): number {
  const value = Number(px) || 0;
  if (!value) return 0;
  const magnitude = Math.floor(Math.log10(Math.abs(value)));
  const decimals = Math.max(6, Math.min(16, 8 - magnitude));
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** The quote code an exchange's pair names use — Kraken calls BTC "XBT". */
export function orderQuote(quote: any, exchange: any): string {
  if (quoteOf(quote) !== "BTC") return "USD";
  return String(exchange || "") === "kraken" ? "XBT" : "BTC";
}

/**
 * Whether this order would sell bitcoin out of the *dollar* book — the one thing
 * that desk must never do, because that bitcoin is what the Bitcoin book is
 * funded from. Pure and dependency-free, so a self-test can prove every case:
 *
 *   - a sell of any other coin, in any quote, is allowed;
 *   - a BUY is never touched here, bitcoin's included (the entry paths refuse a
 *     dollar bitcoin buy themselves; this rule is only about selling);
 *   - a sell quoted in bitcoin (the Bitcoin book's own pair, e.g. SOL/XBT) is
 *     allowed;
 *   - a sale made FOR the Bitcoin book is allowed — `book: "BTC"`, which only a
 *     Bitcoin-book position or the Bitcoin desk's own cash path can pass.
 *
 * Anything else — a BTC, XBT or XXBT sell that settles in dollars or a stablecoin
 * on the dollar book — is refused before an order is ever sent.
 */
export function refusesDollarBtcSell(params: any): boolean {
  if (!params || params.side !== "sell") return false;
  // a sale made for the Bitcoin book is that book's own: it is where a
  // BTC-quoted market's position is closed from, and nothing here touches it
  if (String(params.book || "USD").toUpperCase() === "BTC") return false;
  // bitcoin itself, AND every pair quoted in bitcoin, belongs to that book. The
  // rule used to catch only bitcoin itself, so the dollar book could close a
  // Bitcoin-book position in a BTC-quoted market (a SOL/XBT trade) — it sold the
  // other book's bitcoin for nothing, the one thing the desk must never do.
  return (
    String(params.quote || "").toUpperCase() === "BTC" ||
    /^(BTC|XBT|XXBT)$/.test(String(params.symbol || "").toUpperCase())
  );
}

/** The pair an order or a candle read uses, e.g. SOLXBT on Kraken. */
export function pairFor(symbol: any, quote: any, exchange: any): string {
  return `${String(symbol || "").toUpperCase()}${orderQuote(quote, exchange)}`;
}

/**
 * P&L of one position in its own quote, and the same in USD at the rate given.
 * `fx` is the USD value of one quote unit — 1 for USD, BTC's price for BTC.
 */
export function positionPnl(input: any) {
  const { side, entry, exit, quantity, quote, fx } = input || {};
  const e = Number(entry) || 0;
  const x = Number(exit) || 0;
  const q = Number(quantity) || 0;
  const pnlQuote = (String(side) === "short" ? e - x : x - e) * q;
  return { pnl_quote: pnlQuote, pnl_usd: toUsd(pnlQuote, quote, fx) };
}


/**
 * A dollar amount expressed in the quote at the given BTC rate — a $10 order
 * floor, or a $5m liquidity floor, means the same rule on either book. 0 when
 * the rate is unusable, so a floor never silently becomes "anything goes".
 */
export function usdInQuote(usd: any, quote: any, btcUsd: any): number {
  const amount = Number(usd) || 0;
  const fx = fxUsd(quote, btcUsd);
  return fx > 0 ? amount / fx : 0;
}


/**
 * The lesson key a trade is remembered under. A BTC-book trade's result is
 * filed under its own key, so its win rate can never nudge a dollar score, and
 * a dollar result can never nudge a Bitcoin one. USD keeps the two-part key it
 * has always used, so every lesson already stored still resolves.
 */
export function patternFor(side: any, bucket: any, quote: any): string {
  const base = `${String(side || "long")}/${String(bucket || "unknown")}`;
  return quoteOf(quote) === "BTC" ? `${base}/BTC` : base;
}
