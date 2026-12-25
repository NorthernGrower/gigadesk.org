import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { asArray, round, fetchLivePrices } from '../../shared/market.ts';
import { placeMarketOrder, resolveLiveConnection } from '../../shared/orders.ts';
import { isBackedOff, edgeRefused } from '../../shared/exchanges.ts';
import { liveRule, liveRulesView, lockSettings } from '../../shared/deskRules.ts';
import { btcBookView } from '../../shared/bookRules.ts';
import { toUsd } from '../../shared/quotes.ts';
import { singleExit, safetyExit, barMsFor, EXIT_HORIZON_BARS, EXIT_GIVE_R } from '../../shared/risk.ts';
import { sendWithIntent } from '../../shared/intents.ts';
// whose coins a close may sell: each trade sells only what it bought, and a book
// never reaches into the other book's holding of the same coin
import { ownedQuantity } from '../../shared/holdings.ts';
import { excursionOf, outcomeFields, recordLesson } from '../../shared/learn.ts';
// a top pick's own exit (pickExit.ts): its plan's stop and hold timer, the
// profit lock up and the per-trade loss cap down (see singleExit's pick)
import { isTopPick } from '../../shared/sources.ts';
import { pickExitFor } from '../../shared/pickExit.ts';

// The desk's safety net, on a schedule. Until now a live position's stop was
// only checked inside a bot cycle, and a bot cycle only runs while the app is
// open: with the app closed — or while the cycle itself was failing — nothing
// looked at a stop at all, so a position could run straight past it. This runs
// on the platform's own schedule (Desk Guard workflow), with the app closed.
//
// It is deliberately narrower than a bot cycle: it *only* closes, and only on
// the two safety rules — a breached stop and the per-trade loss cap. Targets,
// break-even, trailing, scale-outs, mood flips, entries and the scan all stay
// in the app's cycle, because none of them can lose money by waiting.
//
// Both desks are guarded. A live close is a real market order; a paper one is
// booked on the desk at the price the same rule gives, with no order and no
// key. Until the paper pass was added the paper desk was managed only by the
// app's own cycle, so a paper position could sit past its loss cap while the
// app was closed and be cut at whatever price the next cycle found — a 5% cap
// booked −9.10% and −10.02% on two short top picks that way.
//
// One run per window keeps a repeated hit on this URL from firing signed sells
// into every user's exchange again.
const RUN_KEY = "desk_guard";
const RUN_COOLDOWN_MS = 3 * 60 * 1000;

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    // Admin-only: the run decrypts every user's stored keys and can place real
    // sells. The scheduled workflow calls it as its creator (an app admin).
    const user = await base44.auth
      .me()
      .catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
    // a scheduled workflow has no signed-in admin: the docs' only documented
    // session is a frontend call, and a workflow step runs as the app. So a
    // service account passes the same check an admin does — an ordinary user
    // never does, and a signed-out caller never reaches this line.
    if (user.role !== "admin" && user.is_service !== true)
      return Response.json({ error: "Forbidden" }, { status: 403 });

    const lastRun = asArray(
      await base44.asServiceRole.entities.MarketCache.filter({ key: RUN_KEY }, { limit: 1 }),
    )[0];
    const lastAt = Number((lastRun && lastRun.value && lastRun.value.at) || 0);
    if (Date.now() - lastAt < RUN_COOLDOWN_MS)
      return Response.json({ checked: 0, skipped: "recent_run" });
    await base44.asServiceRole.entities.MarketCache
      .upsert([{ key: RUN_KEY, value: { at: Date.now() } }], { key: "key" })
      .catch(() => {});

    const configs = asArray(
      await base44.asServiceRole.entities.BotConfig.filter({}, { sort: "-updated_date", limit: 50 }),
    );
    const owners = [];
    const seen = new Set();
    for (const config of configs) {
      // one set of rules per desk: only the freshest config governs an owner
      if (!config.created_by_id || seen.has(config.created_by_id)) continue;
      seen.add(config.created_by_id);
      const LR = config.live_rules || {};
      // ---- the paper desk: the same safety net with the app closed. A paper
      // close sends no order and needs no key, but until this pass nothing
      // looked at a paper position while the app was closed: the app's own
      // cycle runs only while it is open (a light pass every 90 s). A paper
      // trade that ran past its loss cap in that time was cut on the first
      // cycle after the app opened, at whatever price was then — two short top
      // picks against a 5% cap booked −9.10% and −10.02% that way. The same
      // two rules the live pass runs are checked here for every open paper
      // position too (the breached stop and the per-trade loss cap, with the
      // owner's profit lock and the horizon the one rule carries).
      let paperClosed = 0;
      const paperOpen = asArray(
        await base44.asServiceRole.entities.Trade.filter(
          { created_by_id: config.created_by_id, status: "open" },
          { limit: 200 },
        ),
      ).filter(
        (t) => t.bot_handling !== false && String(t.mode || "paper") !== "real",
      );
      if (paperOpen.length) {
        // each book reads its own rules, as the cycle does: the dollar book
        // the config's own paper values, the Bitcoin book its own saved set
        const paperBtc = btcBookView(config, config.btc_rules || {});
        const paperRules = (quote: string) => {
          const view = quote === "BTC" ? paperBtc : config;
          return {
            maxLossPct: Number(view.max_trade_loss_pct) || 0,
            timeframe: view.timeframe || "1h",
            pick_exit: view.pick_exit,
            pick_stop_cap_pct: view.pick_stop_cap_pct,
            pick_max_hold_hours: view.pick_max_hold_hours,
            ...lockSettings(view),
          };
        };
        const paperPx = await fetchLivePrices([
          ...new Set([...paperOpen.map((t) => String(t.symbol || "").toUpperCase()), "BTC"]),
        ]);
        const paperBtcUsd = Number(paperPx.get("BTC")) || 0;
        for (const t of paperOpen) {
          const quote = String(t.quote_asset || "").toUpperCase() === "BTC" ? "BTC" : "USD";
          // bitcoin itself is no dollar-book position: the cycle leaves it
          // alone and so does this pass
          if (quote === "USD" && String(t.symbol || "").toUpperCase() === "BTC") continue;
          const fx = quote === "BTC"
            ? Number(t.exit_fx_usd) > 0 ? Number(t.exit_fx_usd) : Number(t.fx_usd) || paperBtcUsd
            : 1;
          if (!(fx > 0)) continue;
          const priceUsd = Number(paperPx.get(String(t.symbol || "").toUpperCase())) || 0;
          if (!(priceUsd > 0)) continue; // cannot price it: leave it for the next pass
          const price = quote === "BTC" ? priceUsd / (paperBtcUsd > 0 ? paperBtcUsd : fx) : priceUsd;
          const side = t.side === "short" ? "short" : "long";
          const entry = Number(t.entry_price) || 0;
          if (!(entry > 0)) continue;
          // the same stop fields the live pass reads: the position's own stop,
          // and the tighter of the two a V3 row may carry; a top pick's stop is
          // its own plan's (pickExit.ts), with the per-trade loss cap below
          const pick = isTopPick(t);
          const rules = paperRules(quote);
          const pickX = pick ? pickExitFor(t, rules) : null;
          let stop = pick ? (pickX ? pickX.stop : 0) : Number(t.stop_price) || (side === "long" ? entry * 0.975 : entry * 1.025);
          if (!pick && t.v3_algo === true) {
            const v3Stop = Number(t.v3_stop) || 0;
            if (v3Stop > 0) stop = side === "long" ? Math.max(stop, v3Stop) : Math.min(stop, v3Stop);
          }
          const v3Row = t.v3_algo === true;
          const decision = singleExit({
            side,
            entry,
            stop,
            price,
            openedAt: t.opened_at,
            peak: Number(t.mfe_price) || 0,
            barMs: barMsFor(v3Row ? "1d" : rules.timeframe),
            horizonBars: v3Row
              ? Math.max(1, Number(t.v3_horizon_bars) || EXIT_HORIZON_BARS)
              : EXIT_HORIZON_BARS,
            maxLossPct: rules.maxLossPct,
            stopReason: v3Row ? "v3stop" : "stop",
            pick,
            pickMaxHoldHours: pick && pickX ? pickX.maxHoldHours : 0,
            lockOn: rules.lockOn === true,
            lockArmPct: rules.lockArmPct,
            lockKeepPct: rules.lockKeepPct,
          });
          if (!decision.exit) {
            // still running: keep its excursion, exactly as the live pass does
            const ride = excursionOf(t, side, price);
            if (
              ride &&
              (round(ride.mfe, 8) !== round(Number(t.mfe_price) || 0, 8) ||
                round(ride.mae, 8) !== round(Number(t.mae_price) || 0, 8))
            ) {
              await base44.asServiceRole.entities.Trade.update(t.id, {
                mfe_price: round(ride.mfe, 8),
                mae_price: round(ride.mae, 8),
              }).catch(() => {});
            }
            continue;
          }
          const exitPrice = decision.price;
          const reason = decision.reason;
          // the app's own cycle and this pass can meet on the same position:
          // the row is re-read so only the first writer books the close
          const current = await base44.asServiceRole.entities.Trade.get(t.id).catch(() => null);
          if (!current || current.status !== "open") continue;
          const qty = Number(t.quantity) || 0;
          const size = Number(t.size_usd) || 0;
          const pnlInQuote =
            side === "long" ? (exitPrice - entry) * qty : (entry - exitPrice) * qty;
          const pnl = toUsd(pnlInQuote, quote, fx);
          const pnlPct = size ? (pnl / size) * 100 : 0;
          // the fill is the price the close is booked at, so the excursion is
          // completed with it rather than with the level the decision read
          const closingRide = excursionOf(t, side, exitPrice);
          await base44.asServiceRole.entities.Trade.update(t.id, {
            status: "closed",
            close_blocked: null,
            exit_price: round(exitPrice, 8),
            pnl_usd: round(pnl),
            pnl_pct: round(pnlPct),
            ...(closingRide
              ? { mfe_price: round(closingRide.mfe, 8), mae_price: round(closingRide.mae, 8) }
              : {}),
            ...outcomeFields(t, pnlPct),
            closed_at: new Date().toISOString(),
            exit_reason: reason,
          });
          await base44.asServiceRole.entities.Alert.create({
            symbol: t.symbol,
            quote_asset: quote,
            title: `${t.symbol} closed ${pnl >= 0 ? "in profit" : "at a loss"} (${round(pnlPct)}%)`,
            message:
              `${
                reason === "stop"
                  ? `Stop hit at ${round(exitPrice, 8)}${quote === "BTC" ? " BTC" : ""}`
                  : reason === "max_loss"
                    ? `Per-trade loss cap reached at ${round(exitPrice, 8)}${quote === "BTC" ? " BTC" : ""}`
                    : reason === "time"
                      ? `Horizon reached after ${decision.bars_held} bars, closed at ${round(exitPrice, 8)}${quote === "BTC" ? " BTC" : ""}`
                      : decision.locked
                        ? `Profit lock: the run came back to the level it keeps and closed at ${round(exitPrice, 8)}${quote === "BTC" ? " BTC" : ""}`
                        : `Run booked at ${round(exitPrice, 8)}${quote === "BTC" ? " BTC" : ""} after giving back ${EXIT_GIVE_R}R from the best price`
              } — closed by the desk guard while the app was closed. P&L ${round(pnl)} USD.`,
            mode: "paper",
            kind: reason === "stop" || reason === "max_loss" ? "stop_hit" : "bot_close",
            severity: pnl >= 0 ? "success" : "danger",
            trade_id: t.id,
            created_by_id: config.created_by_id,
          }).catch(() => {});
          // the result carries into the desk's own pattern lessons, exactly as
          // the live pass and the cycle both do
          await recordLesson(base44, { ...t, quote_asset: quote }, pnlPct, pnl, reason).catch(() => {});
          paperClosed += 1;
        }
      }
      // every open real position is guarded, however it was opened or imported:
      // a breached stop or the per-trade loss cap closes it. Only a trade whose
      // Bot handling switch is off is the user's own and never touched here
      const open = asArray(
        await base44.asServiceRole.entities.Trade.filter(
          { created_by_id: config.created_by_id, mode: "real", status: "open" },
          { limit: 200 },
        ),
      ).filter((t) => t.bot_handling !== false);
      if (!open.length) {
        // a desk holding only paper positions still reports what this pass
        // booked for it: the paper closes are the summary's own number
        if (paperClosed) owners.push({ owner: config.created_by_id, paper: paperClosed, closed: [] });
        continue;
      }
      // each book's own guard: the dollar book reads the live rules, the
      // Bitcoin book its own live rules, so one book's loss cap or profit lock
      // never acts on the other's positions. The profit lock must be up by its
      // arm threshold, and from then on it may give back no more than its share
      const btcView = btcBookView(liveRulesView(config), LR.live_btc_rules);
      const rulesFor = (quote) =>
        quote === "BTC"
          ? {
              maxLossPct: Number(btcView.max_trade_loss_pct) || 0,
              timeframe: btcView.timeframe,
              pick_exit: btcView.pick_exit,
              pick_stop_cap_pct: btcView.pick_stop_cap_pct,
              pick_max_hold_hours: btcView.pick_max_hold_hours,
              ...lockSettings(btcView),
            }
          : {
              maxLossPct: Number(liveRule(LR, "max_trade_loss_pct", 20)) || 0,
              timeframe: liveRule(LR, "timeframe", "1h"),
              pick_exit: liveRule(LR, "pick_exit", true),
              pick_stop_cap_pct: liveRule(LR, "pick_stop_cap_pct", 5),
              pick_max_hold_hours: liveRule(LR, "pick_max_hold_hours", 96),
              ...lockSettings(LR),
            };

      // The desk cannot send a close this pass — no account to send it through,
      // or a key locked out after failed attempts. A position already past its
      // stop or its loss cap must not go quiet then: pricing needs no key, so
      // the breach is still found, and the reason is stamped on the position
      // in the words its card already prints. A stop that could not be sent is
      // never a mystery, and the note is cleared by the next pass that checks.
      const markUnchecked = async (why: string) => {
        let prices;
        try {
          prices = await fetchLivePrices(open.map((t) => String(t.symbol || "").toUpperCase()));
        } catch (e) {
          return; // nothing priceable: the card keeps whatever it had
        }
        for (const t of open) {
          const quote = String(t.quote_asset || "").toUpperCase() === "BTC" ? "BTC" : "USD";
          if (quote === "USD" && String(t.symbol || "").toUpperCase() === "BTC") continue;
          const entry = Number(t.entry_price) || 0;
          if (!(entry > 0)) continue;
          const priceNow = Number(prices.get(String(t.symbol || "").toUpperCase())) || 0;
          if (!(priceNow > 0)) continue;
          const side = t.side === "short" ? "short" : "long";
          // the same stop the check below reads: the position's own, the
          // tighter of the two a V3 row may carry, and a top pick's own plan
          // stop — with the desk's per-trade loss cap as the floor below it
          const pick = isTopPick(t);
          const pickX = pick ? pickExitFor(t, rulesFor(quote)) : null;
          let stop = pick ? (pickX ? pickX.stop : 0) : Number(t.stop_price) || (side === "long" ? entry * 0.975 : entry * 1.025);
          if (!pick && t.v3_algo === true) {
            const v3Stop = Number(t.v3_stop) || 0;
            if (v3Stop > 0) stop = side === "long" ? Math.max(stop, v3Stop) : Math.min(stop, v3Stop);
          }
          const at = safetyExit({
            side,
            entry,
            stop,
            price: priceNow,
            maxLossPct: rulesFor(quote).maxLossPct,
          });
          if (!at) continue;
          const said =
            `The desk guard could not close this at its ` +
            `${at.reason === "stop" ? "stop" : "per-trade loss cap"}: ${why}. ` +
            `It stays open until a close can be sent.`;
          if (String(t.close_blocked || "") !== said) {
            await base44.asServiceRole.entities.Trade.update(t.id, { close_blocked: said }).catch(() => {});
          }
        }
      };

      // managing a position must keep working while new live entries are paused
      const live = await resolveLiveConnection(base44, config, { manage: true });
      if (!live.conn) {
        await markUnchecked(live.reason || "no exchange account is available");
        owners.push({ owner: config.created_by_id, paper: paperClosed, skipped: live.reason, closed: [] });
        continue;
      }
      const connRow = await base44.asServiceRole.entities.ExchangeConnection
        .get(live.conn.id)
        .catch(() => null);
      // a locked key needs silence to clear: a signed close attempt would
      // count against the lockout and extend it, so this pass waits it out.
      // An edge refusal never reached the exchange, so nothing was sent and
      // nothing counts — a breached stop must never wait out that pause.
      if (isBackedOff(connRow) && !edgeRefused(connRow)) {
        await markUnchecked("the key is locked out after failed attempts");
        owners.push({ owner: config.created_by_id, paper: paperClosed, skipped: "key lockout", closed: [] });
        continue;
      }

      const symbols = [...new Set(open.map((t) => String(t.symbol || "").toUpperCase()))];
      const prices = await fetchLivePrices([...symbols, "BTC"]);
      const btcUsd = Number(prices.get("BTC")) || 0;
      const leverage = Number(liveRule(LR, "margin_leverage", 2)) || 2;
      const closed = [];
      // positions this pass closed on the profit lock, for the summary
      let lockedCloses = 0;

      for (const t of open) {
        const quote = String(t.quote_asset || "").toUpperCase() === "BTC" ? "BTC" : "USD";
        // bitcoin itself is never a dollar-book position, and this pass never
        // touches one: every exit here sells the bitcoin for dollars, which is
        // what the dollar desk must never do with the wallet the Bitcoin book
        // is funded from. It stays open until the user closes it themselves.
        if (quote === "USD" && String(t.symbol || "").toUpperCase() === "BTC") continue;
        // a BTC-quoted position's levels are in bitcoin: its tape is the
        // pair's price, taken from the dollar feed. For P&L that tape must be
        // translated at the rate the trade was opened (or last re-sized at) —
        // using today's rate against a size fixed at the old one made a solid
        // pair move read as a sliver of profit at the stop. Without a stored
        // rate the live one is the only option.
        // That rate is the P&L's, never the tape's. Dividing the price by it
        // mispriced every pair by the whole move in bitcoin since the entry — a
        // bitcoin that had fallen 10% read as a 10% drop in a pair that was
        // holding up — so this pass cut positions the cycle saw as healthy and
        // booked them at a sliver. The tape converts at today's rate, exactly
        // as the cycle does; the stored rate stays with the P&L below.
        let fx = quote === "BTC"
          ? Number(t.exit_fx_usd) > 0 ? Number(t.exit_fx_usd) : Number(t.fx_usd) || btcUsd
          : 1;
        if (!(fx > 0)) continue;
        const priceUsd = Number(prices.get(String(t.symbol || "").toUpperCase())) || 0;
        if (!(priceUsd > 0)) continue; // cannot price it: leave it for the next pass
        const price = quote === "BTC" ? priceUsd / (btcUsd > 0 ? btcUsd : fx) : priceUsd;
        const side = t.side === "short" ? "short" : "long";
        const entry = Number(t.entry_price) || 0;
        if (!(entry > 0)) continue;
        // the profit lock: a position up by the desk's arm threshold has its
        // stop raised to keep a share of the best price it reached — so a run
        // like this one's +5% books most of itself instead of riding back
        // down to the entry stop. It runs here, on the schedule, so it holds
        // while the app is closed, and it can only ever raise a stop.
        // a V3 position carries its protective stop in v3_stop as well as
        // stop_price: the cycle files the raise on both, but an older row or a
        // wallet import may carry it in one field only. Enforce the tighter of
        // the two, so a V3 trade can never slip past the guard's stop check.
        // a top pick's stop is its own plan's (pickExit.ts): the scan's stop
        // capped from the entry; the per-trade loss cap below still backs it
        // up, the profit lock is its exit on the way up, and its hold timer
        // closes it if the lock never armed
        const pick = isTopPick(t);
        const rules = rulesFor(quote);
        const pickX = pick ? pickExitFor(t, rules) : null;
        let stop = pick ? (pickX ? pickX.stop : 0) : Number(t.stop_price) || (side === "long" ? entry * 0.975 : entry * 1.025);
        if (!pick && t.v3_algo === true) {
          const v3Stop = Number(t.v3_stop) || 0;
          if (v3Stop > 0)
            stop = side === "long" ? Math.max(stop, v3Stop) : Math.min(stop, v3Stop);
        }
        const update: Record<string, any> = {};
        // the position's excursion, kept here as well as in the cycle: this
        // pass is the only writer while the app is closed, so a run that never
        // reaches the cycle would otherwise leave the best and worst prices
        // behind — and the two are what a longer study reads
        const ride = excursionOf(t, side, price);
        if (
          ride &&
          (round(ride.mfe, 8) !== round(Number(t.mfe_price) || 0, 8) ||
            round(ride.mae, 8) !== round(Number(t.mae_price) || 0, 8))
        ) {
          update.mfe_price = round(ride.mfe, 8);
          update.mae_price = round(ride.mae, 8);
        }
        // the one exit rule (risk.ts): the stop, the per-trade loss cap, the
        // owner's profit lock when this book has it on, and the horizon in bars
        // of this book's timeframe — the same call the cycle makes, so the two
        // can never disagree about whether a trade ends or where it fills.
        // a V3 position is held on daily bars, for the horizon its own row
        // records — exactly as its cycle holds it. This pass used the book's
        // scan timeframe (an hour by default) and the shared horizon, so it cut
        // a V3 trade after fifteen hours while the cycle held it fifteen days:
        // the one place the two runners could disagree about whether a trade
        // ends. The stop and the loss cap are unchanged either way.
        const v3Row = t.v3_algo === true;
        const decision = singleExit({
          side,
          entry,
          stop,
          price,
          openedAt: t.opened_at,
          peak: Number(t.mfe_price) || 0,
          barMs: barMsFor(v3Row ? "1d" : rules.timeframe),
          horizonBars: v3Row
            ? Math.max(1, Number(t.v3_horizon_bars) || EXIT_HORIZON_BARS)
            : EXIT_HORIZON_BARS,
          maxLossPct: rules.maxLossPct,
          // a V3 position names its own stop, so its close reads "v3stop"
          stopReason: v3Row ? "v3stop" : "stop",
          // a top pick's own exit: its plan's stop and hold timer, the profit
          // lock up, the per-trade loss cap down (pickExit.ts)
          pick,
          pickMaxHoldHours: pick && pickX ? pickX.maxHoldHours : 0,
          // the profit lock the owner switched on, running here so it holds
          // while the app is closed
          lockOn: rules.lockOn === true,
          lockArmPct: rules.lockArmPct,
          lockKeepPct: rules.lockKeepPct,
        });
        if (decision.exit && decision.locked) lockedCloses += 1;
        if (!decision.exit) {
          // a position this pass could check is no longer unexplained: the note
          // a skipped pass stamped is cleared here, so a card never goes on
          // saying a stop could not be sent after one was checked
          if (t.close_blocked) update.close_blocked = "";
          // nothing closed: persist the excursion this pass priced
          if (Object.keys(update).length)
            await base44.asServiceRole.entities.Trade.update(t.id, update).catch(() => {});
          continue;
        }
        const exitPrice = decision.price;
        const reason = decision.reason;
        // the app and this pass can meet on the same position: the row is
        // re-read so only the first writer sends a sell, never both
        const current = await base44.asServiceRole.entities.Trade.get(t.id).catch(() => null);
        if (!current || current.status !== "open") continue;
        // the close goes out under the position's own intent, the same key the
        // cycle uses: whichever of the two reaches the exchange first, the other
        // is refused by the venue as a duplicate client order id
        const order = await sendWithIntent(
          base44,
          {
            desk: "live",
            book: quote === "BTC" ? "BTC" : "USD",
            symbol: t.symbol,
            side: side === "short" ? "buy" : "sell",
            purpose: "close",
            identity: `close:${t.id}`,
            amount: Number(t.quantity) || 0,
            trade_id: t.id,
            exchange: live.conn.exchange,
            created_by_id: config.created_by_id,
          },
          (clientId) =>
            placeMarketOrder(live.conn, {
              symbol: t.symbol,
              side: side === "short" ? "buy" : "sell",
              quantity: ownedQuantity(t),
              book: quote,
              clientId,
              // the pair the trade was opened on, from its own row
              ...(quote === "BTC" ? { quote: "BTC" } : { quote: "USD" }),
              ...(side === "short" ? { margin: true, leverage } : {}),
            }),
        );
        if (!order.ok && !order.dust) {
          await base44.asServiceRole.entities.Alert.create({
            symbol: t.symbol,
            quote_asset: quote,
            title: `Could not close ${t.symbol} on the desk guard`,
            message: order.message,
            mode: "live",
            kind: "order_failed",
            severity: "danger",
            trade_id: t.id,
            created_by_id: config.created_by_id,
          });
          continue;
        }
        // an exchange fill is the real price when it reports one; the booked
        // level stands in when it does not, exactly as the cycle books it
        const filled = Number(order.avg_price) || exitPrice;
        const qty = Number(t.quantity) || 0;
        const size = Number(t.size_usd) || 0;
        const pnlInQuote =
          side === "long" ? (filled - entry) * qty : (entry - filled) * qty;
        const pnl = toUsd(pnlInQuote, quote, fx);
        const pnlPct = size ? (pnl / size) * 100 : 0;
        // the fill is the last print the position saw, so the excursion is
        // completed with it rather than with the level the decision was made
        // on — and with this pass's own marks folded in, never instead of them
        const closingRide = excursionOf(
          {
            ...t,
            mfe_price: update.mfe_price ?? t.mfe_price,
            mae_price: update.mae_price ?? t.mae_price,
          },
          side,
          filled,
        );
        const dustNote = order.dust
          ? `The exchange holds ${order.held_qty} ${t.symbol}, below its minimum sellable amount — closed on the desk without an order. `
          : "";
        await base44.asServiceRole.entities.Trade.update(t.id, {
          ...update,
          status: "closed",
          exit_price: round(filled, 8),
          pnl_usd: round(pnl),
          pnl_pct: round(pnlPct),
          ...(closingRide
            ? { mfe_price: round(closingRide.mfe, 8), mae_price: round(closingRide.mae, 8) }
            : {}),
          ...outcomeFields(t, pnlPct),
          closed_at: new Date().toISOString(),
          exit_reason: reason,
        });
        await base44.asServiceRole.entities.Alert.create({
          symbol: t.symbol,
          title: `${t.symbol} closed ${pnl >= 0 ? "in profit" : "at a loss"} (${round(pnlPct)}%)`,
          message:
            dustNote +
            `${
              reason === "stop"
                ? `Stop hit at ${round(filled, 8)}${quote === "BTC" ? " BTC" : ""}`
                : reason === "max_loss"
                  ? `Per-trade loss cap reached at ${round(filled, 8)}${quote === "BTC" ? " BTC" : ""}`
                  : reason === "time"
                    ? `Horizon reached after ${decision.bars_held} bars, closed at ${round(filled, 8)}${quote === "BTC" ? " BTC" : ""}`
                    : decision.locked
                      ? `Profit lock: the run came back to the level it keeps and closed at ${round(filled, 8)}${quote === "BTC" ? " BTC" : ""}`
                      : `Run booked at ${round(filled, 8)}${quote === "BTC" ? " BTC" : ""} after giving back ${EXIT_GIVE_R}R from the best price`
            } — closed by the desk guard while the app was closed. P&L ${round(pnl)} USD.`,
          mode: "live",
          kind: reason === "stop" ? "stop_hit" : "bot_close",
          severity: dustNote ? "warning" : pnl >= 0 ? "success" : "danger",
          trade_id: t.id,
          created_by_id: config.created_by_id,
        });
        // the result carries into the desk's own pattern lessons, exactly as a
        // cycle close does
        await recordLesson(base44, { ...t, quote_asset: quote }, pnlPct, pnl, reason).catch(() => {});
        closed.push({ symbol: t.symbol, side, reason, exit_price: round(filled, 8), pnl_usd: round(pnl) });
      }
      owners.push({ owner: config.created_by_id, paper: paperClosed, exchange: live.conn.label, closed, locked: lockedCloses });
    }

    // per-owner summaries carry other users' positions for an admin caller
    return Response.json({ owners: owners.length, closed: owners.reduce((a, o) => a + o.closed.length, 0), reported: owners });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}