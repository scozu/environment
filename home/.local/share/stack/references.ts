import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"

import { StackError } from "./errors.ts"
import { loadPins, repoPin, type RepoPin } from "./pins.ts"
import { runOk } from "./run.ts"

const manifest = ".stack-references.json"

// Only object IDs come from a consumer project. Remotes come from the trusted
// tool inventory (or the caller's environment), never from a cloned project.
function pinsFor(cwd: string, infra: boolean, initializing: boolean): RepoPin[] {
  const inventory = loadPins()
  const path = join(cwd, manifest)
  const saved = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined
  if (saved !== undefined && (!saved || typeof saved.effect !== "string")) {
    throw new StackError(`invalid ${manifest}: expected an Effect commit`)
  }
  const names = infra || saved?.alchemy !== undefined ? ["effect", "alchemy"] : ["effect"]
  return names.map((name) => {
    const pin = repoPin(inventory, name)
    const key = `STACK_${name.toUpperCase()}`
    const commit = !initializing && saved?.[name] !== undefined
      ? saved[name]
      : process.env[`${key}_REV`] ?? pin.commit
    if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit)) {
      throw new StackError(`invalid ${name} commit: expected a full Git SHA`)
    }
    return { name, commit, repository: process.env[`${key}_REMOTE`] ?? pin.repository }
  })
}

function checkout(root: string, pin: RepoPin): string {
  const path = join(root, pin.name, pin.commit)
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = mkdtempSync(join(dirname(path), ".fetch-"))
    try {
      runOk(["git", "init", "--quiet"], tmp)
      runOk(["git", "fetch", "--depth=1", "--no-tags", "--", pin.repository, pin.commit], tmp)
      runOk(["git", "checkout", "--detach", "FETCH_HEAD"], tmp)
      if (runOk(["git", "rev-parse", "HEAD"], tmp).trim() !== pin.commit) {
        throw new StackError(`unexpected ${pin.name} revision`)
      }
      if (!existsSync(path)) {
        renameSync(tmp, path)
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  if (
    !existsSync(join(path, ".git")) ||
    runOk(["git", "rev-parse", "HEAD"], path).trim() !== pin.commit ||
    runOk(["git", "status", "--porcelain"], path).trim()
  ) {
    throw new StackError(`unexpected or modified reference at ${path}; move it aside and run stack refs`)
  }
  return path
}

// Resolve aliases such as /var -> /private/var even before the cache exists.
function checkLocation(cwd: string, path: string): void {
  let ancestor = path
  while (!existsSync(ancestor)) {
    ancestor = dirname(ancestor)
  }
  const rel = relative(realpathSync(cwd), realpathSync(ancestor))
  if (rel !== ".." && !rel.startsWith(`..${sep}`)) {
    throw new StackError("set XDG_CACHE_HOME outside the project")
  }
}

export function references(cwd: string, { infra = false, initializing = false } = {}) {
  const pins = pinsFor(cwd, infra, initializing)
  const root = resolve(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "stack", "references")
  for (const pin of pins) {
    checkLocation(cwd, join(root, pin.name, pin.commit))
  }
  const sources = pins.map((pin) => ({ name: pin.name, root: checkout(root, pin) }))
  if (initializing) {
    const revisions = Object.fromEntries(pins.map((pin) => [pin.name, pin.commit]))
    writeFileSync(join(cwd, manifest), `${JSON.stringify(revisions, null, 2)}\n`)
  }
  return sources
}
