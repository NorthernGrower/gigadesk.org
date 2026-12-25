import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { fetchMarkets, fetchBtcMarkets, fetchCandles, fetchLivePrices, chunk, asArray, round } from "../../shared/market.ts";
import { analyzeCoin } from "../../shared/strategy.ts";
import { scanBoard, resolveDeskVenue, resolveBtcVenue, resolveBtcSymbols } from "../../shared/scan.ts";
import { QUOTE_ASSET, placeMarketOrder, resolveLiveConnection } from "../../shared/orders.ts";
import { readAccount, fetchListedSymbols, fetchMarketConstraints, accountValueUsd, pickFundingQuote, pickBtcBalance, btcUsdRate, keepBalances, isBackedOff, backoffUntil, balanceJustRead, krakenReachable, pauseReason, everVerified, edgeRefused, SHORT_VENUES } from "../../shared/exchanges.ts";
import { entryContext, excursionOf, loadLessons, outcomeFields, recordLesson, riskPctAt, rulesSnapshot } from "../../shared/learn.ts";
import { entryMinimum, liveEntrySize } from "../../shared/entryRules.ts";
import { loadSmartBias } from "../../shared/smartmoney.ts";
import { liveRule, liveRulesView, lockSettings } from "../../shared/deskRules.ts";
import { syncExchangePositions } from "../../shared/reconcile.ts";
import { btcTrendUp, evaluateV3, failedBreakoutDue, v3ExitDue, v3Plan, v3Profile, V3 } from "../../shared/v3algo.ts";
// the V2 structural engine: the old gate stack's setup checks, as an entry
// engine of its own beside V3. It reads the same scanned board and keeps each
// candidate's own entry, stop and target, so the desk's exits run unchanged
import { v2Candidates } from "../../shared/v2algo.ts";
import { legPosition } from "../../shared/legs.ts";
import { detectHarmonic, HARMONIC } from "../../shared/harmonics.ts";
import { harmonicPlan, HARMONIC_ALGO } from "../../shared/harmonicAlgo.ts";
import { readDominance } from "../../shared/dominance.ts";
import { usdInQuote, quoteOf, patternFor } from "../../shared/quotes.ts";
import { capPositionSize, losingStreak, riskState, seedBaseline, singleExit, lossCapHit, lockArmed, lockPeak, barMsFor, EXIT_HORIZON_BARS, EXIT_GIVE_R } from "../../shared/risk.ts";
// every live order goes out under an intent: one identity per order, so a retry
// after a timeout is the same order to the venue and never a duplicate position
import { sendWithIntent } from "../../shared/intents.ts";
// the correlation cap: eight positions that move together are one wager
import { correlationCap } from "../../shared/correlation.ts";
import { pickTopPicks, topPickRoom } from "../../shared/topPicks.ts";
import { pickPlanFields, pickExitFor, pickExitSettings } from "../../shared/pickExit.ts";
import { mergeCandidates, openSymbolsFor, isDollarBtcTrade, isTopPick, baseAsset, basesOf } from "../../shared/sources.ts";
// whose coins a close may sell: each trade sells only what it bought, and a book
// never reaches into the other book's holding of the same coin
import { bookOf, ownedQuantity } from "../../shared/holdings.ts";
import { toUsd, toQuote } from "../../shared/quotes.ts";
import { btcBookView, seedBookRules, btcSpendLimit } from "../../shared/bookRules.ts";

const DEFAULT_CONFIG = {
  mode: "approve",
  starting_balance: 10000,
  cash_balance: 10000,
  risk_per_trade_pct: 4,
  max_open_positions: 8,
  default_stop_pct: 2.5,
  target_pct: 2,
  daily_target_pct: 2,
  trailing_stop: true,
  trailing_trigger_pct: 3,
  trailing_distance_pct: 1.5,
  allow_shorts: true,
  timeframe: "1h",
  market_cap_scope: "all",
  min_score: 62,
  require_daily_target: true,
  cooldown_minutes: 120,
  auto_run: true,
  real_orders_enabled: false,
  real_connection_id: "",
  real_sizing_mode: "paper",
  fixed_order_usd: 100,
  live_cap_usd: 0,
  trading_style: "mild",
  profit_mode: "compound",
  max_trade_loss_pct: 20,
  pyramid: false,
  // the add trigger is baked in at 1.5%, not a saved setting
  margin_engine: false,
  sentiment_watch: true,
  confluence_v2: true,
  active_desk: "paper",
  v3_profile: "loose",
  always_take_top: false,
  always_take_count: 5,
};


