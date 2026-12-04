# More and better trades — five ideas on one $10,000 account

Run: `deno run --allow-read vps/portfolio_study.ts`
Tape: Kraken daily, 24 USD and USDT pairs, **2013-10-24 to 2026-09-30 (12.9 years)**,
2,005 V3 candidates. 2xATR stop anchored at the signal close (where the live
plan puts it), 30-bar horizon, entry at the next open, 0.68% round trip unless
stated. One account, $10,000, five slots unless stated.

| variant | trades | win% | mean net | profit | return | maxDD | PF |
|---|---:|---:|---:|---:|---:|---:|---:|
| control (as measured before, duplicate quotes allowed) | 294 | 33.0 | 7.15 | +$34,460 | +345% | 34.7% | 1.83 |
| **one position per coin** | 269 | 34.9 | 8.70 | **+$46,340** | +463% | 27.8% | 2.03 |
| staged entry (half at open, half limit) | 269 | 35.7 | 9.87 | +$25,600 | +256% | 22.8% | 2.28 |
| **failed-breakout exit (0.5R)** | 326 | 24.2 | 7.65 | **+$53,020** | +530% | 32.3% | 2.17 |
| failed-breakout exit (1R) | 354 | 21.2 | 6.83 | +$48,499 | +485% | 33.6% | 2.14 |
| 8 slots @ 0.625% risk | 320 | 36.3 | 9.68 | +$37,594 | +376% | 18.1% | 2.16 |
| 8 slots @ 0.5% risk | 320 | 36.3 | 9.68 | +$25,980 | +260% | 14.8% | 2.16 |
| 8 slots + 0.8 correlation cap | 280 | 33.9 | 10.09 | +$31,801 | +318% | 16.4% | 2.13 |
| liquidity tiers ($20m+ full, $1-20m half) | 269 | 34.9 | 8.70 | +$19,349 | +193% | 16.8% | 2.03 |
| staged + 8 slots + tiers + exit | 320 | 28.7 | 10.05 | +$12,502 | +125% | 12.6% | 2.58 |
| one per coin at 1.8x cost | 269 | 34.6 | 8.12 | +$39,608 | +396% | 29.2% | 1.93 |
| failed exit at 1.8x cost | 330 | 23.6 | 6.97 | +$43,703 | +437% | 36.2% | 2.01 |
| best combo at 1.8x cost | 323 | 26.9 | 9.41 | +$11,196 | +112% | 13.4% | 2.42 |

Annualised: control 12.3%, one per coin 12.6%, failed exit 13.8%, staged 7.4%.

## 1. One position per coin is free money

Allowing ADA/USD and ADA/USDT (or the same coin under two quotes) to be held at
once cost 25 trades and **$11,880**, and added 7 points of drawdown. Deduplicating
on the base asset is the only change here that improves profit, drawdown and
quality together. It should be a rule wherever the book trades several quotes.

## 2. The failed-breakout exit is the only idea that adds trades *and* money

Exit after two bars if the trade never reached +0.5R and has closed back under
the breakout level. That is 57 more trades (326 against 269) and **+$6,680**
(+14%) at 0.68% cost, and it still beats the baseline at 1.8x cost ($43,703
against $39,608). Win rate falls 34.9% → 24.2%: it cuts the trades that go
nowhere and keeps the winners.

The caution: drawdown rises 27.8% → 32.3%, and out of sample it earns **$4,894
against the baseline's $6,854**. The gain is concentrated in train. It is worth
one pre-registered run on the out-of-sample window before anything else, not a
promotion.

## 3. Staged entry improves the trade, not the account

Fills: **188 of 274 second halves (69%)**, average fill **−1.11%** from the
signal close against +0.01% for a single next-open entry. Quality improves
everywhere — PF 2.28 against 2.03, drawdown 22.8% against 27.8%, mean 9.87
against 8.70 — and the account makes **$20,740 less**. The unfilled 31% are
disproportionately the breakouts that never look back, so half-sizing them
costs exactly where the edge lives. As a profit tool: rejected. As a smoother
ride at lower exposure: it works.

## 4. More slots take more trades and make less money

Eight slots at 0.625% risk take 320 trades against 269 and make $37,594 against
$46,340, with drawdown down to 18.1%. The marginal trades are worse than the
average — the desk's edge lives in its first few opportunities of a cluster,
which is what the coin-selection study found when capacity grew from three to
five. A correlation cap at 0.8 cuts both risk and return again ($31,801, 16.4%).

Dropping per-trade risk to 0.5% halves the drawdown (14.8%) and the profit
($25,980). This is a risk dial, not a growth dial.

## 5. Liquidity tiers and the combination both dilute

Half-sizing the $1–20m band leaves $19,349 against $46,340; the low-volatility,
low-return satellites cannot pay for the capital they occupy. The full
combination has the best quality in the table (PF 2.58, 12.6% drawdown) and the
worst money (+$12,502). Every safety layer costs roughly what it protects.

## Where the money came from (each segment starts at $10,000)

| variant | train | validate | out of sample |
|---|---:|---:|---:|
| one position per coin | +$18,091 | +$2,132 | +$6,854 |
| staged entry | +$13,423 | +$814 | +$4,419 |
| failed-breakout exit (0.5R) | +$21,459 | +$2,892 | +$4,894 |
| 8 slots + correlation cap | +$12,997 | +$3,400 | +$1,874 |
| staged + 8 slots + tiers + exit | +$7,188 | +$1,336 | +$232 |

## Verdict

- **Kept and shipped:** one position per coin. Measured, free, and it improves
  everything — `shared/sources.ts:baseAsset`, `shared/topPicks.ts` and the
  `heldBase` guard in `runBot`. Covered by `vps/dedupe_selftest.ts`.
- **On the bench:** the failed-breakout exit, until one forward read on data the
  study has never seen.
- **Rejected as profit ideas:** staged entry, extra slots, correlation caps,
  liquidity tiers and the combination. They buy drawdown and give up money.
- **Not tested here:** actual execution cost (spread, impact, maker fills), which
  remains the largest unmeasured number in every table above.

These figures are not comparable to the earlier structure study's $43,951
baseline: that run set the stop 2xATR below the *fill*, this one below the
*signal close*, which is where the live plan puts it.
