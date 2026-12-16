// Self-test for the bot rules panel: every setting the rules pages save is
// driven through the function that applies it, so a setting that stops reaching
// the engine fails here instead of quietly doing nothing. The rules the cycle
// applies inline are checked for being read at all, by reading its source.
//   deno run --allow-read vps/rules_selftest.ts
// Pure functions, synthetic inputs, non-zero exit on the first failed assertion.

import { analyzeCoin, gradeFor, verdictFor } from "../base44/shared/strategy.ts";
import { entryRulesFor, gateReason, liveEntrySize, MARGIN_UNIVERSE } from "../base44/shared/entryRules.ts";
import { tradeableCandidates } from "../base44/shared/scan.ts";
import { isDollarBtcTrade } from "../base44/shared/sources.ts";
import { LIVE_DEFAULTS, liveRule, liveRulesView, lockSettings } from "../base44/shared/deskRules.ts";
import { BOOK_RULE_KEYS, BOOK_RULE_DEFAULTS, seedBookRules, btcBookView, btcSpendLimit } from "../base44/shared/bookRules.ts";
import { riskState, capPositionSize, profitLock, safetyExit } from "../base44/shared/risk.ts";
import { DOMINANCE, dominanceShare, dominanceChange, dominancePoints } from "../base44/shared/dominance.ts";
import { HARMONIC, detectHarmonic } from "../base44/shared/harmonics.ts";
import { V3, V3_PROFILES, evaluateV3, v3Plan, v3ExitDue, btcTrendUp } from "../base44/shared/v3algo.ts";
import { pickTopPicks, entryReady } from "../base44/shared/topPicks.ts";
import { excursionOf, outcomeFields, rulesSnapshot } from "../base44/shared/learn.ts";
// the panel's own lock reader: the same rule as lockSettings, so a switch the
// engine reads off can never be shown on
import { lockRead } from "../src/lib/bookRules.js";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// ---------------------------------------------------------------- fixtures

// synthetic candles: a steady climb (or fall) with a little noise, enough bars
// for every series-based read (200-day regime, 55-bar breakout, ATR)
function series(count = 260, drift = 0.4, start = 100) {
  const out: any[] = [];
  let close = start;
  for (let i = 0; i < count; i += 1) {
    close = close * (1 + (drift / 100) * (i % 3 === 0 ? -0.4 : 1.2));
    const open = close * 0.998;
    const high = Math.max(open, close) * 1.004;
    const low = Math.min(open, close) * 0.996;
    out.push({ t: 1_700_000_000 + i * 86400, o: open, h: high, l: low, c: close, v: 1_000_000 + i * 1000 });
  }
  return out;
}

// a long setup that clears every gate at the tested score bar of 70
const longRow = () => ({
  symbol: "ETH",
  side: "long",
  score: 80,
  entry: 100,
  stop: 97.5,
  target: 115,
  price: 100,
  stop_pct: 2.5,
  body_ratio: 0.7,
  confluence: 4,
  htf_trend: "up",
  fib_phase: "neutral",
  market_cap_bucket: "large",
  indicators: {
    adx: 30,
    plus_di: 25,
    minus_di: 15,
    vol_ratio: 2.5,
    vol_ratio_3: 2.5,
    stoch_k: 60,
    stoch_d: 50,
    rsi: 55,
    ema20: 99,
    atr: 1,
  },
});

// the mirror image for the short side
const shortRow = () => ({
  symbol: "ETH",
  side: "short",
  score: 80,
  entry: 100,
  stop: 102.5,
  target: 85,
  price: 100,
  stop_pct: 2.5,
  body_ratio: 0.7,
  confluence: 4,
  htf_trend: "down",
  fib_phase: "neutral",
  market_cap_bucket: "large",
  indicators: {
    adx: 30,
    plus_di: 15,
    minus_di: 25,
    vol_ratio: 2.5,
    vol_ratio_3: 2.5,
    stoch_k: 40,
    stoch_d: 50,
    rsi: 45,
    ema20: 101,
    atr: 1,
  },
});

// ------------------------------------------------------------- score bar

const atBar = (bar) => entryRulesFor({ score_bar: bar }, "paper");

assert(atBar(70).min_score === 70, "score_bar is the minimum score the desk trades");
assert(gateReason({ ...longRow(), score: 65 }, "paper", atBar(70)) === "score under the managed minimum", "a setup under the bar is refused");
assert(gateReason({ ...longRow(), score: 65 }, "paper", atBar(60)) === null, "lowering the bar lets the same setup through");

// the bar orders the scan's board; it no longer eases a gate of its own, because
// the gate stack is gone
const adx20 = { ...longRow(), indicators: { ...longRow().indicators, adx: 21 } };
assert(gateReason(adx20, "paper", atBar(70)) === null, "the ADX of a bar is no longer a scored gate");
const quietVolume = { ...longRow(), indicators: { ...longRow().indicators, vol_ratio: 0, vol_ratio_3: 0 } };
assert(gateReason(quietVolume, "paper", atBar(70)) === "no recent trading activity", "a bar with no volume and no flow is no activity");

// ---------------------------------------------------------------- engines

const plain = { score_bar: 70 };
const rulesOnlyV2 = entryRulesFor(plain, "paper");
assert(gateReason({ ...longRow(), htf_trend: "down" }, "paper", rulesOnlyV2) === "higher timeframe opposes the trade", "engine_v2 enforces the higher-timeframe gate");
const v2Off = entryRulesFor({ ...plain, engine_v2: false }, "paper");
assert(gateReason({ ...longRow(), htf_trend: "down" }, "paper", v2Off) === null, "engine_v2 off trades score-only");

