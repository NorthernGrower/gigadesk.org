import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { ToolLoopAgent, tool, stepCountIs } from "npm:ai@7.0.16";
import { createOpenAICompatible } from "npm:@ai-sdk/openai-compatible@3.0.5";
import { z } from "npm:zod@4.4.3";
import { asArray, round, fetchLivePrices, fetchCandles } from "../../shared/market.ts";
import { placeMarketOrder, resolveLiveConnection, QUOTE_ASSET } from "../../shared/orders.ts";
import { readAccount, accountValueUsd, pickFundingQuote, fetchMarketConstraints, everVerified } from "../../shared/exchanges.ts";
import { sendWithIntent } from "../../shared/intents.ts";
import { entryMinimum } from "../../shared/entryRules.ts";
import { excursionOf, outcomeFields, riskPctAt, rulesSnapshot } from "../../shared/learn.ts";
import { liveRulesView } from "../../shared/deskRules.ts";
import { scanBoard, resolveDeskVenue } from "../../shared/scan.ts";
import { learningReport, btcRegime } from "../../shared/analyst.ts";
import {
  AI_TRADER_MODEL,
  AI_TRADER_INSTRUCTIONS,
  aiTraderBrief,
  aiTraderSettings,
  appendReasoning,
  boardRowsFor,
} from "../../shared/aiTrader.ts";

// The desk's discretionary trader.
//
// An agent loop, not a fixed script: it is handed everything the desk knows
// (its own limits, the account, every open position, its record and the bot's,
// the learned lessons, the scanned board, BTC's regime, the measured findings
// and its own last journal entries) and three tools. It decides, like a person
// would, whether there is a trade worth taking. Its own positions are tagged
// ai_trader and carry bot_handling:false, so the bot's strict exits never touch
// them — the trader is their exit, with the desk's hard loss cap as backstop.
//
// It is gated by the live desk's own switch (live_rules.ai_trader) and works
// inside a slice: a position count and a share of the account's free quote cash.
// With the switch off, or live trading paused, it makes no model call at all.
const list = (page: any) => (Array.isArray(page) ? page : (page && page.items) || []);

