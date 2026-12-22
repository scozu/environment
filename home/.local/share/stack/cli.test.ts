import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, test } from "bun:test"

import { driftLines } from "./drift.ts"
import { guideForSource } from "./guides.ts"
import { prepareScript } from "./init.ts"
import { parsePins } from "./pins.ts"
import { defaultTraits } from "./traits.ts"

const cli = join(import.meta.dir, "cli.ts")
const toolsMd = join(import.meta.dir, "..", "..", "..", "..", "docs", "tools.md")
const gitEnv = {
  GIT_AUTHOR_NAME: "stack",
  GIT_AUTHOR_EMAIL: "stack@example.com",
  GIT_COMMITTER_NAME: "stack",
  GIT_COMMITTER_EMAIL: "stack@example.com",
}

const clockSource = `/**
 * Reads time through a service.
 *
 * @since 2.0.0
 */
import type { Effect } from "./Effect.ts"

/**
 * A clock.
 *
 * **When to use**
 *
 * Use when the code needs the current time.
 *
 * **Example**
 *
 * \`\`\`ts
 * SHOULD_NOT_APPEAR
 * \`\`\`
 */
export interface Clock {
  now(): number
}

export const system: Clock = { now: () => 0 }
`

function run(command: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(command[0] ?? "", command.slice(1), { cwd, encoding: "utf8", env })
}

function git(args: string[], cwd: string) {
  const result = run(["git", ...args], cwd, { ...process.env, ...gitEnv })
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout)
  }
}

function commitAll(cwd: string, message: string) {
  git(["add", "-A"], cwd)
  git(["commit", "-m", message], cwd)
}

function repo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  git(["init", "-b", "main"], dir)
  return dir
}

function stack(args: string[], cwd: string, env: Record<string, string> = {}) {
  return run(["bun", cli, ...args], cwd, { ...process.env, ...gitEnv, ...env })
}

function traitRepo(): { remote: string; rev: string } {
  const remote = repo("traits-")
  const dir = join(remote, ".agents", "traits")
  mkdirSync(dir, { recursive: true })
  for (const name of [...defaultTraits, "name-option-bindings-maybe"]) {
    writeFileSync(join(dir, `${name}.md`), `# ${name}\n`)
  }
  commitAll(remote, "traits")
  const rev = run(["git", "rev-parse", "HEAD"], remote).stdout.trim()
  return { remote, rev }
}

function effectRepo(): { remote: string; rev: string } {
  const remote = repo("effect-")
  const dir = join(remote, "packages", "effect", "src")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "Clock.ts"), clockSource)
  commitAll(remote, "effect")
  return { remote, rev: run(["git", "rev-parse", "HEAD"], remote).stdout.trim() }
}

function alchemyRepo(): { remote: string; rev: string } {
  const remote = repo("alchemy-")
  mkdirSync(join(remote, "src"), { recursive: true })
  writeFileSync(join(remote, "src", "Secret.ts"), "export const secret = true\n")
  commitAll(remote, "alchemy")
  return { remote, rev: run(["git", "rev-parse", "HEAD"], remote).stdout.trim() }
}

function overrides(traits: { remote: string; rev: string }, effect: { remote: string; rev: string }, alchemy?: { remote: string; rev: string }) {
  return {
    XDG_CACHE_HOME: mkdtempSync(join(tmpdir(), "stack-cache-")),
    STACK_SKIP_INSTALL: "1",
    STACK_TRAITS_REMOTE: traits.remote,
    STACK_TRAITS_REV: traits.rev,
    STACK_EFFECT_REMOTE: effect.remote,
    STACK_EFFECT_REV: effect.rev,
    ...(alchemy
      ? { STACK_ALCHEMY_REMOTE: alchemy.remote, STACK_ALCHEMY_REV: alchemy.rev }
      : {}),
  }
}

describe("pins", () => {
  test("reads the effect stack tables", () => {
    const pins = parsePins(readFileSync(toolsMd, "utf8"))
    expect(pins.packages.find((pin) => pin.name === "effect")).toEqual({
      name: "effect",
      npm: "effect",
      version: "4.2.1",
    })
    expect(pins.packages.find((pin) => pin.name === "tear")?.npm).toBe("@anomaly/tear")
    expect(pins.packages.find((pin) => pin.name === "tsrs")?.version).toBe("7.1.0-rc.3")
    expect(pins.repos.find((pin) => pin.name === "effect")?.commit).toBe(
      "bbe54717a270391f7a84cb82866cfa1275e11820",
    )
  })
})

