// Self-test for the reset-to-best-settings rules. Pure data checks, run with
//   deno run --allow-read vps/bestrules_selftest.ts
// It verifies the measured settings and, more importantly, that a reset cannot
// reach across a desk or book boundary.

import { BEST_RULES, bestRulesFor } from "../src/lib/bestRules.js";
import { lockSettings } from "../base44/shared/deskRules.ts";

function assert(ok: boolean, label: string) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// the settings themselves
assert(BEST_RULES.v3_algo === true, "V3 is on in the best settings");
assert(BEST_RULES.v3_profile === "loose", "the best V3 profile is loose");
assert(BEST_RULES.harmonic_algo === false && BEST_RULES.harmonics === false, "both harmonic strategies are off");
assert(BEST_RULES.always_take_top === false, "top picks are off");
assert(BEST_RULES.risk_per_trade_pct === 4 && BEST_RULES.max_open_positions === 8 && BEST_RULES.cooldown_minutes === 120, "risk, slots and cooldown are the replay's sizing");
assert(BEST_RULES.btc_gate === true, "the BTC 200-day regime gate is on");

// no reset touches money, connections or desk-level switches: those keys are
// not in the rule set at all
for (const key of ["starting_balance", "cash_balance", "btc_starting_btc", "btc_cash_balance", "live_cap_usd", "real_orders_enabled", "real_connection_id", "btc_markets", "analyst_on"]) {
  assert(!(key in BEST_RULES), `${key} is never part of a rules reset`);
}

// book isolation: the dollar book never receives the Bitcoin spending limits
const usd = bestRulesFor("paper", "USD");
assert(!("btc_use_pct" in usd) && !("btc_cap_btc" in usd), "a paper dollar reset carries no BTC spending rules");
const btc = bestRulesFor("live", "BTC");
assert(btc.btc_use_pct === 100 && btc.btc_cap_btc === 0, "the live Bitcoin book keeps its own spending limits");
assert(bestRulesFor("live", "USD").v3_algo === true, "the live dollar book gets the same measured algo settings");
assert(bestRulesFor("live", "BTC").allow_shorts === true, "the live Bitcoin book keeps its full rule set");

// The profit lock travels as a set: the switch, the arm below it and the keep
// setting beside it. A row carrying `profit_lock: true` with no keep is an old
// row and lockSettings reads it as OFF, so a reset that wrote the switch alone
// would turn the lock on and leave it doing nothing.
assert(BEST_RULES.profit_lock === true, "the reset turns the profit lock on");
assert(BEST_RULES.lock_arm_pct === 2 && BEST_RULES.lock_keep_pct === 80, "armed at 2%, keeping 80% of the peak");
assert(lockSettings(BEST_RULES).lockOn === true, "so a row written by a reset reads as armed, not as an old row");
assert(lockSettings(bestRulesFor("paper", "BTC")).lockOn === true, "and the paper Bitcoin book's reset arms its own lock");
assert(lockSettings(bestRulesFor("live", "USD")).lockOn === true, "as does the live dollar book's");

// the panels themselves must scope each write to one book
const paperPanel = Deno.readTextFileSync(new URL("../src/components/bot/PaperRules.jsx", import.meta.url));
const livePanel = Deno.readTextFileSync(new URL("../src/components/bot/LiveRules.jsx", import.meta.url));
assert(/const resetRules = async \(\) =>/.test(paperPanel), "the paper panel has a rules-only reset");
assert(/const resetRules = async \(\) =>/.test(livePanel), "the live panel has a rules-only reset");
assert(/btc_rules: \{ \.\.\.\(config\.btc_rules \|\| \{\}\), \.\.\.bestForBook \}/.test(paperPanel), "the paper BTC reset writes only BTC rules");
assert(/Object\.assign\(liveRules, bestForBook\)/.test(livePanel), "the live dollar reset writes only live dollar rules");
assert(/liveRules\.live_btc_rules = \{ \.\.\.\(liveRules\.live_btc_rules \|\| \{\}\), \.\.\.bestForBook \}/.test(livePanel), "the live BTC reset writes only live BTC rules");
assert(!/resetRules[\s\S]*?entities\.Trade\.(delete|deleteMany)/.test(paperPanel), "the rules reset deletes no trades");
assert(!/resetRules[\s\S]*?entities\.Trade\.(delete|deleteMany)/.test(livePanel), "and neither does the live one");

console.log("bestrules selftest passed");
