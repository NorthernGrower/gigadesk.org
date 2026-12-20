# What would the round trip have to be?

Generated: 2026-12-20T16:03:09.647Z · 50 coins · Binance public klines from the shared cache,
no keys, no orders · fitted part 0–75% of bars, holdout the rest ·
every figure gross of cost, in basis points a trade (100 bps = 1%)

The cost model everywhere in this folder is 68 bps a round trip — 34 bps a side, taker on
both legs plus slippage. The wide-tape boards find the tables carry direction and
none clears it. This pass asks the bound: what is the most a round trip could cost
— a maker-only fill pays the venue's maker fee and crosses no spread — and still
leave the trade flat? That number is the gross edge itself.

A vote clears a cost when its gross beats it on the fitted part AND on the holdout
quarter at the same hold: one green half is a fitted edge, not an edge.

## 4h — 50 coins, 582975 bars, 22 votes

| Vote | Fit 3 | Hold 3 | Fit 5 | Hold 5 | Fit 10 | Hold 10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v3_engine_4h | −10.2 | −5.8 | −18.6 | −4.9 | −40.0 | −11.4 |
| three_white_soldiers | +67.6 | +0.4 | +104.3 | +11.2 | +139.9 | +85.8 |
| seven_bar_low | +18.0 | −2.7 | +25.5 | −2.7 | +42.7 | −13.9 |
| wavetrend_10_21 | +6.5 | +4.0 | −2.5 | +1.8 | −5.3 | +45.9 |
| matching_high | +0.9 | +5.9 | +0.3 | +4.2 | −0.3 | +6.9 |
| fisher_rsi_14 | −0.8 | −0.0 | −0.9 | +2.3 | −6.0 | +3.3 |
| fisher_9 | −1.1 | +1.4 | −6.5 | +5.3 | −6.4 | +27.5 |
| connors_rsi | −4.4 | −5.8 | −5.3 | −6.4 | −13.5 | −21.6 |
| stoch_rsi_14_extreme | −4.7 | −8.6 | −0.8 | −8.8 | −4.3 | −11.1 |
| sr_pressure_2atr | −5.6 | −3.1 | −13.0 | −1.4 | −25.1 | −7.0 |
| shooting_star | −7.3 | −3.8 | −10.7 | +15.5 | −34.0 | +33.8 |
| mfi_14_extreme | −8.4 | +0.5 | −18.3 | +5.2 | −39.8 | −1.0 |
| stoch_overbought_meanrev | −9.6 | −9.1 | −16.7 | −13.0 | −34.9 | −15.8 |
| liq_sweep_reject | −10.1 | −3.6 | −3.2 | −2.6 | −6.6 | +2.1 |
| smi_14_3_3 | −10.3 | −4.9 | −15.9 | −5.2 | −33.2 | −3.5 |
| vw_median_osc_50 | −11.4 | −2.0 | −18.9 | −4.3 | −36.3 | −9.7 |
| hilbert_resonance | −12.7 | −4.0 | −24.0 | −4.1 | −40.7 | −8.1 |
| hanging_man | −13.8 | −1.7 | −17.2 | −5.8 | −48.7 | +25.3 |
| rmi_14_4 | −15.2 | +8.5 | −73.4 | +8.6 | −122.0 | −74.1 |
| vw_rsi_14 | −18.2 | −2.0 | −30.1 | +2.4 | −53.7 | −19.0 |
| mad_bands_20 | −19.1 | −4.7 | −29.3 | −8.4 | −48.6 | −21.0 |
| vsa_climax | −27.0 | −9.1 | −51.0 | −28.8 | −76.3 | −21.4 |
| half_life_bands | −27.1 | −28.4 | −62.4 | −38.1 | −124.1 | −66.2 |

| Round trip | 3 bars | 5 bars | 10 bars |
| --- | ---: | ---: | ---: |
| 0 bps | 3 of 22 | 2 of 22 | 1 of 22 |
| 10 bps | 0 of 22 | 1 of 22 | 1 of 22 |
| 20 bps | 0 of 22 | 0 of 22 | 1 of 22 |
| 32 bps | 0 of 22 | 0 of 22 | 1 of 22 |
| 52 bps | 0 of 22 | 0 of 22 | 1 of 22 |
| 68 bps | 0 of 22 | 0 of 22 | 1 of 22 |

v3_engine_4h gross: fit −10.2 / hold −5.8 bps at 3 bars (fit −40.0 / hold −11.4 at 10). 3 of 22 votes have a positive gross on both parts at 3 bars, 0 clear 20 bps on both.

## 1h — 50 coins, 2331138 bars, 26 votes

