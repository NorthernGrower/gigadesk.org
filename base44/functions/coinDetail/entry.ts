import { createClientFromRequest } from 'npm:@base44/sdk@0.8.52';
import { fetchMarkets, fetchCandles, round } from "../../shared/market.ts";
import { analyzeCoin } from "../../shared/strategy.ts";
import { ema, rsi, macd, bollinger } from "../../shared/indicators.ts";
import { asArray } from "../../shared/market.ts";
import { evaluateV3, v3Plan, btcTrendUp } from "../../shared/v3algo.ts";
import { liveRulesView } from "../../shared/deskRules.ts";
import { resolveDeskVenue, resolveBtcVenue, resolveBtcSymbols } from "../../shared/scan.ts";

const CACHE = new Map();
const AI_TTL = 10 * 60 * 1000;
// The paid model call is the one thing in this function that costs money, and
// any account can ask for it: a person opening charts asks a few times a day,
// a loop asks hundreds. The day's count is kept on the app and checked before
// the model is called, so one account can never run up the desk's bill. A
// cached read is free and is never counted.
const AI_DAILY_CAP = 40;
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

/** True while this account has paid model calls left today; counts the call. */
async function aiCallAllowed(base44, userId) {
  const key = `ai_calls:${userId}:${new Date().toISOString().slice(0, 10)}`;
  const row = asArray(
    await base44.asServiceRole.entities.MarketCache.filter({ key }, { limit: 1 }).catch(() => []),
  )[0];
  const used = Number(((row || {}).value || {}).n) || 0;
  if (used >= AI_DAILY_CAP) return false;
  await base44.asServiceRole.entities.MarketCache
    .upsert([{ key, value: { n: used + 1 } }], { key: "key" })
    .catch(() => {});
  return true;
}

async function aiAnalysis(base44, coin, timeframe, snapshot, userId) {
  const key = `${snapshot.symbol}:${timeframe}:${Math.round(snapshot.score / 5)}:${snapshot.entry_check?.book || "USD"}`;
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < AI_TTL) return hit.value;
  // over the day's allowance the read is simply absent: the chart, the
  // indicators and the entry check are all still here, and none of them cost
  // anything
  if (!(await aiCallAllowed(base44, userId))) return null;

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

    // a venue board that is down (its edge refusing, a stale listing) has no
    // row for the coin: the page says so instead of crashing on a missing row
    if (!coin) {
      return Response.json(
        { error: `${symbol} is not on your venue's board right now — try again in a moment` },
        { status: 404 },
      );
    }

    const minBars = MIN_BARS[timeframe] || 80;
    const candles = await fetchCandles(symbol, timeframe, 300, venue, quote);
    if (!candles || candles.length < minBars) {
      return Response.json(
        { error: `Not enough chart history for ${symbol} on this timeframe (${candles ? candles.length : 0} candles, ${minBars} needed)` },
        { status: 404 },
      );
    }

    // a feed that answers with a hole in it must not crash the page: the board's
    // own rows are what the median is read from, and a missing row is skipped
    const moves = coins.filter(Boolean).map((c) => c.change24h).filter(Number.isFinite).sort((a, b) => a - b);
    const medianChange24h = moves.length ? moves[Math.floor(moves.length / 2)] : 0;
    // the detail page reads the same score the scanner shows: the measured
    // direction read is priced on 1h and 4h, so the timeframe has to follow
    const snapshot = analyzeCoin(coin, candles, { medianChange24h, dailyTargetPct: 2, minBars, timeframe, quote });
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
      analysis = await aiAnalysis(base44, coin, timeframe, snapshot, user.id).catch(() => null);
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
      analysis,
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}