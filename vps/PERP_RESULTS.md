# Perp study — Hyperliquid

The backtest that decides whether the perp book is built, run with a **held-out
half**: the same rule measured on the second half of each coin's own history,
which is the reading that says whether the edge survives rather than whether it
existed once.

Measured 2026-12-11 by `vps/perp_study.ts` (`deno run --allow-net
--allow-write --allow-read vps/perp_study.ts --coins 12 --bars 800`): the 12
largest perps by open interest, 800 daily bars each, Hyperliquid's own candles
and its own funding rate.

Rule: a 20-bar breakout with the 50-EMA over the 200-EMA, entered at that close,
a 2xATR stop, a 30-bar horizon, one position at a time. Cost: 4.5 bps a side,
plus the venue's own funding carried for the holding time.

## Every coin together

| Cell | Trades | Win% | Net a trade | Gross a trade | Funding a trade | Mean R | Mean days | Cumulative | Worst drawdown |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Long, the rule** | 101 | 43% | +12.25% | +12.38% | −0.05% | 1.31R | 19 | +1236.9% | −82.6% |
| Short, the rule | 95 | 45% | −0.43% | −0.35% | +0.01% | 0.09R | 20 | −40.8% | −187.9% |
| Long, every bar (control) | 406 | 38% | +3.82% | +3.92% | −0.01% | 0.34R | 20 | +1549.4% | −221.8% |
| Short, every bar (control) | 457 | 36% | −1.71% | −1.63% | +0.01% | −0.10R | 17 | −782.2% | −936.1% |
| **Long, held-out second half** | 40 | 53% | +14.23% | +14.48% | −0.17% | 1.21R | 20 | +569.2% | −82.8% |

**Verdict.** The long rule beats entering every bar, net of the venue's fee and
funding (+12.25% against +3.82% a trade), and it holds up on the held-out half
(+14.23% a trade on 40 trades, 53% won). The short rule does not beat its
control (−0.43% against −1.71%), so a perp book here takes longs only.

## Per coin

| Coin | Funding a year | Long trades | Long win% | Long net | Short trades | Short net |
| --- | --- | --- | --- | --- | --- | --- |
| ETH | +5.3% | 6 | 67% | +9.97% | 9 | +5.81% |
| SOL | +11.0% | 8 | 25% | −2.19% | 9 | +8.80% |
| ZEC | +0.5% | 15 | 40% | +24.52% | 4 | −20.16% |
| NEAR | +5.5% | 6 | 33% | +11.01% | 13 | −0.54% |
| XRP | +0.2% | 6 | 50% | +60.65% | 12 | +1.03% |
| LIT | −12.5% | 3 | 33% | +22.10% | 6 | −1.81% |
| VVV | +11.0% | 8 | 63% | +20.75% | 10 | −1.88% |
| PUMP | +11.0% | 2 | 100% | +23.45% | 9 | −5.29% |
| XMR | +5.4% | 17 | 41% | +3.57% | 2 | −12.90% |
| AAVE | −43.8% | 8 | 25% | −0.60% | 9 | +1.90% |

## What this reading does not say

- **Funding is today's rate, carried as a constant.** It is a sensitivity, not a
  backtest of past funding: a coin whose rate was different then paid a different
  carry. A per-coin funding history is the next study.
- **The drawdown is violent**: −82.6% of the summed per-trade result. The edge is
  real in this reading, and its path is why the leverage ceiling (3x under a hard
  10x) and the liquidation buffer exist.
- **Nothing here is net of slippage.** A 2xATR stop on an 11% daily ATR coin is a
  wide stop in a thin book; a market order pays the spread on both sides.
- **The rule is the desk's own shape**, so this answers "does what we already
  trade work here", not "is there a better strategy on this venue".

## What is still between this and live perps

The desk currently **reads** Hyperliquid and signs nothing: no perp order path
exists, and `placeMarketOrder` refuses a perp order by name — so no spot desk can
sell one and nothing is sent to a spot venue. Going live needs, in order:

1. an account and an approved API (agent) wallet, created by the owner in
   Hyperliquid's own UI, because approving an agent needs the main wallet;
2. the signing module (keccak/msgpack action hash, secp256k1 over the EIP-712
   agent hash) with a signature test vector against the Python SDK;
3. a testnet order round trip;
4. the flanking step: the long rule only, 1% risk a trade, 3x, under a small cap.
