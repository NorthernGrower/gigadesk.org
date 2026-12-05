// Whose coins a sale may take. The dollar book and the Bitcoin book can hold the
// same coin at the same time — two markets, two bankrolls, one wallet — so a
// close must sell the quantity its own trade bought and never reach into the
// other book's holding. The wallet, though, is one pool: when it holds less than
// the books together claim, each trade gets its own share of what is actually
// there instead of the first close taking coins another trade bought.
//
// Pure and dependency-free, so a self-test can prove every case offline.

export type Book = "USD" | "BTC";

const to8 = (n: any) => Math.round((Number(n) || 0) * 1e8) / 1e8;

/** The book a quote funds: bitcoin-quoted markets are the Bitcoin book's. */
export function fundingBook(quote: any): Book {
  return String(quote || "").toUpperCase() === "BTC" ? "BTC" : "USD";
}

/**
 * The book a trade belongs to: the book its market quotes in. A BTC-quoted
 * market is the Bitcoin book's, whatever a stale or imported funding record on
 * the row says. Reading `funded_from` first let a BTC-quoted position be booked
 * as the dollar desk's — and the dollar desk then closed it, selling a position
 * the Bitcoin book owns, the one thing it must never do. Every close path reads
 * this, so the market's own quote decides for all of them.
 */
export function bookOf(trade: any): Book {
  return fundingBook(trade && trade.quote_asset);
}

/** The exact quantity a trade bought: the most its close may ever sell. */
export function ownedQuantity(trade: any): number {
  return Math.max(0, to8(trade && trade.quantity));
}

/**
 * How much of one coin one book holds, from that book's own open trades: never
 * the other book's and never another desk's. `desk` is "paper" or "live".
 */
export function bookQuantity(trades: any[], opts: any = {}): number {
  const desk = String(opts.desk || "paper") === "live" ? "real" : "paper";
  const book = fundingBook(opts.book);
  const symbol = String(opts.symbol || "").toUpperCase();
  if (!symbol) return 0;
  let sum = 0;
  for (const t of trades || []) {
    if (!t) continue;
    if (String(t.status || "open") !== "open") continue;
    if (((t.mode || "paper") === "real" ? "real" : "paper") !== desk) continue;
    if (String(t.symbol || "").toUpperCase() !== symbol) continue;
    if (bookOf(t) !== book) continue;
    sum += ownedQuantity(t);
  }
  return to8(sum);
}

/** The other book: a coin open in one is what a sale in the other must leave alone. */
export function oppositeBook(book: any): Book {
  return fundingBook(book) === "BTC" ? "USD" : "BTC";
}



export function assetOf(value: unknown): string {
  const name = String(value || "").trim().toUpperCase();
  return /^(?:BTC|XBT|XXBT)$/.test(name) ? "BTC" : name;
}

/** Exact settlement currency, unlike quote_asset which groups dollar markets. */
export function settlementQuote(value: unknown): string {
  const name = assetOf(value);
  if (name === "ZUSD") return "USD";
  return /^(?:BTC|USD|USDT|USDC)$/.test(name) ? name : "";
}

export function walletUnits(balances: any[], symbol: string): number {
  return (balances || []).reduce((sum, row) => {
    if (assetOf(row?.asset) !== assetOf(symbol)) return sum;
    const qty = Number(row.spot ?? row.total);
    return sum + (Number.isFinite(qty) && qty > 0 ? qty : 0);
  }, 0);
}

export function explicitBook(trade: any): Book | null {
  const quote = settlementQuote(trade?.quote_asset);
  const funded = trade?.funded_from;
  const snapshot = trade?.rules_snapshot?.book;
  if (!quote && (funded === "BTC" || snapshot === "BTC" || trade?.market_quote === "BTC")) return null;
  const book = quote === "BTC" ? "BTC" : "USD";
  if ((funded && funded !== book) || (snapshot && snapshot !== book)) return null;
  const market = settlementQuote(trade?.market_quote);
  if (trade?.market_quote && (!market || fundingBook(market) !== book)) return null;
  return book;
}

export function canUseMarket(book: any, symbol: unknown, quote: unknown): boolean {
  const asset = assetOf(symbol);
  const market = settlementQuote(quote);
  if (!/^[A-Z0-9]+$/.test(asset) || !market) return false;
  // Reserve BTC and dollar cash as funding, never trade one against the other.
  if (settlementQuote(asset) || /^(DAI|TUSD|FDUSD|PYUSD|USDP|USDE|USDS|USD1|CAD|EUR|GBP|JPY|CHF|AUD)$/.test(asset)) return false;
  const mine = String(book || "").toUpperCase() === "BTC" ? "BTC" : "USD";
  return fundingBook(market) === mine;
}

export function canReleaseLot(wallet: number, reserved: number, owned: number, requested: number): boolean {
  return [wallet, reserved, owned, requested].every(Number.isFinite) && requested > 0 &&
    requested <= owned && wallet + 1e-10 >= reserved + requested;
}
