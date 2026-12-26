# Working notes

A running log for people and AI agents on this project. Read it at the start of a session. Add to it when something is decided, measured or left open. Newest entries go at the top of each section.

Keep entries short: the date, what was decided or found, the evidence, and what is still open. Link to the file or study that holds the detail. Do not paste long output here.

## Current direction

- The screener ranks every coin by setup quality. It does not gate. Higher score means a better setup. No coin is removed by the screener.
- The V3 algorithm and the other desk rules decide whether to enter from that ranked list.
- Nothing goes to the live site until it has been backtested. Study first, then the live change.

## Open questions

Owner's standing instruction: **do not assume — ask, and keep a comments area for
questions.** The app's own place for this is the "Notes and questions" box on each
rules panel (saved as `desk_notes` on BotConfig, one box for the desk, read by both
books). Anything that changes behaviour and is not settled goes here as well.

- Does the setup score rank forward returns? First study (`vps/score_study.ts`, 1h, 12 bars, no stops or targets) says no: correlation about zero, and every bucket loses net of cost. No control (all-candidate mean) yet, so the market's own drift is not separated out.
- Which extra inputs should the score use (chart patterns, volume profile, funding, higher-timeframe trend, the market's trend)? Owner to supply ideas.
- Should the study measure the score against the desk's real stops and targets rather than a fixed 12-bar hold?
- **Bitcoin book direction.** Answered 2026-12-08: the paper Bitcoin book takes
  shorts when its own `allow_shorts` rule is on. Still open for the **live** book:
  a live short is a Kraken margin order on a market it has not been measured on,
  so it stays long only until the owner says otherwise. Should it short too?
- **Bitcoin position sizing.** The live book divides its spendable Bitcoin across
  its free slots, so with 7 free slots a $46 holding sizes ~$6.5 a pick and drops
  under the $10 floor. Owner to decide: fewer slots, a larger share, or size each
  pick against the whole book instead of per slot.
- **The perp book's numbers are the owner's to set.** `PERP_RULE_DEFAULTS` starts
  at 1% risk a stop-out (the desk's spot figure is 4%), 3x leverage under a
  hard 10x ceiling, four slots, a 2xATR stop and a funding filter that refuses
  to open long above 25% a year. Should the perp book trade above 3x? Should it
  hold a position the funding runs against, or close it as the rate turns?
- **Does the perp book take the desk's own entries, or its own?** The study
  measured the V3 read on perp bars, which is the first question; the second —
  whether funding and open interest add a setup the spot desk cannot see — is not
  measured yet.



## Decisions

- **The gates nobody asked for are off (2026-12-25).** An audit of the entry path
  listed ten rules that were never a switch on the rules panel: the V3 BTC-200-day
  regime gate, the $5m/$1m liquidity floor and the 90-bar history requirement, the
  0.68% minimum stop, the 60-minute hold on a symbol whose order failed, the
  30-minute churn floor after a time exit, the $10 quote/entry floor, the hidden
  40% correlation cap, one position per coin, the exchange-listed / top-60-volume /
  capped-coins-only universe, and pending proposals freezing their symbol. All ten
  are gone: `V3.min_adv_usd` and every profile's are 0 (no floor = no liquidity
  gate), `regime_required` is false on every profile, `V3.min_bars` is 30,
  `v3Plan` has no round-trip stop floor, `runBot` has no failed-order hold, no
  churn floor and no `heldBase` guard, `entryMinimum`/`liveEntrySize` floors default
  to 0, `correlation_cap_pct` defaults to 0 (still honoured when a book sets it),
  `pickTopPicks` dedupes by symbol only, `scanBoard` scans every coin in scope
  (`count` unlimited, no market-cap or listing filter), and a proposal no longer
  blocks its symbol. The exits with a switch — the stop, max loss per trade, the
  profit lock, the failed-breakout exit, V3's 30-bar horizon — are untouched.
- **The live Bitcoin desk shows its own blocked reason, not the dollar desk's
  (2026-12-25).** `LiveDesk` printed `live.entry_blocked` for both books, and that
  string is the dollar book's gate — computed from USD/USDT cash (`spendableQuote`).
  A Kraken account holding only Bitcoin (0.00121933 BTC, ≈ $60) read "No spendable
  quote currency on the account" on its Bitcoin desk even though the Bitcoin book's
  own gate (`btc_markets.blocked_reason`, sized from `pickBtcBalance`) was clear.
  `LiveDesk` now reads `btc.blocked_reason` when `book === 'BTC'` and
  `live.entry_blocked` only on the dollar book; `vps/btcmarkets_selftest.ts` pins
  the per-book choice. No balance, sizing or entry rule moved.
- **One combined short engine, behind one switch, off by default (2026-12-11).**
  `shared/perp.ts` now holds the whole strategy as `perpShortEngine()`: the
  regime gate first (`perpShortGate` — the coin has just broken under its daily
  SMA200 and BTC is under its own), then a setup (`perpShortFires` volume-confirmed
  breakdown, or `perpRejectionAt50`, or `perpDeathCross`), then a plan (2xATR stop,
  liquidation buffer, sized from the book's risk), with a 30-bar horizon. Parts
  that lost alone are left out: the mirrored breakdown, selling a bounce, the
  overbought stumble, the lower Bollinger break, and the plain "under SMA200" gate.
  The switch is the rule key `perp_short_engine`, default **false**, in
  `PERP_RULE_KEYS` / `PERP_RULE_DEFAULTS`. **Not built:** the rules-panel toggle
  (there is no perp rules panel in the UI to render it), the perp cycle that would
  read it, and any order path — `placeMarketOrder` still refuses perp orders by
  name, so switching it on changes no order today. `vps/perp_selftest.ts` is 135
  assertions, all passing, including the engine's composition (each part refusing
  refuses the whole).
- **The short engine is a volume-confirmed breakdown, cut fast (2026-12-11).**
  The long rule mirrored loses on Hyperliquid's tape (−1.28% a trade against a
  −1.80% always-short control), and so do selling a bounce in a downtrend
  (−0.68%) and selling an overbought RSI (−3.35%). What earns is a close under
  the 20-bar low with the 50-EMA under the 200 **and volume over 1.5× its 20-bar
  average**, and only when it is cut fast: at a 10-bar horizon and a 2xATR stop
  it returned +0.52% a trade over the whole tape and **+3.98% on the held-out
  half** (33 trades), while the same setup held 30 bars lost money. Eleven
  cells were positive in both halves; the best is vol 1.5×, 2xATR, 10 bars.
  `shared/perp.ts` now carries it: `PERP_SHORT_VOLUME_MULTIPLE`,
  `PERP_SHORT_STOP_ATR`, `PERP_SHORT_HORIZON_BARS`, the pure `perpShortFires()`
  and `perpShortPlan()`, with 10 assertions in `vps/perp_selftest.ts` (116 pass).
  Detail in `vps/PERP_SHORT_RESULTS.md`. **Open:** 42–72 trades is a thin
  sample and +0.52% a trade is small — this is a rule worth building, not a rule
  proved; it needs a testnet round trip before it can trade at all.
