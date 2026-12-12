import { spawnSync } from "node:child_process"

import { StackError } from "./errors.ts"

export interface RunResult {
  code: number
  out: string
}

export function run(
  command: readonly string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): RunResult {
  const [bin, ...args] = command
  if (!bin) {
    return { code: 1, out: "empty command" }
  }
  const result = spawnSync(bin, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 32 * 1024 * 1024,
  })
  const out = `${result.stdout ?? ""}${result.stderr ?? ""}`
  if (result.error) {
    return { code: 1, out: `${result.error.message}\n${out}` }
  }
  return { code: result.status ?? 1, out }
}

export function runOk(
  command: readonly string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): string {
  const result = run(command, cwd, env)
  if (result.code !== 0) {
    const detail = result.out.trim().split("\n").slice(-40).join("\n")
    throw new StackError(`${command.join(" ")} failed\n${detail}`)
  }
  return result.out
}

export type Pm = "pnpm" | "npm" | "bun" | "yarn"

export function pmExec(pm: Pm, args: readonly string[]): string[] {
  switch (pm) {
    case "pnpm":
      return ["pnpm", "exec", ...args]
    case "npm":
      return ["npx", "--no-install", ...args]
    case "bun":
      return ["bunx", ...args]
    case "yarn":
      return ["yarn", "exec", ...args]
    default: {
      const unreachable: never = pm
      throw new StackError(`unknown package manager ${String(unreachable)}`)
    }
  }
}

export function pmInstall(pm: Pm): string[] {
  switch (pm) {
    case "pnpm":
      return ["pnpm", "install"]
    case "npm":
      return ["npm", "install"]
    case "bun":
      return ["bun", "install"]
    case "yarn":
      return ["yarn", "install"]
    default: {
      const unreachable: never = pm
      throw new StackError(`unknown package manager ${String(unreachable)}`)
    }
  }
}
