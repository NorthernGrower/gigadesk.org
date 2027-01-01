# Batch 34 — EMA200 long round trips
VPS /root/tvcheck/batch34/study.py SHA256 f5bd83117cacb11c3700c8fef1a668eb4f15757f904b45116a0db90933e5a670; check.py for tail sensitivity. Compile, toy sizing check, terminal wealth reconciliation and identical repeat output passed.

Batch 31 samples reused, not blind. Equal starting cash per pair, independent compounding, no rebalancing across pairs. At midnight UTC or each 4h open, enter if prior completed 4h close above EMA200 and flat, exit if at/below. Size once at entry: full pair cash or capped 40% annual vol target / trailing 120 four-hour return volatility (sample SD × sqrt(2190)). No leverage. Deduct 0.68% of entry notional per round trip, stress 1.30%; no separate slippage. Reset at gaps; close at last available close before gaps or sample end (retrospective, not necessarily executable). Q4 2026 uses full archive warmup, excludes forming bar. DD at 4h closes and exits, not intrabar. USDT pairs overlap prior USD assets. Different periods; don't add returns.

|Sample/check|Trades (forced)|Win %|Mean net %|Median %|Mean excluding top ~1% %|Fixed total/DD %|Scaled total/DD %|Scaled stress total %|Scaled profitable pairs|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|12 USDT daily|869 (30)|20.8|1.520|-3.09|-0.45|95.30/50.64|137.92/32.43|71.11|7|
|12 USDT 4h|1952 (31)|13.4|0.494|-1.81|-0.79|108.42/50.81|125.94/33.02|12.93|7|
|AVAX/XMR daily|117 (3)|21.4|1.660|-2.48|-0.15|37.92/59.44|40.64/36.70|16.49|1|
|AVAX/XMR 4h|332 (3)|10.5|-0.368|-1.74|-1.35|-50.24/78.87|-28.99/58.42|-54.16|1|
|Q4 USD daily|38 (2)|10.5|-4.354|-4.27|-5.00|-13.10/17.22|-7.84/9.43|-8.87|1|
|Q4 USD 4h|104 (2)|3.8|-3.056|-2.37|-3.24|-23.39/25.46|-12.65/13.68|-15.06|0|

Trade stats are unweighted on notional. More checks increased turnover but reduced scaled total returns on each sample. Positive means depended on rare large gains. Earlier batch 32 exposure is invalid (idle gaps counted); batch 33 BTC gate used the entry candle close, unavailable at entry. Do not rely on those estimates.