- **The exit figure is the owner's own, and it is checked end to end
  (2026-12-11).** A live position's per-trade loss cap is read from that desk
  and book's own rules and the exit closes at the figure set there: a 5% saved on
  the **Live** rules page reads 5 in the cycle (`liveRulesView`), in the guard
  (`liveRule`) and in the panel (`bookRuleSet`), and a value typed on the Paper
  page stays out of live (20), by design. `vps/userexit_selftest.ts` pins the
  rule at 2.5, 3, 5, 7.5 and 12% for a long and a short, on a coin at 0.0259
  and one at 40,000, and pins the stop ahead of the cap.
- **A top pick exits on the profit lock up and the per-trade loss cap down
  (2026-12-11).** A pick is no V3 entry: the measured V3 exit (a 2xATR stop,
  no target, a 30-bar horizon) was measured on V3's own entries and must never
  book a pick — `measuredExitFields` now returns null for one — and a pick
  carries no stop of the scan's, no target and no horizon either. `singleExit`
  takes `pick: true`: the stop is ignored, the horizon is not read, the R cut
  has no unit, and the profit lock runs whether or not the desk-wide switch
  carries every other trade — the per-trade loss cap (`max_loss_pct`) is the
  floor and the lock the exit on the way up. The cycle, the guard and the
  sentiment pass all read it (a flip or a decayed thesis never closes a pick),
  a pick opens with `stop_price: 0` and no target (`pickPlanFor`), and an open
  pick the old V3 exit booked has that booking lifted once (`v3_algo: false`,
  `v3_stop: 0`, the scan's stop and target: 0) so its exit is the same rule.
  `risk_selftest.ts` pins the pick's exit and the source wiring.
- **A missing config no longer crashes the Desk page (2026-12-15).** The Desk
  page reads the paper Bitcoin book's rules on every render (`btcTargetPct`), and
  `bookRuleSet(undefined, 'paper', 'BTC')` threw `config[key]` on an undefined
  config — the ErrorBoundary showed "undefined is not an object (evaluating
  'e[n]')" whenever no config had loaded (a failed cycle, a cached row without
  one). `bookRuleSet` now reads its defaults from a missing config
  (`base = config || {}`), so the page renders and shows the cycle's own error.
