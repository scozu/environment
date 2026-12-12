# Global instructions

- Commit to the current branch (usually main). Don't create branches or pull requests unless I ask.
- From ghost, `ssh silence` works non-interactively: update and manage silence directly, don't ask the owner to.
- As the main agent (not a subagent), load the `fan-out` skill for any work bigger than a quick edit or a short answer, and delegate the way it describes.

## TypeScript

Load the `effect-stack` skill before writing or reviewing TypeScript, Effect, Alchemy, lint, or tests. A project's own AGENTS.md, brief, or existing framework wins. Do not rewrite Rust, a generated SDK, or an existing Astro, React, Vite, or wrangler app into Effect unless asked.

If the skill is not loaded yet:

- New application TypeScript is Effect v4. Read the `effect` reference (its AGENTS.md and the module) before guessing an API. The package installed in the project wins if they disagree. Do not edit reference checkouts.
- Load the `effect` skill for Effect code, `ultracite` for lint, `tear` for property or stateful tests.
- Lint is Ultracite on Oxlint, with anti-slop and Effect's `effecttsgo` rules, on pre-commit. Do not weaken a rule to make a check pass. No `as any`, no `@ts-ignore`.
- Typecheck with tsrs (`effect-tsgo tsrs --noEmit`), not TypeScript 5 `tsc`.
- An Effect UI app's live state is `http://127.0.0.1:4774/mcp` while `vite dev` is running. Do not dispatch unless that project enabled it.
- Cloudflare infrastructure in an Effect project is Alchemy. Do not migrate an existing wrangler deploy unless asked.