// target placement: only the margin engine has one
assert(entryRulesFor({ score_bar: 70 }, "paper").target_r === null, "with no margin engine there is no fixed target");
assert(entryRulesFor({ score_bar: 70, engine_v2: false }, "paper").target_r === null, "score-only has no R target");

// margin engine: its own target, its own universe, its own conviction bar
const marginRules = entryRulesFor({ score_bar: 70, margin_engine: true }, "paper");
assert(marginRules.margin === true && marginRules.target_r === 3, "margin_engine targets 3R");
assert(MARGIN_UNIVERSE.has("ETH") && !MARGIN_UNIVERSE.has("PEPE"), "the margin universe is the majors + AVAX");
assert(gateReason({ ...longRow(), symbol: "PEPE" }, "paper", marginRules) === "margin engine trades the majors + AVAX only", "margin_engine refuses a coin outside its universe");
assert(gateReason({ ...longRow(), body_ratio: 0.45 }, "paper", marginRules)?.includes("body under 50%"), "margin_engine demands a 50% body");
assert(gateReason({ ...longRow(), body_ratio: 0.55 }, "paper", marginRules) === null, "a 55% body clears the margin engine");

// ------------------------------------------------------------------ shorts

assert(entryRulesFor({ score_bar: 70 }, "paper").allow_shorts === true, "allow_shorts is on by default");
assert(entryRulesFor({ score_bar: 70, allow_shorts: false }, "paper").allow_shorts === false, "allow_shorts switches off");
assert(gateReason(shortRow(), "paper", entryRulesFor({ score_bar: 70 }, "paper")) === null, "a short is taken on the paper desk");
assert(gateReason(shortRow(), "paper", entryRulesFor({ score_bar: 70, allow_shorts: false }, "paper")) === "shorts are switched off", "allow_shorts off refuses the short");
assert(gateReason(shortRow(), "live", entryRulesFor({ score_bar: 70 }, "live")) === "short setup (live desk takes longs only — margin engine off)", "the live desk cannot short without margin");
assert(gateReason(shortRow(), "live", entryRulesFor({ score_bar: 70, margin_engine: true }, "live")) === null, "margin_engine lets the live desk short");

// --------------------------------------------- the gates are gone; V3 trades

