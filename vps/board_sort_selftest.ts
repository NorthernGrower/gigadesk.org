// vps/board_sort_selftest.ts — the board's order, and the read's rank beside it.
//
// orderBoard is the one place the board is ordered. Default "score" must be
// exactly the order the app had before (highest score first); "read" sorts by
// the measured read's own conviction with silent reads last. In both modes every
// row carries read_rank so the two orders can be compared on the same board.
//
//   deno run --allow-read vps/board_sort_selftest.ts
import { orderBoard } from "../base44/shared/scan.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

const row = (symbol: string, score: number, read: number | null) => ({
  symbol,
  score,
  side: read != null && read < 0 ? "short" : "long",
  measured_read: read == null ? null : { timeframe: "4h", direction: read > 0 ? "up" : read < 0 ? "down" : "neutral", score: read },
});

const rows = [
  row("A", 71, 40),
  row("B", 88, 10),
  row("C", 64, -70),
  row("D", 79, null),
  row("E", 55, -25),
  row("F", 66, 0),
];

// default: exactly the old order — score descending
const byScore = orderBoard(rows.map((r) => ({ ...r })), "score").map((r: any) => r.symbol);
assert(byScore.join(",") === "B,D,A,F,C,E", "the default order is score descending, as before");
assert(orderBoard(rows.map((r) => ({ ...r }))).map((r: any) => r.symbol).join(",") === byScore.join(","), "no argument means the same order");

// read order: |read| descending, silent reads (null and 0) last, by score
const byRead = orderBoard(rows.map((r) => ({ ...r })), "read").map((r: any) => r.symbol);
assert(byRead.join(",") === "C,A,E,B,D,F", "the read order is |read| descending with silent reads last");

// read_rank is the same in both modes: it is a property of the row, not the sort
const a = orderBoard(rows.map((r) => ({ ...r })), "score");
const b = orderBoard(rows.map((r) => ({ ...r })), "read");
const rankA = Object.fromEntries(a.map((r: any) => [r.symbol, r.read_rank])) as Record<string, number>;
const rankB = Object.fromEntries(b.map((r: any) => [r.symbol, r.read_rank])) as Record<string, number>;
const same = Object.keys(rankA).sort().every((k) => rankA[k] === rankB[k]);
assert(same, "read_rank is identical in both orders");
assert(rankA.C === 1 && rankA.A === 2 && rankA.E === 3 && rankA.B === 4, "read_rank 1 is the strongest read");
assert(rankA.D === null && rankA.F === null, "a silent read has no rank");

// an unknown value never reorders anything
assert(orderBoard(rows.map((r) => ({ ...r })), "nonsense").map((r: any) => r.symbol).join(",") === byScore.join(","), "an unknown sort falls back to score");

// read_long: the long side first by its read (strongest first), then the rest by score
const byReadLong = orderBoard(rows.map((r) => ({ ...r })), "read_long").map((r: any) => r.symbol);
// longs: A(40), B(10), F(0 read → long by default); shorts C(−70), E(−25); silent read D
// longs order by read desc: A(40), B(10), F(0); then the rest by score: D(79), C(64), E(55)
assert(byReadLong.join(",") === "A,B,F,D,C,E", "read_long puts the long side first by read, then the rest by score");

console.log("board-sort selftest passed");