| Vote | Fit 3 | Hold 3 | Fit 5 | Hold 5 | Fit 10 | Hold 10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v3_engine_1h | +1.5 | −0.4 | +0.8 | −1.8 | −2.5 | −2.2 |
| rmi_14_4 | +19.0 | +11.9 | +13.7 | +12.9 | −16.6 | +30.4 |
| connors_rsi | +6.3 | +0.9 | +8.2 | +0.4 | +9.8 | +3.0 |
| piercing_line | +6.1 | +0.0 | +13.4 | +2.8 | +14.0 | −6.2 |
| seven_bar_low | +4.9 | −1.7 | +8.2 | −0.4 | +13.9 | +2.6 |
| vwap_band_revert_20 | +4.7 | +0.4 | +2.7 | −0.1 | −0.1 | +1.3 |
| half_life_bands | +3.9 | −6.4 | −2.9 | −4.1 | −22.0 | −2.7 |
| mfi_14_extreme | +3.0 | −0.7 | +0.7 | −2.2 | −6.3 | −3.0 |
| vsa_climax | +2.9 | −3.2 | −2.4 | −6.3 | −9.0 | +5.9 |
| stoch_overbought_meanrev | +2.5 | −0.2 | +1.6 | −1.7 | −1.1 | −1.5 |
| stoch_rsi_14_extreme | +2.1 | −0.4 | +1.8 | +0.2 | −0.4 | −0.3 |
| mad_bands_20 | +2.0 | +0.4 | −0.6 | +1.6 | −0.6 | +4.0 |
| sr_pressure_2atr | +1.9 | −0.5 | +1.1 | −0.6 | −2.1 | −0.3 |
| fisher_rsi_14 | +1.7 | −1.4 | +1.5 | −1.8 | −4.0 | −4.7 |
| ob_zscore_retest | +1.2 | −3.4 | +1.8 | −3.5 | +2.9 | +1.3 |
| stoch_zscore_50 | +0.9 | −1.3 | −0.8 | −4.0 | −2.7 | −6.0 |
| smi_14_3_3 | +0.3 | −1.3 | −0.6 | −2.2 | −5.2 | −4.0 |
| vw_median_osc_50 | +0.2 | −1.0 | −0.5 | −2.1 | −3.4 | −3.5 |
| matching_high | +0.2 | +1.9 | +1.1 | +3.9 | −1.6 | +8.1 |
| obv_price_divergence | +0.1 | +0.9 | +0.5 | +1.2 | +1.0 | −0.6 |
| variance_ratio_20 | −0.2 | +0.1 | −0.4 | −0.2 | −2.4 | +1.9 |
| liq_sweep_reject | −0.2 | −2.5 | +1.6 | −2.7 | +0.8 | −2.8 |
| hilbert_resonance | −0.3 | −1.4 | −1.4 | −1.7 | −5.8 | −3.4 |
| vw_rsi_14 | −1.0 | −0.5 | −1.9 | −0.0 | −4.3 | +3.9 |
| fisher_9 | −1.3 | −1.8 | −3.0 | −3.0 | −6.0 | −7.1 |
| harami_reversal | −2.0 | −2.9 | −0.9 | −1.3 | −2.0 | +2.3 |
| hanging_man | −3.1 | +5.3 | −5.9 | +10.2 | −16.3 | +6.1 |

| Round trip | 3 bars | 5 bars | 10 bars |
| --- | ---: | ---: | ---: |
| 0 bps | 7 of 26 | 6 of 26 | 3 of 26 |
| 10 bps | 1 of 26 | 1 of 26 | 0 of 26 |
| 20 bps | 0 of 26 | 0 of 26 | 0 of 26 |
| 32 bps | 0 of 26 | 0 of 26 | 0 of 26 |
| 52 bps | 0 of 26 | 0 of 26 | 0 of 26 |
| 68 bps | 0 of 26 | 0 of 26 | 0 of 26 |

v3_engine_1h gross: fit +1.5 / hold −0.4 bps at 3 bars (fit −2.5 / hold −2.2 at 10). 7 of 26 votes have a positive gross on both parts at 3 bars, 0 clear 20 bps on both.

## How to read this

- Every figure is gross of cost, basis points a trade. It is the round trip the
  trade could pay and still be flat — its break-even cost.
- `Fit` is the first 75% of the bars (the part every board is chosen on); `Hold`
  is the untouched last quarter.
- A maker-only fill crosses no spread, so its round trip is the venue's maker
  fee on both legs — around 20–30 bps at standard spot rates, not the 68 bps
  the taker model charges. 0 bps is the absolute bound: no fee at all.
- The tables the scanner reads are the votes the significance boards kept; the
  composed engine row is shown beside them and is not counted in the ladder.

This is measurement, not a signal. It places no orders and holds no keys.