export default async function (req) {
  let stage = "setup";
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e: any) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const force = body.force === true;
    // a dry run reads the whole picture and writes the journal, but places no
    // order and stores nothing: the way to check the trader before switching it on
    const dry = body.dry === true;

    stage = "config";
    const config = list(
      await base44.entities.BotConfig.filter({ created_by_id: user.id }, { sort: "-updated_date", limit: 1 }),
    )[0];
    if (!config) return Response.json({ enabled: false, reason: "Save the bot rules first" });
    const liveView = liveRulesView(config);
    const settings = aiTraderSettings(liveView);
    if (!settings.on && !dry) return Response.json({ enabled: false, reason: "The AI trader is off for the live desk" });
    if (config.real_orders_enabled !== true && !dry) return Response.json({ enabled: false, reason: "Live trading is paused" });
    const owner = config.created_by_id || user.id;

    // a review in the last two minutes answers instead of paying for another
    stage = "throttle";
    const recent = list(
      await base44.asServiceRole.entities.AiTraderDecision.filter(
        { owner, desk: "live" },
        { sort: "-ran_at", limit: 1 },
      ),
    );
    const lastDecision = recent[0] || null;
    const lastMs = lastDecision && lastDecision.ran_at ? Date.parse(lastDecision.ran_at) : 0;
    if (!force && !dry && lastMs && Date.now() - lastMs < 2 * 60000) {
      return Response.json({ enabled: true, cached: true, decision: lastDecision });
    }

    stage = "connection";
    const live = await resolveLiveConnection(
      base44,
      { ...liveView, id: config.id, created_by_id: owner },
      { manage: dry, readOnly: true },
    );
    if (!live.conn) return Response.json({ enabled: false, reason: live.reason || "No live exchange account is ready" });
    const connRow = await base44.asServiceRole.entities.ExchangeConnection.get(live.conn.id).catch(() => null);
    if (!connRow || !everVerified(connRow) || connRow.allow_trading !== true) {
      return Response.json({ enabled: false, reason: "The exchange account is not verified for trading" });
    }

    stage = "account";
    const acct = await readAccount(live.conn);
    const funding = pickFundingQuote(acct.ok ? acct.balances : connRow.balances || [], live.conn.exchange);
    const freeQuote = funding ? Number(funding.amount) || 0 : 0;
    const quoteAsset = funding ? funding.asset : QUOTE_ASSET[live.conn.exchange] || "USD";
    // The slice is a share of the whole account, not only of the idle quote
    // cash: a $117 account holding $6 of cash still has a fifth of itself to
    // trade. The cash for a buy is raised from holdings the desk does not manage
    // (see `sellable`), so the slice is never a fraction of a fraction.
    const accountTotalUsd = await accountValueUsd(live.conn, acct.ok ? acct.balances : connRow.balances || []).catch(() => 0);
    const budgetUsd = (Math.max(accountTotalUsd, freeQuote) * settings.budgetPct) / 100;
    if (!(budgetUsd > 0)) {
      return Response.json({ enabled: true, reason: "The account holds no value for the AI trader to trade" });
    }
    live.conn.quoteAsset = quoteAsset;

    stage = "trades";
    const readAll = async (query: any, sort = "-created_date") => {
      const out: any[] = [];
      let cursor: string | undefined;
      do {
        const page: any = await base44.entities.Trade.filter(query, {
          sort,
          limit: 200,
          ...(cursor ? { cursor } : {}),
        });
        out.push(...list(page));
        cursor = page && page.next_cursor;
      } while (cursor);
      return out;
    };
    const since = new Date(Date.now() - 90 * 86400000).toISOString();
    const [openAll, closedAll] = await Promise.all([
      readAll({ status: "open", created_by_id: owner }),
      readAll({ status: "closed", created_by_id: owner, closed_at: { $gte: since } }),
    ]);
    // the live dollar book only: the AI trader never trades the Bitcoin or perp books
    const isLiveDollar = (t: any) =>
      (t.mode || "paper") === "real" &&
      (t.quote_asset || "USD") !== "BTC" &&
      (t.funded_from || "USD") === "USD";
    const openLive = openAll.filter(isLiveDollar);
    const closedLive = closedAll.filter(isLiveDollar);

    // Holdings the desk does not manage: coin balances with no open real
    // position behind them. A buy bigger than the free quote cash is funded by
    // selling just enough of one of these — never bitcoin (the dollar desk
    // never sells it) and never a coin an open position holds.
    const heldSymbols = new Set(
      openAll
        .filter((t: any) => (t.mode || "paper") === "real")
        .map((t: any) => String(t.symbol || "").toUpperCase().replace(/\/.*$/, "")),
    );
    const sellable = (acct.ok ? acct.balances : connRow.balances || [])
      .map((b: any) => ({ asset: String(b.asset || "").toUpperCase(), total: Number(b.total) || 0 }))
      .filter((b: any) => b.total > 0)
      .filter((b: any) => !["USD", "USDT", "USDC", "CAD", "EUR", "GBP", "BTC", "XBT"].includes(b.asset))
      .filter((b: any) => !heldSymbols.has(b.asset));

    stage = "board";
    const venue = await resolveDeskVenue(base44, config);
    const watch = list(await base44.entities.Watchlist.list({ limit: 60 }).catch(() => []));
    const board = await scanBoard({
      timeframe: liveView.timeframe || "1h",
      scope: liveView.market_cap_scope || "all",
      dailyTargetPct: Number(liveView.daily_target_pct) || 2,
      extraSymbols: watch.map((w: any) => w.symbol),
      confluenceV2: liveView.confluence_v2 !== false,
      sortBy: String(liveView.board_sort || "read_long"),
      feed: venue,
    });

    stage = "prices";
    const btcDaily = await fetchCandles("BTC", "1d", 260, venue).catch(() => null);
    const btc = btcRegime(btcDaily);
    const symbols = [
      ...new Set([
        ...openLive.map((t: any) => t.symbol),
        ...board.rows.slice(0, 12).map((r: any) => r.symbol),
        ...sellable.map((b: any) => b.asset),
      ]),
    ];
    const px: Map<string, number> = await fetchLivePrices(symbols).catch(() => new Map());
    const priceOf = (s: string) => Number(px.get(String(s || "").toUpperCase())) || 0;

    stage = "lessons";
    const lessons = learningReport(
      list(
        await base44.entities.Lesson
          .filter({ created_by_id: owner }, { sort: "-created_date", limit: 500 })
          .catch(() => []),
      ),
    );
    const memory = list(
      await base44.asServiceRole.entities.AiTraderDecision.filter(
        { owner, desk: "live" },
        { sort: "-ran_at", limit: 6 },
      ),
    )
      .filter((d: any) => !lastDecision || d.ran_at !== lastDecision.ran_at)
      .slice(0, 5)
      .map((d: any) => ({
        ran_at: d.ran_at,
        reasoning: d.reasoning,
        actions: (d.actions || []).map((a: any) => ({ type: a.type, symbol: a.symbol, ok: a.ok })),
      }));

    const positions = openLive.map((t: any) => {
      const mark = priceOf(t.symbol) || Number(t.entry_price) || 0;
      const entry = Number(t.entry_price) || 0;
      const qty = Number(t.quantity) || 0;
      const size = Number(t.size_usd) || 0;
      const pnl = (mark - entry) * qty;
      return {
        trade_id: t.id,
        owner: t.ai_trader === true ? "you" : "bot",
        symbol: t.symbol,
        entry,
        price: mark,
        size_usd: size,
        stop: t.stop_price ?? null,
        target: t.target_price ?? null,
        pnl_usd: round(pnl),
        pnl_pct: round(size > 0 ? (pnl / size) * 100 : 0, 2),
        age_hours: t.opened_at ? round((Date.now() - Date.parse(t.opened_at)) / 3600000, 1) : null,
        source: t.entry_source || "",
        score: t.score ?? null,
        thesis: t.ai_trader === true ? t.rationale || "" : "",
      };
    });

    const brief = aiTraderBrief({
      nowMs: Date.now(),
      settings,
      account: {
        quote_asset: quoteAsset,
        free_quote_usd: freeQuote,
        account_value_usd: round(accountTotalUsd, 2),
        budget_usd: budgetUsd,
        // the unmanaged holdings a buy may be funded from, largest first
        holdings: sellable
          .map((b: any) => ({ asset: b.asset, value_usd: round(b.total * priceOf(b.asset), 2) }))
          .filter((h: any) => h.value_usd >= 1)
          .sort((a: any, b: any) => b.value_usd - a.value_usd),
      },
      positions,
      closed: closedLive,
      lessons,
      board: boardRowsFor(board.rows, 30),
      btc,
      memory,
    });

    stage = "agent";
    const constraints = await fetchMarketConstraints(live.conn).catch(() => null);
    const state = {
      deployed: positions.filter((p: any) => p.owner === "you").reduce((a: number, p: any) => a + p.size_usd, 0),
      openCount: positions.filter((p: any) => p.owner === "you").length,
      budgetUsd,
      freeQuote,
      openSymbols: new Set(openLive.map((t: any) => String(t.symbol || "").toUpperCase())),
      quoteAsset,
      exchange: live.conn.exchange,
      runId: new Date().toISOString(),
    };
    const actions: any[] = [];

    // Sells just enough of the unmanaged holdings to put `need` USD of quote
    // cash in the account: largest first, each at market, one order per coin.
    // Every sale is logged beside the trade it funded.
    const raiseQuote = async (need: number) => {
      let short = need;
      for (const h of sellable) {
        if (!(short > 0)) break;
        const px = priceOf(h.asset);
        if (!(px > 0)) continue;
        const valueUsd = h.total * px;
        const minUsd = entryMinimum(constraints, h.asset, state.quoteAsset, px);
        if (valueUsd < Math.max(minUsd, 1)) continue;
        // a little over the shortfall covers the sale's own fee
        const qty = Math.min(h.total, (short / px) * 1.01);
        if (!(qty * px >= minUsd)) continue;
        const res = await sendWithIntent(
          base44,
          {
            desk: "live",
            book: "USD",
            symbol: h.asset,
            side: "sell",
            purpose: "close",
            identity: `ai-fund:${h.asset}:${state.runId}`,
            amount: round(qty, 8),
            exchange: state.exchange,
            created_by_id: owner,
          },
          (clientId: string) =>
            placeMarketOrder(live.conn, {
              symbol: h.asset,
              side: "sell",
              quantity: round(qty, 8),
              price: px,
              clientId,
              book: "USD",
              quote: state.quoteAsset,
            }),
        );
        const got = res.ok ? (Number(res.filled_qty) || qty) * px * 0.997 : 0;
        actions.push({
          type: "fund",
          symbol: h.asset,
          usd: round(got, 2),
          ok: res.ok,
          ...(res.ok ? {} : { message: res.message || "the sale was refused" }),
        });
        if (res.ok) {
          state.freeQuote += got;
          short -= got;
          h.total -= qty;
        }
      }
      return need - short;
    };

    const { baseURL, token, headers } = base44.asServiceRole.aiGateway.connection();
    const models = createOpenAICompatible({ name: "base44", baseURL, apiKey: token, headers });

    const agent = new ToolLoopAgent({
      model: models(AI_TRADER_MODEL),
      instructions: AI_TRADER_INSTRUCTIONS,
      tools: {
        open_long: tool({
          description:
            "Open a spot long at market on the connected exchange, sized in USD. Requires a stop level and a one-sentence thesis.",
          inputSchema: z.object({
            symbol: z.string().describe("Coin symbol, e.g. SOL"),
            usd: z.number().describe("Dollars to spend"),
            stop_price: z.number().describe("The price at which the idea is dead — below the market"),
            target_price: z.number().optional().describe("The price you expect it to reach, if you have one"),
            thesis: z.string().describe("Why this trade, why now, what would prove it wrong"),
            reasoning: z
              .string()
              .describe("Your journal explanation of this trade, in your own voice, for the person whose money it is"),
          }),
          execute: async ({ symbol, usd, stop_price, target_price, thesis, reasoning }: any) => {
            if (dry) return { ok: false, message: "Dry run: no orders are placed." };
            const sym = String(symbol || "").toUpperCase().replace(/\/.*$/, "").replace(/(USDT|USD)$/, "");
            const row = board.rows.find((r: any) => String(r.symbol).toUpperCase() === sym);
            if (!row) return { ok: false, message: `${sym} is not on the scanned board — pick a coin the desk actually scanned` };
            if (state.openSymbols.has(sym)) return { ok: false, message: `The desk already holds ${sym} — one position per coin` };
            if (state.openCount >= settings.maxPositions) {
              return { ok: false, message: `You already hold ${state.openCount} of your ${settings.maxPositions} allowed positions — close one first` };
            }
            const livePx = priceOf(sym) || Number(row.price) || 0;
            if (!(livePx > 0)) return { ok: false, message: `No live price for ${sym} right now` };
            const stop = Number(stop_price) || 0;
            if (!(stop > 0) || stop >= livePx) {
              return { ok: false, message: `The stop must be a price below the market (${livePx}) — where the idea is dead` };
            }
            const remaining = state.budgetUsd - state.deployed;
            const minOrder = entryMinimum(constraints, sym, state.quoteAsset, livePx);
            let size = Math.min(Number(usd) || 0, remaining);
            if (minOrder > 0 && size < minOrder) size = Math.min(minOrder, remaining);
            if (!(size > 0)) {
              return { ok: false, message: `No budget left: ${round(remaining, 2)} USD remains of your ${round(state.budgetUsd, 2)} slice` };
            }
            if (minOrder > 0 && size < minOrder) {
              return { ok: false, message: `${sym} needs at least ${round(minOrder, 2)} USD at this price and your slice has ${round(remaining, 2)} USD left` };
            }
            const want = round(size, 2);
            // the slice is a share of the whole account, so the cash for it may
            // be sitting in a holding the desk does not manage: sell just enough
            // of one to cover the order when the free quote cash is short
            const cashNeeded = want * 1.005;
            if (state.freeQuote < cashNeeded) {
              await raiseQuote(cashNeeded - state.freeQuote);
              if (state.freeQuote < cashNeeded) {
                const message = `Only ${round(state.freeQuote, 2)} USD of quote cash is free and no unmanaged holding could be sold to cover the ${round(want, 2)} USD order`;
                actions.push({ type: "open", symbol: sym, usd: want, ok: false, message });
                return { ok: false, message };
              }
            }
            const res = await sendWithIntent(
              base44,
              {
                desk: "live",
                book: "USD",
                symbol: sym,
                side: "buy",
                purpose: "entry",
                identity: `ai:${sym}:${state.runId}`,
                amount: want,
                exchange: state.exchange,
                created_by_id: owner,
              },
              (clientId: string) =>
                placeMarketOrder(live.conn, {
                  symbol: sym,
                  side: "buy",
                  usd: want,
                  price: livePx,
                  clientId,
                  book: "USD",
                  quote: state.quoteAsset,
                }),
            );
            if (!res.ok) {
              const message = res.message || "The exchange refused the order";
              actions.push({ type: "open", symbol: sym, usd: want, ok: false, message });
              return { ok: false, message };
            }
            const fill = Number(res.avg_price) || livePx;
            const qty = Number(res.filled_qty) || want / fill;
            const created = await base44.entities.Trade.create({
              symbol: sym,
              name: row.name || sym,
              image: row.image || "",
              side: "long",
              mode: "real",
              status: "open",
              entry_price: round(fill, 8),
              quantity: round(qty, 8),
              size_usd: round(want),
              stop_price: round(stop, 8),
              ...(Number(target_price) > 0 ? { target_price: round(Number(target_price), 8) } : {}),
              peak_price: round(fill, 8),
              risk_pct: round(riskPctAt(fill, stop), 2),
              score: row.score ?? null,
              pattern: `long/${row.market_cap_bucket || "mid"}`,
              entry_source: "ai_trader",
              ai_trader: true,
              bot_handling: false,
              manual: false,
              funded_from: "USD",
              quote_asset: "USD",
              rules_snapshot: rulesSnapshot({ desk: "live", book: "USD", view: liveView, btcAbove200d: btc ? btc.above_200d : null }),
              exchange: state.exchange,
              exchange_order_id: res.order_id || "",
              rationale: String(thesis || "").slice(0, 600),
              agent_reasoning: appendReasoning("", "Opened", reasoning || thesis),
              opened_at: new Date().toISOString(),
            });
            state.deployed += want;
            state.openCount += 1;
            state.openSymbols.add(sym);
            state.freeQuote -= want * 1.005;
            actions.push({ type: "open", symbol: sym, usd: want, entry: round(fill, 8), stop: round(stop, 8), ok: true, trade_id: created.id });
            await base44.entities.Alert.create({
              symbol: sym,
              title: `AI trader opened a long on ${sym}`,
              message: `${String(thesis || "").slice(0, 240)} Entry ${round(fill, 6)}, stop ${round(stop, 6)}, ${round(want)} USD. Real order on ${live.conn.label || state.exchange}.`,
              mode: "live",
              kind: "bot_open",
              severity: "info",
              trade_id: created.id,
            });
            return { ok: true, trade_id: created.id, symbol: sym, entry: round(fill, 8), usd: want, stop: round(stop, 8) };
          },
        }),
        close_position: tool({
          description: "Sell a position you opened, at market, with a one-line reason.",
          inputSchema: z.object({
            trade_id: z.string().describe("The trade_id of one of your open positions"),
            reason: z.string().describe("Why you are closing it, in one line"),
            reasoning: z
              .string()
              .describe("Your journal explanation of the close, in your own voice, for the person whose money it is"),
          }),
          execute: async ({ trade_id, reason, reasoning }: any) => {
            if (dry) return { ok: false, message: "Dry run: no orders are placed." };
            const t: any = openLive.find((x: any) => x.id === trade_id);
            if (!t) return { ok: false, message: "No open position with that trade_id" };
            if (t.ai_trader !== true) return { ok: false, message: `${t.symbol} is the bot's position — you may only close your own` };
            if (t.__aiClosed) return { ok: false, message: `${t.symbol} was already closed in this review` };
            const qty = Number(t.quantity) || 0;
            if (!(qty > 0)) return { ok: false, message: "This position records no quantity" };
            const px = priceOf(t.symbol);
            const res = await sendWithIntent(
              base44,
              {
                desk: "live",
                book: "USD",
                symbol: t.symbol,
                side: "sell",
                purpose: "close",
                identity: `ai-close:${t.id}`,
                amount: round(qty, 8),
                exchange: state.exchange,
                trade_id: t.id,
                created_by_id: owner,
              },
              (clientId: string) =>
                placeMarketOrder(live.conn, {
                  symbol: t.symbol,
                  side: "sell",
                  quantity: qty,
                  price: px,
                  clientId,
                  book: "USD",
                  quote: state.quoteAsset,
                  owned: qty,
                }),
            );
            if (!res.ok) {
              const message = res.message || "The exchange refused the sell";
              actions.push({ type: "close", symbol: t.symbol, trade_id: t.id, ok: false, message });
              return { ok: false, message };
            }
            t.__aiClosed = true;
            const exitPrice = Number(res.avg_price) || px || Number(t.entry_price) || 0;
            const entry = Number(t.entry_price) || 0;
            const size = Number(t.size_usd) || 0;
            const pnl = (exitPrice - entry) * qty;
            const pnlPct = size > 0 ? (pnl / size) * 100 : 0;
            const ride = excursionOf(t, "long", exitPrice);
            await base44.entities.Trade.update(t.id, {
              status: "closed",
              exit_price: round(exitPrice, 8),
              pnl_usd: round(pnl),
              pnl_pct: round(pnlPct, 2),
              ...(ride ? { mfe_price: round(ride.mfe, 8), mae_price: round(ride.mae, 8) } : {}),
              ...outcomeFields(t, pnlPct),
              agent_reasoning: appendReasoning(
                t.agent_reasoning,
                `Closed at ${round(exitPrice, 8)} · ${round(pnlPct, 2)}%`,
                reasoning || reason,
              ),
              closed_at: new Date().toISOString(),
              exit_reason: "ai_trader",
              notes: String(reason || "").slice(0, 400),
            });
            state.deployed = Math.max(0, state.deployed - size);
            state.openCount = Math.max(0, state.openCount - 1);
            actions.push({ type: "close", symbol: t.symbol, trade_id: t.id, exit: round(exitPrice, 8), pnl_usd: round(pnl), pnl_pct: round(pnlPct, 2), ok: true });
            await base44.entities.Alert.create({
              symbol: t.symbol,
              title: `AI trader closed ${t.symbol}`,
              message: `${String(reason || "Closed by the AI trader").slice(0, 240)} — exit ${round(exitPrice, 6)}, P&L ${round(pnl)} USD (${round(pnlPct, 2)}%).`,
              mode: "live",
              kind: "bot_close",
              severity: pnl >= 0 ? "success" : "info",
              trade_id: t.id,
            });
            return { ok: true, trade_id: t.id, symbol: t.symbol, exit: round(exitPrice, 8), pnl_usd: round(pnl), pnl_pct: round(pnlPct, 2) };
          },
        }),
        move_stop: tool({
          description: "Change the stop on a position you opened — raise it as the trade proves itself.",
          inputSchema: z.object({
            trade_id: z.string().describe("The trade_id of one of your open positions"),
            stop_price: z.number().describe("The new stop price — below the market"),
            reason: z.string().describe("Why the stop is moving, in one line"),
            reasoning: z
              .string()
              .describe("Your journal explanation of the stop move, in your own voice, for the person whose money it is"),
          }),
          execute: async ({ trade_id, stop_price, reason, reasoning }: any) => {
            if (dry) return { ok: false, message: "Dry run: no orders are placed." };
            const t: any = openLive.find((x: any) => x.id === trade_id);
            if (!t) return { ok: false, message: "No open position with that trade_id" };
            if (t.ai_trader !== true) return { ok: false, message: `${t.symbol} is the bot's position — you may only manage your own` };
            const stop = Number(stop_price) || 0;
            const px = priceOf(t.symbol) || Number(t.entry_price) || 0;
            if (!(stop > 0)) return { ok: false, message: "Give a stop price above zero" };
            if (stop >= px) return { ok: false, message: `A stop at ${stop} is at or above the market (${px}) — use close_position to exit now` };
            await base44.entities.Trade.update(t.id, {
              stop_price: round(stop, 8),
              agent_reasoning: appendReasoning(t.agent_reasoning, `Stop moved to ${round(stop, 8)}`, reasoning || reason),
            });
            actions.push({ type: "stop", symbol: t.symbol, trade_id: t.id, stop: round(stop, 8), ok: true, reason: String(reason || "").slice(0, 200) });
            return { ok: true, trade_id: t.id, stop_price: round(stop, 8) };
          },
        }),
      },
      stopWhen: stepCountIs(12),
    });

    let reasoning = "";
    let modelError = "";
    try {
      const result: any = await agent.generate({
        prompt: `Review the desk now. This is everything the desk knows.\n\n${JSON.stringify(brief)}`,
      });
      reasoning = String((result && result.text) || "").trim();
    } catch (err) {
      modelError = String((err && err.message) || err);
      console.log(`ai trader model call failed: ${modelError}`);
    }

    if (dry) {
      return Response.json({
        enabled: true,
        dry: true,
        reasoning,
        actions,
        error: modelError || null,
        limits: brief.limits,
        positions: brief.positions,
        board_sample: brief.board.slice(0, 3),
      });
    }

    stage = "save";
    const row = {
      owner,
      desk: "live",
      created_by_id: owner,
      ran_at: new Date().toISOString(),
      reasoning: reasoning || (modelError ? "" : "No journal entry was written."),
      actions,
      limits: brief.limits,
      brief: {
        positions: brief.positions,
        board: brief.board.slice(0, 12),
        btc: brief.btc,
        your_closed_record: brief.your_closed_record,
        bot_closed_record: brief.bot_closed_record,
      },
      model: AI_TRADER_MODEL,
      model_error: modelError,
    };
    let saved: any = row;
    try {
      const created = await base44.asServiceRole.entities.AiTraderDecision.create(row);
      if (created) saved = created;
    } catch (err) {
      console.log(`ai trader decision not saved: ${String((err && err.message) || err)}`);
    }

    return Response.json({ enabled: true, cached: false, decision: saved, actions, error: modelError || null });
  } catch (error) {
    return Response.json(
      { error: `${stage}: ${String((error && error.message) || error)}` },
      { status: 500 },
    );
  }
}