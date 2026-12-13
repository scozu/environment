import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { StackError } from "./errors.ts"
import { loadPins, packagePin, repoPin, type RepoPin } from "./pins.ts"
import { pmExec, pmInstall, runOk, type Pm } from "./run.ts"
import { defaultTraits, traitFile } from "./traits.ts"

const managed = "stack-managed"
const buildDeps = ["@effect/tsgo", "lefthook", "oxfmt", "oxlint", "oxlint-tsgolint", "tsrs"]

// pnpm install --prod still runs prepare, and lefthook is a devDependency.
// Skip the hook then, and when the binary is not on PATH.
export const prepareScript =
  "sh -c 'if [ \"$npm_config_production\" = true ]; then exit 0; fi; if ! command -v lefthook >/dev/null 2>&1; then exit 0; fi; lefthook install'"

export function init(cwd: string, infra: boolean, extraTraits: readonly string[]): void {
  if (!existsSync(join(cwd, ".git"))) {
    throw new StackError("not a git repository")
  }
  const pins = loadPins()
  const traits = [...new Set([...defaultTraits, ...extraTraits])]
  for (const name of traits) {
    traitFile(name)
  }

  const effect = resolveRepo("effect", "STACK_EFFECT_REMOTE", "STACK_EFFECT_REV", pins)
  addSubtree(cwd, ".reference/effect", effect)
  if (infra) {
    const alchemy = resolveRepo("alchemy", "STACK_ALCHEMY_REMOTE", "STACK_ALCHEMY_REV", pins)
    addSubtree(cwd, ".reference/alchemy", alchemy)
  }

  const traitsPin = resolveRepo("effect-traits", "STACK_TRAITS_REMOTE", "STACK_TRAITS_REV", pins)
  copyTraits(cwd, traitsPin, traits)

  const pm = detectPm(cwd)
  writePackageJson(cwd, pm, infra, pins)
  writeIfManaged(cwd, "oxlint.config.ts", oxlintConfig)
  writeIfManaged(cwd, "oxfmt.config.ts", oxfmtConfig)
  writeIfManaged(cwd, "lefthook.yml", lefthookConfig(pm))
  copyFileSync(join(dirname(fileURLToPath(import.meta.url)), "tsconfig.base.json"), join(cwd, "tsconfig.base.json"))
  writeTsconfig(cwd)
  writeAgents(cwd, infra)
  ensureGitignore(cwd)

  if (process.env.STACK_SKIP_INSTALL === "1") {
    return
  }
  runOk(pmInstall(pm), cwd, { CI: "1", npm_config_fund: "false", npm_config_audit: "false" })
  runOk(pmExec(pm, ["oxfmt"]), cwd)
}

function resolveRepo(name: string, remoteEnv: string, revEnv: string, pins: ReturnType<typeof loadPins>): RepoPin {
  const pin = repoPin(pins, name)
  return {
    name,
    repository: process.env[remoteEnv] ?? pin.repository,
    commit: process.env[revEnv] ?? pin.commit,
  }
}

function addSubtree(cwd: string, prefix: string, pin: RepoPin): void {
  const dest = join(cwd, prefix)
  if (existsSync(dest) && readdirSync(dest).length > 0) {
    return
  }
  const dirty = runOk(["git", "status", "--porcelain"], cwd).trim()
  if (dirty) {
    throw new StackError(`commit or stash changes before adding ${prefix}`)
  }
  runOk(["git", "subtree", "add", "--prefix", prefix, pin.repository, pin.commit, "--squash"], cwd)
}

function copyTraits(cwd: string, pin: RepoPin, names: readonly string[]): void {
  const tmp = mkdtempSync(join(tmpdir(), "stack-traits-"))
  try {
    runOk(["git", "init"], tmp)
    runOk(["git", "remote", "add", "origin", pin.repository], tmp)
    runOk(["git", "fetch", "--depth", "1", "origin", pin.commit], tmp)
    runOk(["git", "checkout", "--detach", "FETCH_HEAD"], tmp)
    const source = join(tmp, ".agents", "traits")
    const dest = join(cwd, ".agents", "traits")
    mkdirSync(dest, { recursive: true })
    for (const name of names) {
      const file = traitFile(name)
      const from = join(source, file)
      if (!existsSync(from)) {
        throw new StackError(`trait ${name} is not in ${pin.repository} at ${pin.commit}`)
      }
      copyFileSync(from, join(dest, file))
    }
    writeFileSync(join(cwd, ".agents", "traits.rev"), `${pin.commit}\n`)
  } finally {
    rmSync(tmp, { force: true, recursive: true })
  }
}

function detectPm(cwd: string): Pm {
  if (existsSync(join(cwd, "pnpm-lock.yaml"))) {
    return "pnpm"
  }
  if (existsSync(join(cwd, "bun.lock")) || existsSync(join(cwd, "bun.lockb"))) {
    return "bun"
  }
  if (existsSync(join(cwd, "yarn.lock"))) {
    return "yarn"
  }
  if (existsSync(join(cwd, "package-lock.json"))) {
    return "npm"
  }
  return "pnpm"
}

