// The equity chart's own bookkeeping: which candles belong to which desk and
// book, which day a reset starts the chart at, and what today's candle holds
// afterwards. Every chart is one candle per day, stored under a per-desk,
// per-book owner key, so resetting one chart must never clear another.
//
// Pure and dependency-free, so a self-test can prove every case offline.

export type Desk = "paper" | "live";
export type Book = "USD" | "BTC";

/** The desk a request means: anything but "live" is the paper desk. */
export function deskOf(desk: any): Desk {
  return String(desk || "").toLowerCase() === "live" ? "live" : "paper";
}

/** The book a request means: anything but "BTC" is the dollar book. */
export function bookOf(book: any): Book {
  return String(book || "").toUpperCase() === "BTC" ? "BTC" : "USD";
}

/**
 * The owner key a desk's book keeps its candles under — the four keys the chart
 * reads and the cycle writes. A reset under any other key would clear nothing,
 * or worse, the other desk's chart.
 */
export function candleOwner(userId: any, desk: any, book: any): string {
  const id = String(userId || "");
  if (!id) return "";
  const live = deskOf(desk) === "live";
  if (bookOf(book) === "BTC") return `${id}|${live ? "livebtc" : "btc"}`;
  return live ? `${id}|live` : id;
}

/** Today's day key, in UTC: the one day a reset keeps. */
export function todayDay(now: any = new Date()): string {
  const date = now instanceof Date ? now : new Date(now);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

/** The day a candle is dated: the stored value's own date part. */
export function dayOf(candle: any): string {
  return String((candle && candle.day) || "").slice(0, 10);
}

/**
 * The days a reset from today removes: every day before today, never today's
 * own candle, so the chart keeps the one candle it starts fresh from.
 */
export function daysBefore(candles: any[], today: string): string[] {
  const day = String(today || "").slice(0, 10);
  const out: string[] = [];
  if (!day) return out;
  for (const candle of candles || []) {
    const key = dayOf(candle);
    if (!key || key >= day) continue;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Today's candle after a reset: flat at the figure the desk stands at now, so
 * the next cycle keeps it as the day's open instead of anchoring the day at the
 * starting balance, which would make the chart jump to that figure. Null when
 * the figure is unknown — no candle is better than one seeded with nothing.
 */
export function seedFrom(equity: any, book: any): number | null {
  const value = Number(equity);
  if (!Number.isFinite(value) || value <= 0) return null;
  const f = 10 ** (bookOf(book) === "BTC" ? 8 : 2);
  return Math.round(value * f) / f;
}
