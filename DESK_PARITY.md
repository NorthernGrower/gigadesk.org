# Desk parity — working note

Picked up mid-session. Read this before touching `runBot`'s entry selection.

## The rule the owner set

A book's **rules** decide which coins fire. The **account** decides whether a fire
becomes an order.

- Same rules on paper and live must pick the same coins.
- Position size will differ — paper sizes from a virtual bankroll, live from the
  spot balance. The owner accepts that.
- No balance means no fill. That is not a reason to pick different coins.
- The dollar book never sells BTC or any BTC-quoted market, and the BTC book never
  sells a dollar-quoted one. Each close names the pair the trade opened on. This is
  locked by tests — do not weaken it.

## What this session changed (uncommitted at the time of writing)

1. **Failure-alert bleed.** `failedRecently` was one list of live order failures
   shared by the live USD and live BTC books, so a refusal on a coin's Bitcoin
   market froze that coin's dollar market for the hour, and the other way round.
   Now split into `failedDollar` / `failedBtc` by the alert's own `quote_asset`,
   read with `quoteOf`. A row saved before the field existed reads as the dollar
   book. Every `order_failed` create now records `quote_asset`
   (`runBot` 3 sites in `closeOut` + 3 entry/venue sites, `tradeAction` 2,
   `deskGuard` 1) and `Alert.jsonc` has the optional field.
2. **Pending-proposal bleed.** `pendingLive` / `pendingPaper` filtered by mode
   only, so a pending BTC-market proposal blocked the same coin on the dollar
   book. Both now exclude `quoteOf(t.quote_asset) === "BTC"`; the Bitcoin books
   read BTC-quoted pendings in their own lists.
3. **Live BTC selection parity.** `btcTradableLive` used to collapse to `[]` when
   `liveBtcVenue` was false, and `btcV3DeskOn.live` switched the V3 read off with
   it. Both venue checks are gone from *selection*; they still gate the order
   block (`liveBtcVenue && btcMarketsOn(liveView) && liveReady && btcUsdNow > 0`).
4. **Proposal list bleed (UI).** The Bot page listed every proposed trade, so a
   Bitcoin-market proposal could be approved from the dollar book's page (which
   opened a BTC-book position). The list now filters by the book shown, exactly as
   the positions list beside it does. Server side, `tradeAction` still refuses a
   *dollar* BTC approval (`isDollarBtcTrade`) on top of this.

Deliberately left alone: the live BTC risk brake (`liveBtcRisk`). Paper has the
same gate (`btcRisk`), measured from its own money. Both books have it; only the
baseline differs, which is the point of a brake.

## The invariants that must never break

Checked against the uncommitted tree (read, plus the pure rule suite on the VPS);
re-check them after any change to a close or a selection path.

1. **No book sells the other's position.** Every sell names its own book:
   `runBot` close `book: posBook = bookOf(t)` and the 3R leg `book: legBook`;
   `tradeAction` close `book: closeBook = bookOf(openTrade)`, `close_all` filters
   `bookOf(t) === closeBook` and refuses a call with no book; `deskGuard` skips a
   USD-book BTC symbol (`quote === "USD" && symbol === "BTC"`) and sends
   `book: quote`. The last line of defence is `refusesDollarBtcSell` at the order
   path (`orders.ts`), a pure rule with a 12-case truth table in
   `quotes_selftest`: a dollar-book BTC sell is refused whatever shape it takes,
   while the Bitcoin book's own sale passes.
2. **A close sells only what its trade bought.** Every open path records
   `quantity` (what filled) on its trade, per desk and book; every sell sends
   `ownedQuantity(t)` — the trade's own quantity, floored at 0 — or half of it for
   the 3R leg. Nothing reads the exchange wallet's total: `sellAllowance` is gone,
   and a refused sale is reported, never resized.
3. **The USD desk never sells bitcoin.** Order-path refusal, `tradeAction` close
   refusal (409), `close_all` skipping BTC in the dollar book, the `deskGuard`
   skip, the USD page filtering BTC-quoted positions out, and the Sell BTC button
   rendering only inside the Bitcoin book.
