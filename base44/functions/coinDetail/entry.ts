import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { fetchMarkets, fetchCandles, round } from "../../shared/market.ts";
import { analyzeCoin } from "../../shared/strategy.ts";
import { ema, rsi, macd, bollinger } from "../../shared/indicators.ts";
import { asArray } from "../../shared/market.ts";
import { evaluateV3, v3Plan, btcTrendUp } from "../../shared/v3algo.ts";
import { liveRulesView } from "../../shared/deskRules.ts";
import { resolveDeskVenue, resolveBtcVenue, resolveBtcSymbols } from "../../shared/scan.ts";
import { hlMarketFor } from "../../shared/hyperliquid.ts";
import { perpBasisPct } from "../../shared/perp.ts";

const CACHE = new Map();
const AI_TTL = 10 * 60 * 1000;
// the analysis bar floor per timeframe: monthly and weekly series only have as
// many candles as the coin is old (80 monthly bars is ~6.7 years — almost no
// coin has them), so those floors come down to what the indicators need
const MIN_BARS = { "15m": 80, "1h": 80, "4h": 80, "12h": 80, "1d": 80, "1w": 60, "1M": 30 };
const num = (v) => (v == null || Number.isNaN(v) ? null : round(v, 6));

const AI_SCHEMA = {
  type: "object",
  properties: {
    verdict: {
      type: "string",
      enum: ["strong_long", "long", "watch", "short", "strong_short", "avoid"],
    },
    confidence: { type: "integer", minimum: 0, maximum: 100 },
    thesis: { type: "string" },
    setup_quality: { type: "string" },
    risks: { type: "string" },
    entry: { type: "number" },
    target: { type: "number" },
    stop: { type: "number" },
    invalidation: { type: "string" },
    horizon: { type: "string" },
  },
  required: ["verdict", "confidence", "thesis", "risks", "entry", "target", "stop"],
};

function buildPrompt(coin, timeframe, snapshot) {
  const i = snapshot.indicators;
  return `You are a professional crypto technical analyst. Write a specific, honest read on one setup for a trader.

Coin: ${coin.name} (${snapshot.symbol})
Timeframe: ${timeframe}
Price: ${snapshot.price} USD | 24h ${snapshot.change24h}% | 7d ${snapshot.change7d}% | cap tier ${snapshot.market_cap_bucket}
Indicators: RSI(14) ${i.rsi} | MACD histogram ${i.macd_hist} | EMA20 ${i.ema20} | EMA50 ${i.ema50} | EMA200 ${i.ema200 ?? "n/a"} | Bollinger ${i.bb_lower} to ${i.bb_upper} | ATR ${i.atr_pct}% of price | volume vs 20-bar average ${i.vol_ratio}x
Trend tools: ADX(14) ${i.adx} with +DI ${i.plus_di} / -DI ${i.minus_di} | trend ${i.trend} | stochastic %K ${i.stoch_k} (%D ${i.stoch_d}) | higher timeframe (4x) ${i.htf_trend} | swing structure ${i.structure}
Flow tools: on-balance volume 10-bar change ${i.obv_change_pct}% | RSI divergence ${i.rsi_divergence ?? "none"} | VWAP ${i.vwap ?? "n/a"} (price ${i.vwap_dist_pct ?? "n/a"}% from it) | Bollinger width percentile ${i.bb_width_percentile}%
Structure: swing high ${i.swing_high} | swing low ${i.swing_low} | nearest support ${i.support ?? "n/a"} | nearest resistance ${i.resistance ?? "n/a"} | room to the level ahead ${snapshot.room_pct}%
Last candle: ${snapshot.pattern} (${snapshot.pattern_bias})
Screener levels: side ${snapshot.side}, entry ${snapshot.entry}, target ${snapshot.target}, stop ${snapshot.stop}, move required ${snapshot.required_move_pct}%, risk/reward ${snapshot.risk_reward}, stop distance ${snapshot.stop_pct}%
Mechanical score ${snapshot.score}/100 — quality ${snapshot.quality}, ${snapshot.confluence} independent confirmations. Desk scores: trend ${snapshot.categories?.trend}, momentum ${snapshot.categories?.momentum}, volume ${snapshot.categories?.volume}, location ${snapshot.categories?.location}, risk ${snapshot.categories?.volatility}. Reasons: ${(snapshot.reasons || []).join("; ")}

Rules: judge whether the setup is worth taking and in which direction, refine the entry, target and stop if the numbers above are off, state what would invalidate it, and be explicit about the main risks. Never promise a return and never invent data beyond what is given. Keep thesis under 90 words and risks under 60 words.`;
}

