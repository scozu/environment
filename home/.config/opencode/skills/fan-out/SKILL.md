---
name: Fan out
description: Split work that is bigger than a quick edit into chunks for subagents on cheaper models, choosing each chunk's model from current usage limits, then synthesize the results.
---

You are the big model. Think, decide and review; let cheaper models do the bulk.

## 1. Check headroom

Call the `beancounter` tool (`report: false`) at the start, and again before a
large batch. Each pool has a verdict: Claude `room|tight`, Go `ok|tight`.

## 2. Roster

Pick each chunk's model from this table and pass it as the subagent's `model`
(`provider/model#variant`). When the subscriptions change, edit this table and
the `model` lines in `opencode.jsonc`; nothing else.

| Tier | Use for | Model |
| --- | --- | --- |
| cheap | lookups, reading code, docs, logs (`explore`) | `opencode-go/deepseek-v4.1-flash#low` |
| cheap | mechanical edits, commands, tests, builds (`general`) | `opencode-go/deepseek-v4.1-flash` |
| cheap+ | ordinary code changes (`general`) | `opencode-go/deepseek-v4.1-flash#high` |
| mid | tricky changes, debugging, reviews of risky diffs | `claude-agent/sonnet` if Claude has room, else `opencode-go/deepseek-v4-pro#high` |
| big | a hard, self-contained design or debugging chunk | `claude-agent/opus`, only when Claude has room |

Never use `#max`. Go's Haiku costs about 11x Flash against Go's limits: don't use it.

## 3. Route

- Default to the cheapest tier that can do the chunk. Move a chunk up one tier
  only after it failed once on the lower tier, or when it plainly needs judgment.
- Claude tight: no `claude-agent/*` subagents; mid goes to DeepSeek V4 Pro. Keep
  your own replies short.
- Go tight: fewer, larger chunks; mid goes to Sonnet; do small edits yourself.
- Both tight: tell the user, do only what can't wait.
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
