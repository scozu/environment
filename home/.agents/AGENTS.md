# Global instructions

- Commit to the current branch (usually main). Don't create branches or pull requests unless asked.
- From ghost, `ssh silence` works non-interactively. Update silence directly.
- In OpenCode, load `fan-out` for work bigger than a quick edit, and delegate the way it describes.

## TypeScript

Load `effect-stack` before writing or reviewing TypeScript, Effect, Alchemy, lint, or tests. The skill holds setup, lint, and when to load `effect`, `ultracite`, or `tear`.

A project's own AGENTS.md, brief, or existing framework wins. Do not rewrite an existing Rust client, a generated SDK, or an existing Astro, React, Vite, or wrangler app into Effect unless asked.

Sable and BoneFolder's hosted TypeScript use Effect + Alchemy. Use `stack init --infra` for new projects. For existing projects use `stack refs --infra` for local sources and follow the project's own checks. BoneFolder's Rust desktop client stays as it is.
