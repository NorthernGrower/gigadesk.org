import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { asArray, round, fetchLivePrices } from '../../shared/market.ts';
import { placeMarketOrder, resolveLiveConnection } from '../../shared/orders.ts';
import { isBackedOff } from '../../shared/exchanges.ts';
import { liveRule, liveRulesView, lockSettings } from '../../shared/deskRules.ts';
import { btcBookView } from '../../shared/bookRules.ts';
import { toUsd } from '../../shared/quotes.ts';
import { singleExit, barMsFor, EXIT_HORIZON_BARS, EXIT_GIVE_R } from '../../shared/risk.ts';
import { sendWithIntent } from '../../shared/intents.ts';
// whose coins a close may sell: each trade sells only what it bought, and a book
// never reaches into the other book's holding of the same coin
import { ownedQuantity, bookQuantity, oppositeBook } from '../../shared/holdings.ts';
import { excursionOf, outcomeFields, recordLesson } from '../../shared/learn.ts';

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
      // every open real position is guarded, however it was opened or imported:
      // a breached stop or the per-trade loss cap closes it. Only a trade whose
      // Bot handling switch is off is the user's own and never touched here
      const open = asArray(
        await base44.asServiceRole.entities.Trade.filter(
          { created_by_id: config.created_by_id, mode: "real", status: "open" },
          { limit: 200 },
        ),
      ).filter((t) => t.bot_handling !== false);
      if (!open.length) continue;
      // managing a position must keep working while new live entries are paused
      const live = await resolveLiveConnection(base44, config, { manage: true });
      if (!live.conn) {
        owners.push({ owner: config.created_by_id, skipped: live.reason, closed: [] });
        continue;
      }
      const connRow = await base44.asServiceRole.entities.ExchangeConnection
        .get(live.conn.id)
        .catch(() => null);
      // a locked key needs silence to clear: a signed close attempt would
      // count against the lockout and extend it. A refusal at the exchange's
      // edge behaves the same in practice: the request never reaches the
      // exchange, so nothing is sent, but a close on every pass keeps the
      // address as refused as the traffic that got it there. The pause is the
      // door — when it expires this pass closes the position on its first
      // attempt, beside the cycle's read.
      if (isBackedOff(connRow)) {
        owners.push({ owner: config.created_by_id, skipped: "key lockout", closed: [] });
        continue;
      }

      const symbols = [...new Set(open.map((t) => String(t.symbol || "").toUpperCase()))];
      const prices = await fetchLivePrices([...symbols, "BTC"]);
      const btcUsd = Number(prices.get("BTC")) || 0;
      const leverage = Number(liveRule(LR, "margin_leverage", 2)) || 2;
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
              ...lockSettings(btcView),
            }
          : {
              maxLossPct: Number(liveRule(LR, "max_trade_loss_pct", 20)) || 0,
              timeframe: liveRule(LR, "timeframe", "1h"),
              ...lockSettings(LR),
            };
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
        let stop = Number(t.stop_price) || (side === "long" ? entry * 0.975 : entry * 1.025);
        if (t.v3_algo === true) {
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
        const rules = rulesFor(quote);
        const decision = singleExit({
          side,
          entry,
          stop,
          price,
          openedAt: t.opened_at,
          peak: Number(t.mfe_price) || 0,
          barMs: barMsFor(rules.timeframe),
          horizonBars: EXIT_HORIZON_BARS,
          maxLossPct: rules.maxLossPct,
          // the profit lock the owner switched on, running here so it holds
          // while the app is closed
          lockOn: rules.lockOn === true,
          lockArmPct: rules.lockArmPct,
          lockKeepPct: rules.lockKeepPct,
        });
        if (decision.exit && decision.locked) lockedCloses += 1;
        if (!decision.exit) {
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
              // only the quantity this position bought, out of its own book's
              // claim: the same coin may be open in the other book, and these
              // coins are not this close's to sell
              owned: ownedQuantity(t),
              bookQty: bookQuantity(open, { desk: "live", book: quote, symbol: t.symbol }),
              otherQty: bookQuantity(open, { desk: "live", book: oppositeBook(quote), symbol: t.symbol }),
              book: quote,
              clientId,
              ...(quote === "BTC" ? { quote: "BTC" } : {}),
              ...(side === "short" ? { margin: true, leverage } : {}),
            }),
        );
        if (!order.ok && !order.dust) {
          await base44.asServiceRole.entities.Alert.create({
            symbol: t.symbol,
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
      owners.push({ owner: config.created_by_id, exchange: live.conn.label, closed, locked: lockedCloses });
    }

    // per-owner summaries carry other users' positions for an admin caller
    return Response.json({ owners: owners.length, closed: owners.reduce((a, o) => a + o.closed.length, 0), reported: owners });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
