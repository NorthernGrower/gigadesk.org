# Working notes

A running log for people and AI agents on this project. Read it at the start of a session. Add to it when something is decided, measured or left open. Newest entries go at the top of each section.

Keep entries short: the date, what was decided or found, the evidence, and what is still open. Link to the file or study that holds the detail. Do not paste long output here.

## Current direction

- The screener ranks every coin by setup quality. It does not gate. Higher score means a better setup. No coin is removed by the screener.
- The V3 algorithm and the other desk rules decide whether to enter from that ranked list.
- Nothing goes to the live site until it has been backtested. Study first, then the live change.

## Open questions

- Does the setup score rank forward returns? First study (`vps/score_study.ts`, 1h, 12 bars, no stops or targets) says no: correlation about zero, and every bucket loses net of cost. No control (all-candidate mean) yet, so the market's own drift is not separated out.
- Which extra inputs should the score use (chart patterns, volume profile, funding, higher-timeframe trend, the market's trend)? Owner to supply ideas.
- Should the study measure the score against the desk's real stops and targets rather than a fixed 12-bar hold?

## Decisions

- Study files live in `vps/`, not `base44/`, so nothing deploys from them.
- A rule passes a forward test only if out-of-sample beats the baseline, validation is positive and out-of-sample has 30+ trades (pre-declared in `vps/score_study.ts`).
- The VPS runs studies from `/tmp/st` at a named commit. Verify the commit before reading results.

## Findings

- 2026-era score study (commit 02c91c3, 5 pairs, 13,300 sampled rows, 68 bps round trip):
  - Score buckets all negative net of cost. Score 80+ mean -0.69% (12 bars).
  - Spearman score vs 12-bar return: -0.02 train, -0.02 validation, -0.04 out of sample.
  - Borrowed rules (stretch cap, agreement count) did not beat baseline. Rejected.
  - Detail: `/scratchpad/score_study_results.md`.

## Known limits

- `deno check` on the live `base44/shared` files reports about 220 type errors (implicit any, missing properties on `analyzeCoin` results). They are pre-existing and in live code, not introduced by study files. Study files are not yet checked on their own.
- The `/root/gigadesk.org` clone on the VPS may be on a different commit from `/tmp/st`. Use `/tmp/st` for studies.
- The VPS shell can time out on long commands. Start long runs with `nohup ... &` and read the output in a separate short call.


## Entry engines, as read (2026-era, before the V2 engine is built)

- The bot cycle (`base44/functions/runBot/entry.ts`) opens positions from:
  V3 (always on, `v3On = () => true`), top picks (`pickTopPicks`, with the book's `score_bar` as `minScore`), and the harmonic tool (`harmonic_algo`, off by default).
- `gateReason` in `entryRules.ts` is NOT called by the live cycle. It is used only by VPS studies and self-tests. Earlier notes that said every live coin passes `gateReason` were wrong.
- `engine_v2` (BotConfig, bookRules, deskRules) only sets `deskEngine(...).engineV2` in the cycle. The V2 structural checks themselves live in `gateReason`, which the cycle does not call.
- The V2 checks that lift scan quality (Fibonacci, Elliott, zones) are in `strategy.ts` under `confluence_v2`, which the scan always reads.
- Open decision: whether the V2 engine replaces `engine_v2` or sits beside it. The user asked for V2 as a separate entry engine with no toggle for the scanner's own V2 pieces, and a toggle only for the engine.