describe("drift", () => {
  test("prints nothing when versions match", () => {
    const lines = driftLines(
      [{ name: "effect", npm: "effect", version: "1.0.0" }],
      () => "1.0.0",
    )
    expect(lines).toEqual([])
  })

  test("prints one line per moved package", () => {
    const lines = driftLines(
      [
        { name: "effect", npm: "effect", version: "1.0.0" },
        { name: "tear", npm: "@anomaly/tear", version: "0.3.1" },
      ],
      (npm) => (npm === "effect" ? "2.0.0" : "0.3.1"),
    )
    expect(lines).toEqual(["effect 1.0.0 -> 2.0.0"])
  })
})

describe("guides", () => {
  test("keeps the when-to-use line and drops examples", () => {
    const guide = guideForSource("packages/effect/src/Clock.ts", clockSource)
    expect(guide).toContain("Reads time through a service.")
    expect(guide).toContain("Use when the code needs the current time.")
    expect(guide).not.toContain("SHOULD_NOT_APPEAR")
    expect(guide).not.toContain("@since")
    expect(guide).toContain("- `Clock`")
    expect(guide).toContain("- `system`")
    expect(guideForSource("packages/effect/src/Clock.ts", clockSource)).toBe(guide)
  })
})

describe("prepare", () => {
  test("skips when lefthook is absent and when the install is production", () => {
    const bin = mkdtempSync(join(tmpdir(), "lefthook-"))
    writeFileSync(join(bin, "lefthook"), "#!/bin/sh\nexit 1\n")
    chmodSync(join(bin, "lefthook"), 0o755)
    const runPrepare = (env: Record<string, string>) =>
      spawnSync("sh", ["-c", prepareScript], {
        encoding: "utf8",
        env: { PATH: `/usr/bin:/bin`, ...env },
      })
    expect(runPrepare({}).status).toBe(0)
    expect(runPrepare({ npm_config_production: "true", PATH: `${bin}:/usr/bin:/bin` }).status).toBe(0)
    expect(runPrepare({ PATH: `${bin}:/usr/bin:/bin` }).status).toBe(1)
  })
})

describe("init", () => {
  test("is idempotent and keeps an existing AGENTS.md", () => {
    const traits = traitRepo()
    const effect = effectRepo()
    const alchemy = alchemyRepo()
    const cwd = repo("app-")
    writeFileSync(join(cwd, "package.json"), '{ "name": "fixture", "private": true }\n')
    writeFileSync(join(cwd, "AGENTS.md"), "custom agents\n")
    commitAll(cwd, "init")

    const env = overrides(traits, effect, alchemy)
    const first = stack(["init", "--infra", "--trait", "name-option-bindings-maybe"], cwd, env)
    expect(first.status, first.stderr).toBe(0)
    expect(first.stdout).toBe("ok\n")
    const cache = join(env.XDG_CACHE_HOME, "stack", "references")
    expect(existsSync(join(cache, "effect", effect.rev, "packages/effect/src/Clock.ts"))).toBe(true)
    expect(existsSync(join(cache, "alchemy", alchemy.rev, "src/Secret.ts"))).toBe(true)
    expect(JSON.parse(readFileSync(join(cwd, ".stack-references.json"), "utf8"))).toEqual({
      effect: effect.rev,
      alchemy: alchemy.rev,
    })
    expect(existsSync(join(cwd, ".reference"))).toBe(false)
    expect(run(["git", "diff", "--cached", "--name-only"], cwd).stdout).toBe("")
    expect(run(["git", "rev-list", "--count", "HEAD"], cwd).stdout.trim()).toBe("1")
    expect(readFileSync(join(cwd, ".agents/traits.rev"), "utf8").trim()).toBe(traits.rev)
    expect(existsSync(join(cwd, ".agents/traits/tag-each-failure-reason.md"))).toBe(true)
    expect(existsSync(join(cwd, ".agents/traits/name-option-bindings-maybe.md"))).toBe(true)
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toBe("custom agents\n")
    expect(readFileSync(join(cwd, "lefthook.yml"), "utf8")).toContain("effect-tsgo tsrs --noEmit")
    expect(readFileSync(join(cwd, "oxlint.config.ts"), "utf8")).toContain("anti-slop")
    expect(readFileSync(join(cwd, "oxlint.config.ts"), "utf8")).toContain("@effect/tsgo/oxlint-presets")
    expect(readFileSync(join(cwd, "package.json"), "utf8")).toContain('"alchemy"')
    expect(JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).scripts.prepare).toBe(prepareScript)
    const commits = run(["git", "rev-list", "--count", "HEAD"], cwd).stdout.trim()

    const second = stack(["init", "--infra"], cwd, env)
    expect(second.status, second.stderr).toBe(0)
    expect(run(["git", "rev-list", "--count", "HEAD"], cwd).stdout.trim()).toBe(commits)

    const guides = stack(["guides"], cwd, env)
    expect(guides.status, guides.stderr).toBe(0)
    const clock = readFileSync(join(cwd, ".guides/Clock.md"), "utf8")
    expect(clock).toContain("Use when the code needs the current time.")
    expect(clock).not.toContain("SHOULD_NOT_APPEAR")
    expect(existsSync(join(cwd, ".guides/alchemy-Secret.md"))).toBe(true)
    const again = stack(["guides"], cwd, env)
    expect(again.status, again.stderr).toBe(0)
    expect(readFileSync(join(cwd, ".guides/Clock.md"), "utf8")).toBe(clock)

    writeFileSync(join(cwd, ".guides/Clock.md"), "hand written\n")
    const kept = stack(["guides"], cwd, env)
    expect(kept.status, kept.stderr).toBe(0)
    expect(readFileSync(join(cwd, ".guides/Clock.md"), "utf8")).toBe("hand written\n")
    expect(kept.stderr).toContain("kept .guides/Clock.md")
  })

  test("without --infra skips Alchemy", () => {
    const cwd = repo("plain-")
    writeFileSync(join(cwd, "package.json"), '{ "name": "plain", "private": true }\n')
    commitAll(cwd, "init")
    const effect = effectRepo()
    const env = overrides(traitRepo(), effect)
    const result = stack(["init"], cwd, env)
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(readFileSync(join(cwd, ".stack-references.json"), "utf8"))).toEqual({ effect: effect.rev })
    expect(existsSync(join(env.XDG_CACHE_HOME, "stack/references/alchemy"))).toBe(false)
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toContain("stack refs")
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toContain("stack check")
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).not.toContain("Alchemy")
  })
})

