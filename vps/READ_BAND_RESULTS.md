# Where on the read's board does a coin beat the market? — batch 26

`vps/read_buckets_study.ts`, 50 coins on the timestamp-aligned tape, step 24 bars,
holds 6/12/24, 68 bps not charged here (this is gross excess over the universe at
the same timestamp). Each cell is the mean forward return of the coins in that
read band **minus** the mean of every coin trading at that moment, in bps.

## 4h — one band works, and it is the long side

| Band | 6 bars fit / hold | 12 bars fit / hold | 24 bars fit / hold |
|---|---|---|---|
| read ≤ −60 | −8.6 / −0.9 | −4.5 / −1.7 | −17.5 / −8.8 |
| −60 < read ≤ −20 | −7.7 / −8.8 | −15.9 / −5.0 | −1.1 / +0.3 |
| −20 < read < 0 | −4.5 / +18.0 | −8.2 / +40.8 | −23.0 / +33.8 |
| 0 < read < 20 | −1.7 / −7.6 | +5.4 / −15.7 | −12.4 / −4.3 |
| 20 ≤ read < 60 | −4.1 / −2.2 | +5.4 / −5.7 | +4.3 / −1.3 |
| **read ≥ 60** | **+29.8 / +5.7** | **+26.2 / +3.3** | **+37.8 / +9.5** |

`read ≥ 60` is the only band positive on **both halves at all three horizons**
(n 3,296 fitted / 1,670 holdout). The short side of the read loses money against
the universe on 4h on both halves at every horizon (the `≤ −60` row).

## 1h — nothing clear

| Band | 6 bars fit / hold | 12 bars fit / hold | 24 bars fit / hold |
|---|---|---|---|
| read ≤ −60 | −2.8 / +2.8 | −5.7 / +2.1 | −8.3 / −1.4 |
| −60 < read ≤ −20 | +2.2 / −2.3 | −1.0 / +0.4 | −3.2 / +1.5 |
| −20 < read < 0 | +0.2 / −1.3 | −1.2 / +2.3 | −2.4 / −4.1 |
| 0 < read < 20 | −5.4 / −1.1 | −10.1 / −6.2 | −8.6 / −7.9 |
| 20 ≤ read < 60 | −0.7 / −0.4 | −1.2 / +1.2 | −0.9 / +2.5 |
| read ≥ 60 | +2.6 / −0.1 | +9.3 / −2.9 | +13.7 / +2.7 |

Every 1h band is within a few bps of zero once out of sample; 1h has no band to
rank on.

## What it means for the scanner

1. **On 4h the board should be long-biased by the read**: the ≥60 long band beats
   the market on both halves at every horizon, and the short bands lose on both
   halves. The current board treats longs and shorts symmetrically.
2. **Ranking top-5 by |read| does not capture it** (`vps/READ_RANK_RESULTS.md`):
   only two or three coins a moment sit at read ≥ 60, and the top 5 drags in the
   20–60 band, which is flat to negative. The improvement is a **gate at 60 on
   the long side**, not a count of five.
3. The band's edge is small in absolute terms (+3 to +10 bps on the holdout
   against a universe that fell 0.8–1.2% over the same holds): it orders rows
   better, it does not turn the holdout into a profit.

## Wired

`orderBoard` in `shared/scan.ts` now takes a third sort, `"read_long"`: the long
side first by its read (strongest first), then the rest by score. `board_sort`
accepts it per desk; any unknown value still falls back to `"score"`. Default is
unchanged — `"score"`.