4. **The books pick the same coins under the same rules.** No venue, key, balance,
   listing, V3 switch, failure alert or pending proposal of one book may change
   the other book's candidates. Its *order* may and must fail: a missing balance,
   an unverified key, a backoff, a market its venue cannot fill, or a size under
   the exchange minimum (drop it, do not resize).

## The third book: perps (Hyperliquid)

The perp book is a third book, on its own USDC margin. Three rules hold it apart
from the spot books, and the first two are guarded at the order path:

5. **A perp close is the perp book's alone, and no spot close reaches it.**
   Every order passes `placeMarketOrder` (`shared/orders.ts`), which refuses a
   perp-book order by name: a perp close is a reduce-only order on Hyperliquid
   signed by an approved agent wallet, not a spot sale, and without that refusal
   the close falls through to the spot path and goes to Binance as a spot pair.
   The pure rule is `refusesCrossBookClose` (`shared/perp.ts`, six assertions in
   `vps/perp_selftest.ts`). The book is read from `funded_from` (`USDC`), never
   from the symbol: a perp BTC position and a spot BTC holding are named the
   same, so only the row's own book may decide. A perp row keeps
   `quote_asset: "USD"`, so every P&L, R and fx path is unchanged while the
   venue settles in USDC.
6. **A perp connection never reaches the wallet sync.** Its balances are margin
   collateral in the venue's perp wallet, not a spot holding:
   `refreshBalances` skips `exchange: "hyperliquid"`, so a USDC balance can never
   be imported as a dollar position the desk never bought.
7. **Perps are shown on the perp book and nowhere else.** The book's own page —
   the `PERP` switch on the desk — holds every Hyperliquid figure: the venue's
   funding, open interest and premium (`PerpDesk` → `PerpBoard`, read from
   `functions/perpBoard`), the book's bankroll and its short engine's switch. A
   spot desk (paper or live, dollar or Bitcoin), a spot coin's page and the
   screener show no perp number at all, and a spot scan reads no perp venue: a
   fourth book's figures on a spot desk read as that desk's own.
8. **A top pick exits on the profit lock up and the per-trade loss cap down.**
   A pick is no V3 entry, so the measured V3 exit never books one
   (`measuredExitFields` returns null for a top pick), it carries no stop of the
   scan's, no target and no horizon (`pickPlanFor`), and `singleExit` with
   `pick: true` runs the owner's profit lock on the way up and the desk's
   `max_trade_loss_pct` on the way down. The cycle, the guard, the close-out
   and an open pick's old V3 booking (`v3_algo` lifted once) all read it.

The perp book's rules are its own (`PERP_RULE_KEYS` / `perpBookView` in
`shared/perp.ts`): they are never seeded from the dollar desk's values, so a spot
rule change cannot resize a perp position the study never covered.

## Checks

- `deno lint` on the changed functions.
- All 27 `vps/*_selftest.ts` must print a "passed" line. Sections 13 and 14 of
  `vps/btcmarkets_selftest.ts` cover this work; the `Bot.jsx` proposal filter
  has one assertion there too.
- `npx vite build` when any `src/` file changes.
- The pure rules are runnable on their own (`quotes_selftest`, `holdings_selftest`).
  The new source-text assertions and the frontend build can only run once the tree
  is committed — the VPS clone cannot see an uncommitted tree, and the owner asked
  to be asked before any commit.

## Verifying off-device

The VPS clone (`/root/gigadesk.org`) sits on a research branch. To check an
uncommitted tree, make a detached worktree at the same commit
(`git worktree add --detach /tmp/x <sha>`), reproduce the edits there, run the
checks, then `git worktree remove --force`. Pasting a `git diff` in is fragile —
context lines carry em dashes and curly quotes; apply edits with a small script
whose anchors are chosen to match exactly, and assert every anchor occurs once.

## Open questions for the owner

- Whether paper should size from the live balance so the two books' trade counts
  can be compared directly.
- Whether the live board should be scanned with the live account's own listing
  feed even when the key is not yet verified.