describe("refs", () => {
  test("restores pinned commits on a fresh clone, reuses them offline and protects local edits", () => {
    const cwd = repo("fresh-")
    const effect = effectRepo()
    const env = overrides(traitRepo(), effect)
    writeFileSync(join(cwd, ".stack-references.json"), JSON.stringify({ effect: effect.rev }))
    commitAll(cwd, "pins only")
    const first = stack(["refs"], cwd, { ...env, STACK_EFFECT_REV: "0".repeat(40) })
    expect(first.status, first.stderr).toBe(0)
    const path = join(env.XDG_CACHE_HOME, "stack/references/effect", effect.rev)
    expect(first.stdout.trim()).toBe(`effect: ${path}`)
    expect(run(["git", "rev-parse", "HEAD"], path).stdout.trim()).toBe(effect.rev)
    const offline = { ...env, STACK_EFFECT_REMOTE: join(cwd, "missing") }
    expect(stack(["refs"], cwd, offline).status).toBe(0)
    writeFileSync(join(path, "local.txt"), "keep\n")
    const dirty = stack(["refs"], cwd, offline)
    expect(dirty.status).toBe(1)
    expect(dirty.stderr).toContain("modified reference")
    expect(readFileSync(join(path, "local.txt"), "utf8")).toBe("keep\n")
    expect(run(["git", "status", "--porcelain"], cwd).stdout).toBe("")
  })

  test("supports existing infra projects without writing a manifest", () => {
    const cwd = repo("custom-")
    const env = overrides(traitRepo(), effectRepo(), alchemyRepo())
    const result = stack(["refs", "--infra"], cwd, env)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("alchemy: ")
    expect(stack(["guides"], cwd, env).stderr).toContain(".stack-references.json")
    expect(run(["git", "status", "--porcelain"], cwd).stdout).toBe("")
    expect(stack(["refs", "--other"], cwd, env).status).toBe(1)
  })

  test("rejects in-project caches and invalid object IDs before fetching", () => {
    const cwd = repo("invalid-")
    const env = overrides(traitRepo(), effectRepo())
    expect(stack(["refs"], cwd, { ...env, XDG_CACHE_HOME: cwd }).stderr).toContain("outside the project")
    writeFileSync(join(cwd, ".stack-references.json"), '{"effect":"../outside"}')
    expect(stack(["refs"], cwd, env).stderr).toContain("full Git SHA")
  })
})
