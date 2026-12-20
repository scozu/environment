---
name: Fan out
description: Split work that is bigger than a quick edit into chunks for subagents on cheaper models, choosing each chunk's model from current usage limits, then synthesize the results.
---

You are the big model. Think, decide and review; let cheaper models do the bulk.

## 1. Check headroom

Call the `beancounter` tool (`report: false`) at the start, and again before
each large batch. Each pool has a verdict and a reason:

- `room` (ChatGPT) / `ok` (Go): no constraint.
- `ahead`: on track to overshoot before reset. Still usable; it only tips
  borderline chunks to the other pool.
- `tight`: at or near a hard limit now. Move work off it.
- `unknown`: no reading. Treat ChatGPT as usable unless a later call reports
  `tight`.

## 2. Pick by difficulty first

Pass the model as the subagent's `model` (`provider/model#variant`). When the
subscriptions change, edit this table and the `model` lines in
`opencode.jsonc`; nothing else.

| Chunk | Model | Pool |
| --- | --- | --- |
| lookups: finding and reading code, docs, logs (`explore`) | `opencode-go/deepseek-v4.1-flash#low` | Go |
| mechanical: edits spelled out, commands, tests, builds (`general`) | `opencode-go/deepseek-v4.1-flash` | Go |
| ordinary code changes with a clear brief (`general`) | `opencode-go/deepseek-v4.1-flash#high` | Go |
| harder: tricky changes, debugging, reviews of risky diffs | `openai/gpt-6.2-sol` | ChatGPT |
| hardest: a self-contained design or deep debugging chunk | `openai/gpt-6.3-astra` | ChatGPT |

Go is far cheaper per request, so it carries the bulk. ChatGPT Plus carries the
work that needs judgment. Never use `#max`, and never Go's Haiku (about 11x
Flash against Go's limits). Move a chunk up one row only after it failed once,
or when it plainly needs judgment.

## 3. Let usage adjust the edges

Usage never moves bulk work wholesale; it shifts the borderline and the fallbacks.

- Go `ahead`, ChatGPT has room: keep lookups and mechanical work on Flash. Send
  borderline ordinary changes (shared or core code, unclear scope) up to Sol
  (`openai/gpt-6.2-sol`). Avoid DeepSeek V4 Pro (heavy on Go). Brief carefully
  so Flash chunks succeed first time; retries are what burn Go.
- Go `tight`: Sol (`openai/gpt-6.2-sol`) takes lookups and mechanical work
  until Go recovers; ordinary changes go to Sol.
- ChatGPT `ahead`: harder chunks still go to Sol; keep Astra
  (`openai/gpt-6.3-astra`) for the hardest. Borderline chunks stay on Flash
  `#high`.
- ChatGPT `tight`: no `openai/*` subagents. Harder chunks go to
  `opencode-go/deepseek-v4-pro#high`, the hardest you do yourself. Keep replies
  short.
- Both `tight`: tell the user; do only what can't wait, on Flash.
- In `plan` (read-only), dispatch only `explore`.

## 4. Brief each chunk

Subagents start with no context. Each brief has: one focused job; the files in
and out of scope; decisions already made; the check to run; "don't commit or
push"; "if stuck or near your step limit, stop and report done, left and exact
errors". Ask for real output (files changed, commands, relevant lines).

Run independent chunks in parallel; chunks touching the same files one at a
time. Correct a chunk by continuing its `sessionID`, not by starting over.

## 5. Synthesize

Accept a chunk only with evidence. Review `git status` and the relevant diff
once, run the overall check yourself, commit per the project's rules, and tell
the user what changed, what was verified, and anything skipped or failed. At
the end of a larger piece of work, call `beancounter` with `report: true` and
mention any agent or model that used far more than expected.