- **The guard holds a V3 position on its own bars, and says when it cannot close
  (2026-12-11).** It ran `singleExit` on every book's scan timeframe (an hour)
  with the shared 15-bar horizon, so a V3 trade was cut after 15 hours while the
  cycle held it 15 daily bars — the one place the two runners disagreed. It now
  uses 1d bars and the row's own `v3_horizon_bars`. And when it cannot send a
  close at all (no account, a key in lockout) it prices the positions anyway and
  stamps `close_blocked` on a breaching one, which the position card already
  prints — so a stop that could not be sent is never a mystery; the next pass
  that checks clears it. The live positions panel now prints the cap in force.
- **The perp book (Hyperliquid): the data path is built, the order path is not.
  2026-12-11.** Hyperliquid is a third book — `PERP`, on its own USDC margin —
  and it is read keylessly: a perp account is its 0x address (weight 2, no
  signature), the whole universe is one `metaAndAssetCtxs` call (weight 20,
  cached a minute). **It is shown on the perp book and nowhere else** (owner's
  call, 2026-12-11): the whole venue board is on the perp desk
  (`src/components/desk/PerpDesk.jsx` → `src/components/dashboard/PerpBoard.jsx`
  via `functions/perpBoard`), which is the page the `PERP` switch opens. A spot
  desk, a spot coin's page and the screener show no perp figure, and a spot scan
  reads no perp venue: the coin page's panel, the screener's funding and
  open-interest columns and the `coinDetail` / `scanMarket` reads that fed them
  are gone. Reason: the board rendered inside the paper desk, so a fourth book's
  numbers read as that desk's own.
  The book's rules are in `base44/shared/perp.ts` — sizing from the risk and the
  stop's distance, where a position would be liquidated and the buffer a stop
  must clear, and `refusesCrossBookClose` for the three-book close — with
  `vps/perp_selftest.ts` proving them (101 assertions, all pass).
  `vps/perp_study.ts` reads the desk's own rule on the venue's tape: over 10
  coins the long rule beat entering every bar (+15.57% against +3.36% a trade on
  32 trades) and the short rule its control (+0.71% against −1.01%); detail in
  `vps/PERP_RESULTS.md`. **Not built:** the cycle opens no perp position and no
  order is signed. `placeMarketOrder` refuses a perp close by name, because the
  spot path below it would otherwise send that close to Binance as a spot pair. A
  Hyperliquid order needs an approved API (agent) wallet's EIP-712 signature
  (secp256k1 over a keccak/msgpack action hash), which this app has no primitive
  for; the study, a testnet round trip and a signature test vector all come first.
- **A perp connection is an address plus an agent wallet's key (2026-12-11).**
  `exchange: "hyperliquid"` stores the account's own 0x address in `api_key` and
  the API (agent) wallet's private key in `api_secret` — encrypted, and
  `needsSecret: true` in `EXCHANGES`, so the form asks for both. The key is what
  an order will be signed with; reading the account needs only the address, and
  the account's own address is never the agent wallet's. Three consequences, all
  guarded: the wallet sync
  skips a perp connection (its USDC is margin collateral in the venue's perp
  wallet, and importing it would open a dollar position the desk never bought);
  the Kraken edge probe runs only on a Kraken connection (it was printed beside
  every venue's refusal); and the stored address is the account's own, never the
  agent wallet's — an agent's address reads as an empty account at the venue.
- One rules page per desk and per book, with no bleed: the paper rules panel no
  longer shows the account's exchange holding (the live Bitcoin book's funding is
  the only thing that spends it), and "Reset paper stats" resets **that book
  only** — its trades, its equity candle (`candleOwner(user, 'paper', book)`),
  the lessons filed under its key (a BTC-book result is stored as
  `side/tier/BTC`) and its own cash. Before, a reset on the Bitcoin page deleted
  every paper trade and left the Bitcoin equity candle behind.