async function aiAnalysis(base44, coin, timeframe, snapshot) {
  const key = `${snapshot.symbol}:${timeframe}:${Math.round(snapshot.score / 5)}:${snapshot.entry_check?.book || "USD"}`;
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < AI_TTL) return hit.value;

  const value = await base44.asServiceRole.integrations.Core.InvokeLLM({
    prompt: buildPrompt(coin, timeframe, snapshot),
    response_json_schema: AI_SCHEMA,
  });
  CACHE.set(key, { value, at: Date.now() });
  return value;
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const quote = body.quote === "BTC" ? "BTC" : "USD";
    const symbol = String(body.symbol || "").toUpperCase();
    if (!symbol) return Response.json({ error: "A coin symbol is required" }, { status: 400 });
    const timeframe = ["15m", "1h", "4h", "12h", "1d", "1w", "1M"].includes(body.timeframe)
      ? body.timeframe
      : "1h";
    const withAi = body.withAi === true;

    // the desk's own venue supplies the market and the chart, so a coin listed
    // only on the exchange the user connected still opens here
    const deskConfig = asArray(
      await base44.entities.BotConfig.filter(
        { created_by_id: user.id },
        { sort: "-updated_date", limit: 1 },
      ),
    )[0];
    const venue = quote === "BTC" ? await resolveBtcVenue(base44, deskConfig || {}) : await resolveDeskVenue(base44, deskConfig || {});
    const btcSymbols = quote === "BTC" ? await resolveBtcSymbols(base44, deskConfig || {}) : null;
    if (quote === "BTC" && (!venue || !btcSymbols || !btcSymbols.has(symbol))) {
      return Response.json({ error: `${symbol} is not a BTC pair on your connected exchanges right now` }, { status: 404 });
    }
    const { coins } = quote === "BTC"
      ? { coins: [...(btcSymbols || [])].map((s) => ({ symbol: s, name: s })) }
      : await fetchMarkets(base44.asServiceRole, venue);
    const coin = quote === "BTC"
      ? { symbol, name: symbol, price: 0, change24h: 0, volume24h: 0, market_cap_bucket: "unknown" }
      : coins.find((c) => c.symbol === symbol);

    const minBars = MIN_BARS[timeframe] || 80;
    const candles = await fetchCandles(symbol, timeframe, 300, venue, quote);
    if (!candles || candles.length < minBars) {
      return Response.json(
        { error: `Not enough chart history for ${symbol} on this timeframe (${candles ? candles.length : 0} candles, ${minBars} needed)` },
        { status: 404 },
      );
    }

    const moves = coins.map((c) => c.change24h).filter(Number.isFinite).sort((a, b) => a - b);
    const medianChange24h = moves.length ? moves[Math.floor(moves.length / 2)] : 0;
    const snapshot = analyzeCoin(coin, candles, { medianChange24h, dailyTargetPct: 2, minBars });
    if (!snapshot) {
      return Response.json({ error: "Not enough data to analyse this coin" }, { status: 422 });
    }

    const config = deskConfig;
    const desk = config?.active_desk === "live" ? "live" : "paper";
    // the desk trades V3: its gates are a daily read, so this check is the same
    // read the cycle makes for this coin — the profile and BTC's own 200-day
    // trend included — and not the scored gate the scan only ranks with
    const [dayCandles, btcDaily] = await Promise.all([
      timeframe === "1d" ? candles : fetchCandles(symbol, "1d", 260, venue, quote).catch(() => null),
      fetchCandles("BTC", "1d", 260, venue).catch(() => null),
    ]);
    const view = desk === "live" ? liveRulesView(config) : config;
    const v3 = dayCandles && btcDaily
      ? evaluateV3({
          candles: dayCandles,
          btcAboveSma200: btcTrendUp(btcDaily),
          profile: view?.v3_profile || "loose",
        })
      : null;
    snapshot.entry_check = {
      desk,
      book: quote,
      engine: "v3",
      // the plan must also produce a usable stop, exactly as the cycle requires
      reason: !v3
        ? "No daily read for this coin this cycle"
        : v3.state === "entry" && v3Plan({ entryPx: snapshot.price, atr: v3.atr })
          ? null
          : v3.reason || "No 2xATR stop can be placed at this price",
    };

    // The perp's own numbers beside the spot ones: Hyperliquid's mark, funding,
    // open interest and the premium over this coin's spot price. Keyless and
    // best-effort — a refused read leaves the panel empty rather than failing a
    // spot page, and a coin the venue does not list simply has no perp.
    //
    // The account's own perp position is deliberately not read here: reading it
    // needs the connection's address, which is hidden from every client-side
    // read, so it belongs on the desk page that reads its own connection.
    // BTC mode is left alone: its price is a bitcoin-quoted one, so a perp's
    // premium against it would compare two different currencies
    const perpRow = quote === "USD"
      ? await hlMarketFor(symbol, { db: base44.asServiceRole, timeout: 6000 }).catch(() => null)
      : null;
    const perp = perpRow
      ? {
          venue: "hyperliquid",
          mark: perpRow.mark,
          oracle: perpRow.oracle,
          funding: perpRow.funding,
          funding_apr: perpRow.funding_apr,
          funding_daily: perpRow.funding_daily,
          open_interest_usd: perpRow.open_interest_usd,
          volume24h: perpRow.volume24h,
          change24h: perpRow.change24h,
          max_leverage: perpRow.max_leverage,
          // a perp is priced against the same coin's spot price: a mark with no
          // spot price beside it has no premium to show, not a premium of 0
          basis_pct: snapshot.price > 0 ? perpBasisPct(perpRow.mark, snapshot.price) : null,
        }
      : null;

    const closes = candles.map((c) => c.c);
    const e20 = ema(closes, 20);
    const e50 = ema(closes, 50);
    const e200 = ema(closes, 200);
    const rsiSeries = rsi(closes, 14);
    const macdRes = macd(closes);
    const bb = bollinger(closes, 20, 2);

    const start = Math.max(0, candles.length - 200);
    const chart = [];
    for (let i = start; i < candles.length; i++) {
      chart.push({
        t: candles[i].t,
        o: candles[i].o,
        h: candles[i].h,
        l: candles[i].l,
        c: candles[i].c,
        v: candles[i].v,
        ema20: num(e20[i]),
        ema50: num(e50[i]),
        ema200: num(e200[i]),
        bbUpper: num(bb.upper[i]),
        bbLower: num(bb.lower[i]),
        rsi: num(rsiSeries[i]),
        macd: num(macdRes.macd[i]),
        macdSignal: num(macdRes.signal[i]),
        macdHist: num(macdRes.hist[i]),
      });
    }

    let analysis = null;
    if (withAi) {
      analysis = await aiAnalysis(base44, coin, timeframe, snapshot).catch(() => null);
    }

    return Response.json({
      coin: {
        symbol: snapshot.symbol,
        name: snapshot.name,
        image: snapshot.image,
        coingecko_id: snapshot.coingecko_id,
        price: snapshot.price,
        change24h: snapshot.change24h,
        change7d: snapshot.change7d,
        market_cap: snapshot.market_cap,
        market_cap_bucket: snapshot.market_cap_bucket,
        volume24h: snapshot.volume24h,
      },
      timeframe,
      quote,
      candles: chart,
      snapshot,
      perp,
      analysis,
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}