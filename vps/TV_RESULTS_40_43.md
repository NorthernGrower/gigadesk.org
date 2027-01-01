# Batches 40–43: 15-Minute Strategy Discovery, Completed Daily/Weekly Trend Confirmation & Blind 2026 Holdout

**Scope:** Research-only (`vps/`). No live trading rules, bot files, or exchange orders were touched.
**Methodology alignment:** Follows `vps/BASE44_RESEARCH_HANDOFF.md` (Carbon handoff):
1. Evaluated pure 15-minute setups first on **Train (`2023–2024`)** and **Validation (`2025`)** while keeping **`2026-01-01`–`2026-12-30`** and unseen secondary coins **100% sealed** (not downloaded or inspected during Batches 40–42).
2. Tested completed **Daily (`00:00Z`)** and **Weekly (`Monday 00:00Z`)** trend confirmations with a unit-tested anti-lookahead boundary (`close_ready_t <= sig_close_t`, zero forming-candle leakage).
3. Froze the surviving rules after Batch 42 and ran a **single one-shot blind holdout** in Batch 43 across all 4 quarters of `2026` (`34,848` 15m bars/coin) plus 4 unseen markets (`AVAXUSDT`, `DOGEUSDT`, `NEARUSDT`, `SUIUSDT`).

---

## 1. Cost & Data Verification
- **Live Kraken Spreads Measured:** Median `0.068%` across the 12 primary pairs (`0.52%` Kraken base taker RT + live spread ≈ **`0.59%–0.61%`**; conservative **`0.68%`**; stress **`1.30%`**).
- **Cross-Venue 15m Return Correlation (Kraken vs. Binance Vision 15m):** `BTC = 0.9963`, `ETH = 0.9966`, `SOL = 0.9977`.
- **Integrity:** Zero non-monotonic timestamps; gaps split into isolated continuous runs; next-bar open entry; conservative intrabar stop tie-breaking (`stop` wins same-bar ties); capital released strictly after exit candle close (`exit_t + 900s`).

---

## 2. What Failed on 15-Minute Charts (Batches 40–42)
Every 15m breakout, trend-pullback, squeeze, lead-lag, and passive-zone limit entry failed after `0.61%` round-trip costs:
- **Direct 15m port of `B38-v1` (`A1..A4`):** `10/10` 15m pivots (2.5h structure) + `15m EMA200` (50h trend) produced tiny gross moves (`-0.14%` to `+0.69%`), losing `-0.69%` to `-0.75%` net/trade in 2025 validation.
- **Tight `2.0x 15m ATR` stops (`B2`, `D1`, `D2`):** Stopped out `75%–80%` of the time inside normal 15m wick noise. Removing the tight 15m stop (`B1` vs `B2`) improved gross return by `+0.50%/trade` in both splits, proving 15m ATR stops are noise traps.
- **Session breakouts, BTC 1h lead-lag, RS leader breakouts, passive demand limits (`M2..M5`):** All negative net in 2025 validation (`-0.42%` to `-1.78%` net/trade).
- **Daily + Weekly Bull Trend + 15m Shallow Retest Breakout (`T1_dw_bull_15m_retest`):** Even with completed Weekly `> EMA20` and Daily `> EMA50`, 15m breakouts lost `-0.33%` (train) and `-0.80%` (val) net/trade. **Takeaway:** Trend breakouts require multi-day horizons (`4h` / `10d`), whereas 15m edge comes from forced-liquidation overreaction snapbacks.

---

## 3. What Paid: `W5_m1a_adaptive_btc_w20` (15m Capitulation Washout + Completed Weekly BTC EMA20 Regime)

### Exact Frozen Rule (`W5`)
At completed 15m bar `i` (entry at bar `i+1` open):
1. **Completed Macro Regime (`Weekly BTC`):** Read strictly prior completed UTC Weekly bar (`Monday 00:00Z -> next Monday 00:00Z <= sig_close_t`) on `BTCUSDT`:
   - If `BTC_weekly_close > Weekly_EMA(20)`: require 24h (`96`-bar) high-to-recent-2-bar-low flush **`>= 8.0%`**.
   - If `BTC_weekly_close <= Weekly_EMA(20)`: require extreme capitulation flush **`>= 12.0%`**.
2. **15m Climax Volume:** `max(vol[i], vol[i-1]) >= 3.5 * SMA(vol, 96)`.
3. **15m Bullish Reversal Confirmation:** `close[i] > open[i]` AND `close[i] > high[i-1]`.
4. **Exit & Risk:** Hold `96` × 15m bars (`24 hours`), uncapped upside, `-10%` catastrophe stop (`min(open, stop_px)`), non-overlapping per coin, max `4` concurrent portfolio slots (`25%` equity/slot), simultaneous ties ranked by `dd24h * ln(1 + vol_ratio)`.

### Chronological & Blind Holdout Performance (Primary 12 Kraken Markets)

