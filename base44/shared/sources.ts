// Every rule on the desk scans on its own and buys what it sees: the scored
// gates, the top picks, the harmonic pattern tool and V3. They are separate
// sources, not stages of one funnel, so enabling all of them buys more — never
// less. Two of them finding the same coin is a stronger indication, not a
// conflict, and this module is where that is decided:
//
//   * one candidate per coin, from the first source that claimed it, which keeps
//     its own entry, stop and target — the other rules that found it are
//     recorded on the trade, where the journal and the analyst can read them;
//   * a coin already open in that book is never opened again, whichever rule
//     finds it next. Pyramiding is the one exception, and it is not a second
//     trade: it adds a leg to the position already open;
//   * the dollar book and the Bitcoin book are different markets on different
//     bankrolls, and paper and live are different accounts, so a coin may be
//     open once in each — never twice in the same one.
import { quoteOf } from "./quotes.ts";

export type SourceName = "v3" | "gated" | "top_pick" | "harmonic" | "v2";

export const SOURCE_LABEL: Record<SourceName, string> = {
  v3: "V3",
  gated: "the scored gates",
  top_pick: "top picks",
  harmonic: "harmonic patterns",
  v2: "the V2 engine",
};


/**
 * A BTC/USD trade on the dollar desk: bitcoin itself, quoted in dollars. That
 * desk never touches it — the desk keeps its bitcoin in the Bitcoin book, and
 * one wallet backs both books, so buying BTC there would spend dollars on the
 * asset the other book holds as money, and closing it would sell that bitcoin
 * back for dollars. Every opening path asks this, not only the scan.
 */
export function isDollarBtcTrade(trade: any): boolean {
  if (!trade) return false;
  if (trade.quote_asset === "BTC") return false;
  return String(trade.symbol || "").toUpperCase() === "BTC";
}

/** Which of the desk's rules a scanned row came from. */
export function sourceOfRow(row: any): SourceName {
  if (row && row.v3 === true) return "v3";
  if (row && row.harmonic) return "harmonic";
  if (row && row.top_pick === true) return "top_pick";
  if (row && row.v2 === true) return "v2";
  return "gated";
}

/**
 * Whether a trade is a top pick: the rule that opened it is recorded on the
 * row itself (entry_source). A trade the scored gates, V3, the harmonic tool or
 * the V2 engine opened is never one — and an older row with no source at all is
 * read as the gates, never as a pick. A pick is no V3 entry: its exit is its
 * own plan (pickExit.ts) — the capped stop, the hold timer, the profit lock
 * on the way up and the desk's per-trade loss cap on the way down.
 */
export function isTopPick(trade: any): boolean {
  return String((trade && trade.entry_source) || "") === "top_pick";
}

/**
 * The symbols already open in one book: a trade belongs to the desk its mode
 * names and the book its quote names, so the dollar book, the Bitcoin book, the
 * paper desk and the live desk each keep their own list.
 */
export function openSymbolsFor(trades: any[], desk: string, book = "USD"): Set<string> {
  const real = desk === "live";
  const btc = String(book || "USD").toUpperCase() === "BTC";
  const out = new Set<string>();
  for (const t of trades || []) {
    if (!t) continue;
    if (((t.mode || "paper") === "real") !== real) continue;
    if ((quoteOf(t.quote_asset) === "BTC") !== btc) continue;
    const symbol = String(t.symbol || "").toUpperCase();
    if (symbol) out.add(symbol);
  }
  return out;
}

/**
 * The coin a pair is quoted in, or the symbol unchanged when it carries no quote
 * suffix. ADAUSD and ADAUSDT are the same coin in two markets, which is what the
 * one-position-per-coin rule needs to know.
 */
// "TUSD" is deliberately absent: XBTUSD ends with those four letters, and
// stripping it turned the coin into "XB".
const QUOTE_SUFFIXES = ["USDT", "USDC", "FDUSD", "USD", "XBT", "BTC", "EUR", "GBP", "AUD", "JPY", "CHF", "CAD"];

export function baseAsset(symbol: any): string {
  const s = String(symbol || "").toUpperCase();
  for (const q of QUOTE_SUFFIXES) {
    if (s.length > q.length && s.endsWith(q)) return s.slice(0, s.length - q.length);
  }
  return s;
}

/** The coins behind a book's symbols, for the one-position-per-coin rule. */
export function basesOf(symbols: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const s of symbols || []) {
    const base = baseAsset(s);
    if (base) out.add(base);
  }
  return out;
}

/**
 * One candidate per coin from the lists given, in the order they were given: the
 * first row for a symbol is the one whose levels are used, and every row carries
 * the sources that found it. A coin two rules agree on gains a reason line
 * saying so, which travels into the trade's rationale and its alert.
 */
export function mergeCandidates(lists: any[][]): any[] {
  const bySymbol = new Map<string, any>();
  const found = new Map<string, SourceName[]>();
  for (const rows of lists || []) {
    for (const row of rows || []) {
      const symbol = String((row && row.symbol) || "").toUpperCase();
      if (!symbol) continue;
      const source = sourceOfRow(row);
      const seen = found.get(symbol) || [];
      if (!seen.includes(source)) seen.push(source);
      found.set(symbol, seen);
      if (!bySymbol.has(symbol)) bySymbol.set(symbol, row);
    }
  }
  return [...bySymbol.entries()].map(([symbol, row]) => {
    const sources = found.get(symbol) || [sourceOfRow(row)];
    if (sources.length < 2) return { ...row, sources };
    const note = `Found by ${sources.map((s) => SOURCE_LABEL[s] || s).join(" + ")} — ${sources.length} rules agree`;
    return { ...row, sources, reasons: [...(row.reasons || []), note] };
  });
}