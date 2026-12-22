---
name: effect-stack
description: Effect v4 stack for this machine. Load before writing or reviewing TypeScript, Effect, Alchemy, Traits, Ultracite, oxlint, tsrs, tear, or an Effect UI app. Also says when not to rewrite an existing project.
---

# Effect stack

This is how TypeScript is written here. It is the stack from the "cheap model" notes: Effect everywhere it belongs, Traits, Alchemy, tear, Ultracite on oxlint with Effect lint on pre-commit, local Effect and Alchemy checkouts, Kit Langton's `effect` skill, tsrs for typechecks, and Effect UI DevTools when a live app is up.

A project's own `AGENTS.md`, brief, or existing framework wins over this skill. Do not rewrite an existing Rust client, a generated SDK, Photoshop scripts, or an existing Astro, React, Vite, or wrangler app into Effect unless asked.

Sable and BoneFolder's hosted TypeScript use Effect + Alchemy. Start new infrastructure projects with `stack init --infra`. For existing projects, follow their own setup and checks. BoneFolder's Rust desktop client stays as it is.

## Before guessing an API

Read the reference, then the package installed in the project. The installed package wins if they disagree. Do not edit a reference checkout. OpenCode resets it.

| Alias | Read it for |
| --- | --- |
| `effect` | Effect v4 source and its `AGENTS.md` |
| `alchemy` | Infrastructure as Effects, its `AGENTS.md`, the provider you are touching |
| `effect-traits` | `.agents/traits/*.md` to copy into an Effect project |
| `traits` | `SETUP.md` before configuring Traits |
| `effect-tsgo` | Supported `tsrs`, TypeScript, and oxlint versions, and the `effecttsgo` rules |

Read `.guides/` first if present. Run `stack refs` to print the external source paths for the commits in `.stack-references.json`. Without a manifest it uses the environment pins (`stack refs --infra` for BoneFolder). The checkouts under `~/.local/share/opencode/repos/` are the fallback. Leave all reference checkouts alone.

If a reference path is missing, restore it with `stack refs` (or `stack refs --infra`). Do not invent the API. Fetch the specific file from GitHub, or say the reference is not ready.

## Which skill to load

- Implementing Effect (services, layers, schemas, config, errors, HTTP, tests): load `effect`. It is Kit Langton's v4 skill. Read only the reference files it names for the task.
- Lint or format, or putting Ultracite on a project: load `ultracite`. Oxlint, not Biome or ESLint, unless the project already chose one and you were not asked to switch.
- A property test, a stateful or concurrent test, a race, or a replay token: load `tear`. Pass 1 only, then stop and report, unless asked to go deeper. Rust and Swift projects use tear too. Do not mock anything except an external service.

## How to write Effect

Follow the `effect` skill. On top of that, in an Effect project:

- Copy only the traits you are actually applying. `stack init` starts from the core Effect set, not the Effect UI traits, and records the commit in `.agents/traits.rev`. Add another with `stack init --trait <name>`. Keep the filenames. Do not symlink the reference, and do not edit it.
- Prefer a trait or an oxlint rule over a new paragraph in `AGENTS.md`. A failure that keeps happening becomes a trait or a lint, not more instructions.
- Tagged errors, `Match` or `Predicate.isTagged`, not hand-rolled `_tag` checks. `Schema.TaggedError`, not a hand-built error class, when it fits.
- No `as any`, no `@ts-ignore`, no unchecked cast to silence the checker. A type assertion needs a `SAFETY:` comment if anti-slop is on.
- Time through `Clock`, randomness through `Random` or `SecureRandom`, config through `Config`. Not `Date.now`, `Math.random`, or `process.env` in application code.

Traits the product (the MCP that checks code against those files) needs a provider. Ask which provider and model to use before installing it. Offer OpenRouter as the default. Never ask for a key in chat, never write a secret into the repo, never create a trait just to test the install. Read the `traits` reference `SETUP.md` and follow it. The MCP is per project, not global.

