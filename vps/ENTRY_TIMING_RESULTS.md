# Early entry, level entry, or confirmed entry? (4h, 6-bar hold)

2026-12-21, `vps/entry_timing_study.ts`, 47 coins, 68 bps, the level set 0.5 ATR
back inside the range.

The SMC entry-model idea (`SMC_ENTRY_MODELS.md`) claims that once a setup is
identified, the choice of *where* to enter — immediately, at a level, or after a
confirmation candle — is what decides the trade. This prices the same signal three
ways.

- **Aggressive** — market at the signal bar's close.
- **Level** — a limit 0.5 ATR back inside the range, filled only if a bar within
  the next three trades there; otherwise the trade never happens.
- **Confirmed** — market at the close of the first bar within three that closes in
  the signal's direction; if none does, no trade.

| Signal | Entry | Trades | Fill rate | Mean net / trade |
| --- | --- | ---: | ---: | ---: |
| `liq_sweep_reject` | aggressive | 52,397 | 100% | −0.685% |
| | level | 31,734 | 61% | −0.668% |
| | **confirmed** | 46,422 | 89% | **−0.625%** |
| `turtle_soup_20` | aggressive | 56,810 | 100% | −0.724% |
| | **level** | 36,203 | 64% | **−0.692%** |
| | confirmed | 50,632 | 89% | −0.747% |
| `donchian_break_20` | aggressive | 51,302 | 100% | −0.623% |
| | **level** | 34,971 | 68% | **−0.465%** |
| | confirmed | 44,306 | 86% | −0.670% |

## What it says

**The level entry is the best or second-best fill on two of the three signals, and
on the plain breakout it is worth +0.158% a trade over the aggressive entry** — the
largest single improvement any entry change has produced in this folder. It fills
68% of the time, and that is the mechanism rather than a cost: waiting for a better
price and not getting filled beats taking every trade at the close.

**Confirmation is not the free lunch the article implies.** One bar of confirmation
helps only the sweep (+0.060%) and hurts the breakout by 0.047% and
`turtle_soup_20` by 0.023% — you pay a bar of the move for a filter that does not
pay it back.

**Every row is still negative after cost**, so this does not make any of these
signals tradeable on its own. It answers a narrower and more useful question: when
the desk takes one of these entries, which fill should it use. The answer is a
limit at a level, for breakouts especially.

Caveats: 6-bar hold only, one tape, and the "level" fill assumes the limit would
have been filled at its price (no queue, no slippage on the fill). The 1-minute
stacking and sub-hour confirmation the article describes cannot be reproduced
without lower-timeframe history.

Read-only research; nothing is wired into the app.