function writePackageJson(cwd: string, pm: Pm, infra: boolean, pins: ReturnType<typeof loadPins>): void {
  const path = join(cwd, "package.json")
  const pkg: Record<string, unknown> = existsSync(path)
    ? asRecord(JSON.parse(readFileSync(path, "utf8")), "package.json")
    : { name: safeName(basename(cwd)), private: true }
  if (pkg.type === undefined) {
    pkg.type = "module"
  }
  const scripts = asRecord(pkg.scripts ?? {}, "scripts")
  if (scripts.check === undefined) {
    scripts.check = "effect-tsgo oxlint --type-aware && oxfmt --check && effect-tsgo tsrs --noEmit"
  }
  if (scripts.prepare === undefined || scripts.prepare === "lefthook install") {
    scripts.prepare = prepareScript
  }
  pkg.scripts = scripts

  const dependencies = asRecord(pkg.dependencies ?? {}, "dependencies")
  dependencies.effect = packagePin(pins, "effect").version
  if (infra) {
    dependencies.alchemy = packagePin(pins, "alchemy").version
  }
  pkg.dependencies = dependencies

  const devDependencies = asRecord(pkg.devDependencies ?? {}, "devDependencies")
  for (const name of ["@effect/tsgo", "tsrs", "ultracite", "oxlint", "oxlint-tsgolint", "oxfmt", "lefthook"] as const) {
    devDependencies[name] = packagePin(pins, name).version
  }
  pkg.devDependencies = devDependencies

  if (pm === "pnpm") {
    const pnpm = asRecord(pkg.pnpm ?? {}, "pnpm")
    const existing = Array.isArray(pnpm.onlyBuiltDependencies)
      ? pnpm.onlyBuiltDependencies.filter((item): item is string => typeof item === "string")
      : []
    pnpm.onlyBuiltDependencies = [...new Set([...existing, ...buildDeps])].sort()
    pkg.pnpm = pnpm
  }

  writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`)
}

function writeTsconfig(cwd: string): void {
  const path = join(cwd, "tsconfig.json")
  if (existsSync(path)) {
    return
  }
  const include = ["src", "app", "packages"].filter((dir) => existsSync(join(cwd, dir)))
  const body = {
    extends: "./tsconfig.base.json",
    include: include.length > 0 ? include : ["src"],
  }
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`)
}

function writeAgents(cwd: string, infra: boolean): void {
  const path = join(cwd, "AGENTS.md")
  if (existsSync(path) && !readFileSync(path, "utf8").includes(managed)) {
    return
  }
  const infraLine = infra
    ? "Infrastructure is Alchemy. Read `.reference/alchemy` and `.guides/` before adding a resource.\n\n"
    : ""
  const body = `<!-- ${managed} -->

# This project

Load \`effect-stack\` before changing TypeScript. It names when to load \`effect\`, \`ultracite\`, or \`tear\`.

Read \`.guides/\` before guessing an API. \`.reference/\` is their source. Do not edit it. Traits in use are \`.agents/traits/\` (commit in \`.agents/traits.rev\`).

${infraLine}Check with \`stack check\`.
`
  writeFileSync(path, body)
}

function ensureGitignore(cwd: string): void {
  const path = join(cwd, ".gitignore")
  const line = "node_modules/"
  if (!existsSync(path)) {
    writeFileSync(path, `${line}\n`)
    return
  }
  const text = readFileSync(path, "utf8")
  if (!text.split("\n").some((entry) => entry.trim() === "node_modules" || entry.trim() === "node_modules/")) {
    writeFileSync(path, text.endsWith("\n") ? `${text}${line}\n` : `${text}\n${line}\n`)
  }
}

function writeIfManaged(cwd: string, name: string, contents: string): void {
  const path = join(cwd, name)
  if (existsSync(path) && !readFileSync(path, "utf8").includes(managed)) {
    return
  }
  writeFileSync(path, contents)
}

function lefthookConfig(pm: Pm): string {
  const exec = (args: string) => pmExec(pm, args.split(" ")).join(" ")
  return `# ${managed}
pre-commit:
  commands:
    lint:
      run: ${exec("effect-tsgo oxlint --type-aware")}
    format:
      run: ${exec("oxfmt --check")}
    typecheck:
      run: ${exec("effect-tsgo tsrs --noEmit")}
`
}

const oxlintConfig = `// ${managed}. Ultracite core and anti-slop, plus Effect rules at error.
// effect-tsgo launches Oxlint so the effecttsgo plugin loads. Stock oxlint does not.
import { strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";

export default defineConfig({
  env: core.env,
  extends: [core, antiSlop, strict],
  ignorePatterns: [...core.ignorePatterns, "**/.reference"],
  options: { typeAware: true },
});
`

const oxfmtConfig = `// ${managed}
import base from "ultracite/oxfmt";

const ignorePatterns = [...(base.ignorePatterns ?? []), "**/.reference"];

export default { ...base, ignorePatterns };
`

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new StackError(`${label} is not an object`)
  }
  return value as Record<string, unknown>
}

function safeName(name: string): string {
  const cleaned = name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "")
  return cleaned || "app"
}
