# Batch 32 — costed portfolio book, plain breakout vs R-filtered

Per-trade means said R was a weak tilt. This asks the portfolio question: starting with one
unit of cash, what does the breakout book actually do, with and without the shallow-retest
filter, and where does the risk come from?

Harness: `/root/tvcheck/batch32/study.py` (SHA256
`3e29340e1bbf346cb31a523c3a7b4e292832c067a7060798a229c9b6761c4f83`). Trades and returns are
batch 26's ledger (8,101 rows), R tags are batch 29's `keep` column (2,268 rows), both unchanged.

## Rules, explicitly

One position per market at a time, at most 12 concurrent, each sized at 1/12 of current equity,
cash only, no leverage, no pyramiding, profits reinvested. Entry at the next open, exit at the
hold's close, as recorded in batch 26. Costs are the flat 0.68% round trip already inside the
net returns; the 1.30% stress case is reported alongside. Equity is marked at every entry and
exit; drawdown is measured on that series. Each period restarts from cash = 1.0.

Limit worth knowing before reading the numbers: with 12 markets and 4-day holds, the book is
invested 99.4–99.9% of the time in every period, so the slot cap binds often and the cash
constraint almost never does.

## 24-bar books, 0.68% cost

| Book | Period | Trades | Total | CAGR | Max DD |
|---|---|---:|---:|---:|---:|
| both, base | full | 3,519 | +57.3% | 3.60% | 69.1% |
| both, R | full | 974 | +75.8% | 5.35% | 23.0% |
| both, base | holdout | 735 | −22.0% | −13.30% | 30.2% |
| both, R | holdout | 225 | +8.3% | 4.70% | 6.4% |
| long, base | full | 1,793 | +454.3% | 14.36% | 44.7% |
| long, R | full | 503 | +96.6% | 6.44% | 9.4% |
| long, base | holdout | 335 | −2.3% | −1.32% | 20.8% |
| long, R | holdout | 107 | +0.3% | 0.17% | 7.1% |
| short, base | full | 1,726 | −74.0% | −10.00% | 74.1% |
| short, R | full | 471 | −10.9% | −1.07% | 20.7% |
| short, base | holdout | 400 | −22.2% | −13.71% | 22.7% |
| short, R | holdout | 118 | +7.9% | 4.62% | 6.6% |

Full-period training and validation columns are in `TV_BATCH32_BOOKS.csv`: both-base makes
+111.8% in training and −4.8% in validation; both-R makes +59.5% and +1.7%.

## 6-bar books and 1.30% stress

At 6 bars the book is worse everywhere: both-base −63.1% full, both-R −21.4%, long-base +35.8%,
long-R +4.7%, short-base −73.0%, short-R −25.0%. R still improves every one, and none is a
money-maker except long-base.

At 1.30% cost the ranking sharpens. Full period: both-base −74.5% (CAGR −10.1), both-R +6.3%
(0.57%, DD 32.4%); long-base +121.1% (6.42%, DD 62.5%), long-R +51.8% (3.92%, DD 14.8%);
short-base −89.4%, short-R −30.1%. Holdout at 1.30%: both-R −3.6%, long-R −5.1%, short-R +1.5%.

## Benchmark

Equal-weight buy-and-hold of the same 12 USD markets: full period +13,528% (CAGR 45.9%, max DD
90.4%), training +4,747%, validation +438%, holdout −46.2% (CAGR −29.9%, DD 72.2%).

## What it means

The breakout book as specified is not a good way to make money. Its full-period CAGR of 3.6%
is nothing next to 45.9% buy-and-hold, and the short side loses money over the full
sample under both filters. Per-trade averages hid this: the book compounds a stream of small
negative-expectancy trades, and the drawdowns are enormous because it is always fully invested.

The R filter is, however, a real risk and cost improvement, not a return improvement. On the
combined book it lifts full-period CAGR from 3.60% to 5.35% while cutting max drawdown from 69%
to 23%, and at 1.30% cost it is the difference between −74.5% and +6.3%. On the long-only book it
cuts CAGR from 14.36% to 6.44% but cuts drawdown from 44.7% to 9.4%, improving CAGR per unit of
drawdown from 0.32 to 0.68 (buy-and-hold: 0.51). Most of that comes from trading a quarter as
often, not from picking better entries.

On the holdout the R book is positive at 0.68% (+8.3% both, +7.9% shorts) and roughly flat at
1.30%; the unfiltered book loses badly in both. That is consistent with batch 31: R's edge is
small and fragile, and it shows up most clearly as survival under costs rather than as return.

## Limits

Fixed 1/12 sizing with no volatility targeting, no funding or borrow cost on shorts beyond the
flat fee, no slippage model, and fills assumed exactly at the next open and the hold's close.
Overlapping trades are dropped per market by the batch 26 rule, so signal clustering within a
market is under-counted. Drawdown is sampled at trade events, not intrabar. The 12 markets are
correlated and all quoted in USD.

## Next

The short side is the clear problem: it loses at portfolio level despite a decent holdout.
Either drop shorts and test the long-only R book against a simpler benchmark (buy-and-hold with
a trend filter, which is what T half-tested), or test whether the short book is salvageable with
a volatility or market-regime gate. Nothing in this batch justifies live orders.