- The desk shows "no market scan on the last pass" instead of "0 coins scanned"
  when the pass was a light refresh (`scanned: null`), and the Bot page prints
  the book's own `paper_blocked_reason` / `blocked_reason`, so an idle Bitcoin
  book says why in the book it is on.

- The top-pick mode and its count are the **desk's** rules, read the same on
  every book: `btcBookView` no longer hides a copy inside the Bitcoin book, the
  panel shows the desk's switch on the Bitcoin book's page too, and a save or a
  reset from either book writes it once at the desk level. Reason: the copy stood
  the paper Bitcoin book down while the panel said its picks were on, and with the
  picks off a Bitcoin book's only entry path is V3's, whose regime gate stands
  every setup down while Bitcoin trades under its 200-day average (measured
  2026-12-08: BTC 47,465 against a 200-day SMA of 70,323, −32.5%).
- The paper Bitcoin book's sizing no longer uses the dollar book's **ten-dollar
  order floor**: a Bitcoin position is a slice of bitcoin, sized by the panel's
  risk share and the book's own bankroll. What can still leave nothing is the
  book's own brake (risk at zero) or a bankroll with nothing left to stake, and
  the note now names that rather than a floor the rules panel does not have.
- The profit lock and the V2 engine stay per book, as before.

- The paper Bitcoin book takes **shorts** as well as longs, when its own
  `allow_shorts` rule is on: it is simulated money on its own bankroll. The live
  Bitcoin book stays long only — a live short is a Kraken margin order on a market
  it has not been measured on. Owner's call, 2026-12-08.
- A book's open-position count is its own panel's `max_open_positions`: no fixed
  number in code may cap it (the BTC books held a fixed five per pass).

- Study files live in `vps/`, not `base44/`, so nothing deploys from them.
- A rule passes a forward test only if out-of-sample beats the baseline, validation is positive and out-of-sample has 30+ trades (pre-declared in `vps/score_study.ts`).
- The VPS runs studies from `/tmp/st` at a named commit. Verify the commit before reading results.

## Findings