// the gate stack, the champion's tape veto and the V3 switch are one removal:
// the gates turned −61% into −4% by keeping the desk out of the market, so they
// were not removed alone — V3's daily gates decide the entries instead
const plainRules = entryRulesFor({ score_bar: 70 }, "paper");
assert(!("combo" in plainRules) && !("champion" in plainRules), "the gate stack and the champion are gone from the entry rules");
assert(!("btc_gate" in plainRules) && !("btc_gate_mode" in plainRules), "and so is the champion's tape gate");
assert(!("btc_change24h" in plainRules), "and the tape reading it gated on");
// a saved row that still carries the old switches changes nothing: they are not read
assert(
  gateReason(longRow(), "paper", entryRulesFor({ score_bar: 70, combo_engine: true, champion_engine: true }, "paper")) === null,
  "an old saved switch is inert, never a silent veto",
);
assert(
  entryRulesFor({ score_bar: 70, btc_gate_mode: "risk_off_only" }, "paper").target_r === null,
  "and no removed switch changes the target",
);
// V3 has no switch: the cycle reads it as the desk's entry policy
const cycleSrc = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(/const v3On = \(\) => true;/.test(cycleSrc), "V3 is the desk's entry policy, not a switch");
assert(!/entryRulesFor\(/.test(cycleSrc), "the cycle opens no trade through the scored gate any more");
assert(!/combo_engine/.test(cycleSrc), "and the gate stack is not read at all");

// ------------------------------------------------------------- trading style

// the score bar is the only entry bar left: a saved value wins, and with none
// the tested 70 stands
assert(entryRulesFor({ trading_style: "aggressive" }, "paper").min_score === 70, "with no saved bar the tested 70 stands");
assert(entryRulesFor({ score_bar: 70, trading_style: "aggressive" }, "paper").min_score === 70, "a saved score_bar wins over the style");

// --------------------------------------------------------------- sizing

const sizeAt = (riskPct) =>
  liveEntrySize({ row: { entry: 100, stop: 97.5 }, balance: 1000, budget: 1000, slots: 1, riskPct });
assert(sizeAt(2) < sizeAt(4), "risk_per_trade_pct scales the order");
assert(sizeAt(2) === 800, "risk_per_trade_pct 2 on a 2.5% stop risks 2% of the balance");

const sizeSlots = (slots) =>
  liveEntrySize({ row: { entry: 100, stop: 97.5 }, balance: 1000, budget: 1000, slots, riskPct: 25 });
assert(sizeSlots(4) < sizeSlots(1), "max_open_positions divides the balance across its slots");
assert(sizeSlots(4) === 248.75, "four slots spend a quarter of the free balance each");

const sizeBudget = (budget) =>
  liveEntrySize({ row: { entry: 100, stop: 97.5 }, balance: 1000, budget, slots: 1, riskPct: 4 });
assert(sizeBudget(100) === 100, "the live budget caps the order, not just the balance");
assert(sizeBudget(200) === 200, "and a bigger budget lets it grow again");
assert(liveEntrySize({ row: { entry: 100, stop: 100 }, balance: 1000, budget: 1000, slots: 1, riskPct: 4 }) === 0, "a setup with no stop distance is never sized");

// ------------------------------------------------------------- exits and risk

assert(safetyExit({ side: "long", entry: 100, stop: 80, price: 89, maxLossPct: 10 })!.reason === "max_loss", "max_trade_loss_pct closes past its cap");
assert(safetyExit({ side: "long", entry: 100, stop: 80, price: 89, maxLossPct: 20 }) === null, "a wider cap holds the same trade");
assert(safetyExit({ side: "long", entry: 100, stop: 80, price: 89, maxLossPct: 0 }) === null, "a cap of 0 switches the per-trade guard off");

const lock = (armPct, givebackPct) =>
  profitLock({ side: "long", entry: 100, stop: 97.5, peak: 105, price: 104, armPct, givebackPct });
assert(lock(2, 50).raised === true && Math.abs(lock(2, 50).stop - 102.5) < 1e-9, "profit_lock arms at lock_arm_pct and keeps half the run");
assert(lock(0, 50).raised === false, "lock_arm_pct 0 switches the profit lock off");
assert(Math.abs(lock(2, 75).stop - 101.25) < 1e-9, "giveback_pct sets how much of the run is given back");
assert(lock(6, 50).raised === false, "a trade under the arm threshold keeps its stop");

const risk = riskState({ starting_balance: 10000, realized_pnl_total: -600, realized_pnl_today: 0, open_size_usd: 0, losing_streak: 0 });
assert(risk.size_multiplier === 0.5, "the drawdown brake halves size before it stops the desk");
assert(capPositionSize(3000, 10000) === 1000, "no single position exceeds 10% of equity");

// ---------------------------------------------------------- books and desks

const deskView = { score_bar: 70, pyramid: false, margin_engine: true, risk_per_trade_pct: 4, trailing_stop: true, v3_algo: false };
const seeded = seedBookRules(deskView);
assert(seeded.score_bar === 70 && seeded.pyramid === false, "a Bitcoin book is seeded from the desk it splits off");
assert(BOOK_RULE_KEYS.every((key) => key in BOOK_RULE_DEFAULTS), "every book rule has a default to fall back to");

const btcOwn = btcBookView(deskView, { pyramid: true, score_bar: 55 });
assert(btcOwn.pyramid === true && btcOwn.score_bar === 55, "the Bitcoin book trades its own saved rules");
assert(btcOwn.margin_engine === false, "a Bitcoin book never inherits the margin engine");
assert(btcBookView(deskView, null).score_bar === 70, "an unsaved Bitcoin rule falls back to the dollar desk");
assert(btcBookView({ ...deskView, score_bar: 60 }, { score_bar: undefined, v3_algo: true }).score_bar === 60, "a null saved value does not erase the desk's");

assert(Math.abs(btcSpendLimit(0.002, 100, 0) - 0.002) < 1e-12, "btc_use_pct 100 puts the whole holding to work");
assert(Math.abs(btcSpendLimit(0.002, 25, 0) - 0.0005) < 1e-12, "btc_use_pct 25 spends a quarter of it");
assert(Math.abs(btcSpendLimit(0.002, 100, 0.001) - 0.001) < 1e-12, "btc_cap_btc caps the share");
assert(Math.abs(btcSpendLimit(0.002, 25, 0.001) - 0.0005) < 1e-12, "the smaller of the two always wins");

const config = { score_bar: 55, live_rules: { score_bar: 80, risk_per_trade_pct: 2 } };
const liveView = liveRulesView(config);
assert(liveView.score_bar === 80 && config.score_bar === 55, "the live desk reads its own rules, never the paper's");
assert(liveView.risk_per_trade_pct === 2, "a saved live rule reaches the engine");
assert(liveRulesView({}).score_bar === LIVE_DEFAULTS.score_bar, "an unsaved live rule takes the live default");
assert(liveRule({}, "risk_per_trade_pct", 4) === LIVE_DEFAULTS.risk_per_trade_pct, "a missing live rule is never the paper value");
assert(liveRule({ risk_per_trade_pct: 1.5 }, "risk_per_trade_pct", 4) === 1.5, "a saved live rule wins over the default");

// ---------------------------------------------------------- dominance weight

const coins = Array.from({ length: 25 }, (_, i) => ({ symbol: i === 0 ? "BTC" : `A${i}`, market_cap: i === 0 ? 50 : 2 }));
const share = dominanceShare(coins) as number;
assert(Math.abs(share - (50 / (50 + 24 * 2)) * 100) < 1e-9, "dominance is Bitcoin's share of the board's caps");
assert(dominanceShare(coins.slice(0, 5)) === null, "too few caps reads no share at all");
assert(dominanceShare(coins.map((c) => ({ ...c, market_cap: 0 }))) === null, "a feed without caps reads no share");
const now = Date.parse("2026-01-02T00:00:00Z");
const samples = [
  { at: "2026-01-01T00:00:00Z", pct: 55 },
  { at: "2026-01-02T00:00:00Z", pct: 53 },
];
assert(Math.abs((dominanceChange(samples, now) as number) + 2) < 1e-9, "the change is measured against the reading a day back");
assert(dominanceChange([samples[1]], now) === null, "one snapshot is no direction at all");
assert(dominanceChange(samples, now + 12 * 3600 * 1000) === null, "a reading too far from a day back is not used");
assert(dominancePoints(-2) === DOMINANCE.points, "a falling share lifts a long");
assert(dominancePoints(2) === -DOMINANCE.points, "a rising share cuts it");
assert(dominancePoints(null) === 0, "an unknown change leaves the score alone");

// ------------------------------------------------------------ top picks

const picks = [
  { symbol: "A", side: "long", score: 60, entry: 10, stop: 9.5, price: 10, indicators: { ema20: 10, atr: 0.5, rsi: 50 } },
  { symbol: "B", side: "long", score: 90, entry: 10, stop: 9.5, price: 10, indicators: { ema20: 10, atr: 0.5, rsi: 50 } },
  { symbol: "C", side: "short", score: 95, entry: 10, stop: 10.5, price: 10, indicators: { ema20: 10, atr: 0.5, rsi: 50 } },
];
const picked = (options) => pickTopPicks(picks, { blocked: new Set(), openSymbols: new Set(), ...options });
assert(picked({ count: 2 }).length === 2, "always_take_count caps how many are taken");
assert(picked({ count: 5, allowShorts: true })[0].symbol === "C", "the highest score is taken first");
assert(picked({ count: 5 })[0].symbol === "B", "a long-only desk takes the best long instead");
assert(picked({ count: 5, allowShorts: false }).every((row) => row.side !== "short"), "a long-only venue never takes a short pick");
assert(picked({ count: 5, blocked: new Set(["C"]) }).every((row) => row.symbol !== "C"), "a cooling-down symbol is never taken");
const chased = [{ symbol: "D", side: "long", score: 99, entry: 12, stop: 11, price: 12, indicators: { ema20: 10, atr: 0.5, rsi: 50 } }];
assert(entryReady(chased[0]) === false, "entryReady refuses a chase far from the mean");
assert(picked({ count: 5, requireEntry: true, openSymbols: new Set(["A", "B", "C"]) }).length === 0, "always_take_top waits for its entry");
assert(pickTopPicks(chased, { blocked: new Set(), openSymbols: new Set(), count: 5, requireEntry: true }).length === 0, "and refuses the extended row");
// the picks force their trades: an extended pick is bought without requireEntry,
// and only the user's own score bar can keep it out
assert(pickTopPicks(chased, { blocked: new Set(), openSymbols: new Set(), count: 5 }).length === 1, "an extended pick is taken without the entry wait");
assert(picked({ count: 5, minScore: 70 }).every((row) => row.score >= 70), "a pick under the score bar is not taken");
assert(picked({ count: 5, minScore: 96 }).length === 0, "and a board with nothing over the bar opens nothing");
assert(picked({ count: 5, minScore: 0 }).length === 2, "a bar of 0 floors nothing");
assert(picked({ count: 5 }).length === 2, "while the pure selection takes no bar of its own");

// a trending tape: a setup running with its own trend is the trend, not a
// chase, so both sides are considered — the flat test used to refuse every
// trending row, which left the picks one-sided, or empty, whenever the tape ran
const trendRow = (symbol, side, score, price, ema, htf, rsi) => ({
  symbol,
  side,
  score,
  entry: price,
  stop: side === "long" ? price * 0.97 : price * 1.03,
  price,
  htf_trend: htf,
  indicators: { ema20: ema, atr: price * 0.02, rsi },
});
const trendLong = trendRow("LNG", "long", 88, 100, 97, "up", 68);
assert(entryReady(trendLong) === true, "a long running with its trend is a valid entry");
assert(entryReady({ ...trendLong, htf_trend: "sideways" }) === false, "the same long with no trend is a chase");
assert(entryReady({ ...trendLong, indicators: { ...trendLong.indicators, ema20: 90 } }) === false, "a long 5 ATR above its mean is still a blow-off");
assert(entryReady({ ...trendLong, indicators: { ...trendLong.indicators, rsi: 88 } }) === false, "a with-trend long at RSI 88 is still overheated");
const trendShort = trendRow("SHT", "short", 74, 100, 103, "down", 32);
assert(entryReady(trendShort) === true, "a short running with its trend is a valid entry too");

const tape = [trendLong, trendRow("LNG2", "long", 84, 50, 48.5, "up", 66), trendShort, trendRow("SHT2", "short", 70, 50, 51.5, "down", 34)];
const trendPicks = pickTopPicks(tape, { blocked: new Set(), openSymbols: new Set(), allowShorts: true, count: 5, requireEntry: true });
assert(trendPicks.some((row) => row.side !== "short") && trendPicks.some((row) => row.side === "short"), "a trending tape offers longs and shorts");
const twoSlots = pickTopPicks(tape, { blocked: new Set(), openSymbols: new Set(), allowShorts: true, count: 2, requireEntry: true });
assert(twoSlots.some((row) => row.side !== "short") && twoSlots.some((row) => row.side === "short"), "two slots still carry both sides");

// a board where the shorts sweep the scores must not hide the best long
const shortsHeavy = [
  ...[90, 85, 80, 75, 70].map((score, i) => trendRow(`SH${i}`, "short", score, 100, 97, "range", 45)),
  trendRow("ONLY", "long", 60, 100, 99.5, "up", 50),
];
const balanced = pickTopPicks(shortsHeavy, { blocked: new Set(), openSymbols: new Set(), allowShorts: true, count: 3, requireEntry: true });
assert(balanced.some((row) => row.side !== "short"), "a short-heavy board still lists the best long");
assert(balanced.length === 3, "and still fills every slot it was given");
assert(pickTopPicks(shortsHeavy, { blocked: new Set(), openSymbols: new Set(), allowShorts: false, count: 3 }).every((row) => row.side !== "short"), "a long-only desk still takes only longs");

// -------------------------------------------------------------- harmonics

assert(HARMONIC.points === 5, "a harmonic pattern weighs 5 points");
assert(HARMONIC.tolerance === 0.15, "the ratio windows sit at 15%");
assert(detectHarmonic({ candles: [], atr: 1 }) === null, "no candles is no pattern");
assert(detectHarmonic({ candles: series(60, 0.4), atr: 0 }) === null, "no ATR is no pattern");

// -------------------------------------------------------------------- V3

const rising = series(260, 0.4);
const falling = series(260, -0.4);
assert(btcTrendUp(rising) === true, "the V3 regime gate reads BTC above its 200-day average");
assert(btcTrendUp(falling) === false, "and below it");
assert(btcTrendUp(series(50, 0.4)) === false, "a short series cannot answer the regime gate");

const plan = v3Plan({ entryPx: 100, atr: 1 })!;
assert(Math.abs(plan.stop - 98) < 1e-9 && plan.horizon_bars === V3.horizon_bars, "V3's measured exit is a 2xATR stop and a 30-bar horizon");
assert(v3Plan({ entryPx: 0, atr: 1 }) === null, "an entry of zero plans nothing");

const stopDue = v3ExitDue({ trade: { v3_stop: 98, opened_at: new Date().toISOString() }, price: 97 });
assert(stopDue.exit === true && stopDue.reason === "stop", "V3 exits at its own stop");
const oldTrade = { v3_stop: 90, opened_at: new Date(Date.now() - 31 * 86400000).toISOString() };
const horizonDue = v3ExitDue({ trade: oldTrade, price: 100 });
assert(horizonDue.exit === true && horizonDue.reason !== "stop", "V3 exits at its horizon");
const young = v3ExitDue({ trade: { v3_stop: 90, opened_at: new Date().toISOString() }, price: 100 });
assert(young.exit === false, "a young V3 position is left alone");

assert(V3_PROFILES.strict.min_adv_usd > V3_PROFILES.loose.min_adv_usd, "v3_profile sets its own liquidity floor");
assert(V3_PROFILES.strict.confluence_required === true && V3_PROFILES.loose.confluence_required === false, "v3_profile sets whether confluence is required");

// isolation: a live-only profile must not read as the paper profile, and a BTC
// book's own profile wins over the desk it was seeded from
const liveProfileCfg = { v3_profile: "strict", live_rules: { v3_profile: "aggressive" } };
assert(liveRulesView(liveProfileCfg).v3_profile === "aggressive", "the live V3 profile is the live rule, never the paper one");
assert(btcBookView(liveRulesView(liveProfileCfg), { v3_profile: "strict" }).v3_profile === "strict", "a BTC book keeps its own V3 profile");
assert(btcBookView(liveRulesView(liveProfileCfg), {}).v3_profile === "aggressive", "an unsaved BTC profile falls back to its own desk's");
assert(btcBookView({ v3_profile: "strict" }, { v3_profile: undefined }).v3_profile === "strict", "an unsaved paper-BTC profile reads the paper desk's, not the live desk's");
assert(V3_PROFILES.aggressive.regime_required === false && V3_PROFILES.strict.regime_required === true, "v3_profile sets whether the BTC regime gates it");
const v3Read = evaluateV3({ candles: rising, btcAboveSma200: true, profile: "loose" });
assert(v3Read != null && typeof v3Read === "object", "V3 evaluates its gates and answers");
assert(evaluateV3({ candles: series(30, 0.4), btcAboveSma200: true, profile: "loose" })?.ok !== true, "too few bars is never a V3 entry");

// ------------------------------------------------------------ the scan

const coin = { symbol: "ETH", name: "Ethereum", market_cap: 1e11, change24h: 1, change7d: 2, volume24h: 5e8 };
const bars = series(260, 0.4);
assert(analyzeCoin(coin, bars.slice(0, 10), {}) === null, "a scan needs enough bars to read a trend");
const read = analyzeCoin(coin, bars, {})!;
assert(read != null && Number.isFinite(read.score) && read.score >= 0 && read.score <= 100, "a full series is scored");
assert(gradeFor(90) === "A+" && gradeFor(50) === "D", "the score maps to a grade");
assert(verdictFor(90, "long") === "strong_long" && verdictFor(90, "short") === "strong_short", "the score maps to a verdict on both sides");
const confluenceRead = analyzeCoin(coin, bars, { confluenceV2: true })!;
const legacyRead = analyzeCoin(coin, bars, { confluenceV2: false })!;
assert(confluenceRead != null && legacyRead != null, "confluence_v2 switches the confluence engine, not the scan");
assert(analyzeCoin(coin, bars, { dailyTargetPct: 2 }) != null && analyzeCoin(coin, bars, { dailyTargetPct: 8 }) != null, "daily_target_pct is read by the scan");

// ------------------------------------------------------- what a book trades

const pool = [{ symbol: "ETH" }, { symbol: "BTC" }, { symbol: "PEPE" }];
assert(
  tradeableCandidates(pool, "USD").every((c) => c.symbol !== "BTC"),
  "the dollar book never trades bitcoin itself",
);
assert(tradeableCandidates(pool, "USD").length === 2, "and keeps every other coin it found");
assert(tradeableCandidates(pool, "BTC").length === 3, "the bitcoin book keeps its own board whole");
assert(tradeableCandidates([{ symbol: "BTC" }], "BTC").length === 1, "and still scans bitcoin there as context");

// the panels save only the keys their own list names, and the exit list holds
// the one rule: the stop, the loss cap and the horizon. A lock, a trail or a
// sentiment toggle the panel no longer offers must not be saved either.
const { bookRuleKeys } = await import("../src/lib/bookRules.js");
// keys the panels save outside a book's own rule set: the whole-desk switches
// (the analyst, the BTC markets toggle) and fields the config holds on its own
const DESK_LEVEL = new Set(["analyst_on", "btc_markets", "starting_balance", "margin_engine", "margin_leverage"]);
for (const book of ["USD", "BTC"]) {
  assert(bookRuleKeys("paper", book).includes("max_trade_loss_pct"), `the paper ${book} book saves the loss cap`);
  assert(
    !bookRuleKeys("paper", book).some((k) => ["trailing_stop", "sentiment_watch", "giveback_pct"].includes(k)),
    `and no early exit the panel stopped offering`,
  );
  assert(
    bookRuleKeys("paper", book).includes("profit_lock") && bookRuleKeys("paper", book).includes("lock_keep_pct"),
    `while the owner's own profit lock is a saved setting on the paper ${book} book`,
  );
  assert(
    bookRuleKeys("paper", book).every((k) => DESK_LEVEL.has(k) || BOOK_RULE_KEYS.includes(k)),
    `every book rule the paper ${book} panel saves is one the desk reads`,
  );
}

// ------------------------------------------------------- what a trade keeps

const openedAt = new Date(Date.now() - 5 * 3600 * 1000).toISOString();
const out = outcomeFields({ entry_price: 100, stop_price: 97.5, opened_at: openedAt }, 5);
assert(out.r_multiple === 2, "r_multiple divides the result by the risk the trade took");
assert(Math.abs((out.hold_hours as number) - 5) < 0.2, "hold_hours records how long it ran");
const ride = excursionOf({ entry_price: 100, mfe_price: 104, mae_price: 99 }, "long", 102)!;
assert(ride.mfe === 104 && ride.mae === 99, "the excursion keeps the best and the worst price");
const snap = rulesSnapshot({ desk: "live", book: "BTC", view: { score_bar: 70, pyramid: true, harmonics: true }, btcAbove200d: true });
assert(snap.desk === "live" && snap.book === "BTC", "the rules snapshot names the desk and the book");
assert(snap.pyramid === true && snap.harmonics === true, "the rules snapshot copies the switches the trade opened under");
assert(snap.btc_above_200d === true, "the rules snapshot copies the market the entry was judged in");

// ------------------------------------------------- wiring of the inline rules
// A few rules are applied inside the bot cycle itself rather than in a shared
// function: what is checked here is that the cycle still reads them, which is
// the failure this test exists for — a switch that saves fine and is never
// read. Behaviour of those is verified by reading the cycle, not here.
//   deno run --allow-read vps/rules_selftest.ts
const cycle = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
const wired = (setting: string, pattern: RegExp) =>
  assert(pattern.test(cycle), `${setting} is read by the bot cycle`);

wired("singleExit", /const decision = singleExit\(/);
wired("pyramid", /pyramidOn = deskCfg\.pyramid === true/);
wired("cooldown_minutes", /cooldown_minutes/);
wired("v3_profile", /v3ProfileOf\(/);
wired("margin_leverage", /margin_leverage/);
wired("btc_use_pct", /btc_use_pct/);
wired("btc_cap_btc", /btc_cap_btc/);
wired("live_cap_usd", /live_cap_usd/);
wired("default_stop_pct", /default_stop_pct/);
wired("max_trade_loss_pct", /max_trade_loss_pct/);

// the V3 branch must keep every protective exit in front of its horizon: the
// stop, a raised stop, and the per-trade cap all close before V3's own exit is
// even consulted. The scheduled guard must enforce the raised v3_stop too.
const guard = Deno.readTextFileSync(new URL("../base44/functions/deskGuard/entry.ts", import.meta.url));
assert(/if \(t\.v3_algo === true\) \{[\s\S]*?v3_stop[\s\S]*?\}/.test(cycle), "the cycle reads the V3 stop field");
assert(/const v3Rule = singleExit\(\{[\s\S]{0,200}?stop: stopNow/.test(cycle), "V3 decides on its own stop");
assert(/openedAt: t\.opened_at/.test(cycle), "and on the horizon read from when it opened");
assert(/t\.v3_algo === true\) \{[\s\S]*?Math\.max\(stop, v3Stop\)/.test(guard), "the guard enforces the tighter V3 stop");
assert(/singleExit\(\{[\s\S]{0,200}?openedAt: t\.opened_at/.test(guard), "and closes on the same horizon");
assert(!/profile: config\.v3_profile/.test(cycle), "no V3 evaluation reads the shared config-level profile");
assert(/profile: v3ProfileOf\(desk === "live" \? liveView : paperView\)/.test(cycle), "each dollar desk evaluates with its own V3 profile");
assert(/const profName = v3ProfileOf\(desk === "live" \? liveBtcView : paperBtcView\)/.test(cycle), "each Bitcoin book evaluates with its own V3 profile");
assert(/minAdvUsd: usdInQuote\(prof\.min_adv_usd, "BTC"/.test(cycle), "and its own profile's liquidity floor, counted in bitcoin");
assert(/v3EvalsByDesk\[desk\]\.get\(row\.symbol\)/.test(cycle), "a V3 entry is read from its own desk's evaluation");
assert(/btcV3EvalsByDesk\[desk\]\.get\(r\.symbol\)/.test(cycle), "a Bitcoin V3 entry is read from its own book's evaluation");
assert(/const trigger = 1\.5;/.test(cycle), "the pyramid trigger is baked in at 1.5%");
wired("harmonic_algo", /view\.harmonic_algo !== true/);
const harmonicCfg = /const harmonicSettings = \(\) => \(\{[\s\S]*?HARMONIC_ALGO\.target_r[\s\S]*?HARMONIC_ALGO\.stop_atr[\s\S]*?HARMONIC_ALGO\.require_confirmation[\s\S]*?\}\);/;
assert(harmonicCfg.test(cycle), "the harmonic settings are baked in at the tool's defaults");
assert(!/harmonic_target_r\s*[:=]\s*Number\(view/.test(cycle), "a saved harmonic R no longer reaches the cycle");
// the lock and the trail belong to every desk, and to every entry family that
// is not V3. A V3 position keeps the exit it was measured with (the 2xATR stop
// and the 30-bar horizon): replayed with intrabar stops on ten Kraken series,
// the percent lock took +2.99% a trade to -0.53%, so it must not reach one.
// One exit rule for every trade: the stop, the per-trade loss cap and the
// 30-day horizon. Every early exit this desk ran — a target, break-even, a
// scale-out, a trailing stop, a profit lock, a sentiment flip — was replayed on
// the same entries and made less, so none of them is left in the cycle or the
// guard, and the panels no longer offer a switch for one.
assert(/const decision = singleExit\(/.test(cycle), "the cycle decides an exit with the one rule");
assert(/const v3Rule = singleExit\(/.test(cycle), "V3 decides with the same rule");
assert(!/profitLock\(/.test(cycle), "the cycle runs no profit lock");
assert(!/trailingStop\(/.test(cycle), "and no trailing stop");
assert(!/await scaleOut\(/.test(cycle), "and no scale-out");
assert(!/engineV2 && targetR && target/.test(cycle), "and no break-even stop");
assert(/singleExit\(/.test(guard), "the five-minute guard runs the same rule");
assert(!/profitLock\(/.test(guard), "and no lock of its own");
const exitFields = Deno.readTextFileSync(new URL("../src/components/bot/ruleFields.jsx", import.meta.url));
assert(!/Trailing stop/.test(exitFields), "the panel no longer offers a trailing stop");
assert(/Profit lock/.test(exitFields), "but it does offer the owner's own profit lock");
assert(!/Measured exit/.test(exitFields), "and no second exit to choose between");
assert(!/Market tone watch/.test(exitFields), "nor a sentiment exit");
assert(!/sentiment_watch/.test(exitFields), "and no field for one");
assert(/Max loss per trade %/.test(exitFields), "it offers the one setting the rule uses");
// bitcoin itself never reaches the dollar desk's entry path or its tickets
assert(
  /String\(r\.symbol \|\| ""\)\.toUpperCase\(\) !== "BTC"/.test(cycle),
  "the dollar desk's candidates exclude bitcoin",
);
const manualBuy = Deno.readTextFileSync(new URL("../base44/functions/manualBuy/entry.ts", import.meta.url));
assert(isDollarBtcTrade({ symbol: "BTC" }), "the guard itself catches a BTC/USD trade");
assert(/isDollarBtcTrade\(\{ symbol, quote_asset: "USD" \}\)/.test(manualBuy), "a manual dollar buy refuses bitcoin");
const actions = Deno.readTextFileSync(new URL("../base44/functions/tradeAction/entry.ts", import.meta.url));
assert(
  /action === "approve" && isDollarBtcTrade\(trade\)/.test(actions),
  "an old BTC/USD proposal cannot be approved into a position",
);
assert(
  /posQuote === "USD" && String\(t\.symbol \|\| ""\)\.toUpperCase\(\) === "BTC"/.test(cycle),
  "and a BTC position the dollar book already holds is never managed or closed by it",
);
assert(
  /quote === "USD" && String\(t\.symbol \|\| ""\)\.toUpperCase\(\) === "BTC"/.test(guard),
  "the five-minute guard leaves it alone as well",
);

// the correlation cap is not a switch on the rules panels: two settings a reader
// could not explain are gone from both panels and their save. The cap itself still
// runs, at the share and threshold that were measured, so a book that never set it
// keeps the protection and a saved value is still honoured by the engine.
const fieldsSrc = Deno.readTextFileSync(new URL("../src/components/bot/ruleFields.jsx", import.meta.url));
assert(!/Correlation cap %/.test(fieldsSrc), "the rules panel no longer offers a correlation cap");
assert(!/Correlation threshold/.test(fieldsSrc), "nor its threshold");
for (const panel of ["PaperRules", "LiveRules"]) {
  const src = Deno.readTextFileSync(new URL(`../src/components/bot/${panel}.jsx`, import.meta.url));
  assert(!/correlation_cap_pct/.test(src), `the ${panel} panel sets no correlation cap`);
}
const usdKeys = Deno.readTextFileSync(new URL("../src/lib/bookRules.js", import.meta.url));
assert(!/correlation_cap_pct/.test(usdKeys), "and the panel key list carries neither");
assert(/Number\(view\.correlation_cap_pct \?\? 40\)/.test(cycle), "the cap still runs at its default share");
assert(/Number\(view\.correlation_threshold \?\? 0\.7\)/.test(cycle), "and its default threshold");
assert(BOOK_RULE_DEFAULTS.correlation_cap_pct === 40, "a book with none saved keeps the measured 40%");
assert(BOOK_RULE_DEFAULTS.correlation_threshold === 0.7, "and the measured 0.7 threshold");

// the profit lock is the owner's switch per book and never inherited: turning it
// on for the dollar book must leave the Bitcoin book off until it is switched on
const lockDeskView = { profit_lock: true, lock_arm_pct: 6, lock_keep_pct: 50 };
assert(btcBookView(lockDeskView, null).profit_lock === false, "a Bitcoin book with no saved lock reads off");
assert(btcBookView(lockDeskView, null).lock_arm_pct === 2, "and its arm starts at the 1h default, not the dollar's");
assert(btcBookView(lockDeskView, {}).profit_lock === false, "an empty saved set does not inherit the switch either");
assert(btcBookView(lockDeskView, { profit_lock: true }).profit_lock === true, "a Bitcoin book that saves it on keeps it on");
assert(seedBookRules(lockDeskView).profit_lock === false, "seeding a book never copies the other book's lock");

// the top-pick mode and its count are the desk's rules, read the same on every
// book: the panel shows one switch and one number for the desk, and a Bitcoin
// book follows them. A copy of its own stood the paper Bitcoin book down while
// the panel said the picks were on, and with them off a Bitcoin book's only
// entry path is V3's regime gate
const topDeskView = { always_take_top: true, always_take_count: 9 };
assert(btcBookView(topDeskView, null).always_take_top === true, "a Bitcoin book reads the desk's top-pick mode");
assert(btcBookView(topDeskView, null).always_take_count === 9, "and the desk's count, not a default of its own");
assert(btcBookView(topDeskView, {}).always_take_top === true, "an empty saved set follows the desk as well");
assert(
  btcBookView(topDeskView, { always_take_top: false, always_take_count: 2 }).always_take_top === true,
  "and a copy saved in the book's own set never stands it down",
);
assert(btcBookView({ always_take_top: false }, null).always_take_top === false, "a desk with the picks off leaves the book off");
assert(seedBookRules(topDeskView).always_take_top === true, "seeding a book copies the desk's top-pick mode");
assert(seedBookRules(topDeskView).always_take_count === 9, "and its count");
const panelBooks = Deno.readTextFileSync(new URL("../src/lib/bookRules.js", import.meta.url));
assert(
  /TOP_KEYS = \['always_take_top', 'always_take_count'\]/.test(panelBooks) &&
    /TOP_DEFAULTS = \{ always_take_top: false, always_take_count: 5 \}/.test(panelBooks),
  "and the rules panel reads that mode and its count from the desk, on every book",
);

// the lock's own reader: one place the cycle, the guard and the panel agree on.
// An old saved `profit_lock: true` has no keep setting, and reading it as on
// would switch the lock on for a book that never asked for it.
assert(lockSettings({}).lockOn === false, "no saved lock reads off");
assert(lockSettings({ profit_lock: true }).lockOn === false, "an old row's lock reads off until its settings are saved with it");
assert(
  lockSettings({ profit_lock: true, lock_keep_pct: 80 }).lockOn === true,
  "a row that carries its own keep setting is on",
);
assert(lockSettings({}).lockArmPct === 2 && lockSettings({}).lockKeepPct === 80, "and the defaults are the 1h arm and 80%");

// the panel and the engine must agree on the numbers: the arm an owner types is
// the arm that runs, with no floor of ours applied on either side. The panel
// reads the lock through lockRead, the same rule as lockSettings, so a switch
// the engine reads off is never shown on
for (const [name, file] of [["live", "LiveRules.jsx"], ["paper", "PaperRules.jsx"]] as [string, string][]) {
  const panel = Deno.readTextFileSync(new URL(`../src/components/bot/${file}`, import.meta.url));
  assert(/lockRead\(/.test(panel), `the ${name} panel reads the lock through the one rule`);
  assert(/profit_lock: lock\.lockOn/.test(panel), `and shows the switch as the engine reads it`);
  assert(!/Math\.max\(1\.5,/.test(panel), `and applies no floor of its own on the ${name} panel`);
}
assert(lockRead({}).lockOn === false, "the panel's reader reads no saved lock as off");
assert(
  lockRead({ profit_lock: true }).lockOn === false && lockRead({ profit_lock: true }).legacy === true,
  "an old saved switch reads off in the panel, as it does in the engine",
);
assert(lockRead({ profit_lock: true, lock_keep_pct: 80 }).lockOn === true, "and a row with its keep setting reads on");
assert(lockRead({}).lockArmPct === 2 && lockRead({}).lockKeepPct === 80, "with the engine's own defaults");
assert(lockRead({ lock_arm_pct: 0 }).lockArmPct === 0, "a chosen arm of 0 stays 0 in the panel");
assert(lockSettings({ profit_lock: true, lock_arm_pct: 0 }).lockArmPct === 0, "a chosen arm of 0 is kept, never turned into 2%");
assert(lockSettings({ profit_lock: true, lock_arm_pct: 0.5 }).lockArmPct === 0.5, "and a chosen 0.5% runs as 0.5%");
assert(
  lockSettings({ profit_lock: true, lock_arm_pct: null }).lockArmPct === 2,
  "a saved null arm is the 2% default the panel shows, never an arm of 0 that never arms",
);
// the live view must not fill a keep setting the owner never saved: an old
// switch then reads OFF in the cycle, as it already does on the five-minute
// guard and in the panel
assert(
  liveRulesView({ live_rules: { profit_lock: true } }).profit_lock === false,
  "an old live switch reads off in the live view too",
);
assert(
  liveRulesView({ live_rules: { profit_lock: true, lock_keep_pct: 80 } }).profit_lock === true,
  "a live row that carries its keep setting is on",
);
assert(
  lockSettings(liveRulesView({ live_rules: { profit_lock: true } })).lockOn === false,
  "so the cycle and the five-minute guard read the old switch the same way",
);

// a desk's open-positions figure and the rows beneath it are one set. The cycle
// counts each book off the rows it lists — the ones it just opened included —
// and the paper desk never lists the live book's positions, so a list can no
// longer run long under a number that sat short of it.
const runBotSource = Deno.readTextFileSync(new URL("../base44/functions/runBot/entry.ts", import.meta.url));
assert(/positions: paperRows,/.test(runBotSource), "the paper desk lists its own rows, never the live book's");
assert(/positions: liveRows,/.test(runBotSource), "and the live desk lists its own");
assert(
  /open_count: paperOpenUsd,/.test(runBotSource) && /open_count: liveOpenUsd,/.test(runBotSource),
  "both dollar books count the rows they list",
);
assert(
  /open_paper: paperOpenBtc,/.test(runBotSource) && /open_live: liveOpenBtc,/.test(runBotSource),
  "as do both Bitcoin books",
);
assert(
  /const paperRows = \[/.test(runBotSource) && /openedRows\.filter/.test(runBotSource),
  "and a position opened in this cycle is in the number it just appeared under",
);
const botPage = Deno.readTextFileSync(new URL("../src/pages/Bot.jsx", import.meta.url));
const deskPage = Deno.readTextFileSync(new URL("../src/pages/Dashboard.jsx", import.meta.url));
assert(
  /\(p\.mode \|\| 'paper'\) === 'paper'/.test(botPage) && /\(p\.mode \|\| 'paper'\) === 'paper'/.test(deskPage),
  "both pages show the paper desk its paper rows only",
);

console.log(`\nrules selftest passed: ${checks} checks`);