// Where the cycle was when it threw. The outer catch sees only the error, so a
// failed cycle answered with a bare "status code 500" that named nothing and
// could not be acted on. Every stage below sets this label before its awaits,
// so the error the desk shows says which part of the cycle stopped it.
export default async function (req) {
  let stage = "setup";
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const light = body.light === true;
    const dryRun = body.dry_run === true;

    // one set of rules only: keep the freshest config and remove stray older
    // ones, so every cycle and screen agrees on a single balance — scoped to
    // the requesting user, so a desk can never read or delete another user's
    // configuration
    const configs = asArray(
      await base44.entities.BotConfig.filter(
        { created_by_id: user.id },
        { sort: "-updated_date", limit: 10 },
      ),
    );
    if (!dryRun) for (const extra of configs.slice(1)) await base44.entities.BotConfig.delete(extra.id);
    let config = configs[0];
    if (!config && dryRun) return Response.json({ error: "Save bot rules before checking entries" }, { status: 400 });
    if (!config) config = await base44.entities.BotConfig.create(DEFAULT_CONFIG);

    // fully separate desk rules: the live desk reads only its own saved
    // live_rules and the standalone live defaults (deskRules) — a paper
    // value is never a fallback, so changing the paper desk can never move
    // the live one, and the other way around
    const LR = config.live_rules || {};
    const lrVal = (key, fb) => liveRule(LR, key, fb);
    const liveConfigView = { ...config, real_connection_id: lrVal("real_connection_id", "") || "" };
    const deskView = (desk) =>
      desk === "live" ? liveRulesView(config) : config;
    const liveView = deskView("live");
    const paperView = deskView("paper");
    // V3 is the desk's entry policy, not a switch: its researched daily gates
    // decide every entry on both desks, and each Bitcoin book runs them when its
    // own BTC markets are on. The scored gate stack that preceded it is gone.
    const v3On = () => true;
    // per-desk engine stack: the engine flags its targets are placed by (3R
    // margin, no fixed target otherwise)
    const deskEngine = (v) => {
      const engineV2 = v.engine_v2 !== false;
      const marginOn = v.margin_engine === true;
      return {
        engineV2,
        marginOn,
        leverage: Math.max(1, Math.min(5, Number(v.margin_leverage) || 2)),
        // the margin engine keeps its measured 3R target; V3 has none, and the
        // V2 engine was measured without one
        targetR: marginOn ? 3 : null,
      };
    };
    const paperEngine = deskEngine(paperView);
    const liveEngine = deskEngine(liveView);

    // ---- the Bitcoin books' own rules. Each Bitcoin book keeps a rule set of its
    // own (btc_rules on paper, live_btc_rules live), seeded once from the dollar
    // desk's current values so nothing changes on upgrade. Every Bitcoin leg reads
    // its own view; the trade logic and the engines stay shared.
    if (!dryRun) {
      const seedPatch = {};
      if (!config.btc_rules) seedPatch.btc_rules = seedBookRules(paperView);
      if (!LR.live_btc_rules) seedPatch.live_rules = { ...LR, live_btc_rules: seedBookRules(liveView) };
      // showing the BTC book is a request to trade it on the paper desk. The
      // page saves that switch itself when the book is chosen; the cycle never
      // writes a rule back, so a setting the user turns off stays off.
      if (Object.keys(seedPatch).length) {
        await base44.entities.BotConfig.update(config.id, seedPatch);
        Object.assign(config, seedPatch);
        if (seedPatch.live_rules) {
          Object.assign(LR, seedPatch.live_rules);
          // liveView was built from the saved rules before this write: carry
          // the switch into it, or this cycle still reads the book as off
          liveView.btc_markets = seedPatch.live_rules.btc_markets === true;
        }
      }
    }
    const paperBtcView = btcBookView(paperView, (config.btc_rules || {}));
    // the seeded live set is read off the config, not the pre-seed snapshot
    const liveBtcView = btcBookView(liveView, (config.live_rules || {}).live_btc_rules);
    const paperBtcEngine = deskEngine(paperBtcView);
    const liveBtcEngine = deskEngine(liveBtcView);
    // the share of the account's spot Bitcoin the live Bitcoin book may put to
    // work, and the hard ceiling it must stay under: its own rules, 1 to 100 and
    // 0 for no cap, with 100 and no cap keeping today's behaviour. The two
    // combine, so the smaller wins (see btcSpendLimit). Neither resizes a
    // position already open — together they cap what new entries may spend.
    const btcUsePct = Math.max(1, Math.min(100, Number(liveBtcView.btc_use_pct) || 100));
    const btcCapBtc = Math.max(0, Number(liveBtcView.btc_cap_btc) || 0);

    // single-flight: a cycle that started moments ago is still scanning, and
    // two overlapping cycles read the same empty state and opened the same
    // position twice. A fresh start timestamp makes later cycles stagger.
    const startedAt = config.last_cycle_started_at
      ? Date.parse(config.last_cycle_started_at)
      : 0;
    // only full cycles scan and trade, so only they share the single-flight
    // guard: a cheap light cycle must never block the desk's fresh scan
    const full = !dryRun && !light;
    const cycleInFlight = full && startedAt > 0 && Date.now() - startedAt < 45000;
    // claim the cycle slot, then verify the claim stuck: two cycles starting
    // in the same instant both read the old timestamp and both passed the
    // window above — the read-back catches the loser, which manages exits
    // only and skips the scan, so it can never open duplicate positions
    let claimConfirmed = false;
    if (full) {
      const claim = new Date().toISOString();
      await base44.entities.BotConfig.update(config.id, { last_cycle_started_at: claim });
      // the row is read back BY ID. Reading the newest row of a list sorted by
      // updated_date is not the row just written: an update that has not yet
      // moved it to the top of that order answers with another row, whose
      // timestamp never matches — so a full cycle read itself as the loser of
      // its own claim, skipped its scan and opened nothing at all, on either
      // desk, while the page went on showing light passes.
      const fresh = await base44.entities.BotConfig.get(config.id).catch(() => null);
      claimConfirmed = !fresh || String(fresh.last_cycle_started_at || "") === claim;
    }

    // light cycles only manage open positions — their prices come from the
    // batched live feed, so the whole-market fetch (and its cap-feed probes,
    // which took tens of seconds whenever a provider was down) is skipped
    // entirely: the desk load waits on this call, so it must stay fast
    // the venue this desk trades on: its own market snapshot, candles and
    // listings drive the scan, so every exchange the user connected is scanned
    // on the coins it actually lists
    stage = "markets";
    const scanVenue = light ? null : await resolveDeskVenue(base44, config);
    // the connected exchange that can serve the Bitcoin book: its own spot market
    // lists the pairs quoted in bitcoin, so it is the only venue the book may be
    // scanned, charted and traded on.
    const { coins } = light ? { coins: [] } : await fetchMarkets(base44.asServiceRole, scanVenue);
    const priceMap = new Map(coins.map((c) => [c.symbol, c]));

    // Engine stacks resolve per desk (deskEngine above): each desk trades by
    // its own engine flags and target placement.

    // entity reads cap each page, so a plain read silently missed open trades
    // once the desk held more than a page — the exact window that let already
    // open symbols be traded again. Page through until every match is in.
    async function readAll(query, sort = "-created_date") {
      const out = [];
      let cursor;
      do {
        const page = await base44.entities.Trade.filter(query, {
          sort,
          limit: 200,
          ...(cursor ? { cursor } : {}),
        });
        out.push(...asArray(page));
        cursor = page && page.next_cursor;
      } while (cursor);
      return out;
    }

    // one query for every open trade: the paper desk manages its own records
    // from this list and the live block filters out the real ones, instead of
    // paying for a second identical read that only doubled entity traffic
    // the open-trade read and the live-connection resolution are independent —
    // one parallel round instead of two serial waits — and the read is scoped
    // to the requesting user: another user's open paper positions are their
    // desk's business, never this cycle's (a shared read here let one desk's
    // exits close another user's trades)
    const [openTrades, managedRes] = await Promise.all([
      readAll({ status: "open", created_by_id: config.created_by_id || user.id }),
      resolveLiveConnection(base44, liveConfigView, { manage: true, readOnly: dryRun }),
    ]);

    // live prices for every symbol with an open position: one batched public
    // call keeps exits (stop/target/trailing) on the real tape instead of the
    // up-to-a-minute-old market snapshot, without per-symbol API calls.
    // BTC always rides along: it is the rate every Bitcoin-book figure is
    // translated at, and a light cycle carries no market snapshot to read it
    // from — which left a Bitcoin holding valued at zero and skipped the
    // Bitcoin book's positions on the desk's fast pass.
    const livePrices = await fetchLivePrices([
      ...new Set([...openTrades.map((t) => String(t.symbol || "").toUpperCase()), "BTC"]),
    ]);
    for (const [sym, px] of livePrices) {
      const coin = priceMap.get(sym);
      if (coin && px > 0) coin.price = px;
      // wallet-imported positions can sit on coins the US feed does not list:
      // give them a live-priced row so the bot still manages them
      if (!coin && px > 0)
        priceMap.set(sym, { symbol: sym, name: sym, coingecko_id: "", image: "", price: px, market_cap: 0, volume24h: 0, change24h: 0, rank: 0 });
    }
    // managing existing real positions must work even while new live entries
    // are paused — the pause gates entries, never risk management
    const managed = managedRes;
    const live = config.real_orders_enabled === true
      ? managed
      : { conn: null, reason: "Live trading is paused", info: managed.info };
    // resolve the BTC venue once the live connection is known: its exchange wins
    // whenever it lists BTC pairs, so a live BTC order always has a market
    // there to fill on. Resolved on light passes too, so the desk keeps its
    // venue between full scans.
    const btcVenue = await resolveBtcVenue(
      base44,
      config,
      (live.conn || managed.conn || {}).exchange || "",
    );
    // a live Bitcoin entry is placed on the venue that lists the pair, so the
    // live connection itself must be the Bitcoin venue: a KuCoin account never
    // buys a Kraken-only pair, and this book then runs paper only
    const liveBtcVenue =
      btcVenue != null && live.conn != null &&
      String(live.conn.exchange) === String(btcVenue.exchange);
    // a check can flag a key (temporary lockout, a revoked permission) without
    // the key being unusable — management still attempts real orders through
    // it, but new live entries keep requiring a verified, trading-enabled
    // connection, so flagged keys never fire fresh buys. A key the exchange's
    // edge refused the last read with is still verified: nothing was sent and
    // the key was never tried, so its refusal keeps entries going (see
    // everVerified — a row an old refusal stranded counts, which is how the
    // cycle's own read gets to run and lift it)
    const liveVerified =
      !!managed.info && everVerified(managed.info) && managed.info.allow_trading === true;
    // the connection row is read even while new live entries are paused: the
    // desk still shows the account's own Bitcoin, and a paused desk must never
    // read as an account that holds none
    const connId = managed.conn ? managed.conn.id : managed.info ? managed.info.id : null;
    const connRow = connId
      ? await base44.asServiceRole.entities.ExchangeConnection
          .get(connId)
          .catch(() => null)
      : null;
    // the funding asset is what orders actually settle in: USD, or USDT
    // after a CAD (or EUR/GBP) balance was swapped on the USDT/fiat market
    const funding = connRow ? pickFundingQuote(connRow.balances, connRow.exchange) : null;
    const spendableQuote = funding ? funding.amount : 0;
    let quoteLeft = spendableQuote;
    if (managed.conn && funding) managed.conn.quoteAsset = funding.asset;

    // ---- BTC-quoted markets are part of the desk whenever the user's own
    // connected exchange lists them: there is no switch to find and no gate to
    // open. The book is read from that API connection, never from a public
    // venue they have no account on. Those trades store their prices in BTC and
    // carry the BTC rate recorded when they opened, so every dollar figure is
    // the pair's own move translated once.
    const btcMarketsOn = () => true;
    // the rate the account's own venue quotes bitcoin at comes first: every
    // dollar figure derived from the holding is checked against the exchange
    // app, and a price from another exchange's dollar market left it a few
    // tenths off — a gap that read as money having moved. The scanned board's
    // copy is the fallback for a cycle that cannot reach the venue.
    const venueBtcUsd = await btcUsdRate(
      managed.conn ? managed.conn.exchange : connRow ? connRow.exchange : "",
    ).catch(() => 0);
    const btcUsdNow =
      Number(venueBtcUsd) ||
      Number((priceMap.get("BTC") || {}).price) ||
      Number((coins.find((c) => c.symbol === "BTC") || {}).price) ||
      // a light cycle scans no board, so it carries no BTC row: read the rate
      // anyway, or the paper Bitcoin balance has no dollar value between full
      // scans and the desk shows a dollar figure under a BTC label
      Number((await fetchLivePrices(["BTC"]).catch(() => new Map())).get("BTC")) ||
      0;
    // the venue the BTC leg reads its charts from, and the only one it may be
    // traded on: the connected exchange resolved above. A desk with no connected
    // exchange that lists Bitcoin markets has no market to read, which is why the
    // book reports nothing instead of a board from an account it does not have.
    const btcFeed = btcVenue ? { exchange: btcVenue.exchange, testnet: btcVenue.testnet } : null;

    // ---- the account's Bitcoin, as it is now. The live Bitcoin book spends
    // it, but its only source is the balance list stored on the connection —
    // and that list is written by the account read further down this cycle, so
    // a Bitcoin bought a moment ago is not in it yet: the book then read a zero
    // balance, skipped every entry and showed none, and the desk said the
    // account held nothing. One signed read closes that gap, bounded on every
    // side: only when a desk trades the Bitcoin book, only when the stored list
    // holds no Bitcoin, only on a list older than ten minutes, and never into a
    // key in backoff. The cycle's own read refreshes the timestamp below, so
    // this can run at most once per ten minutes.
    let btcBalances = connRow && Array.isArray(connRow.balances) ? connRow.balances : [];
    const storedBalanceAgeMs =
      connRow && connRow.balance_updated_at ? Date.now() - Date.parse(connRow.balance_updated_at) : Infinity;
    if (
      managed.conn && !dryRun && btcMarketsOn(liveView) &&
      pickBtcBalance(btcBalances) <= 0 && storedBalanceAgeMs > 10 * 60000 && !isBackedOff(connRow)
    ) {
      try {
        const acct = await readAccount({
          exchange: managed.conn.exchange,
          testnet: managed.conn.testnet,
          api_key: managed.conn.api_key,
          api_secret: managed.conn.api_secret,
          passphrase: managed.conn.passphrase || "",
        });
        if (acct.ok) {
          btcBalances = acct.balances || [];
          await base44.asServiceRole.entities.ExchangeConnection.update(managed.conn.id, {
            balances: keepBalances(acct.balances),
          });
        }
      } catch (err) {
        // a failed read costs the Bitcoin book this cycle, never the cycle
        console.log(`BTC balance read failed: ${String((err && err.message) || err)}`);
      }
    }

    // ---- the measured exit, opt-in per desk. The exit study replayed V3's own
    // entries under 21 exit rules: the fixed target was the single largest drag
    // on profit, and holding to the horizon with the 2xATR stop earned +7.18%,
    // +7.76% and +1.62% per trade out of sample (net of the per-pair cost
    // model) against the current bracket's +1.35%, +2.40% and -0.48%. A trade
    // opened with this on is booked with that exit's own fields and no target,
    // so the positions loop manages it exactly as it manages a V3 position —
    // the same 2xATR stop and horizon that were measured, nothing layered on.
    // Without an ATR at the entry bar it keeps the desk's own exit rather than
    // guessing a stop.
    const measuredExitFields = (row, view, entryPx) => {
      if ((view || {}).v3_exit !== true) return null;
      // a row the V3 entry gate already planned carries V3's own exit: it
      // must never be booked twice with a different stop
      if ((row || {}).v3) return null;
      // a top pick is no V3 entry: the measured exit was measured on V3's own
      // entries, and a pick's exit is the profit lock on the way up and the
      // desk's per-trade loss cap on the way down (singleExit's pick) — never
      // V3's 2xATR stop and 30-bar horizon
      if ((row || {}).top_pick) return null;
      // a harmonic entry keeps the target its own pattern set: the measured
      // exit belongs to V3's gate, not to a pattern's reversal zone
      if ((row || {}).harmonic) return null;
      // the exit study measured long entries only, and its plan puts the stop
      // below the entry: a short booked that way would be stopped out the
      // moment it opened, so a short keeps the desk's own exit
      if (String((row || {}).side) === "short") return null;
      const atr = Number(((row || {}).indicators || {}).atr) || 0;
      if (!(atr > 0) || !(Number(entryPx) > 0)) return null;
      const plan = v3Plan({ entryPx: Number(entryPx), atr });
      if (!plan) return null;
      return {
        v3_algo: true,
        v3_stop: round(plan.stop, 8),
        v3_horizon_bars: plan.horizon_bars,
        v3_atr: round(atr, 8),
      };
    };
    // A top pick's own plan on the row it opens (shared/pickExit.ts): the scan's
    // stop capped from the entry, its target and expected move, and the hold
    // deadline. Null on every other trade: their stop and target are their own.
    const pickPlanFor = (row, view, entryPx) => pickPlanFields(row, view, entryPx);
    // live budget: how much exchange money the bot may put to work in total,
    // minus what its open real positions already hold — once the budget is
    // gone, qualifying setups stay paper instead of breaching the cap
    const liveBudgetCap = Number(lrVal("live_cap_usd", 0)) || 0;
    let liveBudget = liveBudgetCap > 0
      ? liveBudgetCap -
        openTrades
          .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "USD")
          .reduce((a, t) => a + (Number(t.size_usd) || 0), 0)
      : Infinity;
    // the live Bitcoin book's deployed size in dollars, and its hard ceiling in
    // dollars at this cycle's rate: an add is held to the same ceiling an entry
    // is, so pyramiding can never push that book past the cap its rules set
    const btcLiveDeployedUsd = openTrades
      .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC")
      .reduce((a, t) => a + (Number(t.size_usd) || 0), 0);
    const btcLiveCapUsd = btcCapBtc > 0 && btcUsdNow > 0 ? btcCapBtc * btcUsdNow : 0;
    let cash = Number(config.cash_balance) || 0;
    // Compounding: the paper desk risks its current EQUITY, not the 10k it started
    // with. Sizing off the starting balance capped every position at a tenth of
    // the original 10k even after the book had grown past 50k, so a compounding
    // desk quietly stopped compounding. `cash` is anchored to booked profit (see
    // the equity block below), so equity is that cash plus what its open
    // positions cost. At least the starting balance, so a book that never traded
    // sizes exactly as it did before.
    const paperStart = Number(config.starting_balance) || 10000;
    const paperDeployedNow = openTrades
      .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "USD")
      .reduce((a, t) => a + (Number(t.size_usd) || 0), 0);
    const paperEquityBankroll = Math.max(paperStart, cash + paperDeployedNow);
    // the paper Bitcoin book's own bankroll: sized, spent and re-anchored
    // against itself, so the two currencies can never fund one another. It is
    // set in BTC in the rules; the desk's maths stays in dollars, so the entry
    // is translated at this cycle's rate. A cycle without a rate keeps the
    // legacy dollar rule rather than sizing off a zero bankroll.
    const btcBankrollBtc = Number(config.btc_starting_btc) > 0 ? Number(config.btc_starting_btc) : 0;
    const btcStart = btcBankrollBtc > 0 && btcUsdNow > 0
      ? btcBankrollBtc * btcUsdNow
      : Number(config.btc_starting_balance) || 10000;
    let btcCash = Number(config.btc_cash_balance) || btcStart;
    const closed = [];
    const positions = [];
    const pendingMarks = [];
    const sentinel = [];

    /**
     * Shared close path for bot-managed positions: sends the real sell order
     * when the position is a bot-placed real one, books the result, alerts
     * and remembers the lesson. Returns false when the exchange refused.
     */
    async function closeOut(t, side, exitPrice, reason, extraUpdates = {}, alertFor) {
      // the book that funded this trade: its close returns the money there, and
      // its sell may only take the coins that book bought
      const posBook = bookOf(t);
      // only a real position places a sell order, but the dust note below is
      // built for every close — paper ones included. Declared out here so a
      // paper close reads null instead of throwing "sell is not defined".
      let sell = null;
      if (t.mode === "real") {
        // the scheduled desk guard can close this position between the cycle's
        // read and this close: the live row is re-read so exactly one writer
        // sends a sell — two would sell the position twice
        const fresh = await base44.asServiceRole.entities.Trade.get(t.id).catch(() => null);
        if (!fresh || fresh.status !== "open") return false;
        if (!managed.conn) {
          // never book a close the exchange has not confirmed: with live
          // trading paused or the connection unhealthy, the real position
          // stays open and one alert is raised instead of a silent paper close
          const recent = asArray(
            await base44.entities.Alert.filter(
              {
                trade_id: t.id,
                kind: "order_failed",
                created_date: { $gte: new Date(Date.now() - 30 * 60000).toISOString() },
              },
              { limit: 1 },
            ),
          );
          if (!recent.length)
            await base44.entities.Alert.create({
              symbol: t.symbol,
              quote_asset: quoteOf(t.quote_asset),
              title: `Cannot close ${t.symbol} right now`,
              message: managed.reason || "The exchange connection is unavailable — the position stays open.",
              mode: "live",
              kind: "order_failed",
              severity: "danger",
              trade_id: t.id,
            });
          // the position card says so too: a breached stop that could not be
          // sent is explained where the position is looked at, not only in the
          // bell — the stop fired, and the exchange is what refused it
          await base44.entities.Trade.update(t.id, {
            ...extraUpdates,
            close_blocked: managed.reason || "The exchange connection is unavailable — the position stays open.",
          });
          return false;
        }
        // a locked key needs silence to clear: signed orders placed into a
        // lockout count against it and extend the lock, so the close waits
        // out the backoff instead of hammering the exchange each cycle.
        // An edge refusal is the opposite case: it never reached the
        // exchange, so nothing was sent and nothing counts — waiting out that
        // pause left a breached stop open for as long as the edge refused.
        if (isBackedOff(connRow) && !edgeRefused(connRow)) {
          const lockAlert = asArray(
            await base44.entities.Alert.filter(
              {
                trade_id: t.id,
                kind: "order_failed",
                created_date: { $gte: new Date(Date.now() - 30 * 60000).toISOString() },
              },
              { limit: 1 },
            ),
          );
          if (!lockAlert.length)
            await base44.entities.Alert.create({
              symbol: t.symbol,
              quote_asset: quoteOf(t.quote_asset),
              title: `${t.symbol} close waits out the exchange lockout`,
              message: "The exchange key is temporarily locked after failed attempts — the position stays open and closes once the lock clears.",
              mode: "live",
              kind: "order_failed",
              severity: "warning",
              trade_id: t.id,
            });
          await base44.entities.Trade.update(t.id, {
            ...extraUpdates,
            close_blocked: "The exchange key is temporarily locked after failed attempts — the position closes once the lock clears.",
          });
          return false;
        }
        // a margin short closes by buying the base quantity back, not selling —
        // through the venue's margin route so the debt is repaid with it.
        // Whose coins this close may sell: this trade's own quantity, and — when
        // the wallet holds less than this book claims — only its share of it.
        // The same coin can be open in the other book at the same time, so the
        // account's total is never what a close spends.
        sell = await sendWithIntent(
          base44,
          {
            desk: "live",
            book: posBook,
            symbol: t.symbol,
            side: side === "short" ? "buy" : "sell",
            purpose: "close",
            identity: `close:${t.id}`,
            amount: ownedQuantity(t),
            trade_id: t.id,
            exchange: managed.conn.exchange,
            created_by_id: t.created_by_id,
          },
          (clientId) =>
            placeMarketOrder(managed.conn, {
              symbol: t.symbol,
              side: side === "short" ? "buy" : "sell",
              quantity: ownedQuantity(t),
              book: posBook,
              clientId,
              // the pair the trade was opened on, recorded on its own row: a
              // BTC-quoted position books out on its own BTC market, and a
              // dollar one on the dollar market — never the account's quote,
              // which can change between the open and this close
              ...(t.quote_asset === "BTC" ? { quote: "BTC" } : t.quote_asset ? { quote: "USD" } : {}),
              ...(side === "short" ? { margin: true, leverage: liveEngine.leverage } : {}),
            }),
        );
        // a close another pass already sent is not a failure: this cycle leaves
        // the row to that close instead of sending a second sell
        if (sell.blocked) {
          console.log(`close of ${t.symbol} was already sent: ${sell.message}`);
          if (Object.keys(extraUpdates).length)
            await base44.entities.Trade.update(t.id, extraUpdates);
          return false;
        }
        // dust: the exchange can never sell this little — book the close on
        // the desk without an order instead of stranding the position
        if (!sell.ok && !sell.dust) {
          // one alert per position, not one per cycle: an edge that refuses
          // for hours raised a fresh danger alert on every pass, and the bell
          // filled with the same failure
          const recentFail = asArray(
            await base44.entities.Alert.filter(
              {
                trade_id: t.id,
                kind: "order_failed",
                created_date: { $gte: new Date(Date.now() - 30 * 60000).toISOString() },
              },
              { limit: 1 },
            ),
          );
          if (!recentFail.length)
            await base44.entities.Alert.create({
              symbol: t.symbol,
              quote_asset: quoteOf(t.quote_asset),
              title: `Could not close ${t.symbol} on ${managed.conn.label}`,
              message: sell.message,
              mode: "live",
              kind: "order_failed",
              severity: "danger",
              trade_id: t.id,
            });
          await base44.entities.Trade.update(t.id, {
            ...extraUpdates,
            close_blocked: sell.message || "The exchange refused this close — the position stays open.",
          });
          return false;
        }
        if (sell.avg_price) exitPrice = sell.avg_price;
      }
      const entry = Number(t.entry_price) || 0;
      const qty = Number(t.quantity) || 0;
      const size = Number(t.size_usd) || 0;
      // a BTC-quoted position's entry and exit are both in BTC, so its P&L is
      // the pair's own move; the dollar figure is that move at the rate the
      // position was sized and risked with, never today's rate. Using the live
      // rate here would divide a pair's +3% move by a size fixed at yesterday's
      // BTC price and show a sliver of profit — the desk then closed winners
      // early because the percentage said they were nearly flat. A pyramid leg
      // re-sized the trade at the rate it was added, and carries that rate on
      // the row, so it wins over the opening rate.
      const closedQuote = t.quote_asset === "BTC" ? "BTC" : "USD";
      const closedFx = closedQuote === "BTC"
        ? Number(t.exit_fx_usd) > 0 ? Number(t.exit_fx_usd) : Number(t.fx_usd) || btcUsdNow
        : 1;
      const pnlInQuote = side === "long" ? (exitPrice - entry) * qty : (entry - exitPrice) * qty;
      const pnl = toUsd(pnlInQuote, closedQuote, closedFx);
      const pnlPct = size ? (pnl / size) * 100 : 0;
      // the trade's excursion closes out with it: the exit is the last print
      // the position saw, so the run it made and the drawdown it took are whole
      // on the row the moment it closes. The cycle's own marks are folded in
      // first, so a high it made before the stop is never lost. The R multiple
      // and the hold time go with it — the two numbers a longer study reads.
      const ride = excursionOf(
        {
          ...t,
          mfe_price: extraUpdates.mfe_price ?? t.mfe_price,
          mae_price: extraUpdates.mae_price ?? t.mae_price,
        },
        side,
        exitPrice,
      );
      await base44.entities.Trade.update(t.id, {
        ...extraUpdates,
        status: "closed",
        // the close went through: a note from an earlier refused pass is stale
        close_blocked: null,
        exit_price: round(exitPrice, 8),
        pnl_usd: round(pnl),
        pnl_pct: round(pnlPct),
        ...(ride ? { mfe_price: round(ride.mfe, 8), mae_price: round(ride.mae, 8) } : {}),
        ...outcomeFields(t, pnlPct),
        closed_at: new Date().toISOString(),
        exit_reason: reason,
      });
      if ((t.mode || "paper") === "paper") {
        // the money goes back to the book that paid for it — the Bitcoin book's
        // cash for a bitcoin-funded trade, the dollar cash for a dollar one. The
        // funding recorded on the row decides, so a trade can never be repaid out
        // of the other book's balance
        if (posBook === "BTC")
          btcCash += (paperBtcView.profit_mode || "compound") === "stack" ? Math.min(pnl, 0) : size + pnl;
        else cash += (config.profit_mode || "compound") === "stack" ? Math.min(pnl, 0) : size + pnl;
      }
      closed.push({
        id: t.id,
        symbol: t.symbol,
        side,
        exit_price: round(exitPrice, 8),
        pnl_usd: round(pnl),
        pnl_pct: round(pnlPct),
        exit_reason: reason,
      });
      const meta = alertFor ? alertFor(pnl, pnlPct) : {};
      const dustNote = sell && sell.dust
        ? `The exchange holds ${sell.held_qty} ${t.symbol}, below its minimum sellable amount — closed on the desk without an order. `
        : "";
      await base44.entities.Alert.create({
        symbol: t.symbol,
        title: `${t.symbol} closed ${pnl >= 0 ? "in profit" : "at a loss"} (${round(pnlPct)}%)`,
        message: dustNote + (meta.message || ""),
        mode: (t.mode || "paper") === "real" ? "live" : "paper",
        kind: meta.kind || "bot_close",
        severity: dustNote ? "warning" : pnl >= 0 ? "success" : "danger",
        trade_id: t.id,
      });
      // remember the call: its pattern now carries this result into future scans
      await recordLesson(base44, t, pnlPct, pnl, reason);
      return true;
    }

    /**
     * 3R scale-out (the pooled flat-tape winner, three 6-month windows):
     * half the position books at +3R, the runner's stop moves to break-even,
     * and the rest runs to the target. The booked leg becomes its own closed
     * trade record, so journal totals and pooled reviews match the backtest's
     * leg accounting. Returns false to keep the position whole this cycle.
     */
    async function scaleOut(t, side, scalePrice, newStop) {
      const entry = Number(t.entry_price) || 0;
      const qty = Number(t.quantity) || 0;
      const size = Number(t.size_usd) || 0;
      const halfQty = qty / 2;
      // the book that funded the position: the booked leg belongs to it, and
      // half of what it bought is all this sale may take
      const legBook = bookOf(t);
      if (!(entry > 0) || !(halfQty > 0)) return false;
      if (t.mode === "real") {
        if (!managed.conn || isBackedOff(connRow)) return false;
        // the same double-writer guard a close takes: a second scale-out would
        // halve a position the guard already closed
        const fresh = await base44.asServiceRole.entities.Trade.get(t.id).catch(() => null);
        if (!fresh || fresh.status !== "open") return false;
        // half the order under the exchange minimum: stay whole and let the
        // full position close at its target instead of spamming refused orders
        // (the floor is the dollar minimum this position's size is in)
        if (!(size / 2 >= 10)) return false;
        const sell = await placeMarketOrder(managed.conn, {
          symbol: t.symbol,
          side: side === "short" ? "buy" : "sell",
          quantity: halfQty,
          book: legBook,
          // the pair the trade was opened on, from its own row
          ...(t.quote_asset === "BTC" ? { quote: "BTC" } : t.quote_asset ? { quote: "USD" } : {}),
          ...(side === "short" ? { margin: true, leverage: liveEngine.leverage } : {}),
        });
        if (!sell.ok) return false;
        if (sell.avg_price) scalePrice = sell.avg_price;
      }
      const legQty = round(halfQty, 8);
      const legSize = round(size / 2);
      const legQuote = t.quote_asset === "BTC" ? "BTC" : "USD";
      const legFx = legQuote === "BTC" ? btcUsdNow : 1;
      const legInQuote = side === "long" ? (scalePrice - entry) * legQty : (entry - scalePrice) * legQty;
      const pnl = toUsd(legInQuote, legQuote, legFx);
      const pnlPct = legSize ? (pnl / legSize) * 100 : 0;
      // the booked leg is planted on the parent's own risk and its own run, so
      // its R and its excursion read the way the parent's would at this price
      const legRisk = Number(t.risk_pct) || riskPctAt(entry, t.stop_price);
      const legRide = excursionOf(t, side, scalePrice);
      await base44.entities.Trade.create({
        symbol: t.symbol,
        name: t.name,
        image: t.image,
        side,
        mode: t.mode || "paper",
        status: "closed",
        entry_price: round(entry, 8),
        exit_price: round(scalePrice, 8),
        quantity: legQty,
        size_usd: legSize,
        stop_price: t.stop_price,
        target_price: t.target_price,
        target_r: t.target_r,
        risk_pct: round(legRisk, 2),
        ...(legRide ? { mfe_price: round(legRide.mfe, 8), mae_price: round(legRide.mae, 8) } : {}),
        score: t.score,
        pattern: t.pattern,
        exchange: t.exchange,
        // the booked leg belongs to the same book as the position it halves,
        // and is priced in the same quote: without them it read as a dollar
        // trade of whichever desk happened to list it
        quote_asset: legQuote,
        funded_from: legBook,
        pnl_usd: round(pnl),
        pnl_pct: round(pnlPct),
        ...outcomeFields({ ...t, risk_pct: legRisk }, pnlPct),
        exit_reason: "scale",
        opened_at: t.opened_at,
        closed_at: new Date().toISOString(),
        signal_id: t.signal_id,
        rationale: "Scale-out: half booked at +3R, the runner's stop sits at break-even",
      });
      if ((t.mode || "paper") === "paper") {
        if (legBook === "BTC")
          btcCash += (paperBtcView.profit_mode || "compound") === "stack" ? Math.min(pnl, 0) : legSize + pnl;
        else cash += (config.profit_mode || "compound") === "stack" ? Math.min(pnl, 0) : legSize + pnl;
      }
      await base44.entities.Trade.update(t.id, {
        quantity: legQty,
        size_usd: legSize,
        scaled: true,
        stop_price: round(newStop, 8),
      });
      await base44.entities.Alert.create({
        symbol: t.symbol,
        title: `${t.symbol} scaled out at +3R`,
        message: `Half the position booked at ${round(scalePrice, 8)} — P&L ${round(pnl)} USD. The runner's stop sits at break-even and keeps its target.`,
        mode: (t.mode || "paper") === "real" ? "live" : "paper",
        kind: "target_hit",
        severity: "success",
        trade_id: t.id,
      });
      await recordLesson(base44, { ...t, quantity: legQty, size_usd: legSize }, pnlPct, pnl, "scale");
      return true;
    }

    // ---- manage the positions already open
    stage = "positions";
    // BTC-quoted positions are marked on their own market: a coin the dollar
    // feed does not list still gets a price, otherwise it drops out of the
    // book's P&L with 4 positions open and 0 unrealised on the desk.
    const markPrices = new Map();
    const btcOpen = (dryRun ? [] : openTrades).filter((t) => t.quote_asset === "BTC");
    const unpricedBtc = btcOpen.some((t) => !(Number((priceMap.get(String(t.symbol || "").toUpperCase()) || {}).price) > 0));
    if (unpricedBtc && btcFeed && btcUsdNow > 0) {
      try {
        const btcMarks = await fetchBtcMarkets(null, btcFeed, btcUsdNow);
        for (const row of btcMarks)
          if (Number(row.price) > 0) markPrices.set(String(row.symbol || "").toUpperCase(), Number(row.price));
      } catch (err) {
        // a failed mark costs the BTC book its P&L this cycle, never the cycle
        console.log(`BTC mark prices failed: ${String((err && err.message) || err)}`);
      }
    }
    // every open position must be priced this cycle. The loop below skips a
    // position with no price, and a skipped position has no stop, no per-trade
    // loss cap and no horizon — which is how a paper pick sat at −6.4% through
    // a −2.7% stop without being closed. The board's own row comes first; a
    // coin it did not return this cycle is priced from the venue instead, so the
    // owner's exit rules run on every position on every cycle. Kept in its own
    // map: a board row carries more than a price, and a fallback written over
    // it would blank what the rest of the cycle reads.
    // the board's own price for a symbol, or 0 when it returned no row
    const boardPrice = (symbol: any) => {
      const row: any = priceMap.get(String(symbol || "").toUpperCase());
      return Number((row || {}).price) || 0;
    };
    const exitPx: Map<string, number> = new Map();
    const unpriced = [...new Set(
      openTrades
        .filter((t) => t && t.symbol && t.bot_handling !== false)
        .map((t) => String(t.symbol).toUpperCase())
        .filter((s) => !(boardPrice(s) > 0)),
    )];
    if (unpriced.length && !dryRun) {
      const px = await fetchLivePrices(unpriced).catch(() => new Map());
      for (const [symbol, value] of px) {
        const price = Number(value) || 0;
        if (price > 0) exitPx.set(String(symbol).toUpperCase(), price);
      }
    }
    for (const t of dryRun ? [] : openTrades) {
      // every open trade is managed: paper or real, dollar or Bitcoin book, the
      // bot's own entry or one imported from the wallet or logged by hand. The
      // one way out is the trade's own Bot handling switch, which the user turns
      // off on its card — then it is theirs alone, and no stop, exit or
      // sentiment touches it until it is turned back on
      if (t.bot_handling === false) continue;
      const posQuote = t.quote_asset === "BTC" ? "BTC" : "USD";
      const dollarPx = boardPrice(t.symbol) ||
        exitPx.get(String(t.symbol || "").toUpperCase()) || 0;
      const priceInQuote = posQuote === "BTC"
        ? markPrices.get(String(t.symbol || "").toUpperCase()) || (dollarPx > 0 && btcUsdNow > 0 ? dollarPx / btcUsdNow : 0)
        : dollarPx;
      if (!(priceInQuote > 0)) continue;
      // a BTC-quoted position is marked, stopped and exited on its own market:
      // its recorded levels are in BTC, so the tape is read in BTC too. A USD
      // position reads the tape as it always did.
      const posFx = posQuote === "BTC" ? btcUsdNow : 1;
      if (!(posFx > 0)) continue;
      const price = priceInQuote;
      const side = t.side === "short" ? "short" : "long";
      let entry = Number(t.entry_price) || 0;
      if (!entry) continue;
      // each position follows its own desk's rules: real positions are live-
      // desk trades, everything else is paper
      const isRealPos = (t.mode || "paper") === "real";
      // a Bitcoin-market position follows its own book's rules, a dollar one its desk's
      const isBtcPos = posQuote === "BTC";
      const deskCfg = isBtcPos ? (isRealPos ? liveBtcView : paperBtcView) : isRealPos ? liveView : paperView;
      const deskEng = isBtcPos ? (isRealPos ? liveBtcEngine : paperBtcEngine) : isRealPos ? liveEngine : paperEngine;

      // a dollar-book bitcoin position is not this desk's to manage: bitcoin
      // belongs to the Bitcoin book, and every exit here — stop, target,
      // trailing, the loss cap — sells that bitcoin for dollars, which is
      // exactly what the desk must never do with the wallet the other book is
      // funded from. It is left open and untouched, so the account keeps the
      // bitcoin; closing it stays the user's own call, from the Journal.
      if (posQuote === "USD" && String(t.symbol || "").toUpperCase() === "BTC") {
        console.log(`dollar desk leaves the BTC position ${t.id} alone: bitcoin is not a dollar-book trade`);
        continue;
      }

      // a top pick is no V3 trade: the old V3 booking and the scan's stop and
      // target are lifted from the row, and its own plan takes it from here —
      // the stop from pickExit.ts, the profit lock up, the hold timer, the cap
      const pick = isTopPick(t);
      const pickX = pick ? pickExitFor(t, deskCfg) : null;
      let pickCleared: Record<string, any> | null = null;
      if (pick && (t.v3_algo === true || Number(t.stop_price) > 0 || Number(t.target_price) > 0)) {
        pickCleared = { v3_algo: false, v3_stop: 0, stop_price: 0, target_price: 0, target_r: 0 };
        t.v3_algo = false;
        t.v3_stop = 0;
        t.stop_price = 0;
        t.target_price = 0;
        t.target_r = 0;
      }

      // the owner's per-trade loss cap is law on this position: it is checked
      // here, before V3's plan, the profit lock, the horizon and every other
      // exit, so no rule can keep a trade open past the figure typed on the
      // rules page of the desk and book that holds it
      const capHit = lossCapHit({
        side,
        entry,
        price,
        maxLossPct: Number(deskCfg.max_trade_loss_pct) || 0,
      });
      if (capHit) {
        const ok = await closeOut(t, side, capHit.price, "max_loss", pickCleared || {}, (pnl: number) => ({
          kind: "stop_hit",
          message: `Max loss: the trade reached the ${round(capHit.cap_pct, 2)}% cap on this book's rules (${round(capHit.loss_pct, 2)}% from entry) — closed at market at ${round(capHit.price, 8)}. P&L ${round(pnl)} USD.`,
        }));
        if (!ok) continue;
        continue;
      }

      // ---- V3 positions hold to the algorithm's own exit, which is the one that
      // was measured: a 2xATR daily stop and a 15-bar horizon, no target. Every
      // scored exit stays out of the way — target, break-even, scale-out,
      // pyramid and the sentiment pass. The owner's profit lock is the one
      // overlay that does run here, because the owner asked for it by name on
      // this book: switched on, it overrides the horizon as well. A book that
      // leaves it off keeps the measured rule exactly as it was.
      if (t.v3_algo === true) {
        const v3Stop = Number(t.v3_stop) || Number(t.stop_price) || 0;
        const filed = Number(t.stop_price) || 0;
        // the more protective of the two fields: the scheduled guard raises
        // both, but an older row may carry the raise in only one of them
        let stopNow = v3Stop;
        if (filed > 0) stopNow = side === "long" ? Math.max(stopNow, filed) : Math.min(stopNow, filed);
        const v3Marks: Record<string, any> = {};
        if (stopNow > 0 && round(stopNow, 8) !== round(filed, 8)) {
          v3Marks.stop_price = round(stopNow, 8);
          v3Marks.v3_stop = round(stopNow, 8);
        }
        // the one exit rule: the stop, the loss cap, the owner's lock and the
        // horizon — the same call the plain branch and the five-minute guard
        // make, so no trade can be closed two ways
        const v3Lock = lockSettings(deskCfg);
        // the run the lock can see: mfe first, then the peak, then the price.
        // A locked run must not be disarmed by a missing field while another
        // exit closes the position
        const v3Peak = lockPeak(t, price);
        // dormant until it arms: before that, every other exit manages the
        // trade; after it, the lock owns it
        const v3Locked = v3Lock.lockOn && lockArmed({
          side,
          entry,
          peak: v3Peak,
          armPct: v3Lock.lockArmPct,
        });
        const v3Rule = singleExit({
          side,
          entry,
          stop: stopNow,
          price,
          openedAt: t.opened_at,
          peak: v3Peak,
          // V3 reads daily bars: 15 bars is fifteen days, not a month
          barMs: barMsFor("1d"),
          horizonBars: EXIT_HORIZON_BARS,
          maxLossPct: Number(deskCfg.max_trade_loss_pct) || 0,
          // this position's stop is V3's own, so its close reads "v3stop"
          stopReason: "v3stop",
          // the lock the owner switched on: it overrides V3's horizon as well
          ...v3Lock,
        });
        if (v3Rule.exit) {
          const ok = await closeOut(t, side, v3Rule.price, v3Rule.reason, v3Marks, (pnl) => ({
            kind: v3Rule.reason === "v3stop" || v3Rule.reason === "max_loss" ? "stop_hit" : "bot_close",
            message:
              v3Rule.reason === "time"
                ? `Horizon reached after ${v3Rule.bars_held} daily bars, closed at ${round(v3Rule.price, 8)}. P&L ${round(pnl)} USD.`
                : v3Rule.reason === "trailing"
                  ? v3Rule.locked
                    ? `Profit lock: closed at ${round(v3Rule.price, 8)} keeping ${v3Lock.lockKeepPct}% of the best gain. P&L ${round(pnl)} USD.`
                    : `Run booked: closed at ${round(v3Rule.price, 8)} after giving back ${EXIT_GIVE_R}R from the best price. P&L ${round(pnl)} USD.`
                  : v3Rule.reason === "max_loss"
                    ? `Per-trade loss cap hit — closed at market at ${round(v3Rule.price, 8)}. P&L ${round(pnl)} USD.`
                    : `V3 stop hit at ${round(v3Rule.price, 8)}. P&L ${round(pnl)} USD.`,
          }));
          if (!ok) continue;
          continue;
        }
        // the failed-breakout exit (shared/v3algo.ts): a V3 trade that has not
        // moved in its first bars and has lost the level it broke out of is dead
        // weight in a slot the book is short of. Off unless this book turns it on,
        // and it never closes a run the owner's lock has taken over: the lock is
        // the exit, and no other rule may prevent it arming or executing
        if (deskCfg.failed_exit === true && !v3Locked) {
          const fb = failedBreakoutDue({
            trade: t,
            price,
            bars: Number(deskCfg.failed_exit_bars) || 2,
            threshold: Number(deskCfg.failed_exit_r) || 0.25,
          });
          if (fb.exit) {
            const ok = await closeOut(t, side, fb.price, "failed_breakout", v3Marks, (pnl) => ({
              kind: "bot_close",
              message: `Failed breakout: ${fb.bars_held} bars in, best ${fb.peak_r.toFixed(2)}R, closed back under ${round(Number(t.v3_breakout) || 0, 8)} at ${round(fb.price, 8)}. P&L ${round(pnl)} USD.`,
            }));
            if (!ok) continue;
            continue;
          }
        }
        // still running: mark to market, with the raised stop, the peak it has
        // reached and its excursion — this branch leaves the loop before the
        // batched mark below
        const v3Ride = excursionOf(t, side, price);
        if (
          v3Ride &&
          (round(v3Ride.mfe, 8) !== round(Number(t.mfe_price) || 0, 8) ||
            round(v3Ride.mae, 8) !== round(Number(t.mae_price) || 0, 8))
        ) {
          v3Marks.mfe_price = round(v3Ride.mfe, 8);
          v3Marks.mae_price = round(v3Ride.mae, 8);
        }
        if (Object.keys(v3Marks).length) pendingMarks.push({ id: t.id, ...v3Marks });
        // the level the lock is following on this row too (see the plain branch)
        if (v3Rule.lock_stop > 0) pendingMarks.push({ id: t.id, lock_price: round(v3Rule.lock_stop, 8) });
        const v3Qty = Number(t.quantity) || 0;
        const v3Size = Number(t.size_usd) || 0;
        const v3InQuote = side === "long" ? (price - entry) * v3Qty : (entry - price) * v3Qty;
        const v3Unreal = toUsd(v3InQuote, posQuote, posFx);
        const v3Travelled = side === "long" ? price - entry : entry - price;
        const v3Unit = Math.abs(entry - v3Stop);
        positions.push({
          id: t.id,
          symbol: t.symbol,
          name: t.name,
          image: t.image,
          side,
          mode: t.mode || "paper",
          entry_price: entry,
          // the position's own quote: a Bitcoin-market position's entry, stop
          // and target are in BTC, so its current price is too
          current_price: round(price, 8),
          // the stop it is actually protected by, raised included
          stop_price: stopNow > 0 ? round(stopNow, 8) : null,
          target_price: null,
          size_usd: v3Size,
          pnl_usd: round(v3Unreal),
          pnl_pct: v3Size ? round((v3Unreal / v3Size) * 100) : 0,
          progress_pct: v3Unit
            ? round(Math.max(0, Math.min(100, (v3Travelled / v3Unit) * 100)))
            : 0,
          v3: true,
          // the rule the row was opened under, so the desk names it beside the
          // position instead of leaving the reader to infer it from the plan
          entry_source: t.entry_source || "v3",
          v3_days_held: v3Rule.bars_held,
          v3_horizon_bars: EXIT_HORIZON_BARS,
          quote_asset: posQuote,
        });
        continue;
      }

      const gainPct =
        side === "long" ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100;
      let stop = Number(t.stop_price) || (side === "long" ? entry * 0.975 : entry * 1.025);
      const target = Number(t.target_price) || 0;
      const prevPeak = Number(t.peak_price) || entry;
      let peak = prevPeak;
      // the old V3 booking lifted off a top pick above lands on the row with
      // its first mark, so the desk reads the plan its exit actually runs
      const updates = { ...(pickCleared || {}), ...(pickX && pickX.derivedStop > 0 ? { pick_stop: round(pickX.derivedStop, 8) } : {}) };
      // the excursion the position has covered: its best and worst price since
      // it opened, carried on from the row. Written only when it moves, so a
      // position that has not made a new extreme costs no write.
      const ride = excursionOf(t, side, price);
      if (
        ride &&
        (round(ride.mfe, 8) !== round(Number(t.mfe_price) || 0, 8) ||
          round(ride.mae, 8) !== round(Number(t.mae_price) || 0, 8))
      ) {
        updates.mfe_price = round(ride.mfe, 8);
        updates.mae_price = round(ride.mae, 8);
      }

      // ---- the one exit rule (risk.ts): the stop, the per-trade loss cap, the
      // owner's profit lock when this book has it on, and the 15-bar horizon.
      // Break-even, the trailing stop, the 3R scale-out and the fixed target
      // were each replayed on these entries and each made less money. The lock
      // is the one that measured better, and only on the book that switches it
      // on. The V3 branch above and the five-minute guard make the same call.
      const deskLock = lockSettings(deskCfg);
      // the run the lock can see, from whichever peak field the row carries
      const deskPeak = lockPeak(t, price);
      const decision = singleExit({
        side,
        entry,
        stop: pickX ? pickX.stop : stop,
        price,
        openedAt: t.opened_at,
        peak: deskPeak,
        // 15 bars of the desk's own scan timeframe: 15 hours on 1h, two days
        // on 4h — the horizon is bars, never calendar days
        barMs: barMsFor(deskCfg.timeframe),
        horizonBars: EXIT_HORIZON_BARS,
        maxLossPct: Number(deskCfg.max_trade_loss_pct) || 0,
        // a top pick's own exit: its plan's stop and hold timer, the profit
        // lock up, the per-trade loss cap down (pickExit.ts)
        pick,
        pickMaxHoldHours: pickX ? pickX.maxHoldHours : 0,
        ...deskLock,
      });
      // the level the lock is following, on the row the desk reads: a locked run
      // keeps its opening stop, so without this the trailing looks absent — and
      // the lock is the exit, nothing else cuts it while it holds
      if (decision.lock_stop > 0) updates.lock_price = round(decision.lock_stop, 8);
      if (decision.exit) {
        const reason = decision.reason;
        const ok = await closeOut(t, side, decision.price, reason, updates, (pnl) => ({
          kind: reason === "stop" || reason === "max_loss" ? "stop_hit" : "bot_close",
          message:
            reason === "time"
              ? `Horizon reached after ${decision.bars_held} bars, closed at ${round(decision.price, 8)}. P&L ${round(pnl)} USD.`
              : reason === "trailing"
                ? decision.locked
                  ? `Profit lock: closed at ${round(decision.price, 8)} keeping ${deskLock.lockKeepPct}% of the best gain. P&L ${round(pnl)} USD.`
                  : `Run booked: closed at ${round(decision.price, 8)} after giving back ${EXIT_GIVE_R}R from the best price. P&L ${round(pnl)} USD.`
                : reason === "max_loss"
                  ? `Max loss guard: the trade reached its per-trade loss cap — closed at market at ${round(decision.price, 8)}. P&L ${round(pnl)} USD.`
                  : `Stop hit at ${round(decision.price, 8)}. P&L ${round(pnl)} USD.`,
        }));
        if (!ok) continue;
      } else {
        // pyramiding: a desk that opts in adds to its winners. Once a trade
        // is up by the add trigger, another leg — half the opening size —
        // joins at market and the entry becomes the weighted average, so
        // exits and P&L stay honest. Position max is twice the opening
        // size: two add legs, never after the 3R scale-out, never on a
        // manual buy. The higher entry also re-arms break-even and
        // trailing against it on the next cycle, so the added size
        // manages exactly like the opening leg.
        const addsSoFar = Number(t.adds) || 0;
        const pyramidOn = deskCfg.pyramid === true;
        // pyramiding pays from the book's own money: a dollar book spends its
        // dollar cash, a Bitcoin book its bitcoin. A BTC-quoted position names
        // its entry, stop and target in BTC, so its leg is converted at this
        // cycle's rate — every book adds to the pairs it actually trades.
        const addQuote = posQuote;
        const addRate = addQuote === "BTC" ? btcUsdNow : 1;
        if (
          pyramidOn && addRate > 0 && t.manual !== true && !t.scaled && addsSoFar < 2 &&
          // an imported holding is not the bot's entry: it adds to its own trade only
          !(t.imported === true || t.pattern === "long/imported")
        ) {
          // the 1.5% add trigger is baked into the bot; a saved value from the
          // old panel is ignored
          const trigger = 1.5;
          const origSize = (Number(t.size_usd) || 0) / (1 + 0.5 * addsSoFar);
          const addSize = round(origSize * 0.5, 2);
          // the leg in the money the book spends: dollars, or BTC on a Bitcoin
          // book. This is also what its pair's order is placed in.
          const addSpend = round(addSize / addRate, 8);
          // what the book has left to pay for it, and what its ceiling leaves
          // room for: a paper add never overdraws its own cash, and a live leg
          // never pushes the Bitcoin book past the cap its rules set. The live
          // desk spends the exchange's money, so the paper cash is never its
          // funding gate — its own checks are above.
          const bookCash = isRealPos ? Infinity : (addQuote === "BTC" ? btcCash : cash);
          const capLeft =
            isRealPos && addQuote === "BTC" && btcLiveCapUsd > 0
              ? btcLiveCapUsd - btcLiveDeployedUsd
              : Infinity;
          if (
            gainPct >= trigger && origSize >= 10 && addSize >= 5 &&
            bookCash >= addSize && capLeft >= addSize
          ) {
            let ok = true;
            let fill = price;
            if (isRealPos) {
              ok = false;
              // a dollar leg is funded from the account's quote cash; a Bitcoin
              // leg is funded from the account's bitcoin, which the venue itself
              // checks when it takes the order
              const funded =
                addQuote === "BTC" || (quoteLeft >= addSize * 1.01 && liveBudget >= addSize);
              if (live.conn != null && liveVerified && !isBackedOff(connRow) && funded) {
                // the leg is its own intent: the trade, which add leg it is and
                // the size it spends, so a retried add is never a second leg
                const add = await sendWithIntent(
                  base44,
                  {
                    desk: "live",
                    book: addQuote === "BTC" ? "BTC" : "USD",
                    symbol: t.symbol,
                    side: side === "short" ? "sell" : "buy",
                    purpose: "add",
                    identity: `add:${t.id}:${addsSoFar + 1}`,
                    amount: addSize,
                    trade_id: t.id,
                    exchange: live.conn.exchange,
                    created_by_id: t.created_by_id,
                  },
                  (clientId) =>
                    placeMarketOrder(live.conn, {
                      symbol: t.symbol,
                      side: side === "short" ? "sell" : "buy",
                      clientId,
                      // which book is adding: a Bitcoin-book leg spends the
                      // account's bitcoin and a dollar leg its dollar cash.
                      // Without this the order was read as the dollar book's,
                      // so a Bitcoin-book add named a BTC market for the
                      // dollar book and every one of them was refused
                      book: addQuote === "BTC" ? "BTC" : "USD",
                      // a Bitcoin market is bought with bitcoin: the venue is given
                      // the leg in BTC, while the desk keeps counting in dollars
                      ...(addQuote === "BTC"
                        ? { usd: addSpend, quantity: round(addSpend / price, 8), price, quote: "BTC" }
                        : { usd: addSize, price }),
                      ...(side === "short" ? { margin: true, leverage: deskEng.leverage } : {}),
                    }),
                );
                if (add.ok) {
                  fill = add.avg_price || price;
                  if (addQuote !== "BTC") {
                    liveBudget -= addSize;
                    quoteLeft -= addSize * 1.005;
                  }
                  ok = true;
                } else {
                  console.log("pyramid order refused for " + t.symbol + ": " + (add.message || "unknown"));
                }
              } else {
                console.log("pyramid skipped for " + t.symbol + ": live desk not ready or over budget");
              }
            } else if (addQuote === "BTC") {
              btcCash -= addSize;
            } else {
              cash -= addSize;
            }
            if (ok) {
              const addQty = round(addSpend / fill, 8);
              const newQty = round((Number(t.quantity) || 0) + addQty, 8);
              const newEntry = round(
                ((entry * (Number(t.quantity) || 0)) + fill * addQty) / newQty,
                8,
              );
              entry = newEntry;
              t.entry_price = newEntry;
              t.quantity = newQty;
              t.size_usd = round((Number(t.size_usd) || 0) + addSize, 2);
              t.adds = addsSoFar + 1;
              updates.entry_price = newEntry;
              updates.quantity = newQty;
              updates.size_usd = t.size_usd;
              updates.adds = t.adds;
              // the leg joined at this cycle's bitcoin price and the size was
              // converted at it: exit P&L must translate at that rate, not the
              // older one the opening leg was sized with
              if (addQuote === "BTC") updates.exit_fx_usd = round(addRate, 8);
              await base44.entities.Alert.create({
                symbol: t.symbol,
                title: `${t.symbol} pyramided`,
                message: `Add ${t.adds} of 2: ${
                  addQuote === "BTC" ? `${round(addSpend, 8)} BTC` : `${round(addSize, 2)} USD`
                } joined at ${round(fill, 8)} — the position now runs ${round(t.size_usd, 2)} USD with its entry at ${round(newEntry, 8)}.`,
                mode: isRealPos ? "live" : "paper",
                kind: "bot_open",
                severity: "info",
                trade_id: t.id,
              });
            }
          }
        }

        // a surviving position the sentiment pass below re-reads
        sentinel.push(t);
        // mark-to-market writes are batched after the loop: one bulk write
        // instead of one per position keeps us under the entity rate limit
        if (Object.keys(updates).length) pendingMarks.push({ id: t.id, ...updates });
        const qty = Number(t.quantity) || 0;
        const size = Number(t.size_usd) || 0;
        const unrealInQuote = side === "long" ? (price - entry) * qty : (entry - price) * qty;
        const unreal = toUsd(unrealInQuote, posQuote, posFx);
        const travelled = side === "long" ? price - entry : entry - price;
        const goal = target ? Math.abs(target - entry) : 0;
        positions.push({
          id: t.id,
          symbol: t.symbol,
          name: t.name,
          image: t.image,
          side,
          mode: t.mode || "paper",
          entry_price: entry,
          // the position's own quote, as above: a BTC-market position reads in
          // bitcoin, a dollar one in dollars
          current_price: round(price, 8),
          // a top pick's stop is its own plan's (pickExit.ts), shown beside the
          // per-trade loss cap below rather than in the scan's stop_price
          stop_price: pick ? 0 : round(stop, 8),
          target_price: target,
          // the floor a top pick's exit runs to: the desk's per-trade loss cap
          // (singleExit's pick), never a stop level. Copied for the card
          ...(pick ? { max_loss_pct: Number(deskCfg.max_trade_loss_pct) || 0, pick_stop: pickX ? round(pickX.stop, 8) : 0, pick_target: Number(t.pick_target) || null, pick_deadline_at: t.pick_deadline_at || null, pick_max_hold_hours: pickX ? pickX.maxHoldHours : 0 } : {}),
          // the level the profit lock is holding on a top pick, so its card names
          // the exit that owns it
          ...(pick && decision.lock_stop > 0 ? { lock_price: round(decision.lock_stop, 8) } : {}),
          size_usd: size,
          pnl_usd: round(unreal),
          pnl_pct: size ? round((unreal / size) * 100) : 0,
          progress_pct: goal ? round(Math.max(0, Math.min(100, (travelled / goal) * 100))) : 0,
          quote_asset: posQuote,
          // how many add legs joined the opening position, so the desk shows
          // what pyramiding has done instead of leaving it invisible
          adds: Number(t.adds) || 0,
          // what opened it, copied on the row the desk reads: the plan's own
          // flags for an older trade, the recorded source for a new one
          v3: t.v3_algo === true,
          entry_source: t.entry_source || null,
          manual: t.manual === true,
          imported: t.imported === true,
        });
      }
    }

    if (pendingMarks.length)
      await base44.entities.Trade.bulkUpdate(pendingMarks.slice(0, 500));

    // signals age out: a setup older than a day is no longer actionable
    if (!light && !dryRun) {
      await base44.asServiceRole.entities.Signal
        .updateMany(
          {
            status: "new",
            detected_at: { $lt: new Date(Date.now() - 24 * 3600 * 1000).toISOString() },
          },
          { $set: { status: "expired" } },
        )
        .catch(() => {});
    }

    // ---- sentiment watch: re-read every surviving position's chart so a
    // market turn is caught between stops. When the same engine that picked
    // the trade now favors the other side with conviction, the position is
    // closed (reason "flipped") and the capital is free for the next scan.
    // sentiment watch runs per desk: each desk re-reads the charts behind its
    // own open positions with its own toggle, timeframe and engine stack
    const sentimentReads = new Map(); // "desk:symbol" -> fresh analysis
    const sentimentPass = async (desk, view, trades) => {
      if (view.sentiment_watch === false || !trades.length) return;
      const moves = coins
        .map((c) => c.change24h)
        .filter((v) => Number.isFinite(v))
        .sort((a, b) => a - b);
      const medianChange24h = moves.length ? moves[Math.floor(moves.length / 2)] : 0;
      const tf = view.timeframe || "1h";
      for (const group of chunk([...new Set(trades.map((t) => t.symbol))], 6)) {
        const settled = await Promise.allSettled(
          group.map((s) => fetchCandles(s, tf, 300)),
        );
        settled.forEach((res, i) => {
          if (res.status !== "fulfilled" || !res.value) return;
          const coin = priceMap.get(group[i]);
          if (!coin) return;
          const row = analyzeCoin(coin, res.value, {
            medianChange24h,
            dailyTargetPct: Number(view.daily_target_pct) || 2,
            barsPerDay:
              { "15m": 96, "1h": 24, "4h": 6, "12h": 2, "1d": 1, "1w": 1 / 7, "1M": 1 / 30 }[tf] || 24,
            confluenceV2: view.confluence_v2 !== false,
            // the sentiment read is the scanner's, so it reads the measured
            // direction on the same two timeframes the scan does
            timeframe: tf,
          });
          if (row) sentimentReads.set(`${desk}:${group[i]}`, row);
        });
      }
    };
    stage = "sentiment";
    if (!light) {
      // each book re-reads its own positions with its own sentiment settings
      const onReal = (t) => (t.mode || "paper") === "real";
      const onBtc = (t) => quoteOf(t.quote_asset) === "BTC";
      await sentimentPass("paper", paperView, sentinel.filter((t) => !onReal(t) && !onBtc(t)));
      await sentimentPass("paperbtc", paperBtcView, sentinel.filter((t) => !onReal(t) && onBtc(t)));
      await sentimentPass("live", liveView, sentinel.filter((t) => onReal(t) && !onBtc(t)));
      await sentimentPass("livebtc", liveBtcView, sentinel.filter((t) => onReal(t) && onBtc(t)));
    }
    for (const t of sentinel) {
      // manual buys trade the sell logic only: stops, targets and trailing —
      // never a sentiment flip or a thesis-decay close
      if (t.manual === true) continue;
      // a top pick's exit is the profit lock on the way up and the desk's
      // per-trade loss cap on the way down (singleExit's pick): a chart flip
      // or a decayed thesis never closes one
      if (isTopPick(t)) continue;
      const row = sentimentReads.get(`${(t.mode || "paper") === "real" ? "live" : "paper"}${quoteOf(t.quote_asset) === "BTC" ? "btc" : ""}:${t.symbol}`);
      if (!row) continue;
      const side = t.side === "short" ? "short" : "long";
      // ---- the profit lock dominates every other exit on a book that has it on:
      // the owner's own instruction, because it made the good money. A run whose
      // lock has armed is not re-read and flipped out of here — its stop has
      // already been raised to keep the booked share, so only that stop, the
      // per-trade loss cap or the lock's own end can close it. A book that
      // leaves the lock off keeps this pass exactly as it was.
      const posLockView =
        quoteOf(t.quote_asset) === "BTC"
          ? ((t.mode || "paper") === "real" ? liveBtcView : paperBtcView)
          : ((t.mode || "paper") === "real" ? liveView : paperView);
      const posLock = lockSettings(posLockView);
      // dormant until it arms: a run the lock has taken over is not re-read and
      // flipped out, but one that has not armed is managed by every other exit
      // exactly as before
      if (
        posLock.lockOn &&
        lockArmed({
          side,
          entry: Number(t.entry_price) || 0,
          // the best price the trade reached, whichever field carries it
          peak: lockPeak(t, toQuote(Number(priceMap.get(t.symbol)?.price) || 0, t.quote_asset, btcUsdNow)),
          armPct: posLock.lockArmPct,
        })
      ) {
        continue;
      }
      const flipped =
        side === "long"
          ? row.side === "short" && row.score >= 65
          : row.side === "long" && row.score >= 65;
      // thesis decay: an underwater trade whose fresh read barely still
      // supports its own side is closed instead of drifting down to the stop
      const ownScore = side === "long" ? row.long_score : row.short_score;
      const livePrice = Number(priceMap.get(t.symbol)?.price) || 0;
      // the thesis check compares like with like: a Bitcoin position's price is in bitcoin
      const livePriceQuote = toQuote(livePrice, t.quote_asset, btcUsdNow);
      const entryPrice = Number(t.entry_price) || 0;
      const weakened =
        entryPrice && livePriceQuote
          ? (side === "long" ? livePriceQuote < entryPrice : livePriceQuote > entryPrice) &&
            ownScore != null &&
            ownScore < 45
          : false;
      if (!flipped && !weakened) continue;
      const flipUsd = Number(row.price) || livePrice || 0;
      if (!flipUsd) continue;
      // the fresh read is priced in USD; a BTC-quoted position closes on its own
      // market, so the price it closes at is the pair's
      const flipQuote = t.quote_asset === "BTC" ? "BTC" : "USD";
      const flipFx = flipQuote === "BTC" ? btcUsdNow : 1;
      const flipPrice = flipQuote === "BTC" ? (flipFx > 0 ? flipUsd / flipFx : 0) : flipUsd;
      if (!(flipPrice > 0)) continue;
      const reason = flipped ? "flipped" : "weakened";
      const trailing = pendingMarks.find((m) => m.id === t.id);
      const ok = await closeOut(t, side, flipPrice, reason, trailing || {}, (pnl, pnlPct) => ({
        kind: "bot_close",
        message: flipped
          ? `Sentiment flipped on the ${config.timeframe || "1h"} chart: the read now favors ${row.side} (score ${row.score}). Closed at ${round(flipPrice, 8)}. P&L ${round(pnl)} USD.`
          : `Thesis weakened on the ${config.timeframe || "1h"} chart: the ${side} read fell to ${ownScore} while the trade is underwater. Closed at ${round(flipPrice, 8)}. P&L ${round(pnl)} USD.`,
      }));
      if (ok) {
        const idx = pendingMarks.findIndex((m) => m.id === t.id);
        if (idx >= 0) pendingMarks.splice(idx, 1);
      }
    }

    // ---- look for new entries. The two desks qualify setups by their own
    // rules: the live leg scores against the live rules and fires real
    // orders, the paper leg trades the paper rules with paper cash. The
    // scan itself stays shared — one board, two rule sets read from it.
    const closedIds = new Set(closed.map((c) => c.id));
    const stillOpen = openTrades.filter((t) => !closedIds.has(t.id));
    // each currency is its own book on its desk. The dollar counts below are
    // the dollar book's, and the Bitcoin book counts itself: a BTC position
    // never takes a dollar slot, and a dollar position never fills one.
    const liveOpenCount = stillOpen.filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "USD").length;
    const paperOpenCount = stillOpen.filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "USD").length;
    const liveBtcOpen = stillOpen.filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC").length;
    const paperBtcOpen = stillOpen.filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "BTC").length;
    const openCount = stillOpen.length;
    // one open position per coin per book, and nowhere else. The four books are
    // four markets on four bankrolls: whichever rule finds a coin first opens
    // it, and none of the others opens it again while it is open there.
    // Pyramiding is not a second trade — it adds a leg to the open position.
    const openBooks = {
      "paper:USD": openSymbolsFor(stillOpen, "paper", "USD"),
      "live:USD": openSymbolsFor(stillOpen, "live", "USD"),
      "paper:BTC": openSymbolsFor(stillOpen, "paper", "BTC"),
      "live:BTC": openSymbolsFor(stillOpen, "live", "BTC"),
    };
    const openSetFor = (desk, btc = false) => openBooks[`${desk}:${btc ? "BTC" : "USD"}`];
    const paperMaxOpen = Math.max(1, Number(config.max_open_positions) || 8);
    const liveMaxOpen = Math.max(1, Number(lrVal("max_open_positions", 8)) || 8);
    // each Bitcoin book's own slots
    const paperBtcMaxOpen = Math.max(1, Number(paperBtcView.max_open_positions) || 8);
    const liveBtcMaxOpen = Math.max(1, Number(liveBtcView.max_open_positions) || 8);
    const opened = [];
    const proposed = [];
    let eligibleCount = null;
    let board = { rows: [], scannedCount: 0, universeCount: coins.length, summary: null, medianChange24h: 0, source: "cache" };
    // whether this pass actually read a board: a light pass reads none, and
    // reporting "0 coins scanned" for it made an idle-looking desk out of one
    // that had simply refreshed
    let scannedNow = false;
    let scanLog = null;
    let v3Summary = null;
    // the Bitcoin market's own board and V3 read, declared at the cycle's own
    // scope so the response can report them whether or not the scan ran
    let btcBoard = null;
    // the live Bitcoin book's own board, when its scan settings differ
    let liveBtcBoard = null;
    let btcV3Summary = null;
    // the harmonic pattern tool's own report: a strategy beside V3, not inside
    // it, so it keeps its own counters and its own failures
    let harmonicSummary = null;
    let harmonicBtcSummary = null;
    // BTC's own daily trend as the V3 gate read it this cycle: copied onto
    // every trade opened under it, so a closed setup can be read in the market
    // it actually lived in rather than in today's
    let btcAbove200d = null;
    // Bitcoin's share of the board and which way it moved over the day, as
    // this cycle read it. Declared here so the response reports it whether or
    // not the entry block ran — a light cycle reads no board and leaves it null
    let dominance = null;
    // why the live Bitcoin book could not open an entry this pass — the desk
    // shows this line instead of leaving a book that never trades unexplained
    let btcBlocked = null;
    // and the paper Bitcoin book's, in the same words: it has no desk card of
    // its own for this, so without it an idle paper BTC book reads as broken
    let paperBtcBlocked = null;
    // what the live Bitcoin book may actually deploy this pass — its share of
    // the spot Bitcoin, under its own cap — so the desk shows the figure the
    // entries are sized from beside the holding it comes out of
    let liveBtcSpendable = null;
    // every Bitcoin-market long on the board and what became of it this pass:
    // the bar it was measured against, its score, and the step that took it or
    // stopped it. The desk shows this so a quiet book is never a guess — and so
    // the bar it uses is the one on the rules page, visible beside the scores
    let btcPicks: any[] | null = null;
    // and the paper Bitcoin book's own list, in the same words: its desk has no
    // pick card of its own, so without it a quiet paper BTC book is a guess
    let paperBtcPicks: any[] | null = null;
    // portfolio risk state for the paper desk: filled in when this cycle
    // actually looks for entries, surfaced in the response for the bot page
    let paperRisk = null;
    // the paper Bitcoin book's own brakes, computed from its own trades
    let btcRisk: any = null;
    // the live desk's brakes: the same thresholds as every other book, measured
    // from the live account's own baseline. Filled in when this cycle looks for
    // entries, and surfaced in the response
    let liveRisk: any = null;
    let liveBtcRisk: any = null;
    let liveClosedAll: any[] = [];
    // the guarded stages' failure reasons, reported for the page. They are
    // declared here, not inside the scan block below, because the cycle's
    // response reads them whether or not that block ran: a light cycle — the
    // desk's cheap refresh — skips the block, so the read threw
    // "riskError is not defined" and took the whole call down with a 500.
    let riskError = null;
    let v3Error = null;
    // why the live desk could not fire an entry, for the page. Declared here for
    // the same reason as the two above: the response reads it whether or not the
    // scan block ran, and a light cycle skips that block
    let liveEntryBlocked = null;

    const scanGateOpen =
      paperOpenCount < paperMaxOpen ||
      (btcMarketsOn(paperView) && paperBtcOpen < paperBtcMaxOpen) ||
      (live.conn != null && liveVerified &&
        (liveOpenCount < liveMaxOpen || (btcMarketsOn(liveView) && liveBtcOpen < liveBtcMaxOpen)));

    stage = "scan";
    if (!light && config.mode !== "off" && scanGateOpen && !cycleInFlight && (dryRun || claimConfirmed)) {
      const watch = asArray(await base44.entities.Watchlist.list({ limit: 60 }));
      // when real orders are on, only scan coins the connected exchange
      // actually lists — anything else could never be bought there
      // scan only markets the account's funding currency can actually settle
      const listed = live.conn ? await fetchListedSymbols(live.conn, funding ? [funding.asset] : null) : null;
      if (listed) eligibleCount = listed.size;
      // a symbol whose order just failed is left alone for an hour: every
      // refused signed order still counts toward the exchange's temporary
      // lockout, so re-firing into the same refusal each cycle never happens.
      // The hold is per book: a refusal on a Bitcoin market says nothing about
      // the same coin's dollar market, and the other way round, so each book
      // holds back only the coins its own orders failed on. An alert saved
      // before its book was recorded reads as the dollar book it defaulted to.
      const failedAlerts = asArray(
        await base44.entities.Alert.filter(
          {
            created_by_id: config.created_by_id,
            kind: "order_failed",
            mode: "live",
            created_date: { $gte: new Date(Date.now() - 60 * 60000).toISOString() },
          },
          { limit: 50 },
        ),
      );
      const failedDollar = failedAlerts
        .filter((a) => quoteOf(a.quote_asset) !== "BTC")
        .map((a) => a.symbol);
      const failedBtc = failedAlerts
        .filter((a) => quoteOf(a.quote_asset) === "BTC")
        .map((a) => a.symbol);
      board = await scanBoard({
        timeframe: config.timeframe || "1h",
        scope: config.market_cap_scope || "all",
        count: 60,
        dailyTargetPct: Number(config.daily_target_pct) || 2,
        extraSymbols: watch.map((w) => w.symbol),
        ...(listed ? { onlySymbols: listed } : {}),
        confluenceV2: config.confluence_v2 !== false,
        // this desk's own board order: score by default, the read when it asks
        sortBy: String(config.board_sort || "read_long"),
        feed: scanVenue,
      });
      scannedNow = true;
      // the live desk scans its own board when its scan settings differ from
      // the paper desk's — separate desks, separate scans; matching settings
      // share one board so the cycle never scans the market twice needlessly
      const liveScanDiffers =
        String(liveView.timeframe || "1h") !== String(config.timeframe || "1h") ||
        String(liveView.market_cap_scope || "all") !== String(config.market_cap_scope || "all") ||
        String(liveView.board_sort || "read_long") !== String(config.board_sort || "read_long") ||
        (liveView.confluence_v2 !== false) !== (config.confluence_v2 !== false);
      let liveBoard = board;
      if (live.conn != null && liveVerified && liveScanDiffers) {
        liveBoard = await scanBoard({
          timeframe: liveView.timeframe || "1h",
          scope: liveView.market_cap_scope || "all",
          count: 60,
          dailyTargetPct: Number(lrVal("daily_target_pct", 2)) || 2,
          extraSymbols: watch.map((w) => w.symbol),
          ...(listed ? { onlySymbols: listed } : {}),
          confluenceV2: liveView.confluence_v2 !== false,
          sortBy: String(liveView.board_sort || "read_long"),
          feed: scanVenue,
        });
      }

      // ---- the BTC-quoted board: Kraken's Bitcoin markets, scanned by the same
      // engine, so the desk's own tools read them — the same score gates, the
      // same V3 daily gates, the same top-pick option, the same exits. A BTC
      // pair's levels are in bitcoin, which is what its position, stop, target
      // and fills work in; its dollar figures come through the rate recorded at
      // the cycle. One board answers both desks, because the scan settings are
      // the desk's own and the bars ignore the desk.
      const btcBoardWanted =
        btcFeed != null && btcUsdNow > 0 && (btcMarketsOn(paperView) || btcMarketsOn(liveView));
      // every connected venue's BTC pairs answer the BTC books, not just the
      // one chosen for live orders: the paper book has nothing to settle and
      // must not be narrowed by a live account's listing feed
      const btcListed = btcBoardWanted ? await resolveBtcSymbols(base44, config) : null;
      if (btcBoardWanted) {
        try {
          btcBoard = await scanBoard({
            timeframe: paperBtcView.timeframe || "1h",
            scope: paperBtcView.market_cap_scope || "all",
            count: 60,
            dailyTargetPct: Number(paperBtcView.daily_target_pct) || 2,
            // a watchlist coin without a BTC pair must never widen this board
            extraSymbols: [],
            // an empty set means the listing read found nothing, not that
            // nothing is listed: honouring it would blank the whole book
            ...(btcListed && btcListed.size ? { onlySymbols: btcListed } : {}),
            confluenceV2: paperBtcView.confluence_v2 !== false,
            sortBy: String(paperBtcView.board_sort || "read_long"),
            feed: btcFeed,
            quote: "BTC",
            btcUsd: btcUsdNow,
          });
        } catch (err) {
          // a BTC board failure costs the BTC book, never the cycle
          btcBoard = null;
          console.log(`BTC market board failed: ${String((err && err.message) || err)}`);
        }
      }

      // the live Bitcoin book scans its own board when its scan settings differ
      // from the paper Bitcoin book's; matching settings share one board
      const btcSameScan = (a, b) =>
        String(a.timeframe || "1h") === String(b.timeframe || "1h") &&
        String(a.market_cap_scope || "all") === String(b.market_cap_scope || "all") &&
        (a.confluence_v2 !== false) === (b.confluence_v2 !== false) &&
        (Number(a.daily_target_pct) || 2) === (Number(b.daily_target_pct) || 2);
      liveBtcBoard = btcBoard;
      // the live Bitcoin book's board follows its scan settings alone: the venue
      // and the key decide the fill at the order, never which coins it reads
      if (btcBoard && btcMarketsOn(liveView) && !btcSameScan(paperBtcView, liveBtcView)) {
        try {
          liveBtcBoard = await scanBoard({
            timeframe: liveBtcView.timeframe || "1h",
            scope: liveBtcView.market_cap_scope || "all",
            count: 60,
            dailyTargetPct: Number(liveBtcView.daily_target_pct) || 2,
            extraSymbols: [],
            ...(btcListed && btcListed.size ? { onlySymbols: btcListed } : {}),
            confluenceV2: liveBtcView.confluence_v2 !== false,
            sortBy: String(liveBtcView.board_sort || "read_long"),
            feed: btcFeed,
            quote: "BTC",
            btcUsd: btcUsdNow,
          });
        } catch (err) {
          liveBtcBoard = null;
          console.log(`BTC live board failed: ${String((err && err.message) || err)}`);
        }
      }

      // cooldowns are per desk: each desk leaves its own closed trades alone
      // for its own cooldown, both with the 30-minute churn floor that keeps
      // a trade the stagnant rule just cut from being re-entered at once
      const reentryMs = 30 * 60000;
      const paperCooldownMs = (Number(config.cooldown_minutes) || 120) * 60000;
      const liveCooldownMs = (Number(lrVal("cooldown_minutes", 120)) || 120) * 60000;
      const paperBtcCooldownMs = (Number(paperBtcView.cooldown_minutes) || 120) * 60000;
      const liveBtcCooldownMs = (Number(liveBtcView.cooldown_minutes) || 120) * 60000;
      const since = new Date(Date.now() - Math.max(paperCooldownMs, liveCooldownMs, paperBtcCooldownMs, liveBtcCooldownMs, reentryMs)).toISOString();
      const recent = await readAll({ closed_at: { $gte: since } });
      // proposals block their symbol while pending — but only fresh ones:
      // proposals left over from an approve-mode era (never acted on) blocked
      // their symbols forever and silently killed re-entries on both desks
      const pending = (await readAll({ status: "proposed" })).filter(
        (t) => (t.created_date || "") >= new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
      );
      // proposals block their own desk only: a live proposal must not freeze the
      // paper desk's symbol, and the other way around. They block their own book
      // too: this is the dollar book's list, so a proposal on a Bitcoin market
      // is left to the Bitcoin books, whose lists below read it with the quote.
      const pendingLive = pending
        .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) !== "BTC")
        .map((t) => t.symbol);
      const pendingPaper = pending
        .filter((t) => (t.mode || "paper") !== "real" && quoteOf(t.quote_asset) !== "BTC")
        .map((t) => t.symbol);
      const blockedLive = new Set([
        // the dollar book only: a Bitcoin-book position on the same coin is a
        // different market, and never blocks this book's entry
        ...stillOpen
          .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) !== "BTC")
          .map((t) => t.symbol),
        ...recent
          .filter((t) => {
            if ((t.mode || "paper") !== "real" || quoteOf(t.quote_asset) === "BTC") return false;
            const closedMs = t.closed_at ? Date.parse(t.closed_at) : 0;
            const window = t.exit_reason === "time" ? reentryMs : liveCooldownMs;
            return Date.now() - closedMs < window;
          })
          .map((t) => t.symbol),
        ...pendingLive,
        ...failedDollar,
      ]);
      const blockedPaper = new Set([
        // the dollar book only, as above
        ...stillOpen
          .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) !== "BTC")
          .map((t) => t.symbol),
        ...recent
          .filter((t) => {
            if ((t.mode || "paper") === "real" || quoteOf(t.quote_asset) === "BTC") return false;
            const closedMs = t.closed_at ? Date.parse(t.closed_at) : 0;
            const window = t.exit_reason === "time" ? reentryMs : paperCooldownMs;
            return Date.now() - closedMs < window;
          })
          .map((t) => t.symbol),
        ...pendingPaper,
      ]);
      // the Bitcoin book keeps its own cooldowns, its own proposals and its own
      // blocked symbols: a dollar close on a coin says nothing about its Bitcoin
      // market, and the other way round
      const blockedLiveBtc = new Set([
        ...stillOpen
          .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC")
          .map((t) => t.symbol),
        ...recent
          .filter((t) => {
            if ((t.mode || "paper") !== "real" || quoteOf(t.quote_asset) !== "BTC") return false;
            const closedMs = t.closed_at ? Date.parse(t.closed_at) : 0;
            const window = t.exit_reason === "time" ? reentryMs : liveBtcCooldownMs;
            return Date.now() - closedMs < window;
          })
          .map((t) => t.symbol),
        ...pending
          .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC")
          .map((t) => t.symbol),
        ...failedBtc,
      ]);
      const blockedPaperBtc = new Set([
        ...stillOpen
          .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "BTC")
          .map((t) => t.symbol),
        ...recent
          .filter((t) => {
            if ((t.mode || "paper") === "real" || quoteOf(t.quote_asset) !== "BTC") return false;
            const closedMs = t.closed_at ? Date.parse(t.closed_at) : 0;
            const window = t.exit_reason === "time" ? reentryMs : paperBtcCooldownMs;
            return Date.now() - closedMs < window;
          })
          .map((t) => t.symbol),
        ...pending
          .filter((t) => (t.mode || "paper") !== "real" && quoteOf(t.quote_asset) === "BTC")
          .map((t) => t.symbol),
      ]);

      // One position per coin. A book may hold ADA/USD or ADA/USDT, never both:
      // the two quotes are the same coin and therefore one wager, and the
      // measured cost of allowing both was 25 trades and $11,880 with seven
      // points more drawdown (vps/PORTFOLIO_RESULTS.md). The books stay
      // separate — a Bitcoin position never blocks a dollar one — because they
      // are different markets on different money. Cooldowns and blocked symbols
      // stay per symbol: this rule is about positions, which is what was priced.
      const heldBase = (desk, btc, symbol) => {
        const base = baseAsset(symbol);
        if (!base) return false;
        const real = desk === "live";
        const wantBtc = btc === true;
        const matches = (t) => {
          if (!t) return false;
          if (((t.mode || "paper") === "real") !== real) return false;
          return (quoteOf(t.quote_asset) === "BTC") === wantBtc;
        };
        for (const t of stillOpen) if (matches(t) && baseAsset(t.symbol) === base) return true;
        for (const t of pending) if (matches(t) && baseAsset(t.symbol) === base) return true;
        for (const o of opened) {
          if ((o.mode === "real") !== real) continue;
          if ((String(o.quote || "USD").toUpperCase() === "BTC") !== wantBtc) continue;
          if (baseAsset(o.symbol) === base) return true;
        }
        return false;
      };

      // Where each coin's move sits in its own leg distribution, read on the
      // same daily bars V3 uses (shared/legs.ts). It orders entries only: when
      // more setups fire than a book has slots, the earliest-leg one goes first.
      // Measured on 13 years of daily bars: $58,868 against $46,340 on the same
      // 269 trades, better in train, validation and out of sample
      // (vps/LEG_RESULTS.md). Unknown reads sit in the middle and change nothing.
      const legPctBySymbol = new Map();
      const btcLegPctBySymbol = new Map();
      // Two V3 setups are ordered by leg position; anything else keeps the score
      // order it had, so this changes only the comparison that was measured
      const byLegThenScore = (a, b) => {
        const av = a && a.leg_pct;
        const bv = b && b.leg_pct;
        if (av != null && bv != null && Number.isFinite(Number(av)) && Number.isFinite(Number(bv))) {
          const diff = Number(av) - Number(bv);
          if (diff) return diff;
        }
        return (Number(b && b.score) || 0) - (Number(a && a.score) || 0);
      };

      // trading style bends the rules without touching what the user saved:
      // timid waits for stronger setups with less at stake, aggressive
      // accepts more setups and stakes more to reach the goal faster
      // trading style bends each desk's rules without touching what the user
      // saved: timid waits for stronger setups with less at stake, aggressive
      // accepts more setups and stakes more to reach the goal faster
      const styleRiskFor = (style) => (style === "timid" ? 0.75 : style === "aggressive" ? 1.4 : 1);
      // BTC's 24h move, kept as the tape a setup was born in for its
      // context: it gates nothing now that the champion layer is gone
      const btcChange = (coins.find((c) => c.symbol === "BTC") || {}).change24h ?? null;
      // Bitcoin's share of the board, and which way it moved over the last day,
      // read from the market caps the scan already carries. The reading is kept
      // on the desk so tomorrow's cycle has something to measure against; a dry
      // run writes nothing, and a venue feed carries no caps at all.
      dominance = await readDominance(dryRun ? null : base44.asServiceRole, coins);
      const liveSlots = Math.max(1, liveMaxOpen - liveOpenCount);
      // ---- portfolio risk controls (shared/risk.ts). Everything here is a
      // restriction: a drawdown brake, a daily loss halt, a losing-streak
      // reduction and a concentration cap, computed from the paper desk's own
      // closed trades. The live desk keeps its existing caps (live_cap_usd and
      // the per-trade loss guard): it has no stored equity baseline, so a
      // drawdown measured there would be measuring nothing. Wiring it needs
      // one, and that is a separate change.
      //
      // A failure here must not kill the cycle: it fails closed instead —
      // no new paper entries — and the reason is returned for the page.
      riskError = null;
      try {
        const riskWindow = await readAll({
          status: "closed",
          closed_at: { $gte: new Date(Date.now() - 180 * 86400000).toISOString() },
        });
        const paperClosed = riskWindow
          .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "USD")
          .sort((a, b) => String(b.closed_at || "").localeCompare(String(a.closed_at || "")));
        const btcClosed = riskWindow
          .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "BTC")
          .sort((a, b) => String(b.closed_at || "").localeCompare(String(a.closed_at || "")));
        const riskDayStart = Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
        // one function, run over one book's trades and one book's bankroll: a
        // dollar drawdown can not stop a Bitcoin entry, or the other way round.
        // The rules panel is what decides entries and size: no threshold outside
        // it — a drawdown, a day's loss or a losing streak — blocks a trade or
        // halves it, on either desk. The figures are still read and reported, so
        // the desk sees them; they never act.
        const bookState = (rows, bookStart, quote) => {
          const state = riskState({
            starting_balance: bookStart,
            realized_pnl_total: rows.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0),
            realized_pnl_today: rows
              .filter((t) => t.closed_at && Date.parse(t.closed_at) >= riskDayStart)
              .reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0),
            open_size_usd: stillOpen
              .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === quote)
              .reduce((a, t) => a + (Number(t.size_usd) || 0), 0),
            losing_streak: losingStreak(rows),
          });
          // the owner's rules alone decide: the brake is reported neutral
          return { ...state, block_entries: false, size_multiplier: 1 };
        };
        paperRisk = bookState(paperClosed, Number(config.starting_balance) || 10000, "USD");
        btcRisk = bookState(btcClosed, btcStart, "BTC");

        // ---- the live dollar book's brake, on the same thresholds every other
        // book uses (RISK_DEFAULTS). The live account has no stored equity
        // baseline, so the first cycle stores this book's cash plus what its
        // open positions cost, and the moment it started: the brake measures
        // from then on, never from a loss that closed before it existed. A
        // read that cannot seed a baseline leaves the brake off rather than
        // guessing one.
        liveClosedAll = (await readAll({ status: "closed" })).filter((t) => (t.mode || "paper") === "real");
        const liveUsdOpen = stillOpen
          .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "USD")
          .reduce((a, t) => a + (Number(t.size_usd) || 0), 0);
        const liveSeed = seedBaseline(0, spendableQuote, liveUsdOpen);
        let liveStartEquity = Number(config.live_trading_start_usd) || 0;
        let liveSince = config.live_risk_since || "";
        if ((!(liveStartEquity > 0) || !liveSince) && liveSeed.baseline > 0) {
          liveStartEquity = liveSeed.baseline;
          liveSince = liveSince || new Date().toISOString();
          if (!dryRun) {
            await base44.entities.BotConfig.update(config.id, {
              live_trading_start_usd: round(liveStartEquity),
              live_risk_since: liveSince,
            }).catch(() => {});
            config.live_trading_start_usd = liveStartEquity;
            config.live_risk_since = liveSince;
          }
        }
        const liveUsdClosed = liveClosedAll
          .filter((t) => quoteOf(t.quote_asset) === "USD" && (!liveSince || String(t.closed_at || "") >= liveSince))
          .sort((a, b) => String(b.closed_at || "").localeCompare(String(a.closed_at || "")));
        liveRisk = liveStartEquity > 0
          ? {
              ...riskState({
                starting_balance: liveStartEquity,
                realized_pnl_total: liveUsdClosed.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0),
                realized_pnl_today: liveUsdClosed
                  .filter((t) => t.closed_at && Date.parse(t.closed_at) >= riskDayStart)
                  .reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0),
                open_size_usd: liveUsdOpen,
                losing_streak: losingStreak(liveUsdClosed),
              }),
              // the desk's rules alone decide: the live brake is reported neutral
              block_entries: false,
              size_multiplier: 1,
            }
          : null;
      } catch (err) {
        riskError = String((err && err.message) || err);
        console.log(`risk check failed: ${riskError}`);
        // a risk read that broke says so on the desk and changes nothing else:
        // the rules panel decides entries and size, on every desk
        paperRisk = {
          size_multiplier: 1,
          block_entries: false,
          reason: `risk check failed (${riskError})`,
          drawdown_pct: 0,
          realized_pnl_today: 0,
          losing_streak: 0,
          deployed_usd: 0,
        };
        btcRisk = { ...paperRisk };
        liveRisk = { ...paperRisk };
        liveBtcRisk = { ...paperRisk };
      }
      const riskPct = Math.min(
        25,
        (Number(paperView.risk_per_trade_pct) || 4) * styleRiskFor(paperView.trading_style || "mild"),
      ) * (paperRisk.block_entries ? 0 : paperRisk.size_multiplier);

      // the paper Bitcoin book sizes from its own risk and its own brakes, so a
      // dollar drawdown never shrinks a Bitcoin entry, or the other way round
      const btcRiskPct = Math.min(
        25,
        (Number(paperBtcView.risk_per_trade_pct) || 4) * styleRiskFor(paperBtcView.trading_style || "mild"),
      ) * (btcRisk.block_entries ? 0 : btcRisk.size_multiplier);

      // self-teaching: past results per pattern (side x cap tier) nudge scores
      const lessons = await loadLessons(base44);
      const lessonMap = new Map(lessons.map((l) => [l.pattern, l]));

      // smart money: where the top on-chain traders are positioned nudges
      // scores the same way — aligned with their flow, capped at +-5 points
      const smartBias = await loadSmartBias(base44);

      const applyEdges = (rows, quote = "USD") => rows.map((r) => {
        const adj = lessonMap.get(patternFor(r.side, r.market_cap_bucket, quote))?.adj || 0;
        let smartAdj = 0;
        let smartNote = null;
        const smart = smartBias.get(r.symbol);
        if (smart) {
          const total = (smart.long_usd || 0) + (smart.short_usd || 0);
          if (total > 0) {
            const longShare = (smart.long_usd || 0) / total;
            smartAdj = Math.max(-5, Math.min(5, Math.round((longShare - 0.5) * 20)));
            if (r.side !== "long") smartAdj = -smartAdj;
            if (Math.abs(smartAdj) >= 2) {
              const sharePct = Math.round(Math.max(longShare, 1 - longShare) * 100);
              const dir = longShare >= 0.5 ? "long" : "short";
              smartNote = `Smart money net ${dir}: ${sharePct}% of top-trader open size`;
            }
          }
        }
        const scoreAdj = adj + smartAdj;
        const reasons = smartNote && (r.reasons || []).length ? [...r.reasons, smartNote] : r.reasons;
        return scoreAdj || smartNote ? { ...r, score: r.score + scoreAdj, reasons } : r;
      });
      // Bitcoin itself is never a dollar-book trade: the desk keeps its bitcoin
      // in the Bitcoin book, and both books draw on one wallet, so a BTC/USD
      // position would spend dollars on the asset the other book holds as money
      // and sell it back into dollars when it closed. The scan already leaves BTC
      // out of the dollar candidates; this keeps a stale row from reaching the
      // entry path as well.
      const tradable = applyEdges(board.rows).filter((r) => String(r.symbol || "").toUpperCase() !== "BTC");
      const tradableLive = (liveBoard === board ? tradable : applyEdges(liveBoard.rows)).filter(
        (r) => String(r.symbol || "").toUpperCase() !== "BTC",
      );
      // the Bitcoin board's rows take the same score nudges, read from their
      // own book: decisive candles and the market-cap tiers follow the pair's
      // rank on the BTC market, and its lessons are its own
      const btcTradable = btcBoard ? applyEdges(btcBoard.rows, "BTC") : [];
      // the live Bitcoin book's rows: its own board when its scan settings
      // differ, otherwise the same board the paper book reads. What makes a coin
      // fire is the desk's rules, so with the same rules on, both Bitcoin books
      // look at the same candidates. Whether the live account lists the pair,
      // may trade, or can pay for it decides the fill, never the pick — a thin
      // balance or an unverified key must not quietly change which coins the
      // live book chooses, only how many of them it can buy.
      const btcTradableLive =
        liveBtcBoard && liveBtcBoard !== btcBoard
          ? applyEdges(liveBtcBoard.rows, "BTC")
          : btcTradable;

      // ---- correlation cap: eight positions that move together are one bet
      // A book of SOL, ADA and DOT is largely one wager on bitcoin's beta,
      // however many slots it fills. An entry joins the cluster of open positions
      // whose daily chart moves with its own, and is refused when that cluster —
      // the entry's own size included — would take more than its share of the
      // desk's money. The closes come from the scan's own cache, and a chart this
      // cycle cannot read never blocks an entry: a missing price is not evidence.
      const corrCloses = new Map();
      const dailyCloses = async (symbol) => {
        const key = String(symbol || "").toUpperCase();
        if (corrCloses.has(key)) return corrCloses.get(key);
        let closes = null;
        try {
          const candles = await fetchCandles(key, "1d", 60);
          const values = (candles || []).map((c) => Number(c.c) || 0);
          closes = values.filter((c) => c > 0).length >= 25 ? values : null;
        } catch (err) {
          closes = null;
        }
        corrCloses.set(key, closes);
        return closes;
      };
      // the reason an entry is refused, or null to let it through. It never
      // closes, resizes or touches an open position: the stops own that.
      const correlationBlock = async (row, desk, sizeUsd) => {
        const view = desk === "live" ? liveView : paperView;
        const limitPct = Math.max(0, Number(view.correlation_cap_pct ?? 40) || 0);
        if (!(limitPct > 0)) return null;
        const threshold = Math.min(0.95, Math.max(0.2, Number(view.correlation_threshold ?? 0.7) || 0.7));
        const candidate = await dailyCloses(row.symbol);
        if (!candidate) return null;
        const series = new Map([[String(row.symbol || "").toUpperCase(), candidate]]);
        const open = stillOpen
          .filter((t) => (t.mode || "paper") === desk && quoteOf(t.quote_asset) === "USD")
          .map((t) => ({ symbol: t.symbol, size_usd: Number(t.size_usd) || 0 }));
        for (const pos of open) {
          const key = String(pos.symbol || "").toUpperCase();
          if (series.has(key)) continue;
          series.set(key, await dailyCloses(pos.symbol));
        }
        const funds = desk === "live" ? (liveBudgetCap > 0 ? liveBudgetCap : 0) : paperEquityBankroll;
        const verdict = correlationCap({
          symbol: row.symbol,
          sizeUsd,
          open,
          series,
          equity: funds,
          limitPct,
          threshold,
        });
        return verdict.ok ? null : verdict.reason;
      };

      // the margin engine's 3R from entry, on the trade's own side, so the
      // distance is |entry - stop| measured outward. V3 targets nothing, so a
      // book without the margin engine shows its scan's own level.
      const engineTargetFor = (eng) => (r) => {
        const dist = (eng.targetR || 3) * Math.abs(r.entry - r.stop);
        return round(r.side === "long" ? r.entry + dist : r.entry - dist, 8);
      };
      const useEngineTargetFor = (eng) => eng.marginOn;
      const paperEngineTarget = engineTargetFor(paperEngine);
      const liveEngineTarget = engineTargetFor(liveEngine);
      const paperUseEngine = useEngineTargetFor(paperEngine);
      const liveUseEngine = useEngineTargetFor(liveEngine);
      const paperBtcEngineTarget = engineTargetFor(paperBtcEngine);
      const liveBtcEngineTarget = engineTargetFor(liveBtcEngine);
      const paperBtcUseEngine = useEngineTargetFor(paperBtcEngine);
      const liveBtcUseEngine = useEngineTargetFor(liveBtcEngine);
      // ---- V3 algorithm: one board, a third rule set. The daily gates are
      // read once per candidate per cycle (capped, in batches) and answer both
      // desks, because none of them depends on the desk. The candidate list is
      // every scanned symbol, not just the ones the intraday scan calls long:
      // V3 is a daily strategy and must not inherit the 1h side. When BTC's
      // daily trend cannot be read, the regime gate fails closed: no entries.
      const v3DeskOn = { live: v3On(liveView), paper: v3On(paperView) };
      // each desk's own V3 profile: a saved live profile must never be read as
      // the paper desk's, or a paper profile as live or Bitcoin. The daily
      // candles are shared, the gates are not — so evaluate once per desk.
      const v3ProfileOf = (view) => view.v3_profile || "loose";
      const v3EvalsByDesk = { live: new Map(), paper: new Map() };
      const v3Evals = new Map();
      // harmonic patterns found at the price, per symbol: read from the same
      // daily bars, and only ever used to nudge a V3 setup's score
      const harmonicHits = new Map();
      v3Error = null;
      if (v3DeskOn.live || v3DeskOn.paper) {
        try {
          const candidates = new Set();
          for (const r of [...tradable, ...tradableLive]) {
            if (r.symbol) candidates.add(r.symbol);
          }
          const wanted = [...candidates].slice(0, 40);
          const btcDaily = await fetchCandles("BTC", "1d", 260, scanVenue).catch(() => null);
          const btcAbove = btcTrendUp(btcDaily);
          btcAbove200d = btcAbove;
          for (const group of chunk(wanted, 6)) {
            const settled = await Promise.allSettled(
              group.map((s) => fetchCandles(s, "1d", 260, scanVenue)),
            );
            settled.forEach((res, i) => {
              if (res.status !== "fulfilled" || !res.value) return;
              // one leg read per symbol, on the same daily bars the gates read
              legPctBySymbol.set(group[i], legPosition(res.value).pct);
              for (const desk of ["paper", "live"]) {
                const ev = evaluateV3({
                  candles: res.value,
                  btcAboveSma200: btcAbove,
                  profile: v3ProfileOf(desk === "live" ? liveView : paperView),
                });
                v3EvalsByDesk[desk].set(group[i], ev);
              }
              // the summary keeps one combined read, not a per-desk tally
              v3Evals.set(group[i], v3EvalsByDesk.paper.get(group[i]) || v3EvalsByDesk.live.get(group[i]));
              // a harmonic pattern at the price, on the same bars: no extra
              // request, and it can only move this setup's score
              const hit = detectHarmonic({ candles: res.value, atr: (v3EvalsByDesk.paper.get(group[i]) || v3EvalsByDesk.live.get(group[i])).atr });
              if (hit) harmonicHits.set(group[i], hit);
            });
          }
          const gates = { history: 0, entry_signal: 0, liquidity: 0, regime: 0, confluence: 0 };
          let entries = 0;
          for (const ev of v3Evals.values()) {
            if (ev.state === "entry") {
              entries += 1;
              continue;
            }
            const g = ev.gates || {};
            if (!g.history) gates.history += 1;
            else if (!g.entry_signal) gates.entry_signal += 1;
            else if (!g.liquidity) gates.liquidity += 1;
            else if (!g.regime) gates.regime += 1;
            else gates.confluence += 1;
          }
          v3Summary = {
            desks: v3DeskOn,
            candidates: wanted.length,
            evaluated: v3Evals.size,
            entries,
            btc_above: btcAbove,
            gates,
          };
        } catch (err) {
          // a V3 failure costs V3 entries, never the whole cycle
          v3Error = String((err && err.message) || err);
          console.log(`v3 evaluation failed: ${v3Error}`);
          v3Summary = { desks: v3DeskOn, evaluated: 0, entries: 0, error: v3Error };
        }
      }
      // ---- the harmonic pattern tool, as a strategy of its own. It reads the
      // same daily bars the pattern lives on and runs whether or not V3 is on:
      // neither tool gates the other, and a desk may run either, both or
      // neither. A hit V3 already read this cycle is reused here, so the extra
      // cost is only the symbols it did not cover.
      const harmonicDeskOn = {
        live: liveView.harmonic_algo === true,
        paper: paperView.harmonic_algo === true,
      };
      // the pattern read for the tool: the same detector V3 uses, on the daily
      // bars, for every symbol on the board that has no hit yet
      const readHarmonicHits = async (symbols, hits, fetchOne, btcAbove) => {
        const wanted = [...new Set((symbols || []).map((s) => String(s || "")).filter(Boolean))]
          .filter((s) => !hits.has(s))
          .slice(0, 40);
        for (const group of chunk(wanted, 6)) {
          const settled = await Promise.allSettled(group.map((s) => fetchOne(s)));
          settled.forEach((res, i) => {
            if (res.status !== "fulfilled" || !res.value) return;
            // the tool reads the pattern's own shape, not V3's profile: ATR is
            // what sizes the stop, and it is the same whatever profile a desk runs
            const ev = evaluateV3({
              candles: res.value,
              btcAboveSma200: btcAbove === true,
              profile: "loose",
            });
            const hit = detectHarmonic({ candles: res.value, atr: ev.atr });
            if (hit) hits.set(group[i], hit);
          });
        }
        return hits.size;
      };
      if (harmonicDeskOn.live || harmonicDeskOn.paper) {
        try {
          const patterns = await readHarmonicHits(
            [...tradable, ...tradableLive].map((r) => r.symbol),
            harmonicHits,
            (s) => fetchCandles(s, "1d", 260, scanVenue),
            btcAbove200d,
          );
          harmonicSummary = { desks: harmonicDeskOn, patterns };
        } catch (err) {
          // a harmonic failure costs the tool its entries, never the cycle
          harmonicSummary = {
            desks: harmonicDeskOn,
            patterns: 0,
            error: String((err && err.message) || err),
          };
          console.log(`harmonic read failed: ${String((err && err.message) || err)}`);
        }
      }
      // ---- V3 on the Bitcoin markets: the same daily gates, read on the
      // pair's own chart. The one rule that depends on the currency is the
      // liquidity floor, so it is expressed in bitcoin — $5m of BTC-quoted
      // turnover is the same rule as $5m on the dollar book, not a different
      // one. A failure here costs BTC V3 entries, never the cycle.
      // One V3 read per book, on that book's own profile. The read itself is the
      // same whichever desk asked: the venue and the key decide whether an order
      // can be placed, so they are checked at the order and never here, or the
      // live book would lose candidates the paper book keeps.
      const btcV3DeskOn = {
        live: v3On(liveBtcView) && btcMarketsOn(liveView),
        paper: v3On(paperBtcView) && btcMarketsOn(paperView),
      };
      const btcV3EvalsByDesk = { live: new Map(), paper: new Map() };
      const btcV3Evals = new Map();
      // harmonic patterns on the Bitcoin markets' own daily bars, kept apart
      // from the dollar book's: a BTC-quoted chart is a different chart
      const btcHarmonicHits = new Map();
      btcV3Summary = null;
      if ((btcTradable.length || btcTradableLive.length) && (btcV3DeskOn.live || btcV3DeskOn.paper)) {
        try {
          const btcWanted = [...new Set([...btcTradable, ...btcTradableLive].map((r) => r.symbol).filter(Boolean))].slice(0, 40);
          // the liquidity floor is the profile's own, expressed in bitcoin. A
          // loose book trades at $1m, not at V3's $5m default: the floor is a
          // rule the profile sets, and the Bitcoin book must read the same one
          // the dollar book does rather than the constant
          const btcFloorBtc = usdInQuote(v3Profile(v3ProfileOf(paperBtcView)).min_adv_usd, "BTC", btcUsdNow);
          const btcAbove = btcTrendUp(
            await fetchCandles("BTC", "1d", 260, btcFeed).catch(() => null),
          );
          btcAbove200d = btcAbove;
          for (const group of chunk(btcWanted, 6)) {
            const settled = await Promise.allSettled(
              group.map((s) => fetchCandles(s, "1d", 260, btcFeed, "BTC")),
            );
            settled.forEach((res, i) => {
              if (res.status !== "fulfilled" || !res.value) return;
              btcLegPctBySymbol.set(group[i], legPosition(res.value).pct);
              for (const desk of ["paper", "live"]) {
                const profName = v3ProfileOf(desk === "live" ? liveBtcView : paperBtcView);
                const prof = v3Profile(profName);
                const ev = evaluateV3({
                  candles: res.value,
                  btcAboveSma200: btcAbove,
                  minAdvUsd: usdInQuote(prof.min_adv_usd, "BTC", btcUsdNow),
                  profile: profName,
                });
                btcV3EvalsByDesk[desk].set(group[i], ev);
              }
              btcV3Evals.set(group[i], btcV3EvalsByDesk.paper.get(group[i]) || btcV3EvalsByDesk.live.get(group[i]));
              const hit = detectHarmonic({ candles: res.value, atr: (btcV3EvalsByDesk.paper.get(group[i]) || btcV3EvalsByDesk.live.get(group[i])).atr });
              if (hit) btcHarmonicHits.set(group[i], hit);
            });
          }
          const btcGates = { history: 0, entry_signal: 0, liquidity: 0, regime: 0, confluence: 0 };
          let btcEntries = 0;
          for (const ev of btcV3Evals.values()) {
            if (ev.state === "entry") {
              btcEntries += 1;
              continue;
            }
            const g = ev.gates || {};
            if (!g.history) btcGates.history += 1;
            else if (!g.entry_signal) btcGates.entry_signal += 1;
            else if (!g.liquidity) btcGates.liquidity += 1;
            else if (!g.regime) btcGates.regime += 1;
            else btcGates.confluence += 1;
          }
          btcV3Summary = {
            desks: btcV3DeskOn,
            candidates: btcWanted.length,
            evaluated: btcV3Evals.size,
            entries: btcEntries,
            btc_above: btcAbove,
            floor_btc: round(btcFloorBtc, 8),
            gates: btcGates,
          };
        } catch (err) {
          btcV3Evals.clear();
          btcV3Summary = {
            desks: btcV3DeskOn,
            evaluated: 0,
            entries: 0,
            error: String((err && err.message) || err),
          };
          console.log(`BTC v3 evaluation failed: ${String((err && err.message) || err)}`);
        }
      }
      // the same tool on the Bitcoin markets' own daily bars: a BTC-quoted chart
      // is a different chart, and that book takes longs only. It runs whether or
      // not V3 runs on that book.
      const harmonicBtcOn = {
        live: liveBtcView.harmonic_algo === true,
        paper: paperBtcView.harmonic_algo === true,
      };
      if ((harmonicBtcOn.live || harmonicBtcOn.paper) && (btcTradable.length || btcTradableLive.length)) {
        try {
          const patterns = await readHarmonicHits(
            [...btcTradable, ...btcTradableLive].map((r) => r.symbol),
            btcHarmonicHits,
            (s) => fetchCandles(s, "1d", 260, btcFeed, "BTC"),
            btcAbove200d,
          );
          harmonicBtcSummary = { desks: harmonicBtcOn, patterns };
        } catch (err) {
          harmonicBtcSummary = {
            desks: harmonicBtcOn,
            patterns: 0,
            error: String((err && err.message) || err),
          };
          console.log(`BTC harmonic read failed: ${String((err && err.message) || err)}`);
        }
      }
      // ---- harmonic patterns, as a weight only. A pattern found at the price
      // moves a V3 row's score by the same fixed amount either way: it agrees
      // with the long and the setup gains points, it points the other way and
      // the setup loses them. It never adds a candidate, never removes one and
      // never places an order — on a V3 desk the score only orders the setups
      // that V3 already accepted, so this decides who is bought first when more
      // qualify than the book has room for.
      const withHarmonic = (row, hit, on) => {
        if (!on || !hit) return row;
        const points = hit.direction === "bullish" ? HARMONIC.points : -HARMONIC.points;
        return {
          ...row,
          score: Math.max(0, Math.min(100, (Number(row.score) || 0) + points)),
          harmonic: hit,
          reasons: [
            ...(row.reasons || []),
            `${hit.direction === "bullish" ? "Bullish" : "Bearish"} ${hit.name} at ${round(hit.d, 8)} (reversal zone ${round(hit.prz[0], 8)}–${round(hit.prz[1], 8)}, ${round(hit.atr_distance, 2)} ATR from price): ${
              points > 0 ? "+" : ""
            }${points} to the score — a pattern never opens a trade on its own`,
          ],
        };
      };
      // ---- BTC dominance, as a weight only. Bitcoin's share of the board is
      // the axis the alts trade on: money leaving Bitcoin is money arriving in
      // them, and money going back to Bitcoin leaves them. So a long gains the
      // fixed points while the share falls and loses them while it climbs, and
      // a short is the same trade the other way round. It never adds a
      // candidate, never removes one and never places an order: on a scored desk
      // the score only orders the setups the gates already accepted, so this
      // decides who is bought first when more qualify than the book has room
      // for. Nothing here has been measured on the record yet, so it is a
      // weight rather than a gate, and a desk can turn it off.
      const dominancePts = dominance ? Number(dominance.points) || 0 : 0;
      const withDominance = (row, view) => {
        if (!dominancePts || !view || view.dominance === false) return row;
        // Bitcoin is not an alt against itself: its own score is its own
        if (String(row.symbol || "").toUpperCase() === "BTC") return row;
        const long = row.side !== "short";
        const points = long ? dominancePts : -dominancePts;
        const falling = Number(dominance.change_24h) < 0;
        return {
          ...row,
          score: Math.max(0, Math.min(100, (Number(row.score) || 0) + points)),
          dominance: {
            pct: dominance.pct,
            change_24h: dominance.change_24h,
            points,
          },
          reasons: [
            ...(row.reasons || []),
            `BTC dominance ${round(dominance.pct, 2)}%, ${falling ? "down" : "up"} ${Math.abs(
              round(dominance.change_24h, 2),
            )} points in 24h: ${points > 0 ? "+" : ""}${points} to the score — ${
              long
                ? "alts travel better while Bitcoin's share falls"
                : "a short travels better while Bitcoin's share climbs"
            }. A weight on the order setups are taken in, never a signal on its own`,
          ],
        };
      };
      // a V3 row trades the algorithm's own plan: its stop, no target, and it
      // is a long whatever the intraday scan said
      // V3 only rewrites a row on a desk that runs V3. The evaluations are
      // shared (they are daily reads that ignore the desk), but the plan is not:
      // without this guard a paper-only V3 switch would rewrite the live desk's
      // entries as V3 longs.
      const withV3 = (row, desk) => {
        const ev = v3EvalsByDesk[desk].get(row.symbol);
        if (!ev || ev.state !== "entry") return row;
        const plan = v3Plan({ entryPx: row.entry, atr: ev.atr });
        if (!plan) return row;
        const formation = ev.formations.length ? ` with ${ev.formations.join(", ")}` : "";
        const next = {
          ...row,
          leg_pct: legPctBySymbol.get(row.symbol) ?? null,
          side: "long",
          stop: round(plan.stop, 8),
          target: null,
          required_move_pct: null,
          v3: ev,
          reasons: [
            ...(row.reasons || []),
            `V3: ${ev.entry_signal.join(" + ")}${formation} on the daily close, stop 2xATR, no target, ${ev.horizon_bars}-bar horizon`,
          ],
        };
        // the pattern is that book's own switch
        return withHarmonic(next, harmonicHits.get(row.symbol), (desk === "live" ? liveView : paperView).harmonics === true);
      };
      const qualifies = (r, desk) => {
        // bitcoin itself is never a dollar-book trade: this desk never buys it,
        // so it never has one to sell either. A row the board lists as BTC/USD
        // is refused before V3, a slot, a brake or anything else touches it.
        if (isDollarBtcTrade({ symbol: r.symbol, quote_asset: "USD" })) return false;
        const blocked = desk === "live" ? blockedLive : blockedPaper;
        if (blocked.has(r.symbol)) return false;
        // one position per coin in this book, whichever quote it is listed in
        if (heldBase(desk, false, r.symbol)) return false;
        // the live dollar book's brake: a drawdown, a day's loss or a losing
        // streak stops new real entries on the same thresholds as paper
        if (desk === "live" && liveRisk && liveRisk.block_entries) return false;
        // the paper desk's risk brakes come before any setup is considered
        if (desk === "paper" && paperRisk && paperRisk.block_entries) return false;
        // V3's researched gates decide the entry; the plan must also produce a
        // usable stop
        const ev = v3EvalsByDesk[desk].get(r.symbol);
        if (!ev || ev.state !== "entry") return false;
        return v3Plan({ entryPx: r.entry, atr: ev.atr }) != null;
      };
      // the Bitcoin book runs the same two entry paths as the dollar book: the
      // desk's scored gates, or its V3 plan when the desk runs V3. Cooldowns,
      // risk brakes, blocked symbols and slots are the desk's own, so a coin
      // already held — in either currency — is left alone.
      const btcQualifies = (r, desk) => {
        // the Bitcoin book's own blocked symbols and its own brakes: a dollar
        // cooldown or a dollar drawdown never reaches this side
        const blocked = desk === "live" ? blockedLiveBtc : blockedPaperBtc;
        if (blocked.has(r.symbol)) return false;
        // one position per coin in this book, whichever quote it is listed in
        if (heldBase(desk, true, r.symbol)) return false;
        // the live Bitcoin book's brake, its own baseline and its own trades
        if (desk === "live" && liveBtcRisk && liveBtcRisk.block_entries) return false;
        if (desk === "paper" && btcRisk && btcRisk.block_entries) return false;
        // the Bitcoin book runs its own V3 read; a book whose BTC markets are
        // off has none and takes no entry
        if (!btcV3DeskOn[desk]) return false;
        const ev = btcV3EvalsByDesk[desk].get(r.symbol);
        if (!ev || ev.state !== "entry") return false;
        return v3Plan({ entryPx: r.entry, atr: ev.atr }) != null;
      };
      const btcWithV3 = (row, desk) => {
        const ev = btcV3EvalsByDesk[desk].get(row.symbol);
        if (!ev || ev.state !== "entry") return row;
        const plan = v3Plan({ entryPx: row.entry, atr: ev.atr });
        if (!plan) return row;
        const formation = ev.formations.length ? ` with ${ev.formations.join(", ")}` : "";
        const next = {
          ...row,
          leg_pct: btcLegPctBySymbol.get(row.symbol) ?? null,
          side: "long",
          stop: round(plan.stop, 8),
          target: null,
          required_move_pct: null,
          v3: ev,
          reasons: [
            ...(row.reasons || []),
            `V3 on the BTC market: ${ev.entry_signal.join(" + ")}${formation}, 2xATR stop, no target, ${ev.horizon_bars}-bar horizon`,
          ],
        };
        // the pattern is that book's own switch, read on the pair's own chart
        return withHarmonic(
          next,
          btcHarmonicHits.get(row.symbol),
          (desk === "live" ? liveBtcView : paperBtcView).harmonics === true,
        );
      };
      // a live short is a margin order: only a venue whose margin API the desk
      // can place through may take one, so a spot-only account is never handed
      // a setup it would fill as a plain sell
      const liveShorts = live.conn ? SHORT_VENUES.has(live.conn.exchange) : false;
      // ---- always-take top picks: a desk can opt into buying its highest
      // scoring coins whether or not they clear the entry gates. Only entry
      // quality is bypassed: the row keeps its own stop, target and trailing,
      // and the desk's risk sizing, cooldowns, open-position guard, slot limit,
      // exchange listing filter, approve mode and paper risk brakes all still
      // apply. Every rule on the desk runs beside the others: a desk with V3 on
      // and the picks on buys both, and a coin both agree on is one trade.
      const topCount = (view) => Math.max(1, Math.min(10, Number(view.always_take_count) || 5));
      // The book's score bar, read one way everywhere — the picks and the desk's
      // own reason for standing down. A saved figure is used exactly as the owner
      // typed it: 0 means no bar, 100 means only a perfect score. Only a missing
      // or unreadable value falls back to 70, which is the tested default.
      const scoreBarFor = (view) => {
        const raw = Number(view && view.score_bar);
        if (!Number.isFinite(raw)) return 70;
        return Math.max(0, Math.min(100, raw));
      };
      // a Bitcoin book's picks use its own blocked set, its own open positions
      // and its own shorts setting; the dollar book's picks are unchanged
      const topPicksFor = (rows, desk, count, exclude, btc = false) => {
        const blocked = btc
          ? (desk === "live" ? blockedLiveBtc : blockedPaperBtc)
          : (desk === "live" ? blockedLive : blockedPaper);
        const view = btc
          ? (desk === "live" ? liveBtcView : paperBtcView)
          : (desk === "live" ? liveView : paperView);
        // only this book's own open positions keep a coin out of its picks: a
        // dollar position says nothing about the coin's Bitcoin market
        const openSymbols = new Set(openSetFor(desk, btc));
        if (exclude) for (const symbol of exclude) openSymbols.add(symbol);
        // the number is the TOTAL open top picks for this desk and book, not a
        // count per cycle: a desk with its number already open opens nothing
        // this pass, and one closing frees exactly one place for the next.
        // Anything not closed counts — a proposal becomes a position when it is
        // taken — so two proposals can never become a third position.
        const openBook = btc ? "BTC" : "USD";
        // ... and a proposal counts: it becomes a position the moment it is
        // taken, so the count is what is open OR waiting. Reading only the open
        // rows let approve mode open two more every cycle until the desk ran
        // past the number it set — the same over-count the open rows alone gave.
        const openTop = [...openTrades, ...pending].filter(
          (t) =>
            t &&
            String(t.status || "open") !== "closed" &&
            t.entry_source === "top_pick" &&
            ((t.mode || "paper") === "real" ? "live" : "paper") === desk &&
            bookOf(t) === openBook,
        ).length;
        return pickTopPicks(rows, {
          blocked,
          openSymbols,
          // a Bitcoin book takes the side its own rules allow: the paper book is
          // simulated and can short from its own bankroll, while a live short is a
          // margin order on a market this book has not been measured on
          allowShorts: btc
            ? desk === "paper" && view.allow_shorts !== false
            : desk === "live"
              ? liveShorts && view.allow_shorts !== false
              : view.allow_shorts !== false,
          count: topPickRoom({ count, open: openTop }),
          // the point of top picks is to force the trades: the pick arms on this
          // cycle instead of waiting for price to come back to its mean. The
          // book's own score bar is what selects them — a board with nothing at
          // or over it opens nothing, so every pick below the bar means no trade.
          minScore: scoreBarFor(view),
        });
      };
      // ---- the V2 structural engine's own setups. It reads the same scanned
      // board as every other rule and takes its own candidates from it: the
      // higher timeframe must agree, ADX 15 or better, the trade's DI pair owned,
      // 3 confluences, no more than 5% stretch and no chasing. A desk with
      // v2_engine off runs nothing here, and one with it on gains these entries
      // beside V3's, the picks' and the tool's — never instead of them.
      //
      // Exits are the desk's existing ones, unchanged: the candidate keeps the
      // entry, stop and target the scan already planned, so stops, targets,
      // trailing, the profit lock and the horizon manage it as they manage any
      // other trade. Nothing here rewrites a stop.
      const v2For = (rows: any[], desk: string, exclude: any = null, btc = false) => {
        const view = btc
          ? (desk === "live" ? liveBtcView : paperBtcView)
          : (desk === "live" ? liveView : paperView);
        if (view.v2_engine !== true) return [];
        const blocked = btc
          ? (desk === "live" ? blockedLiveBtc : blockedPaperBtc)
          : (desk === "live" ? blockedLive : blockedPaper);
        // only this book's own open positions keep a coin out, and a Bitcoin book
        // takes longs only: a short there is a margin position on a market this
        // book has not been measured on
        const openSymbols = new Set<string>(openSetFor(desk, btc));
        if (exclude) for (const symbol of exclude) openSymbols.add(symbol);
        const picked = v2Candidates(rows, {
          blocked,
          openSymbols,
          // a dollar desk takes the side its own rules and venue allow
          allowShorts: btc
            ? false
            : desk === "live"
              ? liveShorts && view.allow_shorts !== false
              : view.allow_shorts !== false,
          // the desk's own score bar is the owner's floor and still applies: it
          // is not one of the structural checks this engine took over
          minScore: scoreBarFor(view),
        });
        // the paper Bitcoin book is simulated money and takes the side its own
        // rules allow; the live one is real and stays long only
        return btc && !(desk === "paper" && view.allow_shorts !== false)
          ? picked.filter((r) => r.side === "long")
          : picked;
      };
      // ---- the harmonic tool's own setups. A pattern that completed at the
      // price is an entry in its own right: the tool sets the entry, the stop
      // beyond the reversal zone and the target in R, and the desk's ordinary
      // path takes it from there — risk sizing, slots, cooldowns, approve mode,
      // the real-order switch. Once it is open the desk's ordinary exits run it,
      // because it is not a V3 trade: no 2xATR V3 stop, no 30-bar horizon.
      // the tool's own settings are fixed at the tested values: the old panel
      // let a desk change them, which let a saved value quietly weaken the plan
      const harmonicSettings = () => ({
        target_r: HARMONIC_ALGO.target_r,
        stop_atr: HARMONIC_ALGO.stop_atr,
        require_confirmation: HARMONIC_ALGO.require_confirmation,
      });
      const harmonicCandidates = (rows, view, hits, blocked, desk = "paper", btc = false) => {
        if (view.harmonic_algo !== true) return [];
        const settings = harmonicSettings();
        // only this book's own open positions keep a coin out, so the tool never
        // opens a second trade on a coin the gates or the picks already bought
        const openNow = openSetFor(desk, btc);
        const openNowBases = basesOf(openNow);
        const out = [];
        for (const row of rows || []) {
          if (!row || !row.symbol) continue;
          if (blocked && blocked.has(row.symbol)) continue;
          if (openNow.has(row.symbol)) continue;
          if (openNowBases.has(baseAsset(row.symbol))) continue;
          const hit = hits.get(row.symbol);
          if (!hit) continue;
          const plan = harmonicPlan({ hit, price: row.price, settings });
          if (!plan) continue;
          // a Bitcoin book takes longs only, so a bearish pattern is skipped there
          if (btc && plan.side !== "long") continue;
          out.push({
            ...row,
            side: plan.side,
            entry: plan.entry,
            stop: plan.stop,
            target: plan.target,
            risk_reward: plan.risk_reward,
            required_move_pct: plan.required_move_pct,
            harmonic: { name: plan.pattern, direction: hit.direction, prz: plan.prz, atr: plan.atr },
            harmonic_pattern: plan.pattern,
            entry_source: "harmonic",
            reasons: [plan.reason, ...(row.reasons || [])],
          });
        }
        // the highest scoring of them first, as every other candidate list is
        return out.sort(byLegThenScore);
      };
      const liveReady = live.conn && liveVerified && !isBackedOff(connRow);
      // "always take the top picks" is a mode, not one more source: when it is
      // on, the live desk buys the number of top picks its own rules set and
      // nothing else — every scored gate, V3 plan and harmonic pattern is
      // overridden for that pass, so no other engine can add a coin or take a
      // pick's place. A live desk with it off keeps every source exactly as it
      // ran before.
      //
      // The switch is the rules', never the account's: with the same rules on,
      // paper and live pick the same coins. Whether the venue, the key or the
      // budget can pay for a pick decides the order below — a locked key or an
      // account on another venue must not quietly change which coins the live
      // book chose. The account-level gate stays on the order, where a refusal
      // is reported.
      const liveTopOnly = liveView.always_take_top === true;
      const liveGated = !liveTopOnly
        ? tradableLive
            .filter((r) => qualifies(r, "live"))
            .map((r) => withV3(r, "live"))
        : [];
      const liveTop = liveTopOnly
        ? topPicksFor(tradableLive, "live", topCount(liveView))
        : [];
      const liveHarmonic = !liveTopOnly
        ? harmonicCandidates(tradableLive, liveView, harmonicHits, blockedLive, "live")
        : [];
      // the V2 engine's own list, beside the others: with the top-pick mode on
      // the picks are this desk's only buys, so it stands down exactly as the
      // gates and the tool's patterns do
      const liveV2 = liveTopOnly ? [] : v2For(tradableLive, "live");
      // every rule that found a coin is recorded on the one trade it opens
      const liveWanted = mergeCandidates([liveGated, liveTop, liveHarmonic, liveV2])
        .filter((r, index, all) => all.findIndex((x) => x.symbol === r.symbol) === index)
        // the pattern and the tape weights are applied here, then the best score
        // goes first: they decide which setups are taken when more qualify than
        // the book has room for
        .map((r) => withDominance(r, liveView))
        .sort(byLegThenScore)
        .slice(0, Math.max(0, liveMaxOpen - liveOpenCount));
      // Why the live desk cannot fire an entry this cycle, in words, or null when
      // it can. The account decides a fill, never a pick — so the one place it
      // may stop the desk is stated on the desk rather than left as a hidden
      // gate a qualifying top pick disappears behind.
      const liveBar = scoreBarFor(liveView);
      const liveBestScore = tradableLive.reduce((a, r) => Math.max(a, Number(r.score) || 0), 0);
      liveEntryBlocked = dryRun
        ? "This pass only refreshed the desk — entries are taken on a full cycle, not on a light one."
        : !live.conn
        ? live.reason || "No verified exchange account"
        : isBackedOff(connRow)
          ? `The exchange key is locked until ${connRow.backoff_until} — no order can fire`
          : !liveVerified
            ? "The exchange key is not verified for trading — reconnect it under Settings"
            : spendableQuote < 10
              ? "No spendable quote currency on the account — deposit it, or convert with the connection card"
              : liveOpenCount >= liveMaxOpen
                ? `All ${liveMaxOpen} live positions are open`
                : !(btcUsdNow > 0)
                  ? "The Bitcoin rate is missing this cycle, so nothing can be sized"
                  : liveWanted.length === 0
                    // with the picks on, the score bar is what selects them: name
                    // it, so a board that never clears it reads as the bar doing
                    // its job rather than as a desk that ignored its rules
                    ? liveTopOnly && liveBestScore < liveBar
                      ? `No coin reached your ${liveBar} score bar this cycle — the best setup scored ${round(liveBestScore)}. Top picks take nothing below the bar.`
                      : "No coin cleared every gate this cycle"
                    : null;
      // a desk with qualifying setups but nothing to pay with should say so
      // once (throttled), instead of firing order attempts into a wall of
      // exchange-side insufficient-funds failures every cycle
      if (!dryRun && live.conn && liveWanted.length && spendableQuote < 10) {
        const recent = asArray(
          await base44.entities.Alert.filter(
            {
              created_by_id: config.created_by_id,
              kind: "order_failed",
              mode: "live",
              created_date: { $gte: new Date(Date.now() - 30 * 60000).toISOString() },
            },
            { limit: 1 },
          ),
        );
        if (!recent.length)
          await base44.entities.Alert.create({
            symbol: liveWanted[0].symbol,
            quote_asset: "USD",
            title: `No spendable quote currency on ${live.conn.label}`,
            message: `${liveWanted.length} qualifying setup(s) skipped — the account holds no funds in a currency its orders settle in. Deposit the native quote currency, or use the convert button on the connection card, to enable live buys.`,
            mode: "live",
            kind: "order_failed",
            severity: "danger",
          });
      }
      const constraints = live.conn ? await fetchMarketConstraints(live.conn) : null;
      // trade from the live tape: refresh the wanted symbols' prices so real
      // order sizing and target placement use the current price, not the
      // snapshot the scan ran on
      const livePx = await fetchLivePrices([...new Set(liveWanted.map((r) => r.symbol))]);
      const atLive = (r) => {
        const px = Number(livePx.get(r.symbol)) || 0;
        return px > 0 ? { ...r, entry: px } : r;
      };
      // the live Bitcoin book's own risk per trade and style
      const btcLiveRiskPct = Math.min(
        25,
        (Number(liveBtcView.risk_per_trade_pct) || 4) * styleRiskFor(liveBtcView.trading_style || "mild"),
      );
      const minimumFor = (r) => entryMinimum(constraints, r.symbol, funding?.asset || QUOTE_ASSET[live.conn?.exchange] || "USDT", r.entry);
      // the live desk's own brake, on the same thresholds as every other book:
      // a drawdown halves size, a deeper one stops entries, and a bad day or a
      // losing streak pauses them. A light cycle has no risk read, so the
      // multiplier is 1 until the full cycle fills it in
      const liveRiskPct = Math.min(
        25,
        (Number(lrVal("risk_per_trade_pct", 4)) || 4) * styleRiskFor(liveView.trading_style || "mild"),
      ) * (liveRisk && liveRisk.block_entries ? 0 : liveRisk ? liveRisk.size_multiplier : 1);
      const sizeLive = (r, slots) => liveEntrySize({ row: r, balance: quoteLeft, budget: liveBudget, slots,
        riskPct: liveRiskPct, minimum: minimumFor(r) });
      // claim only what the live desk can actually pay for: size each wanted
      // setup the way the entry loop will, so setups live cannot afford fall
      // through to the paper desk instead of being claimed and dropped. The
      // old pre-claim starved the paper desk of every qualifying setup the
      // moment live trading was ready but the budget was small.
      const livePlans = [];
      if (live.conn && liveVerified && !isBackedOff(connRow) && liveBudget >= 10 && spendableQuote >= 10) {
        let simBudget = liveBudget;
        let simQuote = quoteLeft;
        for (const r of liveWanted) {
          if (openSetFor("live").has(String(r.symbol || "").toUpperCase())) continue;
          // sized on the stop the trade will actually carry, so the measured
          // exit's wider stop is priced into the plan (see the entry loop)
          const planned = measuredExitFields(r, liveView, r.entry);
          const size = liveEntrySize({
            row: planned ? { ...r, stop: planned.v3_stop } : r,
            balance: simQuote,
            budget: simBudget,
            slots: Math.max(1, liveSlots - livePlans.length),
            riskPct: liveRiskPct,
            minimum: minimumFor(r),
          });
          if (!(size >= 10)) continue;
          livePlans.push({ r, size: round(size, 2) });
          simBudget -= size;
          simQuote -= size * 1.005;
        }
      }
      // the live desk claims only setups it has an affordable plan for;
      // everything else stays in the paper pool
      const liveSymbols = new Set(livePlans.map((p) => p.r.symbol));
      // the paper desk's own mode, as the live desk's: the top picks the rules
      // set are the paper desk's only buys and nothing else may add one
      const paperTopOnly = paperView.always_take_top === true;
      const paperGated = paperTopOnly
        ? []
        : tradable
            .filter((r) => !liveSymbols.has(r.symbol) && qualifies(r, "paper"))
            .map((r) => withV3(r, "paper"));
      const paperTop = paperTopOnly
        ? topPicksFor(tradable, "paper", topCount(paperView), liveSymbols)
        : [];
      const paperHarmonic = paperTopOnly
        ? []
        : harmonicCandidates(tradable, paperView, harmonicHits, blockedPaper, "paper");
      // the V2 engine's own list on the paper desk, with the coins the live desk
      // already claimed left out, exactly as the gated list does
      const paperV2 = paperTopOnly ? [] : v2For(tradable, "paper", liveSymbols);
      const paperWanted = mergeCandidates([paperGated, paperTop, paperHarmonic, paperV2])
        .filter((r, index, all) => all.findIndex((x) => x.symbol === r.symbol) === index)
        .map((r) => withDominance(r, paperView))
        .sort(byLegThenScore)
        .slice(0, Math.max(0, paperMaxOpen - paperOpenCount));
      if (dryRun) {
        const plans = [];
        for (const r of liveWanted) {
          if (openSetFor("live").has(String(r.symbol || "").toUpperCase())) continue;
          const rl = atLive(r);
          const size = sizeLive(rl, Math.max(1, liveSlots - plans.length));
          if (!size) continue;
          plans.push({ symbol: r.symbol, side: r.side, score: r.score, size_usd: size,
            entry: rl.entry, stop: r.stop, target: liveUseEngine ? liveEngineTarget(rl) : r.target });
          quoteLeft -= size * 1.005;
          liveBudget -= size;
        }
        return Response.json({ dry_run: true, mode: config.mode, scanned: board.scannedCount,
          live: {         entry_ready: live.conn != null && liveVerified && !isBackedOff(connRow), reason: live.reason,
            spendable_quote: spendableQuote, budget_cap: liveBudgetCap, planned: plans },
          paper: { qualifying: paperWanted.filter(r => !openSetFor("paper").has(String(r.symbol || "").toUpperCase()))
            .map(r => ({ symbol: r.symbol, side: r.side, score: r.score })) },
          v3: v3Summary });
      }
      const takenSymbols = new Set([...liveWanted, ...paperWanted].map((r) => r.symbol));
      scanLog = {
        scanned: board.scannedCount,
        blocked: 0,
        below_score: tradable.filter((r) => !takenSymbols.has(r.symbol)).length,
        taken: takenSymbols.size,
      };

      stage = "entries";
      for (const { r, desk } of [
        ...liveWanted.map((row) => ({ r: row, desk: "live" })),
        ...paperWanted.map((row) => ({ r: row, desk: "paper" })),
      ]) {
        // one open position per coin per book, whichever rule found it. The
        // merged lists already carry one row per coin, and this re-check keeps a
        // coin whose open trade the read missed from being opened twice here.
        const openNow = openBooks[`${desk}:${r.quote_asset === "BTC" ? "BTC" : "USD"}`];
        if (openNow.has(String(r.symbol || "").toUpperCase())) continue;
        // the measured exit, if this desk runs it: its 2xATR stop replaces the
        // scan's, and the trade is risked between entry and that stop — so the
        // size has to follow the wider stop, or a doubled stop would quietly
        // double the risk the desk was told to take (see measuredExitFields)
        const view = desk === "live" ? liveView : paperView;
        const measured = measuredExitFields(r, view, r.entry);
        const tradeStop = measured ? measured.v3_stop : r.stop;
        const stopDist = Math.abs(r.entry - tradeStop);
        if (!(stopDist > 0)) continue;

        // paper sizing — also what "match paper" live sizing spends. The desk's
        // own equity is the bankroll, so a compounding book risks more as it
        // grows rather than being pinned to what it started with.
        // the paper desk's own slots, its own openings and its own proposals:
        // counting every proposal of both books here under-sized this desk
        const freeSlots = Math.max(
          1,
          paperMaxOpen - paperOpenCount - opened.filter((o) => o.mode === "paper").length -
            proposed.filter(
              (p) =>
                (p.mode || "paper") === "paper" && String(p.quote || "USD").toUpperCase() !== "BTC",
            ).length,
        );
        const cap = paperEquityBankroll / freeSlots;
        const riskUsd = (paperEquityBankroll * riskPct) / 100;
        let qty = riskUsd / stopDist;
        let sizeUsd = qty * r.entry;
        if (sizeUsd > cap) {
          sizeUsd = cap;
          qty = sizeUsd / r.entry;
        }
        // concentration cap: no single position may exceed the desk's share of
        // its own equity, whatever the risk maths asked for
        const riskCapped = capPositionSize(sizeUsd, paperEquityBankroll);
        if (riskCapped < sizeUsd && riskCapped >= 10) {
          sizeUsd = riskCapped;
          qty = sizeUsd / r.entry;
        }
        // the correlation cap is checked against the size this entry actually
        // asks for, so a large entry counts for more than a small one. It only
        // refuses the entry: nothing already open is touched by it.
        const corrReason = await correlationBlock(r, desk, sizeUsd);
        if (corrReason) {
          console.log(`correlation cap skipped ${r.symbol}: ${corrReason}`);
          continue;
        }

        // live leg: a market buy on the exchange, sized by the live risk
        // rules — risk per trade % of the spendable exchange balance, risked
        // between entry and stop (the same maths as the paper desk), within
        // the live budget. A refused order is alerted and a live-qualified
        // setup never falls back to paper silently.
        let real = null;
        let realSizeUsd = 0;
        // the live leg spends its pre-sized plan; a setup without an
        // affordable plan was never claimed, so paper inherits it below
        const plan = desk === "live" ? livePlans.find((p) => p.r.symbol === r.symbol) : null;
        const rl = plan ? plan.r : atLive(r);
        if (plan && live.conn && liveBudget >= 10 && spendableQuote >= 10) {
          realSizeUsd = plan.size;
          const isShort = r.side === "short";
          // the entry is its own intent — this setup, this side, this size — so
          // a retried send is the same order to the exchange and never a second
          // position
          real = await sendWithIntent(
            base44,
            {
              desk: "live",
              book: "USD",
              symbol: r.symbol,
              side: isShort ? "sell" : "buy",
              purpose: "entry",
              identity: `entry:${r.symbol}:${r.side}:${r.entry}`,
              amount: realSizeUsd,
              exchange: live.conn.exchange,
              created_by_id: user.id,
            },
            (clientId) =>
              placeMarketOrder(live.conn, {
                symbol: r.symbol,
                side: isShort ? "sell" : "buy",
                usd: realSizeUsd,
                price: rl.entry,
                clientId,
                // which book is buying, named rather than left to the default:
                // this list is the dollar book's, and a market only trades in
                // the book that quotes it
                book: "USD",
                // a live short is a Kraken margin order: the account sells an
                // asset it holds none of, backed by the margin account
                ...(isShort ? { margin: true, leverage: liveEngine.leverage } : {}),
              }),
          );
          if (!real.ok) {
            await base44.entities.Alert.create({
              symbol: r.symbol,
              quote_asset: "USD",
              title: `Real order failed on ${r.symbol}`,
              message: real.message,
              mode: "live",
              kind: "order_failed",
              severity: "danger",
            });
            continue;
          }
          liveBudget -= realSizeUsd;
          quoteLeft -= realSizeUsd * 1.005;
        }

        if (real) {
          const created = await base44.entities.Trade.create({
            symbol: r.symbol,
            name: r.name,
            image: r.image,
            side: r.side,
            mode: "real",
            status: config.mode === "auto" ? "open" : "proposed",
            entry_price: round(real.avg_price || rl.entry, 8),
            quantity: round(real.filled_qty || realSizeUsd / r.entry, 8),
            size_usd: round(realSizeUsd),
            // a top pick carries no stop and no target: its exit is the profit
            // lock up and the desk's per-trade loss cap down (singleExit's pick)
            ...(pickPlanFor(r, view, real.avg_price || rl.entry) || {
              stop_price: measured ? measured.v3_stop : r.stop,
              // a harmonic entry keeps the target its own pattern set, and its own
              // R, so the desk's exits manage it exactly as the pattern planned
              target_price: measured || r.v3 ? null : r.harmonic ? r.target : liveUseEngine ? liveEngineTarget(rl) : r.target,
              target_r: measured || r.v3 ? 0 : r.harmonic ? r.risk_reward : liveEngine.targetR,
            }),
            ...(r.v3
              ? {
                  v3_algo: true,
                  v3_stop: round(r.stop, 8),
                  v3_horizon_bars: r.v3.horizon_bars,
                  v3_atr: round(r.v3.atr, 8),
                  v3_breakout: round(r.entry, 8),
                }
              : measured || {}),
            peak_price: real.avg_price || rl.entry,
            // the risk it is opened with, fixed now so its R divides by what
            // it risked rather than by a stop that later trailed to break-even
            risk_pct: round(riskPctAt(real.avg_price || rl.entry, measured ? measured.v3_stop : r.stop), 2),
            score: r.score,
            pattern: `${r.side}/${r.market_cap_bucket}`,
            entry_source: r.v3 ? "v3" : r.harmonic ? "harmonic" : r.top_pick ? "top_pick" : r.v2 ? "v2" : "gated",
            // the live desk's rules as they stood at the entry, copied onto
            // the trade: a closed row is then read against what opened it
            rules_snapshot: rulesSnapshot({ desk: "live", book: "USD", view: liveView, btcAbove200d }),
            // the dollars that paid for it: this trade's close returns there, and
            // its sell may only take the coins this book bought
            funded_from: "USD",
            // what the scan saw on this setup, copied with it
            entry_context: entryContext({
              row: r,
              btcChange24h: btcChange,
              medianChange24h: board.medianChange24h,
              dominance,
            }),
            exchange: live.conn.exchange,
            exchange_order_id: real.order_id,
            rationale: (r.reasons || []).join(" • "),
            opened_at: new Date().toISOString(),
          });
          if (config.mode === "auto") {
            opened.push({
              id: created.id,
              symbol: r.symbol,
              side: r.side,
              entry: r.entry,
              size_usd: round(realSizeUsd),
              mode: "real",
            });
            await base44.entities.Alert.create({
              symbol: r.symbol,
              title: `Bot opened a ${r.side} on ${r.symbol}`,
              message: r.v3
                ? `Entry ${r.entry}, V3 stop ${r.stop} (2xATR daily). No target: held up to ${r.v3.horizon_bars} daily bars. Real order placed on ${live.conn.label}.`
                : `Entry ${r.entry}, target ${r.target} (${r.required_move_pct}% move), stop ${r.stop}. Score ${r.score}. Real order placed on ${live.conn.label}.`,
              mode: "live",
              kind: "bot_open",
              severity: "info",
              trade_id: created.id,
            });
          } else {
            proposed.push({
              id: created.id,
              symbol: r.symbol,
              side: r.side,
              entry: r.entry,
              target: r.target,
              stop: r.stop,
              score: r.score,
              size_usd: round(realSizeUsd),
              // which desk and book it is waiting for, so each one's slots
              // count only its own waiting picks
              mode: "real",
              quote: "USD",
            });
          }
          continue;
        }

        // paper leg: booked against the paper cash balance only
        if (desk !== "paper" || sizeUsd < 10) continue;
        const created = await base44.entities.Trade.create({
          symbol: r.symbol,
          name: r.name,
          image: r.image,
          side: r.side,
          mode: "paper",
          status: config.mode === "auto" ? "open" : "proposed",
          entry_price: round(r.entry, 8),
          quantity: round(qty, 8),
          size_usd: round(sizeUsd),
          // a top pick carries no stop and no target: its exit is the profit
          // lock up and the desk's per-trade loss cap down (singleExit's pick)
          ...(pickPlanFor(r, view, r.entry) || {
            stop_price: measured ? measured.v3_stop : r.stop,
            // a harmonic entry keeps the pattern's own target and R (see above)
            target_price: measured || r.v3 ? null : r.harmonic ? r.target : paperUseEngine ? paperEngineTarget(r) : r.target,
            target_r: measured || r.v3 ? 0 : r.harmonic ? r.risk_reward : paperEngine.targetR,
          }),
          ...(r.v3
            ? {
                v3_algo: true,
                v3_stop: round(r.stop, 8),
                v3_horizon_bars: r.v3.horizon_bars,
                v3_atr: round(r.v3.atr, 8),
                  v3_breakout: round(r.entry, 8),
              }
            : measured || {}),
          peak_price: r.entry,
          // the risk it is opened with, fixed at the entry (see above)
          risk_pct: round(riskPctAt(r.entry, measured ? measured.v3_stop : r.stop), 2),
          score: r.score,
          pattern: `${r.side}/${r.market_cap_bucket}`,
          entry_source: r.v3 ? "v3" : r.harmonic ? "harmonic" : r.top_pick ? "top_pick" : r.v2 ? "v2" : "gated",
          // the paper desk's rules as they stood at the entry
          rules_snapshot: rulesSnapshot({ desk: "paper", book: "USD", view: paperView, btcAbove200d }),
          funded_from: "USD",
          entry_context: entryContext({
            row: r,
            btcChange24h: btcChange,
            medianChange24h: board.medianChange24h,
            dominance,
          }),
          rationale: (r.reasons || []).join(" • "),
          opened_at: new Date().toISOString(),
        });
        if (config.mode === "auto") {
          cash -= sizeUsd;
          opened.push({
            id: created.id,
            symbol: r.symbol,
            side: r.side,
            entry: r.entry,
            size_usd: round(sizeUsd),
            mode: "paper",
          });
          await base44.entities.Alert.create({
            symbol: r.symbol,
            title: `Bot opened a ${r.side} on ${r.symbol}`,
            message: r.v3
              ? `Entry ${r.entry}, V3 stop ${r.stop} (2xATR daily). No target: held up to ${r.v3.horizon_bars} daily bars.`
              : `Entry ${r.entry}, target ${r.target} (${r.required_move_pct}% move), stop ${r.stop}. Score ${r.score}.`,
            mode: "paper",
            kind: "bot_open",
            severity: "info",
            trade_id: created.id,
          });
        } else {
          proposed.push({
            id: created.id,
            symbol: r.symbol,
            side: r.side,
            entry: r.entry,
            target: r.target,
            stop: r.stop,
            score: r.score,
            size_usd: round(sizeUsd),
            mode: "paper",
            quote: "USD",
          });
        }
      }

      // ---- the Bitcoin book (paper). The desk's own rules, read on the BTC
      // market's own board: the same score gates or V3 plan, the same top-pick
      // option, the same risk sizing, cooldowns and slots. A BTC-quoted row is
      // priced in bitcoin, so its entry, stop, target and quantity are all BTC
      // while size_usd and pnl_usd are that move at the rate it opened at.
      // A failure here costs BTC entries, never the cycle.
      // Which coins this book already holds, and what became of each seed it
      // looked at: declared out here because the desk's own list below is read
      // after the try block, whether or not the leg ran
      const paperBtcHeld = new Set([
        ...openSetFor("paper", true),
        ...opened.filter((o) => o.quote === "BTC" && o.mode !== "real").map((o) => o.symbol),
      ]);
      const paperBtcNote = new Map<string, string>();
      try {
        const paperBtcOn =
          btcMarketsOn(paperView) && btcUsdNow > 0 && paperBtcOpen < paperBtcMaxOpen && !dryRun;
        // only the Bitcoin book's own positions and its own openings keep a coin
        // out: the same coin may be held in dollars and in bitcoin, because they
        // are two markets on two bankrolls
        const already = paperBtcHeld;
        // the Bitcoin market's own board decides, exactly as the dollar board
        // decides the dollar book: the desk's gates, its top-pick option, its
        // V3 plan. With the top-pick mode on, the picks the rules set are this
        // book's only buys — the gates and the tool's patterns are overridden
        // for that pass, never mixed in beside them.
        const btcTopPaperOnly = paperBtcView.always_take_top === true;
        const btcGatedPaper = btcTopPaperOnly
          ? []
          : btcTradable
              .filter((r) => !already.has(r.symbol) && btcQualifies(r, "paper"))
              .map((r) => btcWithV3(r, "paper"));
        const btcTopPaper = btcTopPaperOnly
          ? topPicksFor(btcTradable, "paper", topCount(paperBtcView), undefined, true)
          : [];
        // the tool's own patterns on the Bitcoin board, longs only
        const btcHarmonicPaper = btcTopPaperOnly
          ? []
          : harmonicCandidates(
              btcTradable,
              paperBtcView,
              btcHarmonicHits,
              blockedPaperBtc,
              "paper",
              true,
            );
        const btcV2Paper = btcTopPaperOnly ? [] : v2For(btcTradable, "paper", undefined, true);
        const btcCandidates = mergeCandidates([btcGatedPaper, btcTopPaper, btcHarmonicPaper, btcV2Paper])
          .filter((r, index, all) => all.findIndex((x) => x.symbol === r.symbol) === index)
          .filter((r) => !already.has(r.symbol))
          .map((r) => withDominance(r, paperBtcView))
          .sort(byLegThenScore)
          // the panel's own slot count is the only cap: a fixed five here
          // opened five whatever number the owner set
          .slice(0, Math.max(0, paperBtcMaxOpen - paperBtcOpen));
        for (const btcRow of paperBtcOn ? btcCandidates : []) {
          const btcTaken = opened.filter((o) => o.mode === "paper" && o.quote === "BTC").length;
          if (btcTaken >= Math.max(0, paperBtcMaxOpen - paperBtcOpen)) break;
          if (!(Number(btcRow.entry) > 0)) continue;
          // the measured exit, if this desk runs it (see measuredExitFields):
          // its stop is in this market's own quote, which is bitcoin here, and
          // the size must follow it exactly as the dollar book's does
          const btcMeasured = measuredExitFields(btcRow, paperBtcView, btcRow.entry);
          const btcTradeStop = btcMeasured ? btcMeasured.v3_stop : btcRow.stop;
          const stopUsd = Math.abs(btcRow.entry - btcTradeStop) * btcUsdNow;
          if (!(stopUsd > 0)) {
            paperBtcNote.set(btcRow.symbol, "its stop sits at its entry, so nothing can be sized");
            continue;
          }
          const freeBtcSlots = Math.max(1, paperBtcMaxOpen - paperBtcOpen - btcTaken);
          const btcRiskUsd = (btcCash * btcRiskPct) / 100;
          let btcQty = btcRiskUsd / stopUsd;
          let btcSizeUsd = btcQty * btcRow.entry * btcUsdNow;
          const btcCap = btcCash / freeBtcSlots;
          if (btcSizeUsd > btcCap) {
            btcSizeUsd = btcCap;
            btcQty = btcSizeUsd / (btcRow.entry * btcUsdNow);
          }
          const btcCapped = capPositionSize(btcSizeUsd, btcStart);
          if (btcCapped < btcSizeUsd && btcCapped > 0) {
            btcSizeUsd = btcCapped;
            btcQty = btcSizeUsd / (btcRow.entry * btcUsdNow);
          }
          // the dollar book's ten-dollar order floor is not this book's: a
          // Bitcoin position is a slice of bitcoin, and the panel's risk share
          // and this book's own bankroll decide how big it is. What can still
          // leave nothing is the book's own brake (its risk at zero) or a
          // bankroll with nothing left to stake, and each is named as itself
          // rather than as a floor the rules panel does not have
          if (!(btcSizeUsd > 0) || !(btcQty > 0)) {
            paperBtcNote.set(btcRow.symbol, !(btcRiskPct > 0)
              ? "its risk is at zero this pass — the book's own brake has paused new entries"
              : `nothing left to stake: ${round(btcCash, 2)} USD across ${freeBtcSlots} free slot${freeBtcSlots === 1 ? "" : "s"}`);
            continue;
          }
          const btcTarget = btcRow.v3
            ? null
            : btcRow.harmonic
              ? btcRow.target
              : paperBtcUseEngine
                ? paperBtcEngineTarget(btcRow)
                : btcRow.target;
          const btcCreated = await base44.entities.Trade.create({
            symbol: btcRow.symbol,
            name: btcRow.name,
            image: btcRow.image,
            side: btcRow.side,
            mode: "paper",
            status: config.mode === "auto" ? "open" : "proposed",
            entry_price: round(btcRow.entry, 8),
            quantity: round(btcQty, 8),
            size_usd: round(btcSizeUsd),
            // a top pick carries no stop and no target: its exit is the profit
            // lock up and the Bitcoin book's per-trade loss cap down
            ...(pickPlanFor(btcRow, paperBtcView, btcRow.entry) || {
              stop_price: btcMeasured ? btcMeasured.v3_stop : round(btcRow.stop, 8),
              target_price: btcMeasured || btcTarget == null ? null : round(btcTarget, 8),
              target_r: btcMeasured || btcRow.v3 ? 0 : btcRow.harmonic ? btcRow.risk_reward : paperBtcEngine.targetR,
            }),
            ...(btcRow.v3
              ? {
                  v3_algo: true,
                  v3_stop: round(btcRow.stop, 8),
                  v3_horizon_bars: btcRow.v3.horizon_bars,
                  v3_atr: round(btcRow.v3.atr, 8),
                      v3_breakout: round(btcRow.entry, 8),
                }
              : btcMeasured || {}),
            peak_price: round(btcRow.entry, 8),
            // the risk in the pair's own quote: a percent reads the same
            risk_pct: round(riskPctAt(btcRow.entry, btcMeasured ? btcMeasured.v3_stop : btcRow.stop), 2),
            score: btcRow.score,
            pattern: patternFor(btcRow.side, btcRow.market_cap_bucket, "BTC"),
            entry_source: btcRow.v3 ? "v3" : btcRow.harmonic ? "harmonic" : btcRow.top_pick ? "top_pick" : btcRow.v2 ? "v2" : "gated",
            // the paper Bitcoin book's own rules, never the dollar desk's
            rules_snapshot: rulesSnapshot({ desk: "paper", book: "BTC", view: paperBtcView, btcAbove200d }),
            // the bitcoin that paid for it: the Bitcoin book's own cash
            funded_from: "BTC",
            entry_context: entryContext({
              row: btcRow,
              btcChange24h: btcChange,
              medianChange24h: board.medianChange24h,
              dominance,
            }),
            quote_asset: "BTC",
            fx_usd: round(btcUsdNow, 2),
            rationale: [
              ...(btcRow.reasons || []),
              `BTC-quoted market ${btcRow.symbol}/XBT on Kraken — ${round(btcSizeUsd, 2)} USD at BTC ${round(btcUsdNow, 2)}`,
            ].join(" • "),
            opened_at: new Date().toISOString(),
          });
          if (config.mode === "auto") {
            btcCash -= btcSizeUsd;
            opened.push({
              id: btcCreated.id,
              symbol: btcRow.symbol,
              side: btcRow.side,
              entry: btcRow.entry,
              size_usd: round(btcSizeUsd),
              mode: "paper",
              quote: "BTC",
            });
            await base44.entities.Alert.create({
              symbol: btcRow.symbol,
              title: `Bot opened a ${btcRow.side} on ${btcRow.symbol}/XBT`,
              message: `BTC-quoted market: entry ${round(btcRow.entry, 8)} BTC, stop ${round(btcRow.stop, 8)} BTC, target ${round(btcTarget, 8)} BTC. ${round(btcSizeUsd, 2)} USD at BTC ${round(btcUsdNow, 2)}. Score ${btcRow.score}.`,
              mode: "paper",
              kind: "bot_open",
              severity: "info",
              trade_id: btcCreated.id,
            });
            paperBtcNote.set(btcRow.symbol, "bought");
          } else {
            proposed.push({
              id: btcCreated.id,
              symbol: btcRow.symbol,
              side: btcRow.side,
              entry: btcRow.entry,
              target: btcTarget,
              stop: btcRow.stop,
              score: btcRow.score,
              size_usd: round(btcSizeUsd),
              mode: "paper",
              quote: "BTC",
            });
            paperBtcNote.set(btcRow.symbol, "waiting for your approval");
          }
        }
      } catch (err) {
        console.log(`BTC-quoted leg failed: ${String((err && err.message) || err)}`);
      }

      // why the paper Bitcoin book stood down this pass, in the same words the
      // live book uses. Read after its leg so it reflects the scan that ran, and
      // never a gate the book is not running: with the picks on, the score bar
      // is what selects them; without, V3's daily gates are.
      if (!dryRun) {
        const paperBar = scoreBarFor(paperBtcView);
        const paperLongs = btcTradable.filter((r) => r.side !== "short");
        const paperBestLong = paperLongs.reduce((a, r) => Math.max(a, Number(r.score) || 0), 0);
        const paperBestAny = btcTradable.reduce((a, r) => Math.max(a, Number(r.score) || 0), 0);
        // the board's picks, best first, each with what became of it — the same
        // list the live desk shows, so a quiet paper book says why
        paperBtcPicks = btcTradable
          .slice()
          .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
          .slice(0, 8)
          .map((r) => {
            const symbol = String(r.symbol || "").toUpperCase();
            const score = round(Number(r.score) || 0);
            const noted = paperBtcNote.get(symbol);
            return {
              symbol,
              score,
              side: r.side === "short" ? "short" : "long",
              over_bar: score >= paperBar,
              outcome:
                noted ||
                (score < paperBar
                  ? `below your ${paperBar} bar`
                  : paperBtcHeld.has(symbol)
                    ? "already open here, or held back by a cooldown or a failed order"
                    : "not taken this pass"),
            };
          });
        const paperPending = pending.filter(
          (t) => (t.mode || "paper") !== "real" && quoteOf(t.quote_asset) === "BTC",
        ).length;
        const v3Gates = (btcV3Summary && btcV3Summary.gates) || {};
        const worstGate = Object.entries(v3Gates).sort((a, b) => Number(b[1]) - Number(a[1]))[0];
        paperBtcBlocked = !btcMarketsOn(paperView)
          ? "BTC markets are off for the paper book — switch them on under Bot → Rules → Paper rules."
          : !btcVenue
            ? "No connected exchange lists Bitcoin markets — connect one under Settings."
            : !(btcUsdNow > 0)
              ? "The Bitcoin rate is missing this cycle, so nothing can be sized."
              : paperBtcOpen >= paperBtcMaxOpen
                ? `All ${paperBtcMaxOpen} paper Bitcoin-book positions are open — a close frees the next place.`
                : btcRisk && btcRisk.block_entries
                  ? "The paper Bitcoin book's own risk brake is on — its drawdown, its day's loss or a losing streak paused new entries."
                  : paperPending > 0
                    ? `${paperPending} paper Bitcoin-market pick${paperPending === 1 ? " is" : "s are"} waiting for approval on the Bot page.`
                    : !btcTradable.length
                      ? "No Bitcoin-market setup on the board this scan."
                      : paperBtcView.always_take_top === true
                        ? paperBestLong < paperBar
                          ? `No Bitcoin-market long reached your ${paperBar} score bar this cycle — the best long scored ${round(paperBestLong)}${paperBestAny > paperBestLong ? `, and the board's best (${round(paperBestAny)}) is a short, which this book does not take` : ""}. Top picks take nothing below the bar.`
                          : null
                        : worstGate && Number(worstGate[1]) > 0
                          ? worstGate[0] === "regime"
                            ? `BTC is below its 200-day average — no Bitcoin-market setup is taken while that holds (${worstGate[1]} stood down).`
                            : `No Bitcoin-market setup cleared V3's daily gates this cycle (${worstGate[0]}: ${worstGate[1]} stood down).`
                          : null;
      } else {
        // why this pass took no entries, in its own words: a light refresh, a
        // full pass that lost its claim to another cycle, or a full pass that
        // managed the positions and scanned nothing. Without one, an idle desk
        // and a skipped scan read the same
        paperBtcBlocked = light
          ? "This pass only refreshed the desk — entries are taken on a full cycle, not on a light one."
          : cycleInFlight
            ? "Another cycle was already scanning, so this pass managed the open positions only. The next full cycle scans."
            : !claimConfirmed
              ? "This pass lost the cycle claim to another cycle and scanned nothing. The next full cycle scans."
              : "This pass managed the open positions only — no new entry was taken.";
      }
      // ---- BTC-quoted leg (live). The same switch on the live desk, and this
      // one places a real order on Kraken's Bitcoin market: sized from the
      // account's own Bitcoin balance, risked between the pair's entry and
      // stop exactly as a dollar order is, and recorded in BTC with the rate
      // it opened at, so its dollar figures still read. It never spends the
      // dollar quote's cash, and it takes only symbols the desk did not take
      // this cycle, so one coin is never bought twice in two currencies.
      // Longs only: a Bitcoin short is a margin position on a market this
      // book has not been measured on. A failure here costs BTC entries,
      // never the cycle.
      try {
        // what this book may deploy: its share of the account's Bitcoin, held
        // under its hard cap. The rest stays on the exchange untouched, so a 50%
        // setting or a small cap never spends the whole holding
        const btcSpendableNow = btcSpendLimit(pickBtcBalance(btcBalances), btcUsePct, btcCapBtc);
        liveBtcSpendable = btcSpendableNow;
        // the live Bitcoin book's brake, measured from its own Bitcoin equity
        // and its own closed trades. The dollar book's baseline never reaches
        // it, and it uses the same thresholds every other book uses.
        const btcDayStart = Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
        const btcOpenUsd = stillOpen
          .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC")
          .reduce((a, t) => a + (Number(t.size_usd) || 0), 0);
        const btcSeed = seedBaseline(0, btcSpendableNow * btcUsdNow, btcOpenUsd);
        let btcBase = Number(config.live_btc_start_usd) || 0;
        let btcSince = config.live_btc_risk_since || "";
        if ((!(btcBase > 0) || !btcSince) && btcSeed.baseline > 0) {
          btcBase = btcSeed.baseline;
          btcSince = btcSince || new Date().toISOString();
          if (!dryRun) {
            await base44.entities.BotConfig.update(config.id, {
              live_btc_start_usd: round(btcBase),
              live_btc_risk_since: btcSince,
            }).catch(() => {});
            config.live_btc_start_usd = btcBase;
            config.live_btc_risk_since = btcSince;
          }
        }
        const btcLiveClosed = liveClosedAll
          .filter((t) => quoteOf(t.quote_asset) === "BTC" && (!btcSince || String(t.closed_at || "") >= btcSince))
          .sort((a, b) => String(b.closed_at || "").localeCompare(String(a.closed_at || "")));
        liveBtcRisk = btcBase > 0
          ? {
              ...riskState({
                starting_balance: btcBase,
                realized_pnl_total: btcLiveClosed.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0),
                realized_pnl_today: btcLiveClosed
                  .filter((t) => t.closed_at && Date.parse(t.closed_at) >= btcDayStart)
                  .reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0),
                open_size_usd: btcOpenUsd,
                losing_streak: losingStreak(btcLiveClosed),
              }),
              // the desk's rules alone decide: the brake is reported neutral
              block_entries: false,
              size_multiplier: 1,
            }
          : null;
        // the first gate this pass would fail, in the order they are checked:
        // the desk reads this back so an idle Bitcoin book says why, whether the
        // reason is the switch, the venue, the key, the holding or the limits
        btcBlocked = !btcMarketsOn(liveView)
          ? "BTC markets are off for the live book — switch them on under Bot → Rules → Live rules."
          : !btcVenue
            ? "No connected exchange lists Bitcoin markets — connect one under Settings."
            : !liveBtcVenue
              ? `The live account is on ${live.conn ? live.conn.exchange : "another exchange"}, not ${btcVenue.label}, so a Bitcoin order would have no market to fill on.`
              : !liveVerified
                ? "The exchange key is not verified for trading — reconnect it under Settings."
                : isBackedOff(connRow)
                  ? "The exchange locked this key after failed reads — no order can fire until the lock clears or the key is reconnected."
                  : liveBtcOpen >= liveBtcMaxOpen
                    ? `All ${liveBtcMaxOpen} Bitcoin-book positions are open — a close frees the next place.`
                    : liveBtcRisk && liveBtcRisk.block_entries
                      ? "The Bitcoin book's own risk brake is on — its drawdown, its day's loss or a losing streak paused new entries. It clears as its own trades recover."
                      : !(btcUsdNow > 0)
                        ? "The Bitcoin rate is missing this cycle, so nothing can be sized."
                        : !(btcSpendableNow > 0)
                          ? `This book spends the account's spot Bitcoin, not its USD cash: the exchange holds ${round(pickBtcBalance(btcBalances), 8)} BTC. Deposit or buy Bitcoin, or sell dollars for it with Sell BTC on this desk.`
                          : !(btcSpendableNow * btcUsdNow >= 10)
                            ? `The usable Bitcoin is under the 10 USD minimum entry: ${round(btcSpendableNow, 8)} BTC ≈ ${round(btcSpendableNow * btcUsdNow, 2)} USD, out of ${round(pickBtcBalance(btcBalances), 8)} BTC held (share ${btcUsePct}%${btcCapBtc > 0 ? `, cap ${round(btcCapBtc, 8)} BTC` : ""}). Raise the share or the hard cap.`
                            : null;
        // the five gates above are read before a scan. With all of them clear
        // the book can still be idle, and then the reason is in its own scan —
        // which the desk's card could not show, so the reader was left to guess.
        // The two ways left are named here instead: nothing on the board, or no
        // V3 setup on a daily bar. V3 is the book's entry policy, so there is
        // no scored gate left to explain an empty scan.
        if (!btcBlocked && !dryRun) {
          const onBoard = btcTradable.length + btcTradableLive.length;
          // a pick waiting for approval is not an idle desk: in approve mode the
          // cycle files proposals, and this book takes nothing more until they
          // are taken or skipped
          const btcPending = pending.filter(
            (t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC",
          ).length;
          if (btcPending > 0) {
            btcBlocked = `${btcPending} Bitcoin-market pick${btcPending === 1 ? " is" : "s are"} waiting for approval — take or skip ${btcPending === 1 ? "it" : "them"} on the Bot page.`;
          } else if (!onBoard) {
            btcBlocked =
              "No Bitcoin-market setup on the board this scan — no BTC-quoted pair passed this desk's filters.";
          } else if (liveBtcView.always_take_top === true) {
            // with the picks on, the score bar is what selects them: say so when
            // nothing on the board clears it, rather than letting the V3 message
            // below suggest a gate the desk was not running.
            // The bar is measured against what this book can actually take: a
            // Bitcoin book goes long only, so a board whose best setup is a
            // short is not "over the bar" — reading every row here said the
            // best scored 72 while nothing was bought, which looked like a bug
            const btcBar = scoreBarFor(liveBtcView);
            const btcLongs = btcTradableLive.filter((r) => r.side !== "short");
            const btcBestLong = btcLongs.reduce((a, r) => Math.max(a, Number(r.score) || 0), 0);
            const btcBestAny = btcTradableLive.reduce((a, r) => Math.max(a, Number(r.score) || 0), 0);
            if (btcBestLong < btcBar) {
              btcBlocked = `No Bitcoin-market long reached your ${btcBar} score bar this cycle — the best long scored ${round(btcBestLong)}${btcBestAny > btcBestLong ? `, and the board's best (${round(btcBestAny)}) is a short, which this book does not take` : ""}. Top picks take nothing below the bar.`;
            }
          } else if (btcV3DeskOn.live || btcV3DeskOn.paper) {
            const summary = btcV3Summary;
            if (summary && summary.error) {
              btcBlocked = `The Bitcoin book's scan failed this cycle: ${summary.error}`;
            } else if ((summary && (summary.candidates || 0) > 0) && !(summary && summary.entries)) {
              const gates = (summary && summary.gates) || {};
              const worst = Object.entries(gates).sort((a, b) => Number(b[1]) - Number(a[1]))[0];
              const count = worst ? Number(worst[1]) || 0 : 0;
              if (worst && count > 0) {
                btcBlocked =
                  worst[0] === "regime"
                    ? `BTC is below its 200-day average — no Bitcoin-market setup is taken while that holds (${count} stood down).`
                    : worst[0] === "liquidity"
                      ? `Average daily volume under the $5m floor on the Bitcoin markets (${count} setups) — nothing is sized there.`
                      : worst[0] === "confluence"
                        ? `No survivor candle formation behind a Bitcoin-market setup in the last 3 daily bars (${count} setups).`
                        : worst[0] === "history"
                          ? `Not enough closed daily bars to read the Bitcoin markets (${count} setups).`
                          : `No daily breakout or Keltner thrust on a Bitcoin market on the last closed bar (${count} setups).`;
              }
            }
          }
        }
        // the live connection must be the venue that lists these pairs, so a
        // Bitcoin entry is never sent to an account without the market: the book
        // then keeps scanning for its paper side only
        if (
          liveBtcVenue && btcMarketsOn(liveView) && liveReady && btcUsdNow > 0 &&
          btcSpendableNow > 0 && !dryRun
        ) {
          // the live Bitcoin book's own positions and its own openings: never
          // the dollar book's, which is a different market and a different money
          const takenBtc = new Set([
            ...openSetFor("live", true),
            ...opened.filter((o) => o.quote === "BTC" && o.mode === "real").map((o) => o.symbol),
          ]);
          // the same selection the dollar book gets — the desk's gates, its
          // top-pick option, its V3 plan — read on the Bitcoin board. Longs
          // only: a Bitcoin short is a margin position on a market this book
          // has not been measured on. With the top-pick mode on, the picks the
          // rules set are this book's only buys, exactly as on the dollar book.
          const btcTopLiveOnly = liveBtcView.always_take_top === true;
          const btcGatedLive = btcTopLiveOnly
            ? []
            : btcTradableLive
                .filter((r) => !takenBtc.has(r.symbol) && btcQualifies(r, "live"))
                .map((r) => btcWithV3(r, "live"))
                .filter((r) => r.side === "long");
          const btcTopLive = btcTopLiveOnly
            ? topPicksFor(btcTradableLive, "live", topCount(liveBtcView), undefined, true).filter((r) => r.side === "long")
            : [];
          // the tool's own patterns on the live Bitcoin book, longs only
          const btcHarmonicLive = btcTopLiveOnly
            ? []
            : harmonicCandidates(
                btcTradableLive,
                liveBtcView,
                btcHarmonicHits,
                blockedLiveBtc,
                "live",
                true,
              );
          const btcV2Live = btcTopLiveOnly ? [] : v2For(btcTradableLive, "live", undefined, true);
          const btcSeeds = mergeCandidates([btcGatedLive, btcTopLive, btcHarmonicLive, btcV2Live])
            .filter((r, index, all) => all.findIndex((x) => x.symbol === r.symbol) === index)
            .filter((r) => !takenBtc.has(r.symbol))
            .map((r) => withDominance(r, liveBtcView))
            .sort(byLegThenScore)
            // the panel's slot count is the only cap here too
            .slice(0, Math.max(0, liveBtcMaxOpen - liveBtcOpen));
          // this book's slots are its own: the dollar plans were sized against
          // the dollar book, and neither can take the other's room. A proposal
          // waiting for approval holds a slot and spends its Bitcoin when taken,
          // so it is counted here too: approve mode would otherwise propose a
          // fresh set of Bitcoin entries every cycle from the full balance
          const btcPendingList = pending.filter(
            (t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC",
          );
          const btcSlots = liveBtcMaxOpen - liveBtcOpen - btcPendingList.length;
          const btcPendingBtc = btcPendingList.reduce((a, t) => a + (Number(t.quantity) || 0) * (Number(t.entry_price) || 0), 0);
          let btcLeft = btcSpendableNow - btcPendingBtc * 1.005;
          // the budget is the Bitcoin the account actually holds — this book
          // has no dollar cap, and the dollar cap never limits it
          let btcBudgetUsd = (btcSpendableNow - btcPendingBtc) * btcUsdNow;
          // what the pass actually did, so an idle book can say which step
          // stopped it: a pick that cleared the bar but sized under the
          // exchange minimum looked exactly like a desk that found nothing
          let btcSized = 0;
          let btcUnderMinimum = 0;
          // what became of each seed, by symbol, for the desk's own list
          const btcNote = new Map<string, string>();
          for (const seed of btcSeeds) {
            if (!(btcSlots > 0)) break;
            // only this book's own openings count against its slots: a dollar
            // entry made earlier this cycle never blocks a Bitcoin one
            if (opened.filter((o) => o.mode === "real" && o.quote === "BTC").length >= btcSlots) break;
            if (!(btcLeft > 0) || btcBudgetUsd < 10) break;
            const btcLiveRow = seed;
            if (!(Number(btcLiveRow.entry) > 0)) continue;
            // one position per coin: an open row in the same symbol means
            // the seed filter above already skipped it, and this catches a row
            // whose open trade the read missed: one position per coin per book
            if (openSetFor("live", true).has(String(btcLiveRow.symbol || "").toUpperCase())) continue;
            // the dollar floor in bitcoin — $10 of this market — or the
            // exchange's own minimum, whichever is larger
            const floorBtc = round(10 / btcUsdNow, 8);
            if (!(floorBtc > 0)) continue;
            // the measured exit, if this desk runs it (see measuredExitFields):
            // its wider stop is what the order is risked against
            const btcLiveMeasured = measuredExitFields(btcLiveRow, liveBtcView, btcLiveRow.entry);
            const minBtc = entryMinimum(constraints, btcLiveRow.symbol, "BTC", btcLiveRow.entry, floorBtc);
            const sizeBtc = liveEntrySize({
              row: btcLiveMeasured ? { ...btcLiveRow, stop: btcLiveMeasured.v3_stop } : btcLiveRow,
              balance: btcLeft,
              budget: round(btcBudgetUsd / btcUsdNow, 8),
              slots: btcSlots,
              riskPct: btcLiveRiskPct * (liveBtcRisk && liveBtcRisk.block_entries ? 0 : liveBtcRisk ? liveBtcRisk.size_multiplier : 1),
              minimum: minBtc,
              floor: floorBtc,
              decimals: 8,
            });
            if (!(sizeBtc > 0)) {
              btcUnderMinimum += 1;
              btcNote.set(btcLiveRow.symbol, "sized under the exchange minimum");
              continue;
            }
            const sizeBtcUsd = round(sizeBtc * btcUsdNow, 2);
            if (!(sizeBtcUsd >= 10)) {
              btcUnderMinimum += 1;
              btcNote.set(btcLiveRow.symbol, `sized at ${round(sizeBtcUsd, 2)} USD, under the 10 USD floor`);
              continue;
            }
            const baseQty = round(sizeBtc / btcLiveRow.entry, 8);
            if (!(baseQty > 0)) {
              btcUnderMinimum += 1;
              btcNote.set(btcLiveRow.symbol, "sized to no quantity at this price");
              continue;
            }
            const btcTargetLive = btcLiveRow.v3
              ? null
              : btcLiveRow.harmonic
                ? btcLiveRow.target
                : liveBtcUseEngine
                  ? liveBtcEngineTarget(btcLiveRow)
                  : btcLiveRow.target;
            const btcRationale = [
              ...(btcLiveRow.reasons || []),
              `BTC-quoted market ${btcLiveRow.symbol}/XBT on ${live.conn.label} — ${round(sizeBtcUsd, 2)} USD at BTC ${round(btcUsdNow, 2)}`,
            ].join(" • ");
            // approve mode: the setup waits as a proposal and no order goes
            // out. Taking it places the real buy — that path knows the pair —
            // so nothing is bought twice by confirming what was already filled.
            if (config.mode !== "auto") {
              const btcProposal = await base44.entities.Trade.create({
                symbol: btcLiveRow.symbol,
                name: btcLiveRow.name,
                image: btcLiveRow.image,
                side: "long",
                mode: "real",
                status: "proposed",
                entry_price: round(btcLiveRow.entry, 8),
                quantity: baseQty,
                size_usd: sizeBtcUsd,
                // a top pick carries no stop and no target: its exit is the
                // profit lock up and the book's per-trade loss cap down
                ...(pickPlanFor(btcLiveRow, liveBtcView, btcLiveRow.entry) || {
                  stop_price: btcLiveMeasured ? btcLiveMeasured.v3_stop : round(btcLiveRow.stop, 8),
                  target_price: btcLiveMeasured || btcTargetLive == null ? null : round(btcTargetLive, 8),
                  target_r: btcLiveMeasured || btcLiveRow.v3 ? 0 : btcLiveRow.harmonic ? btcLiveRow.risk_reward : liveEngine.targetR,
                }),
                ...(btcLiveRow.v3
                  ? {
                      v3_algo: true,
                      v3_stop: round(btcLiveRow.stop, 8),
                      v3_horizon_bars: btcLiveRow.v3.horizon_bars,
                      v3_atr: round(btcLiveRow.v3.atr, 8),
                        v3_breakout: round(btcLiveRow.entry, 8),
                    }
                  : btcLiveMeasured || {}),
                peak_price: round(btcLiveRow.entry, 8),
                // the risk it is opened with, fixed at the entry (see above)
                risk_pct: round(riskPctAt(btcLiveRow.entry, btcLiveMeasured ? btcLiveMeasured.v3_stop : btcLiveRow.stop), 2),
                score: btcLiveRow.score,
                pattern: patternFor(btcLiveRow.side, btcLiveRow.market_cap_bucket, "BTC"),
                entry_source: btcLiveRow.v3 ? "v3" : btcLiveRow.harmonic ? "harmonic" : btcLiveRow.top_pick ? "top_pick" : btcLiveRow.v2 ? "v2" : "gated",
                // the live Bitcoin book's own rules, copied at the proposal
                rules_snapshot: rulesSnapshot({ desk: "live", book: "BTC", view: liveBtcView, btcAbove200d }),
                // the account's bitcoin funds it, never the dollar quote's cash
                funded_from: "BTC",
                entry_context: entryContext({
                  row: btcLiveRow,
                  btcChange24h: btcChange,
                  medianChange24h: board.medianChange24h,
                  dominance,
                }),
                quote_asset: "BTC",
                fx_usd: round(btcUsdNow, 2),
                rationale: btcRationale,
                opened_at: new Date().toISOString(),
              });
              proposed.push({
                id: btcProposal.id,
                symbol: btcLiveRow.symbol,
                side: "long",
                entry: btcLiveRow.entry,
                target: btcTargetLive,
                stop: btcLiveRow.stop,
                score: btcLiveRow.score,
                size_usd: sizeBtcUsd,
                mode: "real",
                quote: "BTC",
              });
              // a proposal is a pick the owner has not taken yet, and it spends
              // the same Bitcoin when taken: counting it against what is left is
              // what stops approve mode proposing more than the book can fund
              btcSized += 1;
              btcLeft -= sizeBtc * 1.005;
              btcBudgetUsd -= sizeBtcUsd;
              btcNote.set(btcLiveRow.symbol, "waiting for your approval");
              continue;
            }
            // the price and the pair travel with the order: Kraken names a
            // Bitcoin market SOLXBT, and sizing a buy needs the pair's price
            // the entry is its own intent: this pair, this setup and this size,
            // so a retried send is never a second Bitcoin position
            const order = await sendWithIntent(
              base44,
              {
                desk: "live",
                book: "BTC",
                symbol: btcLiveRow.symbol,
                side: "buy",
                purpose: "entry",
                identity: `entry:${btcLiveRow.symbol}:long:${btcLiveRow.entry}`,
                amount: sizeBtcUsd,
                exchange: live.conn.exchange,
                created_by_id: user.id,
              },
              (clientId) =>
                placeMarketOrder(live.conn, {
                  symbol: btcLiveRow.symbol,
                  side: "buy",
                  // which book is buying. Without this the order was read as
                  // the dollar book's, and a dollar book naming a BTC market
                  // is refused — so every live Bitcoin-book entry failed with
                  // "SOL settles in BTC, so it is the dollar book's market"
                  book: "BTC",
                  // the order spends this market's own quote, which is bitcoin:
                  // passing the dollar value here would buy btcUsd times too much
                  usd: round(sizeBtc, 8),
                  quantity: baseQty,
                  price: btcLiveRow.entry,
                  quote: "BTC",
                  clientId,
                }),
            );
            if (!order.ok) {
              await base44.entities.Alert.create({
                symbol: btcLiveRow.symbol,
                quote_asset: "BTC",
                title: `Real BTC-market order failed on ${btcLiveRow.symbol}`,
                message: order.message,
                mode: "live",
                kind: "order_failed",
                severity: "danger",
              });
              break;
            }
            // what it just spent is no longer free for the next coin. The
            // dollar budget is untouched: this book never spends dollars.
            btcLeft -= sizeBtc * 1.005;
            btcBudgetUsd -= sizeBtcUsd;
            const filledQty = round(Number(order.filled_qty) || baseQty, 8);
            const fillPx = round(Number(order.avg_price) || btcLiveRow.entry, 8);
            const btcCreatedLive = await base44.entities.Trade.create({
              symbol: btcLiveRow.symbol,
              name: btcLiveRow.name,
              image: btcLiveRow.image,
              side: "long",
              mode: "real",
              status: "open",
              entry_price: fillPx,
              quantity: filledQty,
              size_usd: sizeBtcUsd,
              // a top pick carries no stop and no target: its exit is the
              // profit lock up and the book's per-trade loss cap down
              ...(pickPlanFor(btcLiveRow, liveBtcView, fillPx) || {
                stop_price: btcLiveMeasured ? btcLiveMeasured.v3_stop : round(btcLiveRow.stop, 8),
                target_price: btcLiveMeasured || btcTargetLive == null ? null : round(btcTargetLive, 8),
                target_r: btcLiveMeasured || btcLiveRow.v3 ? 0 : btcLiveRow.harmonic ? btcLiveRow.risk_reward : liveEngine.targetR,
              }),
              ...(btcLiveRow.v3
                ? {
                    v3_algo: true,
                    v3_stop: round(btcLiveRow.stop, 8),
                    v3_horizon_bars: btcLiveRow.v3.horizon_bars,
                    v3_atr: round(btcLiveRow.v3.atr, 8),
                        v3_breakout: round(btcLiveRow.entry, 8),
                  }
                : btcLiveMeasured || {}),
              peak_price: fillPx,
              // measured from the fill it actually got, to the stop it carries
              risk_pct: round(riskPctAt(fillPx, btcLiveMeasured ? btcLiveMeasured.v3_stop : btcLiveRow.stop), 2),
              score: btcLiveRow.score,
              pattern: patternFor(btcLiveRow.side, btcLiveRow.market_cap_bucket, "BTC"),
              entry_source: btcLiveRow.v3 ? "v3" : btcLiveRow.harmonic ? "harmonic" : btcLiveRow.top_pick ? "top_pick" : btcLiveRow.v2 ? "v2" : "gated",
              // the live Bitcoin book's own rules, copied at the fill
              rules_snapshot: rulesSnapshot({ desk: "live", book: "BTC", view: liveBtcView, btcAbove200d }),
              // funded from the account's bitcoin, never the dollar quote's cash
              funded_from: "BTC",
              entry_context: entryContext({
                row: btcLiveRow,
                btcChange24h: btcChange,
                medianChange24h: board.medianChange24h,
                dominance,
              }),
              quote_asset: "BTC",
              fx_usd: round(btcUsdNow, 2),
              exchange: live.conn.exchange,
              exchange_order_id: order.order_id,
              rationale: btcRationale,
              opened_at: new Date().toISOString(),
            });
            opened.push({
              id: btcCreatedLive.id,
              symbol: btcLiveRow.symbol,
              side: "long",
              entry: btcLiveRow.entry,
              size_usd: sizeBtcUsd,
              mode: "real",
              quote: "BTC",
            });
            await base44.entities.Alert.create({
              symbol: btcLiveRow.symbol,
              title: `Bot opened a long on ${btcLiveRow.symbol}/XBT`,
              message: `BTC-quoted market, real order on ${live.conn.label}: entry ${round(btcLiveRow.entry, 8)} BTC, stop ${round(btcLiveRow.stop, 8)} BTC, target ${round(btcTargetLive, 8)} BTC. ${round(sizeBtcUsd, 2)} USD at BTC ${round(btcUsdNow, 2)}. Score ${btcLiveRow.score}.`,
              mode: "live",
              kind: "bot_open",
              severity: "info",
              trade_id: btcCreatedLive.id,
            });
            btcSized += 1;
            btcNote.set(btcLiveRow.symbol, "bought");
          }
          // still nothing this pass: name the step that stopped it. A pick that
          // cleared the bar but could not be sized is the one case a reader can
          // do nothing about from the desk, so it says the figures out loud.
          if (!btcBlocked && btcTopLiveOnly && btcSized === 0) {
            const btcBarNow = scoreBarFor(liveBtcView);
            const btcBestNow = btcTradableLive.reduce((a, r) => Math.max(a, Number(r.score) || 0), 0);
            btcBlocked = btcTopLive.length
              ? `${btcTopLive.length} Bitcoin-market pick${btcTopLive.length === 1 ? "" : "s"} cleared your ${btcBarNow} bar, but the size came out under the exchange minimum: ${btcUnderMinimum} of ${btcSeeds.length} seed${btcSeeds.length === 1 ? "" : "s"} sized below the floor. The book holds ${round(btcSpendableNow, 8)} BTC (≈ ${round(btcSpendableNow * btcUsdNow, 2)} USD) across ${Math.max(1, btcSlots)} free slot${btcSlots === 1 ? "" : "s"} — raise the share, the cap, or the position count.`
              : btcBestNow >= btcBarNow
                ? `The best Bitcoin-market score this cycle is ${round(btcBestNow)}, over your ${btcBarNow} bar, but every coin over it is already open, in cooldown, or held back by a recent failed order on this book.`
                : `No Bitcoin-market coin reached your ${btcBarNow} score bar this cycle — the best scored ${round(btcBestNow)}. Top picks take nothing below the bar.`;
          }
          // the board's Bitcoin longs, best first, each with what became of it.
          // The bar shown is the one this book reads from its own rules, so the
          // desk never has to be told what it is: it is on screen beside the
          // scores it was measured against.
          const btcPickBar = scoreBarFor(liveBtcView);
          btcPicks = btcTradableLive
            .filter((r) => r.side !== "short")
            .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
            .slice(0, 8)
            .map((r) => {
              const symbol = String(r.symbol || "").toUpperCase();
              const score = round(Number(r.score) || 0);
              const noted = btcNote.get(symbol);
              return {
                symbol,
                score,
                side: r.side === "short" ? "short" : "long",
                over_bar: score >= btcPickBar,
                outcome:
                  noted ||
                  (score < btcPickBar
                    ? `below your ${btcPickBar} bar`
                    : takenBtc.has(symbol)
                      ? "already open here, or held back by a cooldown or a failed order"
                      : "not taken this pass"),
              };
            });
        }
      } catch (err) {
        console.log(`BTC-quoted live leg failed: ${String((err && err.message) || err)}`);
      }
    }

    if (dryRun) return Response.json({ dry_run: true, mode: config.mode, scanned: 0,
      live: {         entry_ready: live.conn != null && liveVerified && !isBackedOff(connRow), reason: live.reason, planned: [] },
      paper: { qualifying: [] }, reason: config.mode === "off" ? "Signals only" : "No open position slots" });

    // ---- daily goal check. "Today" follows the user's clock, not UTC: the
    // old UTC-midnight boundary bucketed an evening trader's results into
    // the next day, so the counter disagreed with the journal (even flipping
    // sign). The desk sends getTimezoneOffset() (minutes west of UTC);
    // callers that don't send it keep the UTC day.
    const tzOffset = Number.isFinite(body.tz_offset) ? Number(body.tz_offset) : 0;
    const localNowMs = Date.now() - tzOffset * 60000;
    const dayStartMs = Math.floor(localNowMs / 86400000) * 86400000 + tzOffset * 60000;
    const dayStart = new Date(dayStartMs);
    const todayKey = new Date().toISOString().slice(0, 10);
    // everything the desk stats need — the day's closes, the running totals,
    // and the four equity-candle reads — in one parallel round instead of
    // eight serial waits; this chain was seconds of every cycle
    stage = "stats";
    const [todays, realizedAgg, deployedAgg, btcRealizedAgg, btcDeployedAgg, prevCandlesPage, existingCandlePage, prevLivePage, existingLivePage, prevBtcPage, existingBtcPage, prevLiveBtcPage, existingLiveBtcPage] =
      await Promise.all([
        readAll({ status: "closed", closed_at: { $gte: dayStart.toISOString() }, created_by_id: user.id }),
        base44.entities.Trade.aggregate({ query: { status: "closed", mode: "paper", created_by_id: user.id }, sum: "pnl_usd" }),
        base44.entities.Trade.aggregate({ query: { status: "open", mode: "paper", created_by_id: user.id }, sum: "size_usd" }),
        // the Bitcoin book is matched positively, so a desk that never traded it
        // reads exactly as it did before the book existed
        base44.entities.Trade.aggregate({ query: { status: "closed", mode: "paper", quote_asset: "BTC", created_by_id: user.id }, sum: "pnl_usd" }),
        base44.entities.Trade.aggregate({ query: { status: "open", mode: "paper", quote_asset: "BTC", created_by_id: user.id }, sum: "size_usd" }),
        base44.entities.EquityCandle.filter({ owner: user.id, day: { $lt: todayKey } }, { sort: "-day", limit: 1 }),
        base44.entities.EquityCandle.filter({ owner: user.id, day: todayKey }, { limit: 1 }),
        base44.entities.EquityCandle.filter({ owner: `${user.id}|live`, day: { $lt: todayKey } }, { sort: "-day", limit: 1 }),
        base44.entities.EquityCandle.filter({ owner: `${user.id}|live`, day: todayKey }, { limit: 1 }),
        // the two Bitcoin books keep their own candles, in bitcoin, under their
        // own owner keys: the chart on a BTC desk reads the book it belongs to
        base44.entities.EquityCandle.filter({ owner: `${user.id}|btc`, day: { $lt: todayKey } }, { sort: "-day", limit: 1 }),
        base44.entities.EquityCandle.filter({ owner: `${user.id}|btc`, day: todayKey }, { limit: 1 }),
        base44.entities.EquityCandle.filter({ owner: `${user.id}|livebtc`, day: { $lt: todayKey } }, { sort: "-day", limit: 1 }),
        base44.entities.EquityCandle.filter({ owner: `${user.id}|livebtc`, day: todayKey }, { limit: 1 }),
      ]);
    const prevCandles = asArray(prevCandlesPage);
    const existingCandle = asArray(existingCandlePage)[0];
    const prevLiveCandles = asArray(prevLivePage);
    const existingLive = asArray(existingLivePage)[0];
    const prevBtcCandles = asArray(prevBtcPage);
    const existingBtcCandle = asArray(existingBtcPage)[0];
    const prevLiveBtcCandles = asArray(prevLiveBtcPage);
    const existingLiveBtc = asArray(existingLiveBtcPage)[0];
    // the headline counter and the daily goal track the paper bot's results —
    // real trades already report through the live stats block
    // the headline counter, the daily goal and the equity candle are the dollar
    // book's. The Bitcoin book reports its own day and never moves these.
    const paperTodays = todays.filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "USD");
    const btcTodays = todays.filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "BTC");
    const realizedToday = paperTodays.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0);
    const btcRealizedToday = btcTodays.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0);
    const startBalance = Number(config.starting_balance) || 10000;
    const goal = (startBalance * (Number(config.daily_target_pct) || 2)) / 100;
    let goalHit = false;
    if (goal > 0 && realizedToday >= goal) {
      goalHit = true;
      const existing = asArray(
        await base44.entities.Alert.filter(
          { kind: "daily_goal", created_date: { $gte: dayStart.toISOString() } },
          { limit: 5 },
        ),
      );
      if (!existing.length) {
        await base44.entities.Alert.create({
          title: `Daily target reached: +${round((realizedToday / startBalance) * 100)}%`,
          message: `Closed profit today is ${round(realizedToday)} USD against a ${round(goal)} USD target.`,
          mode: "paper",
          kind: "daily_goal",
          severity: "success",
        });
      }
    }

    // ---- live (exchange) stats: every real trade, bot-placed or hand-logged
    const livePositions = openTrades
      .filter((t) => (t.mode || "paper") === "real")
      .map((t) => {
      const side = t.side === "short" ? "short" : "long";
      const entry = Number(t.entry_price) || 0;
      // a BTC-quoted position's own levels are in bitcoin: its price is the
      // pair's price in BTC, taken from the dollar quote at the rate — or the
      // entry would be compared with a dollar price and the position would
      // report a P&L of a hundred times its size. The rate is the live one,
      // else the rate recorded when the trade opened.
      const posQuote = quoteOf(t.quote_asset);
      const posFx = posQuote === "BTC" ? btcUsdNow || Number(t.fx_usd) || 0 : 1;
      const priceUsd = Number(priceMap.get(t.symbol)?.price) || 0;
      // without a rate the position is still listed, marked at its own entry —
      // a position must never vanish off the desk because a price is missing
      const price = posQuote === "BTC" ? (priceUsd > 0 && posFx > 0 ? priceUsd / posFx : entry) : priceUsd || entry;
      const qty = Number(t.quantity) || 0;
      const size = Number(t.size_usd) || 0;
      const unreal = entry && price
        ? toUsd(side === "long" ? (price - entry) * qty : (entry - price) * qty, posQuote, posFx)
        : 0;
      const goal = Number(t.target_price) ? Math.abs(Number(t.target_price) - entry) : 0;
      const travelled = side === "long" ? price - entry : entry - price;
      return {
        id: t.id,
        symbol: t.symbol,
        name: t.name,
        image: t.image,
        side,
        mode: "real",
        quote_asset: posQuote,
        exchange: t.exchange || null,
        // the pair this position actually lives on: a Bitcoin-market position
        // is a XBT pair, never the dollar one of the same coin
        pair: `${t.symbol}/${
          posQuote === "BTC"
            ? "XBT"
            : (funding && funding.asset) || QUOTE_ASSET[t.exchange] || "USDT"
        }`,
        entry_price: entry,
        current_price: round(price, 8),
        stop_price: t.stop_price,
        target_price: t.target_price,
        size_usd: round(size),
        pnl_usd: round(unreal),
        pnl_pct: size ? round((unreal / size) * 100) : 0,
        progress_pct: goal ? round(Math.max(0, Math.min(100, (travelled / goal) * 100))) : 0,
        // the rule that opened the live position, named on its row as the
        // paper desk names it: a manual buy and an imported holding first,
        // then the source the entry was recorded under
        v3: t.v3_algo === true,
        entry_source: t.entry_source || null,
        // a top pick's own exit on the live card too: the desk's per-trade loss
        // cap is the floor, and the lock level the row carries is its exit up
        ...(isTopPick(t)
          ? {
              max_loss_pct: Number((posQuote === "BTC" ? liveBtcView : liveView).max_trade_loss_pct) || 0,
              lock_price: Number(t.lock_price) || 0,
              pick_stop: Number(t.pick_stop) || 0,
              pick_target: Number(t.pick_target) || null,
              pick_deadline_at: t.pick_deadline_at || null,
              pick_max_hold_hours: pickExitSettings(posQuote === "BTC" ? liveBtcView : liveView).maxHoldHours,
            }
          : {}),
        manual: t.manual === true,
        imported: t.imported === true,
      };
    });
    // the live cap is the dollar book's, so only dollar positions count against
    // it. The Bitcoin book's limit is the Bitcoin the account holds. A position
    // opened in this cycle is already deployed, exactly as the paper figures
    // count it — without it the live desk's deployed size lagged a cycle.
    const liveExposure =
      livePositions
        .filter((p) => quoteOf(p.quote_asset) === "USD")
        .reduce((a, p) => a + p.size_usd, 0) +
      opened
        .filter((o) => o.mode === "real" && quoteOf(o.quote) === "USD")
        .reduce((a, o) => a + (Number(o.size_usd) || 0), 0);
    const liveBtcExposure = livePositions
      .filter((p) => quoteOf(p.quote_asset) === "BTC")
      .reduce((a, p) => a + p.size_usd, 0);
    // the Bitcoin book's own live figures: its positions' P&L and its day, so
    // a desk showing that book shows nothing of the dollar one
    const liveBtcUnrealized = livePositions
      .filter((p) => quoteOf(p.quote_asset) === "BTC")
      .reduce((a, p) => a + (Number(p.pnl_usd) || 0), 0);
    const liveBtcTodays = todays.filter(
      (t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "BTC",
    );
    const liveBtcRealizedToday = liveBtcTodays.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0);
    // the live dollar book's own open P&L: a Bitcoin-book position is the other
    // desk's money, and summing every live row put the Bitcoin book's P&L in the
    // dollar desk's unrealised figure and its equity. The Bitcoin book has its own
    // below.
    const liveUnrealized = livePositions
      .filter((p) => quoteOf(p.quote_asset) === "USD")
      .reduce((a, p) => a + (Number(p.pnl_usd) || 0), 0);
    // already fetched with the paper day's closes above: same status and same
    // time window, only the mode differs — no second read needed
    const liveRealized = todays
      .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "USD")
      .reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0);

    // the exchange's own quote-currency balance, refreshed on full cycles only
    let exchangeBalance = null;
    let freshBalances = null;
    let balanceAsOf = null;
    let balanceStale = false;
    let balanceError = null;
    stage = "exchange balance";
    if (managed.conn && !light && isBackedOff(managed.conn)) {
      // the key failed a signed read recently — do not touch it: every failed
      // attempt keeps the exchange-side lockout alive. The saved balance and
      // the stale flag carry the desk through until the backoff expires.
      balanceStale = true;
      balanceError = `Retrying ${managed.conn.label} after the last failed read — paused until ${managed.conn.backoff_until}`;
      if (managed.conn.balance_usd != null) {
        exchangeBalance = round(Number(managed.conn.balance_usd) || 0, 2);
        balanceAsOf = managed.conn.balance_updated_at || null;
      }
    } else if (managed.conn && !light && !balanceJustRead(managed.conn)) {
      const acct = await readAccount({
        exchange: managed.conn.exchange,
        testnet: managed.conn.testnet,
        api_key: managed.conn.api_key,
        api_secret: managed.conn.api_secret,
        passphrase: managed.conn.passphrase || "",
      });
      if (acct.ok) {
        freshBalances = acct.balances;
        // total account value (every holding priced) — the funding cash the
        // bot sizes with is read separately from the balances list
        exchangeBalance = await accountValueUsd(managed.conn, acct.balances);
        // keep the balance on the connection so a later failed read never
        // leaves the desk blank
        await base44.asServiceRole.entities.ExchangeConnection.update(managed.conn.id, {
          // a served read heals the connection too: the desk used to keep the
          // last failure it was shown forever, because only a manual check ever
          // rewrote the status — so a key that was working again still read
          // "Kraken error: error code: 526" on every cycle
          status: "connected",
          status_message: acct.message,
          backoff_until: null,
          balance_usd: exchangeBalance,
          balance_updated_at: new Date().toISOString(),
          // the Bitcoin row always survives the cap (see keepBalances): a
          // holding of a few thousand satoshis has the smallest unit count on
          // the account and a plain cut would delete the one row the Bitcoin
          // book spends
          balances: keepBalances(acct.balances),
        });
        balanceAsOf = new Date().toISOString();
      } else {
        // never treat a failed read as current: the desk shows the failure
        balanceStale = true;
        // a failed read is ambiguous — the exchange's edge refusing the
        // request and the exchange rejecting the key look the same. The public
        // Time feed needs no key, so its answer is read beside the failure and
        // decides the pause's length. Diagnostic only.
        const probe = await krakenReachable().catch(() => "");
        const detail = probe ? `${acct.message} — ${probe}` : acct.message;
        // a refusal at the edge never reached the exchange: nothing was sent
        // and the key was never tried, so the desk hears that in plain words
        // and the key keeps its standing rather than reading as rejected
        balanceError = acct.transient ? pauseReason(managed.conn.label, detail) : acct.message;
        // and every background reader backs the key off, so a failed read is
        // never retried straight into an exchange-side lockout
        await base44.asServiceRole.entities.ExchangeConnection.update(managed.conn.id, {
          // a transient refusal says nothing about the key: one whose read was
          // already verified keeps trading on its own state, while a key
          // nothing has verified yet is never lifted by a refusal either way
          ...(acct.transient && everVerified(managed.info) ? { status: "unreachable" } : {}),
          // the desk shows this connection's own last message, so a failure
          // that followed a success must replace it — otherwise the page keeps
          // reporting whatever the previous failure said
          status_message: balanceError.slice(0, 600),
          // the pause follows the probe's verdict, not only the refusal: when
          // the app cannot reach the exchange at all, retrying every cycle
          // spends seconds on a refusal that cannot change
          backoff_until: backoffUntil(detail),
        });
        // but the last saved balance still beats a blank figure
        if (managed.conn.balance_usd != null) {
          exchangeBalance = round(Number(managed.conn.balance_usd) || 0, 2);
          balanceAsOf = managed.conn.balance_updated_at || null;
        }
      }
    }

    // ---- wallet sync: reconcile the desk's open real positions with what
    // the exchange actually holds. Untracked holdings are imported as
    // positions the bot then manages, positions sold off on the exchange are
    // closed on the desk, partial differences are reconciled. This runs on
    // every full cycle (throttled to one sync per 10 minutes) so the desk and
    // the wallet stay reconciled permanently.
    let walletSync = null;
    stage = "wallet sync";
    if (
      managed.conn &&
      !light &&
      !dryRun &&
      !isBackedOff(connRow) &&
      Date.now() - (Number(config.last_wallet_sync_at) || 0) > 10 * 60000
    ) {
      const syncBalances = freshBalances || (connRow && Array.isArray(connRow.balances) ? connRow.balances : null);
      if (syncBalances && syncBalances.length) {
        walletSync = await syncExchangePositions(
          base44,
          // the fill-history throttle reads the last pull time off the stored row
          { ...managed.conn, fills_fetched_at: connRow ? connRow.fills_fetched_at : null },
          syncBalances,
          {
          ownerId: config.created_by_id,
          stopPct: Number(lrVal("default_stop_pct", 2.5)),
          targetR: liveEngine.targetR || 0,
        });
        await base44.entities.BotConfig.update(config.id, { last_wallet_sync_at: Date.now() });
      }
    }

    // ---- the dollar book's own cash, in the currency its orders settle in.
    // The account total further down prices every holding, the bitcoin
    // included, so reading that total as this book's dollars showed the Bitcoin
    // book's bitcoin as money the dollar desk could spend — it looked as though
    // the dollar desk had sold that bitcoin for cash it never received. The two
    // figures are written separately and the desk shows them separately.
    const liveCashRows = freshBalances && freshBalances.length
      ? freshBalances
      : connRow && Array.isArray(connRow.balances) ? connRow.balances : [];
    const liveCashFunding = pickFundingQuote(
      liveCashRows,
      managed.conn ? managed.conn.exchange : connRow ? connRow.exchange : "",
    );
    const liveCashUsd = liveCashFunding ? liveCashFunding.amount : 0;

    // ---- the dollar book's trading balance: its own cash plus what its open
    // positions are worth now. This is the money this desk is actually trading
    // with — the bitcoin in the same account belongs to the Bitcoin book and is
    // not in it. The first figure the desk ever sees is kept, once, as the
    // start, so the card can say what it began with and not only what it is.
    const liveTradingBalance = round(liveCashUsd + liveExposure + liveUnrealized, 2);
    let liveTradingStart = Number(config.live_trading_start_usd) || 0;
    if (!(liveTradingStart > 0) && liveTradingBalance > 0 && !dryRun) {
      liveTradingStart = liveTradingBalance;
      await base44.entities.BotConfig.update(config.id, { live_trading_start_usd: liveTradingStart }).catch(() => {});
    }

    // ---- live desk extras: the day's goal (the live target pct of the
    // exchange balance, saved balance when the live read failed) plus the
    // best and worst closed real trades of the day, so the desk can render
    // its progress and day movers without a second read
    const liveDayPct = Number(lrVal("daily_target_pct", 2)) || 2;
    // the goal is a percent of the money THIS book trades with, never the
    // account total: the Bitcoin the account holds is the other book's funding,
    // and a percent of the total made the dollar desk's target include it.
    // Both fallbacks below used to be that total — `exchangeBalance` prices
    // every holding and `balance_usd` stores the same figure — so an account
    // funded in bitcoin alone gave the dollar desk a goal, and a big one, out
    // of money it does not trade with. The dollar cash is the fallback; no
    // dollars is no goal.
    const liveGoalBase =
      liveTradingBalance > 0
        ? liveTradingBalance
        : liveCashUsd > 0
          ? liveCashUsd
          : null;
    const liveGoal = liveGoalBase != null ? round((liveGoalBase * liveDayPct) / 100) : null;
    // the live dollar desk's own day movers. This was the one list without a
    // quote filter, so a Bitcoin-book close — same mode, other book — was shown
    // as the dollar desk's best or worst of the day: a trade the dollar desk
    // never made, at a scale it never uses. Every list below is filtered to its
    // own quote, exactly as the paper and Bitcoin lists already were.
    const liveDayTrades = todays
      .filter((t) => (t.mode || "paper") === "real" && quoteOf(t.quote_asset) === "USD")
      .map((t) => ({
        symbol: t.symbol,
        side: t.side === "short" ? "short" : "long",
        pnl_usd: round(Number(t.pnl_usd) || 0),
        // a close with no percent keeps none: writing 0 made a missing figure
        // read as a flat trade on the desk's card
        pnl_pct: t.pnl_pct == null ? null : round(Number(t.pnl_pct) || 0),
        exit_reason: t.exit_reason || null,
        exchange: t.exchange || null,
        closed_at: t.closed_at || null,
      }))
      .sort((a, b) => b.pnl_usd - a.pnl_usd);
    // the paper desk's own day movers, in the same shape: both desks show the
    // same block, each from its own book
    const paperDayTrades = todays
      .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "USD")
      .map((t) => ({
        symbol: t.symbol,
        side: t.side === "short" ? "short" : "long",
        pnl_usd: round(Number(t.pnl_usd) || 0),
        // a close with no percent keeps none: writing 0 made a missing figure
        // read as a flat trade on the desk's card
        pnl_pct: t.pnl_pct == null ? null : round(Number(t.pnl_pct) || 0),
        exit_reason: t.exit_reason || null,
        closed_at: t.closed_at || null,
      }))
      .sort((a, b) => b.pnl_usd - a.pnl_usd);

    // The dollar book's own deployed size and open P&L. The position rows carry
    // both books and a Bitcoin position's size is in dollars too, so summing
    // every row put the Bitcoin book's money on the dollar desk: it reported $30k
    // deployed against $10k of cash while holding a few thousand of its own. The
    // deployed figure is read from the trades, so a light pass that priced
    // nothing still reports what the book holds; the open P&L can only come from
    // the rows that were priced. The Bitcoin book reports its own below.
    //
    // Both figures are the PAPER book's: a live position is the other desk's
    // money, and counting one here put the live book's P&L in the paper book's
    // equity. A position opened in this cycle is already deployed, so it counts
    // too — otherwise the desk reported the previous cycle's total.
    const openedOf = (desk, quote) =>
      opened.filter((o) => o.mode === desk && quoteOf(o.quote) === quote);
    const exposure =
      stillOpen
        .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "USD")
        .reduce((a, t) => a + (Number(t.size_usd) || 0), 0) +
      openedOf("paper", "USD").reduce((a, o) => a + (Number(o.size_usd) || 0), 0);
    const unrealized = positions
      .filter((p) => (p.mode || "paper") === "paper" && quoteOf(p.quote_asset) === "USD")
      .reduce((a, p) => a + (Number(p.pnl_usd) || 0), 0);
    // the Bitcoin the account holds, read from the freshest balance list this
    // cycle has: the account read just above when it succeeded, else the list
    // the Bitcoin legs already sized from — never a stored figure that predates
    // the buy, which is what showed a held Bitcoin as zero
    const btcHeld = pickBtcBalance(freshBalances && freshBalances.length ? freshBalances : btcBalances);

    // anchor the paper cash to the trades themselves: the original balance
    // plus everything booked minus what is deployed. Trusting the running
    // cash figure alone let it drift (overlapping cycles, balance resets
    // with positions open) and the desk quietly traded on money it didn't
    // have; anchored, equity always ties to booked profit exactly.
    // totals were fetched in the parallel stats read above
    const realizedTotal = (realizedAgg?.rows?.[0]?.sum_pnl_usd ?? 0) - (btcRealizedAgg?.rows?.[0]?.sum_pnl_usd ?? 0);
    const deployedTotal = (deployedAgg?.rows?.[0]?.sum_size_usd ?? 0) - (btcDeployedAgg?.rows?.[0]?.sum_size_usd ?? 0);
    const btcRealizedTotal = btcRealizedAgg?.rows?.[0]?.sum_pnl_usd ?? 0;
    const btcDeployedTotal = btcDeployedAgg?.rows?.[0]?.sum_size_usd ?? 0;
    // profit handling: compound rolls booked profit back into the trading
    // pool; stack sets profits aside so only the starting capital (plus any
    // accumulated losses) is at risk
    const stacked = Math.max(realizedTotal, 0);
    const anchoredCash =
      (config.profit_mode || "compound") === "stack"
        ? startBalance + (realizedTotal - stacked) - deployedTotal
        : startBalance + realizedTotal - deployedTotal;
    // equity ties directly to the money: starting balance plus everything
    // booked plus what the open positions are worth now. Mixing the in-loop
    // exposure with the aggregate understated equity whenever a position had
    // no live price (its size was subtracted but never added back).
    // NOTE (kept-sane guard): these equity/cash figures feed the desk panels
    // (EquityPanel.jsx, TodayProgress.jsx). The on-screen percent divides net
    // P&L by the first candle's open or the starting balance — NEVER by a
    // `|| 1` fallback, which once showed a bogus ±469% whenever a balance was
    // missing. After touching anything here, check both desk panels still
    // show sane percentages (paper and live) before shipping.
    const equity = startBalance + realizedTotal + unrealized;
    // the Bitcoin book anchors its own cash the same way: its starting bankroll
    // plus what it booked minus what it holds — never the dollar figures
    // the Bitcoin book's cash follows its own profit handling, as the dollar book's does
    const btcAnchoredCash = (paperBtcView.profit_mode || "compound") === "stack"
      ? btcStart + (btcRealizedTotal - Math.max(btcRealizedTotal, 0)) - btcDeployedTotal
      : btcStart + btcRealizedTotal - btcDeployedTotal;
    const btcUnrealized = positions
      .filter((p) => (p.mode || "paper") === "paper" && quoteOf(p.quote_asset) === "BTC")
      .reduce((a, p) => a + (Number(p.pnl_usd) || 0), 0);
    const btcEquity = btcStart + btcRealizedTotal + btcUnrealized;

    await base44.entities.BotConfig.update(config.id, {
      cash_balance: round(anchoredCash),
      btc_cash_balance: round(btcAnchoredCash),
      last_run_at: new Date().toISOString(),
    });

    // ---- save today's equity candle so the chart keeps its history even as
    // old trades age out of the journal
    const paperRealizedToday = realizedToday;
    // candles are per-user: one app user's equity chart must not overwrite
    // another's, so every write carries the owner and keys on owner + day
    const prevClose = prevCandles.length ? Number(prevCandles[0].close) : null;
    stage = "equity";
    const candleOpen = existingCandle
      ? Number(existingCandle.open)
      : prevClose != null
        ? prevClose
        : round(startBalance + realizedTotal - paperRealizedToday);
    const highBase = existingCandle ? Number(existingCandle.high) || candleOpen : candleOpen;
    const lowBase = existingCandle ? Number(existingCandle.low) || candleOpen : candleOpen;
    await base44.entities.EquityCandle.upsert(
      [
        {
          owner: user.id,
          day: todayKey,
          open: round(candleOpen),
          high: round(Math.max(highBase, candleOpen, equity)),
          low: round(Math.min(lowBase, candleOpen, equity)),
          close: round(equity),
          realized: round(paperRealizedToday),
          trades: paperTodays.length,
        },
      ],
      { key: ["owner", "day"] },
    );

    // ---- live desk equity candles: the same day-by-day history for real
    // trading, stored under a live-suffixed owner so the paper candles — and
    // the paper desk reset — stay untouched. Skipped when the exchange
    // balance could not be read this cycle, so stale figures never become
    // candle history.
    const liveEquityNow = exchangeBalance != null ? round(exchangeBalance + liveUnrealized) : null;
    if (liveEquityNow != null) {
      const liveOwner = `${user.id}|live`;
      const liveTodays = todays.filter((t) => (t.mode || "paper") === "real");
      const prevLiveClose = prevLiveCandles.length ? Number(prevLiveCandles[0].close) : null;
      const liveOpen = existingLive
        ? Number(existingLive.open)
        : prevLiveClose != null
          ? prevLiveClose
          : liveEquityNow;
      const liveHighBase = existingLive ? Number(existingLive.high) || liveOpen : liveOpen;
      const liveLowBase = existingLive ? Number(existingLive.low) || liveOpen : liveOpen;
      await base44.entities.EquityCandle.upsert(
        [
          {
            owner: liveOwner,
            day: todayKey,
            open: round(liveOpen),
            high: round(Math.max(liveHighBase, liveOpen, liveEquityNow)),
            low: round(Math.min(liveLowBase, liveOpen, liveEquityNow)),
            close: round(liveEquityNow),
            realized: round(liveRealized),
            trades: liveTodays.length,
          },
        ],
        { key: ["owner", "day"] },
      );
    }

    // ---- the Bitcoin books' own equity candles, in bitcoin: the same
    // day-by-day history the dollar desks get, written under each book's own
    // owner key so a BTC candle never mixes with a dollar one. The paper BTC
    // book's equity is its own bankroll plus what it booked; the live BTC
    // book's is the account's bitcoin plus its open legs' P&L, in bitcoin.
    if (btcUsdNow > 0) {
      const paperBtcEquityBtc = btcEquity / btcUsdNow;
      const paperBtcOpen = existingBtcCandle
        ? Number(existingBtcCandle.open)
        : prevBtcCandles.length
          ? Number(prevBtcCandles[0].close)
          : btcStart / btcUsdNow;
      const paperBtcHigh = existingBtcCandle ? Number(existingBtcCandle.high) || paperBtcOpen : paperBtcOpen;
      const paperBtcLow = existingBtcCandle ? Number(existingBtcCandle.low) || paperBtcOpen : paperBtcOpen;
      await base44.entities.EquityCandle.upsert(
        [
          {
            owner: `${user.id}|btc`,
            day: todayKey,
            open: round(paperBtcOpen, 8),
            high: round(Math.max(paperBtcHigh, paperBtcOpen, paperBtcEquityBtc), 8),
            low: round(Math.min(paperBtcLow, paperBtcOpen, paperBtcEquityBtc), 8),
            close: round(paperBtcEquityBtc, 8),
            realized: round(btcRealizedToday / btcUsdNow, 8),
            trades: btcTodays.length,
          },
        ],
        { key: ["owner", "day"] },
      );
      // the live BTC book is only written when the account's bitcoin was read:
      // a stale holding must never become candle history
      if (btcHeld > 0) {
        // the account's own Bitcoin, the capital this book has deployed in its
        // positions, and their open P&L: what the position spent is still the
        // account's money, and leaving it out made equity fall by the size of
        // every position opened
        const liveBtcEquityBtc = btcHeld + (liveBtcExposure + liveBtcUnrealized) / btcUsdNow;
        const liveBtcOpen = existingLiveBtc
          ? Number(existingLiveBtc.open)
          : prevLiveBtcCandles.length
            ? Number(prevLiveBtcCandles[0].close)
            : liveBtcEquityBtc;
        const liveBtcHigh = existingLiveBtc ? Number(existingLiveBtc.high) || liveBtcOpen : liveBtcOpen;
        const liveBtcLow = existingLiveBtc ? Number(existingLiveBtc.low) || liveBtcOpen : liveBtcOpen;
        const liveBtcRealizedBtc = liveBtcTodays.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0) / btcUsdNow;
        await base44.entities.EquityCandle.upsert(
          [
            {
              owner: `${user.id}|livebtc`,
              day: todayKey,
              open: round(liveBtcOpen, 8),
              high: round(Math.max(liveBtcHigh, liveBtcOpen, liveBtcEquityBtc), 8),
              low: round(Math.min(liveBtcLow, liveBtcOpen, liveBtcEquityBtc), 8),
              close: round(liveBtcEquityBtc, 8),
              realized: round(liveBtcRealizedBtc, 8),
              trades: liveBtcTodays.length,
            },
          ],
          { key: ["owner", "day"] },
        );
      }
    }

    // the rows a desk displays at the top of its board: the highest scores, and
    // never one side alone — when the board holds both, the best of the missing
    // side takes the last place, so the pick card can show a long and a short of
    // the same tape instead of whichever side happened to score highest
    const topWithBothSides = (rows, limit = 12) => {
      const all = Array.isArray(rows) ? rows : [];
      const list = all.slice(0, limit);
      if (list.length < 2) return list;
      const hasLong = list.some((r) => r.side !== "short");
      const hasShort = list.some((r) => r.side === "short");
      if (hasLong && hasShort) return list;
      const wanted = hasLong ? "short" : "long";
      const other = all.find((r) => (wanted === "short" ? r.side === "short" : r.side !== "short"));
      if (!other) return list;
      return [...list.slice(0, limit - 1), other];
    };
    // the Bitcoin board's own top rows, in the shape the dollar board's are:
    // a desk showing the Bitcoin book shows these and never a dollar pick.
    // A Bitcoin book takes longs only, so only its longs are shown.
    const btcTopOf = (board, engine) => ((board && board.rows) || []).filter((r) => r.side !== "short").slice(0, 12).map((r) => {
      // the margin engine's 3R target on the pick's own side; V3 targets
      // nothing, so its picks keep the scan's own level
      const dist = 3 * Math.abs(r.entry - r.stop);
      const target =
        engine.marginOn && r.entry > 0 && r.stop > 0 && r.entry !== r.stop
          ? round(r.side === "long" ? r.entry + dist : r.entry - dist, 8)
          : r.target;
      return {
        ...r,
        target,
        pair: `${r.symbol}/XBT`,
        exchange: managed.conn ? managed.conn.exchange : null,
      };
    });
    const btcTopRows = btcTopOf(btcBoard, paperBtcEngine);
    // the same day movers, from the Bitcoin book's own trades
    const btcDayRow = (t) => ({
      symbol: t.symbol,
      side: t.side === "short" ? "short" : "long",
      pnl_usd: round(Number(t.pnl_usd) || 0),
      // a close with no percent keeps none — see the dollar lists above
      pnl_pct: t.pnl_pct == null ? null : round(Number(t.pnl_pct) || 0),
      exit_reason: t.exit_reason || null,
      closed_at: t.closed_at || null,
    });
    const btcPaperDay = todays
      .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "BTC")
      .sort((a, b) => (Number(b.pnl_usd) || 0) - (Number(a.pnl_usd) || 0));
    const liveBtcDay = liveBtcTodays
      .slice()
      .sort((a, b) => (Number(b.pnl_usd) || 0) - (Number(a.pnl_usd) || 0));

    // ---- the desk's rows and its numbers, as one set. The manage pass above ran
    // before this cycle's entries, so without the positions just opened the desk
    // showed the previous cycle's count under today's rows; and the paper desk
    // listed every open position, the live book's included, while it counted
    // only its own — so the list ran long and the number sat short of it. Each
    // book now lists exactly the positions it holds and reports the length of
    // that same list.
    const openedRows = opened.map((o) => ({
      id: o.id,
      symbol: o.symbol,
      name: null,
      image: null,
      side: o.side === "short" ? "short" : "long",
      mode: o.mode === "real" ? "real" : "paper",
      quote_asset: quoteOf(o.quote),
      entry_price: round(o.entry, 8),
      current_price: round(o.entry, 8),
      stop_price: null,
      target_price: null,
      size_usd: round(o.size_usd),
      pnl_usd: 0,
      pnl_pct: 0,
      progress_pct: 0,
      // opened on this very cycle: marked to market from the next pass
      opened_this_cycle: true,
    }));
    const paperRows = [
      ...positions.filter((p) => (p.mode || "paper") === "paper"),
      ...openedRows.filter((r) => r.mode === "paper"),
    ];
    const liveRows = [...livePositions, ...openedRows.filter((r) => r.mode === "real")];
    const rowsOpenIn = (rows, quote) => rows.filter((r) => quoteOf(r.quote_asset) === quote).length;
    const paperOpenUsd = rowsOpenIn(paperRows, "USD");
    const paperOpenBtc = rowsOpenIn(paperRows, "BTC");
    const liveOpenUsd = rowsOpenIn(liveRows, "USD");
    const liveOpenBtc = rowsOpenIn(liveRows, "BTC");

    return Response.json({
      mode: config.mode,
      closed,
      opened,
      proposed,
      positions: paperRows,
      // the desk's top picks display the target the bot actually trades:
      // 6R from entry with the combo stack on, not the scan's raw level. The
      // list carries the best long and the best short of the board, so the
      // desk's pick card shows both sides of the tape.
      top: topWithBothSides(board.rows || []).map((r) => {
        const dist = 3 * Math.abs(r.entry - r.stop);
        const target =
          paperEngine.marginOn && r.entry > 0 && r.stop > 0 && r.entry !== r.stop
            ? round(r.side === "long" ? r.entry + dist : r.entry - dist, 8)
            : r.target;
        return {
          ...r,
          target,
          pair: `${r.symbol}/${(managed.conn && (managed.conn.quoteAsset || QUOTE_ASSET[managed.conn.exchange])) || "USDT"}`,
          exchange: managed.conn ? managed.conn.exchange : null,
        };
      }),
      // whether this pass was a light refresh: it reads no board, so the page
      // keeps the last full pass's scan figures instead of blanking them
      light: light === true,
      scanned: scannedNow ? board.scannedCount : null,
      scan_log: scanLog,
      v3: v3Summary,
      // the harmonic tool's own read and report, beside V3's and separate from it
      harmonic: harmonicSummary,
      harmonic_btc: harmonicBtcSummary,
      btc_markets: {
        on: btcMarketsOn(paperView),
        live_on: btcMarketsOn(liveView),
        // the connected exchange that serves this book, and why it has nothing
        // to scan when no connected exchange lists Bitcoin markets
        venue: btcVenue ? btcVenue.exchange : null,
        venue_label: btcVenue ? btcVenue.label : null,
        venue_reason: btcVenue ? null : "No connected exchange lists Bitcoin markets",
        // a live Bitcoin entry is placed on the live connection, so the book
        // trades real money only when that account is the Bitcoin venue
        live_tradeable: liveBtcVenue,
        // why no live Bitcoin entry could fire this pass, or null when the road
        // was clear and the desk simply found nothing that qualified
        blocked_reason: btcBlocked,
        // the bar this book actually reads, from its own saved rules, and every
        // Bitcoin long on the board with what became of it — so the bar on the
        // desk is the bar on the rules page, and a quiet book is explained
        score_bar: liveBtcView.score_bar == null ? null : Number(liveBtcView.score_bar),
        paper_score_bar: paperBtcView.score_bar == null ? null : Number(paperBtcView.score_bar),
        picks: btcPicks,
        paper_picks: paperBtcPicks,
        // and the paper book's own reason, so its desk says why too
        paper_blocked_reason: paperBtcBlocked,
        // the money the live Bitcoin book sizes from: the share of the spot
        // Bitcoin it may deploy, and the rules that cut it down
        spendable_btc: liveBtcSpendable == null ? null : round(liveBtcSpendable, 8),
        spendable_usd: liveBtcSpendable == null ? null : round(liveBtcSpendable * btcUsdNow, 2),
        use_pct: btcUsePct,
        cap_btc: round(btcCapBtc, 8),
        // the live Bitcoin book's own board, only when it scans differently
        live_board: liveBtcBoard && liveBtcBoard !== btcBoard
          ? {
              scanned: liveBtcBoard.scannedCount,
              universe: liveBtcBoard.universeCount,
              summary: liveBtcBoard.summary,
              median_change_24h: liveBtcBoard.medianChange24h,
              source: liveBtcBoard.source,
              top: btcTopOf(liveBtcBoard, liveBtcEngine),
            }
          : null,
        btc_usd: round(btcUsdNow, 2),
        // null, not zero, when this pass read no board: a light refresh scans
        // nothing, and "0 coins scanned" read as a broken scan
        scanned: btcBoard ? btcBoard.scannedCount : null,
        universe: btcBoard ? btcBoard.universeCount : 0,
        v3: btcV3Summary,
        // the Bitcoin market's own board: its picks, its mood and its counts —
        // a desk showing this book shows these and nothing off the dollar board
        board: {
          scanned: btcBoard ? btcBoard.scannedCount : null,
          universe: btcBoard ? btcBoard.universeCount : 0,
          summary: btcBoard ? btcBoard.summary : null,
          median_change_24h: btcBoard ? btcBoard.medianChange24h : 0,
          source: btcBoard ? btcBoard.source : "cache",
          top: btcTopRows,
        },
        // the Bitcoin book's own ledger: its own bankroll, its own cash, its own
        // open positions and its own brakes. Nothing here is shared with the
        // dollar figures above.
        book: {
          starting_balance: round(btcStart),
          starting_btc: btcBankrollBtc > 0 ? round(btcBankrollBtc, 8) : null,
          cash: round(btcAnchoredCash),
          equity: round(btcEquity),
          realized_today: round(btcRealizedToday),
          realized_total: round(btcRealizedTotal),
          unrealized: round(btcUnrealized),
          // the paper book's deployed size comes from the trades themselves, not
          // from the priced position rows: a light pass with no board still has
          // its positions open, and the desk must not show 0 deployed for them.
          // Its own paper positions only, the ones just opened included
          exposure: round(
            stillOpen
              .filter((t) => (t.mode || "paper") === "paper" && quoteOf(t.quote_asset) === "BTC")
              .reduce((a, t) => a + (Number(t.size_usd) || 0), 0) +
              openedOf("paper", "BTC").reduce((a, o) => a + (Number(o.size_usd) || 0), 0),
          ),
          open_paper: paperOpenBtc,
          open_live: liveOpenBtc,
          live_exposure: round(liveBtcExposure),
          live_unrealized: round(liveBtcUnrealized),
          live_realized_today: round(liveBtcRealizedToday),
          // the account's own Bitcoin: the funding this book spends, in bitcoin
          // and what it is worth at the live rate
          balance_btc: round(btcHeld, 8),
          balance_usd: round(btcHeld * btcUsdNow, 2),
          // the share of that holding this book may put to work, the hard cap it
          // must stay under, and the amount those two allow
          use_pct: btcUsePct,
          cap_btc: round(btcCapBtc, 8),
          usable_btc: round(btcSpendLimit(btcHeld, btcUsePct, btcCapBtc), 8),
          // the holding, the capital this book has deployed and the open P&L:
          // a position's cost is still the account's money, so counting only
          // the cash left made equity drop by every position opened
          equity_usd: round(btcHeld * btcUsdNow + liveBtcExposure + liveBtcUnrealized, 2),
          day_best: btcPaperDay.length ? btcDayRow(btcPaperDay[0]) : null,
          day_worst: btcPaperDay.length > 1 ? btcDayRow(btcPaperDay[btcPaperDay.length - 1]) : null,
          live_day_best: liveBtcDay.length ? btcDayRow(liveBtcDay[0]) : null,
          live_day_worst: liveBtcDay.length > 1 ? btcDayRow(liveBtcDay[liveBtcDay.length - 1]) : null,
          risk: btcRisk
            ? { block_entries: btcRisk.block_entries, size_multiplier: btcRisk.size_multiplier, reason: btcRisk.reason }
            : null,
        },
      },
      risk: paperRisk,
      live_risk: liveRisk,
      diagnostics: { risk_error: riskError, v3_error: v3Error },
      universe: board.universeCount,
      summary: board.summary,
      median_change_24h: board.medianChange24h,
      // BTC's share of the board and which way it moved over the day, as this
      // cycle read it — the weight the alt entries carried
      dominance,
      source: board.source,
      cash: round(anchoredCash),
      profit_mode: config.profit_mode || "compound",
      stacked: round(stacked),
      exposure: round(exposure),
      unrealized: round(unrealized),
      equity: round(equity),
      realized_today: round(realizedToday),
      // the paper desk's all-time booked result, for the "realised" card: the
      // dashboard used to read null here, so the total it showed was nothing
      // even though the book had closed trades. It is the dollar book's own
      // closed trades, never the Bitcoin book's.
      realized_total: round(realizedTotal),
      day_best: paperDayTrades[0] || null,
      day_worst: paperDayTrades.length > 1 ? paperDayTrades[paperDayTrades.length - 1] : null,
      daily_goal: round(goal),
      goal_hit: goalHit,
      live: {
        enabled: config.real_orders_enabled === true,
        paused: config.real_orders_enabled !== true,
        entry_ready: config.real_orders_enabled === true && live.conn != null && liveVerified,
        // and, when it cannot, the one account gate standing in the way — shown
        // on the desk, so a qualifying pick is never silently skipped
        entry_blocked: liveEntryBlocked,
        connection: managed.info
          ? {
              label: managed.info.label,
              exchange: managed.info.exchange,
              status: managed.info.status,
              status_message: managed.info.status_message,
              allow_trading: managed.info.allow_trading,
              last_checked_at: managed.info.last_checked_at,
              balance_usd: managed.info.balance_usd,
              balance_updated_at: managed.info.balance_updated_at,
            }
          : null,
        eligible_markets: eligibleCount,
        // the account's total, every holding priced: the figure that matches a
        // total balance on the exchange's own page
        balance_usd: exchangeBalance,
        // this book's own cash, and the total that also counts the bitcoin the
        // Bitcoin book holds — two figures, so neither is read as the other
        cash_usd: round(liveCashUsd, 2),
        account_usd: exchangeBalance != null ? round(exchangeBalance, 2) : null,
        // what this book is trading with, and what it had when the desk first
        // read it — cash plus its own positions, never the Bitcoin book's
        trading_balance: liveTradingBalance,
        trading_start: liveTradingStart > 0 ? round(liveTradingStart, 2) : null,
        // the account's Bitcoin holding and what it is worth: the funding the
        // BTC markets spend, surfaced so it can be watched as it is bought
        btc_balance: round(btcHeld, 8),
        btc_balance_usd: round(btcHeld * btcUsdNow, 2),
        btc_rate: round(btcUsdNow, 2),
        balance_as_of: balanceAsOf,
        balance_stale: balanceStale,
        balance_error: balanceError,
        // the live dollar book's own open positions, never the Bitcoin book's,
        // and read off the rows above so the number matches what is listed
        open_count: liveOpenUsd,
        cap_usd: liveBudgetCap,
        budget_left: liveBudgetCap > 0 ? round(Math.max(0, liveBudgetCap - liveExposure)) : null,
        exposure: round(liveExposure),
        unrealized: round(liveUnrealized),
        realized_today: round(liveRealized),
        daily_goal: liveGoal,
        goal_hit: liveGoal != null ? liveRealized >= liveGoal : false,
        day_best: liveDayTrades[0] || null,
        day_worst: liveDayTrades.length > 1 ? liveDayTrades[liveDayTrades.length - 1] : null,
        positions: liveRows,
      },
      sentiment: {
        checked: sentimentReads.size,
        flips: closed.filter((c) => c.exit_reason === "flipped").length,
        weakened: closed.filter((c) => c.exit_reason === "weakened").length,
      },
      wallet_sync: walletSync
        ? { imported: walletSync.imported.length, closed: walletSync.closed.length, adjusted: walletSync.adjusted.length, reason: walletSync.reason }
        : null,
      // the paper dollar book's own open positions: a Bitcoin-book position
      // takes a slot on its own desk, never one here. Counted off the rows the
      // desk lists, so the figure and the list can never disagree
      open_count: paperOpenUsd,
      config,
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    const message = String((error && error.message) || error);
    return Response.json({ error: `${stage}: ${message}` }, { status: 500 });
  }
}