## Lint, typecheck, commit

On a TypeScript project that has joined this stack:

- Ultracite on Oxlint, with the `anti-slop` plugin. Effect projects also run `@effect/tsgo` rules (`effecttsgo/*`) at error, via `effect-tsgo oxlint` or `effect-tsgo --tsrs-lint oxlint`. Read the `effect-tsgo` README and pin oxlint, oxlint-tsgolint, and tsrs to versions that release supports. If the pins do not match, do not fork the tools and do not weaken the rules. Say so.
- Prefer `effect-tsgo tsrs` and `effect-tsgo oxlint` over `effect-tsgo patch` when the package manager uses a shared store (pnpm). `patch` rewrites `node_modules`.
- Typecheck with tsrs (`effect-tsgo tsrs --noEmit`), not TypeScript 5 `tsc`.
- Pre-commit is lefthook: `effect-tsgo oxlint --type-aware` (Ultracite's oxlint preset, anti-slop, and `effecttsgo/*` at error), `oxfmt --check`, then `effect-tsgo tsrs --noEmit`. `ultracite check` starts stock oxlint, which does not load the Effect plugin. Do not turn a rule from error to warn to get a commit through. A wrong rule is a per-line suppression with a reason, or a one-line override that says why it is wrong for this platform.
- Do not mass-format a repo unless asked. The hook checks the tree. It does not rewrite files.

## Tests

- One example or a straight validation: the project's own test runner. No tear.
- A rule that must hold for every input: a tear property test, inside the project's runner.
- Sequences, overlapping calls, or a protocol: a tear model test. Prove it fails on a planted bug, replay the token, revert, report, stop.
- Effect unit tests use `@effect/vitest` (`it.effect`, `TestClock`). Do not `Effect.sleep` to wait for something a `Deferred` or the test clock can do.

## Effect UI and Alchemy

- Effect UI is `effect/ui`. When `vite dev` is running with `DevToolsVite.plugin`, the agent reads the live app at `http://127.0.0.1:4774/mcp` (loopback only). The global `effect-ui` server is disabled so a closed port does not stall every session. In that project, declare the server without `disabled` and `oauth: false`. `dispatch` stays off unless asked.
- Cloudflare, and other infrastructure, in an Effect project is Alchemy, not a hand-written wrangler config. Read the `alchemy` reference before writing a resource. Do not migrate an existing wrangler deploy unless asked.

## Putting a project on this stack

Only when asked, or when adding new application TypeScript to a project that has no stack of its own. Read the lockfile and `AGENTS.md` first. Use that package manager. Do not add a second lockfile.

`stack init` writes the Ultracite oxlint config (core, anti-slop, `@effect/tsgo` strict rules at error), copies the shared tsconfig base, installs lefthook, writes a short `AGENTS.md`, and copies the core Effect traits into `.agents/traits/`. Track `.stack-references.json` (commit IDs only). The shallow Effect checkout lives in `${XDG_CACHE_HOME:-$HOME/.cache}/stack/references/effect/<commit>`. `--infra` adds Alchemy to the cache. Existing tracked subtrees stay untouched.

`stack refs` on a fresh clone restores missing cache entries from the manifest and prints their paths; without a manifest it uses the environment pins (`stack refs --infra` for an existing infra project like BoneFolder). `stack guides` is optional and reads cached references through the manifest to write `.guides/<module>.md`; read a guide before the source. `stack check` prints `pass` or `fail`. `stack drift` compares the pins in `docs/tools.md` with npm.

Do not run `ultracite fix` on the whole tree unless asked.

Vendored skill pins (refresh with `scripts/sync-agent-skills.sh`, then review the diff): `effect` at kitlangton/skills `71195e36024ebd2e66c5beac946e81eafd5abc43`, `tear` at anomalyco/tear `695788dcfbdb1fefc7060e66b47790cad859880f`, `ultracite` at haydenbleasel/ultracite `8507103e6ca9dbbb2d23d81aa8a6bea328eb8c87`.
