import { existsSync } from "node:fs"
import { join } from "node:path"

import { pmExec, run, type Pm } from "./run.ts"

const steps: readonly (readonly string[])[] = [
  ["effect-tsgo", "oxlint", "--type-aware"],
  ["oxfmt", "--check"],
  ["effect-tsgo", "tsrs", "--noEmit"],
]

export function check(cwd: string): { code: number; text: string } {
  const pm = detectPm(cwd)
  for (const step of steps) {
    const result = run(pmExec(pm, step), cwd)
    if (result.code !== 0) {
      const detail = result.out.trim()
      return { code: 1, text: detail ? `fail\n${detail}\n` : "fail\n" }
    }
  }
  return { code: 0, text: "pass\n" }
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