| Strategy | Split | Raw Trades | PF4 Trades (`/day`) | Net Mean (`0.61%`) | Net Median (`0.61%`) | Win % (`0.61%`) | PF4 Total (`0.61%`) | PF4 Max DD | PF4 Total (`0.68%`) | Markets + |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Unfiltered 15m Washout (`W1`)** | Train `23–24` | 367 | 295 (`0.40/d`) | `+0.70%` | `+0.55%` | `55.3%` | `+48.70%` | `20.56%` | `+41.25%` | `10/12` |
| **Unfiltered 15m Washout (`W1`)** | Val `2025` | 280 | 185 (`0.51/d`) | `+0.60%` | `+0.82%` | `53.9%` | `+12.74%` | `21.28%` | `+9.16%` | `7/12` |
| **Unfiltered 15m Washout (`W1`)** | **Blind `2026`** | 156 | 113 (`0.31/d`) | `+0.10%` | `-0.13%` | `48.1%` | `-10.18%` | `23.06%` | `-11.94%` | `4/12` |
| **Weekly-Confirmed 15m (`W5`)** | Train `23–24` | 300 | 241 (`0.33/d`) | **`+0.70%`** | **`+0.37%`** | **`52.3%`** | **`+30.85%`** | `22.16%` | `+25.47%` | `9/12` |
| **Weekly-Confirmed 15m (`W5`)** | Val `2025` | 222 | 154 (`0.42/d`) | **`+0.73%`** | **`+1.23%`** | **`56.8%`** | **`+19.70%`** | `19.60%` | `+16.53%` | `9/12` |
| **Weekly-Confirmed 15m (`W5`)** | **Blind `2026`** | 82 | 59 (`0.16/d`) | **`+1.61%`** | **`+0.88%`** | **`58.5%`** | **`+10.43%`** | **`9.00%`** | **`+9.30%`** | **`7/12`** |
| **Comparator `B38-v1` (`4h R+T`)** | Train `23–24` | 29 | 29 (`0.04/d`) | `-0.18%` | `-3.96%` | `37.9%` | `-4.10%` | `13.69%` | `-4.59%` | `3/11` |
| **Comparator `B38-v1` (`4h R+T`)** | Val `2025` | 18 | 17 (`0.05/d`) | `+2.42%` | `+3.86%` | `61.1%` | `+8.78%` | `13.35%` | `+8.47%` | `6/10` |
| **Comparator `B38-v1` (`4h R+T`)** | **Blind `2026`** | 17 | 17 (`0.05/d`) | `-0.45%` | `+0.22%` | `52.9%` | `-2.36%` | `10.72%` | `-2.65%` | `4/9` |
| **Combined `W5 + B38-v1` (PF4)** | Train `23–24` | 329 | 250 (`0.34/d`) | `+0.62%` | `+0.18%` | `51.1%` | `+17.30%` | `23.92%` | `+12.30%` | `6/12` |
| **Combined `W5 + B38-v1` (PF4)** | Val `2025` | 240 | 163 (`0.45/d`) | `+0.86%` | `+1.29%` | `57.1%` | **`+23.78%`** | `22.08%` | `+20.32%` | `8/12` |
| **Combined `W5 + B38-v1` (PF4)** | **Blind `2026`** | 99 | 74 (`0.20/d`) | `+1.26%` | `+0.79%` | `57.6%` | `+4.85%` | `13.97%` | `+3.52%` | `7/12` |

### Statistical Robustness & Breadth (`W5`, Primary 12, `2023–2026`)
- **4-Year Pooled (`n = 604` trades across `41` active months):** Net mean **`+0.834%`**, net median **`+0.616%`**, **48-month block-bootstrap 95% CI = `[+0.141%, +1.527%]`** (`P(mean > 0) = 99.1%`).
- **Ex-Top-Market Check (excluding `BCHUSDT`):** `n = 548` trades, net mean **`+0.689%`**, net median **`+0.473%`**. `9/12` coins positive over 2023–2026 (`BCH, ADA, XRP, SOL, DOT, XTZ, ALGO, LINK, BTC`).
- **2026 Blind Quarterly Consistency (`W5`):** `Q1: +6.09% (n=22)`, `Q2: -3.41% (n=7)`, `Q3: +1.66% (n=12)`, `Q4: +0.05% (n=41)` — **3 of 4 blind quarters positive**, turning unfiltered `W1`'s `-10.18%` 2026 drawdown into `+10.43%` (`9.00%` DD).

---

## 4. Honest Caveats & Next Research Step
1. **High-Beta Secondary Alts (`AVAX, DOGE, NEAR, SUI`):** While `W5` was positive on the unseen 4 coins in `2023–24` (`+0.38%`, PF2 `+3.17%`) and blind `2026` (`+0.63%`, PF2 `+1.13%`), it lost in `2025` (`-0.31%`, PF2 `-32.59%`). Fixed `-8%/-12%` flush thresholds are calibrated to established liquid majors; higher-volatility alts require **volatility-scaled flush thresholds** (e.g. multiple of trailing 30-day ATR/sigma) if ever included.
2. **Stress Slippage (`1.30%` RT):** During extreme panic bars, if execution slippage plus fees regularly exceeds `1.30%` round-trip, net edge compresses toward break-even. Live/paper forward shadows on liquid Kraken majors (`BTC, ETH, SOL, XRP, ADA, LINK, BCH, LTC, DOT`) should log actual spread at signal time before risking capital.
3. **Reproducible Artifacts Saved:**
   - Scripts: `vps/tv_batch40_15m.py`, `vps/tv_batch41_15m_mechanisms.py`, `vps/tv_batch42_htf_confirm.py`, `vps/tv_batch43_blind_holdout.py`
   - Data & Summaries: `vps/TV_BATCH40_DATA.csv`, `vps/TV_BATCH40_SUMMARY.csv`, `vps/TV_BATCH41_SUMMARY.csv`, `vps/TV_BATCH42_SUMMARY.csv`, `vps/TV_BATCH43_SUMMARY.csv`, `vps/TV_BATCH43_TRADES.csv`