- **The risk brake is gone: the rules panel is the only thing that decides
  (2026-12-08, owner's call).** Every book — live and paper, dollar and Bitcoin
  — read `riskState`, whose 5%/10% drawdown, 3% day's loss, 3/6 losing streak
  and 60% deployed thresholds are not on the rules panel. On the live desk they
  blocked entries outright, so the desk traded differently from anything that was
  backtested, and nothing on screen said why. The four states are still read and
  reported on the desk, with `block_entries: false` and `size_multiplier: 1`; a
  risk read that breaks says so and changes nothing. `paperRiskState` is removed.
  Entries and size now come only from the panel: risk per trade, slots, cooldowns,
  the score bar, top picks and the engines.

- **The profit lock was following the trade, invisibly (checked 2026-12-08).** A
  V3 long 40 hours old and up 5.91%, with the lock on (arm 3%, keep 80%), stays
  open: the lock is armed, so the 15-bar horizon no longer cuts it, and it exits
  at the level the lock keeps — entry plus 80% of the run. What the desk showed
  was only the opening stop, unchanged, so a followed run looked untouched. The
  cycle now writes that level on the row (`lock_price`) every pass it is armed,
  and the position card prints `· lock <level>` beside its stop. A lock-exit that
  the exchange refuses still says so on the card under the stop.

- **The account dropdown emptied itself (found 2026-12-08).** The live rules
  page listed only connections with `status: connected` and `allow_trading: true`,
  so the moment a key's trading switch read off its account vanished from the
  list — the page showed an empty "Exchange account" and the desk looked like it
  had no key at all. The list now holds every connection, marks the ones with
  trading off, and the page turns that switch on where the account is picked (a
  write on the connection, so the key is not asked for again).

- **Re-pasting a key silently switched live trading off (found 2026-12-08).**
  The connection form starts with "Allow live trading" off, and
  `saveExchangeConnection` wrote that switch from the form, so re-saving the
  same Kraken key — to fix a read, or after the token changed — turned a
  connection that had always traded into "Kraken has trading disabled". Every
  real close was then refused, and a breached stop stayed open. A re-save now
  keeps the switch a connection already had on; turning it off is the card's own
  switch, and turning it on is the card's Enable trading, both without the key.

- **A live stop fired, and the exchange refused the close (found 2026-12-08).**
  The stop is not the broken part: the cycle checks it, and for a real position
  it then sends a real sell. When that cannot go out — the account is not
  trading-enabled, the key is locked after failed attempts, or the venue refuses
  the order — the position stays open (the exchange still holds the coin) and the
  only notice was an alert in the bell, once per thirty minutes. Reproduced
  off-device: a real V3 XDC long entered at 0.02590 with its stop at 0.02519 kept
  its stop, and the run wrote `close_blocked: "Kraken has trading disabled"` on
  it. The position card now prints that line under the stop: "Stop could not be
  sent: …". A close that goes through clears it.

- **The stop-loss works, checked off-device (2026-12-08).** Two open paper
  positions whose stop the market had crossed, one in each book, and two that had
  not: the run closes exactly those two, at the stop's own price — a dollar long
  NEAR entered at 3.2 with its stop at 3.05 closed at 3.05 for −$140.63 (−4.69%)
  while the market was at 2.73, and a Bitcoin-book short DOT at 0.0000108 for
  −$782.40 (−7.98%) — each with its alert and its lesson. The ETH long and the
  SOL long stayed open, marked. Both books' cash went back to the book that paid
  for them.

- **The page spent its read allowance in one burst (found 2026-12-08).**
  The app allows 30 entity requests a minute for one caller, and the header
  bell, the desk feed, the Bot page's proposals, the watchlist page, the screener
  and the rules panel each read their list on their own: a load answered "Rate
  limit exceeded: entity_scan allows 30 requests per 60s". `src/lib/reads.js`
  now serves one request per list — a caller arriving while one is in flight
  waits on it, a re-read inside the window gets the copy already fetched, and a
  write marks its list stale. Wired: alerts (bell + feed), proposed trades
  (Bot page), the watchlist (watchlist page + screener) and the tradable
  connections (ticket + live rules). `EquityPanel` already cached its history.

- **The paper books' risk brake stopped them for good (found 2026-12-08).**
  `riskState` stops a book at a 10% drawdown, a 3% day's loss, six losses in a
  row or 60% deployed — thresholds the rules panel does not show — and the paper
  books read the same state as the live ones. A paper desk stopped by one sat
  with its top picks switched on and seven of them over its bar and opened
  nothing, every cycle, until it was reset. Reproduced off-device with the real
  cycle: six closed paper Bitcoin losses, 23 coins scanned, seven picks over the
  bar, "The paper Bitcoin book's own risk brake is on", no entries.
  The paper books now read `paperRiskState`: the same thresholds, but the brake
  only halves the size — it never stops the book. With that state the same run
  opens GRT, XRP, DOT, XLM longs at $9,755 (half size) and COMP short. The
  live books keep the full brake, because the money there is real, and a risk
  read that breaks leaves the paper books at half size with the reason on the
  desk instead of stopping them.

- **Every full cycle threw at its entries stage (found and proven 2026-12-08).**
  The paper Bitcoin book's report read `already`, which was declared inside its
  own `try` — so after the entries the name was not defined, and the cycle
  threw `already is not defined` every pass. The dollar paper entries were
  created and then the whole cycle died: no response, no scan line, no Bitcoin
  entry, and the page only ever showed the light refresh. It now reads
  `paperBtcHeld`, the same set, declared outside the `try`.
- Run off-device with the real cycle (an in-memory data layer seeded with the
  desk's own rules: top picks on, 5, bar 60, shorts on, 2 BTC, 8 slots, auto):
  before the fix, `stage entries`, `already is not defined`, no response; after
  it, `scanned 23`, `venue kraken`, `paper_blocked_reason null`, and the paper
  Bitcoin book opens DOGE, LTC, GRT, ANKR and ETH as shorts at $9,997.70 each.
  The dollar paper book opens its five the same pass.

- **A full cycle could lose its own claim (found 2026-12-08).** The cycle writes
  `last_cycle_started_at` and then verified it by reading the newest row of a
  list sorted by `updated_date` — not the row it had just written — so a row that
  had not yet moved to the top of that order answered with an older timestamp,
  the claim never matched, and the full cycle skipped its scan and opened
  nothing. It now reads the row back by id, and a full pass that still skips the
  scan says which reason it was (another cycle scanning, the claim lost, or exits
  only) instead of reading like a light refresh. The desk also keeps the last
  full pass's scan line: a light refresh reads no board, so its empty figures
  used to blank "N coins scanned" and the reason every 90 seconds.

- **Bybit was never read (found 2026-12-08).** Bybit's v5 answers in `result`
  at the top level, never under `data`, and `base44/shared/market.ts` read every
  Bybit row as `((res && res.data) || {}).result?.list`. On that venue the board
  came back with zero rows, no candles arrived and no price was found, so an
  account connected there scanned nothing at all — its Bitcoin book included,
  which showed a bankroll and a rate and said only "0 coins scanned". Measured on
  the VPS before the fix: `scanBoard({quote:'BTC', feed:{exchange:'bybit'}})`
  gave 0 rows from a universe of 0; after it, 7 rows from 7 pairs. Four reads
  were wrong (the spot ticker, the BTC ticker, the klines and the USDT price
  fallback), all now through `bybitList(res)`, which reads `result` and still
  accepts a body wrapped in `data`.

- Why the Bitcoin books opened nothing with the bar at 60 (2026-12-08, live board
  read on the VPS): `scanBoard` with `quote:'BTC'` on Kraken gives 24 pairs, 7
  longs and 17 shorts, best long 66 and best short 72; `pickTopPicks` at bar 60
  with shorts allowed returns `FIL short 68, ETC short 66, ETH short 63`, longs
  only `MANA long 62`. So the board is not the problem. The paper Bitcoin book's
  candidates could only come from its **own** top-pick switch (a copy the code
  kept inside the book) or from V3's gated path, and V3's regime gate refuses
  every BTC-market setup while Bitcoin is under its 200-day average. Found by
  reading `btcBookView`, `btcQualifies` and `btcTopPaperOnly`, not by assuming.

- 2026-era score study (commit 02c91c3, 5 pairs, 13,300 sampled rows, 68 bps round trip):
  - Score buckets all negative net of cost. Score 80+ mean -0.69% (12 bars).
  - Spearman score vs 12-bar return: -0.02 train, -0.02 validation, -0.04 out of sample.
  - Borrowed rules (stretch cap, agreement count) did not beat baseline. Rejected.
  - Detail: `/scratchpad/score_study_results.md`.

## Known limits

- `deno check` on the live `base44/shared` files reports about 220 type errors (implicit any, missing properties on `analyzeCoin` results). They are pre-existing and in live code, not introduced by study files. Study files are not yet checked on their own.
- The `/root/gigadesk.org` clone on the VPS may be on a different commit from `/tmp/st`. Use `/tmp/st` for studies.
- The VPS shell can time out on long commands. Start long runs with `nohup ... &` and read the output in a separate short call.


## Entry engines, as read (2026-era)

- The bot cycle (`base44/functions/runBot/entry.ts`) opens positions from:
  V3 (always on, `v3On = () => true`), top picks (`pickTopPicks`, with the book's `score_bar` as `minScore`), the harmonic tool (`harmonic_algo`, off by default), and — new — the V2 structural engine (`v2_engine`, off by default).
- `gateReason` in `entryRules.ts` is NOT called by the live cycle. It is used only by VPS studies and self-tests. Earlier notes that said every live coin passes `gateReason` were wrong.
- `engine_v2` (BotConfig, bookRules, deskRules) only sets `deskEngine(...).engineV2` in the cycle, which feeds `targetR`. The V2 structural checks themselves live in `gateReason`, which the cycle does not call. `engine_v2` is therefore inert for entries; left in place, untouched.
- The V2 checks that lift scan quality (Fibonacci, Elliott, zones) are in `strategy.ts` under `confluence_v2`, which the scan always reads. Untouched.

## The V2 entry engine (built)

- `base44/shared/v2algo.ts`: the six old structural checks as a pure module — `v2Reason`, `v2LevelsOk`, `v2Candidates`, `v2Stretch`. Thresholds in `V2` (ADX 15, 3 confluences, 5% stretch).
- The cycle calls it through `v2For(rows, desk, exclude, btc)`, which stands down when `v2_engine` is off or when the top-pick mode is on (the picks are then the desk's only buys, as with every other source).
- Candidates keep the scan's own entry, stop and target, so the desk's existing exits manage them. No new stop, no new target, no exit change.
- The desk's `score_bar` still gates them (`minScore`), and the desk's blocked symbols, open positions, slots, cooldowns, brakes, sizing and approve mode all still apply.
- Wired on all four books: dollar paper/live and Bitcoin paper/live (Bitcoin book longs only).
- `entry_source` is now `v2` for these trades, and `sources.ts` names the source so agreement lines count it.
- Switch: `v2_engine`, default **false**, in `bookRules.ts`, `deskRules.ts`, `BotConfig.jsonc`, `src/lib/bookRules.js`, and a toggle in `ruleFields.jsx`. Off means the desk behaves exactly as before.

## Verification, V2 engine (branch `v2-entry-engine`, merged to main)

- `vps/v2algo_selftest.ts`: 32 assertions, all pass.
- Full suite: 28/28 selftests pass on `main` at `bdb7130`.
- `deno check` on `entry.ts`: 999 errors, identical to `main`'s baseline. Zero in `v2algo.ts`. The one code-count change is `liveRulesView`'s index type gaining a key, which is the new rule.
- The VPS clone had drifted once (my patch applied to a copy, not the commit); reset to `FETCH_HEAD` and re-ran everything before merging. Lesson: reset the test clone to the pushed SHA, then test.



## The wall between the books (merged to `main` at `aff7abf`)

The dollar desk must never spend the Bitcoin book's positions, or bitcoin itself. Where that is enforced:

- `placeMarketOrder` (`orders.ts`) is the choke point every order passes: `canUseMarket` refuses a book trading a market that settles in another currency, and refuses bitcoin itself as a market (it is funding); `refusesDollarBtcSell` (`quotes.ts`) refuses a dollar-book sale of bitcoin or of a BTC-quoted position.
- Sizing: the live dollar desk funds from `pickFundingQuote`, which only reads USD/USDT/USDC, and spends `quoteLeft`/`liveBudget`/`live_cap_usd`. The paper bankroll is `cash + paperDeployedNow`, and both deployed figures filter `quoteOf(...) === "USD"`. The paper cash anchor subtracts the Bitcoin book's aggregates.
- Every close names the book that owns the position: `book: posBook` (cycle), `book: quote` (desk guard), `book: closeBook` (manual action). A close that names none defaults to the dollar book, so a BTC-book sale is refused rather than taken.
- `syncPositions` only reports discrepancies and skips bitcoin itself; it never imports a holding as a trade.

Fixed on 8 December: the live day goal fell back to the account total (`exchangeBalance`, and `balance_usd`, both of which price every holding including bitcoin), so an account funded in bitcoin alone gave the dollar desk a goal. It now falls back to `liveCashUsd`; no dollars is no goal.

- `vps/desk_separation_selftest.ts` (38 assertions) holds the property: funding never returns bitcoin, the market and sale rules refuse bitcoin and the other book's markets, closes name their book, the spend figures and bankroll are dollar-only, and the goal base never reads the account total.

Fixed on 8 December (commit `199ceaf`): the live Bitcoin-book **entry** order and its pyramiding **add** passed no `book`, so `placeMarketOrder` read them as the dollar book's — and a dollar book naming a BTC market is refused. Every live Bitcoin-book entry therefore failed with "SOL settles in BTC, so it is the dollar book's market", and its adds failed with it. Both now name `book: "BTC"`; the live dollar entry names `book: "USD"` rather than leaning on the default. The desk-separation test now asserts that every `placeMarketOrder` call site names a book (11 across the four files).

Still open: the response block after the stats section and the Bitcoin exit code were not reviewed.



## Live Bitcoin book: parity and pending picks (merged to `main` at `aff7abf`)

- Commit `b7fd6da`, two changes in `runBot/entry.ts`:
  1. The live Bitcoin board is rescanned on the book's scan settings alone. The venue and the verified-key checks were removed from that condition, so they no longer change which coins the book reads. Parity with `DESK_PARITY.md` invariant 4.
  2. Pending Bitcoin picks (approve mode) hold a slot and reduce the spendable Bitcoin, as dollar picks already do. Before, each cycle could propose a fresh set from the full balance.
- Verified on the VPS at `b7fd6da`: all 28 self-test suites exit 0; `deno check` on the cycle gives 999 errors, identical to `main` in the same environment, none on the changed lines; a targeted arithmetic check of the pending sum passes.
- `deno check` on a fresh clone needs `--node-modules-dir=auto` to fetch `@base44/sdk`. Without it the check fails before reading any code. This is a test-environment flag, not a repo change.
- Still open: the response block after line 4300 and the Bitcoin exit code were not reviewed.



## The per-trade loss cap on the paper desk, with the app closed

Two paper top picks, both shorts, closed on the per-trade loss cap at −9.10% and
−10.02% against a 5% cap. The cap is a check on the next pass and the close is
at market, never an order resting at the level, so a pass that misses the move
books the whole of it. The paper desk was checked only by the app's own cycle,
which runs while the app is open (`BotRunner.jsx`: light every 90 s, full every
5 min); the scheduled Desk Guard covered `mode: "real"` positions only. With the
app closed a paper position was checked by nothing, so it ran past its cap and
was cut on the first cycle after the app opened, at the price then.

`deskGuard` now runs the same rule on every open paper position as well, on the
same five-minute schedule: each paper book's own cap, lock and horizon (`config`
for the dollar book, `btc_rules` for the Bitcoin book), the close booked on the
desk — alert `mode: "paper"`, lesson and excursion — with no order and no key.
The live pass is unchanged. `vps/risk_selftest.ts` pins the paper pass (the
paper rule view, the per-book cap, the paper mode); the guard suites pass and
`deno lint` reports only the four problems `main` already has.

## Significance, on the full 2018–2026 tape

The first significance run was judged on whatever tape the cache held, and two of
the three were short — 1h held 1.9 years and daily 3 years. The study now backfills
a short cache rather than trusting it, so all three boards run on 2018-12-01 →
2026-12-17 (2,939 daily bars, 17,629 4h, 70,477 1h). That **reverses the daily
headline**: the composed daily engine pays +1.10% a trade net of 68 bps (p 0.001,
q 0.003) and ten daily candidates clear the return ruler, against "nothing" on the
three-year tape. 4h and 1h are unchanged — significant on hit rate, unable to pay at
any horizon from 3 to 100 bars.

Two follow-up passes, because a net figure alone can lie:

- `vps/significance_attribution.ts` splits every trade exactly,
  `mean(v·r) = alpha + tilt·drift`. The daily engine's positions are net long
  (+0.202 tilt), so part of its net is drift — but at a 10- and 20-bar hold the alpha
  is larger than the drift, and on the untouched quarter the drift is ~0.00% while
  the alpha is +2.42% and +3.60%. Daily is a real read. 4h and 1h have neither drift
  nor alpha, which is why no hold length rescues them.
- `vps/significance_holdout.ts` prices every candidate on the fitted part and the
  last quarter side by side. 46 of 69 daily candidates pay on the fitted part and
  **29 of those 46 still pay out of sample** — the board generalises better than its
  search width deserves, but two thirds of a mixed pool paying says the tape is
  easy. Almost every survivor loses most of its margin; the composed engine is the
  one row with no decay (+2.477% fitted, +2.447% out of sample at 10 bars).
  `three_white_soldiers`, the one candidate that cleared both rulers on the short
  tape, does not clear the return ruler on the full tape (q 0.177) and decays 7
  points out of sample: it is a fitted pattern and must not be promoted.

Nothing is wired in. The daily 10–30 bar band is the one lead worth following, and
the next step is a rolling walk-forward, not a rule.

