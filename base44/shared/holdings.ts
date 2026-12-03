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

/**
 * What one trade may sell right now. Its own quantity, shared out of what the
 * wallet actually holds between every claim on it — this book's and the other
 * book's together — so one close can never take a coin another trade bought. A
 * wallet that holds at least what both books claim never cuts a sale.
 */
export function sellAllowance(args: any): number {
  const own = Math.max(0, to8(args && args.own));
  if (!(own > 0)) return 0;
  const held = Math.max(0, Number((args && args.held) || 0));
  if (!(held > 0)) return 0;
  const claim = Math.max(own, Math.max(0, Number((args && args.bookQty) || 0)));
  const rivals = Math.max(0, Number((args && args.otherQty) || 0));
  return to8(Math.min(own, held * (own / (claim + rivals))));
}
