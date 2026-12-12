import { StackError } from "./errors.ts"
import { loadPins, type PackagePin } from "./pins.ts"
import { run } from "./run.ts"

export function driftLines(packages: readonly PackagePin[], latest: (npm: string) => string): string[] {
  const lines: string[] = []
  for (const pin of packages) {
    const current = latest(pin.npm)
    if (current !== pin.version) {
      lines.push(`${pin.name} ${pin.version} -> ${current}`)
    }
  }
  return lines
}

export function drift(): { code: number; text: string } {
  const lines = driftLines(loadPins().packages, npmLatest)
  if (lines.length === 0) {
    return { code: 0, text: "" }
  }
  return { code: 1, text: `${lines.join("\n")}\n` }
}

function npmLatest(npmName: string): string {
  const result = run(["npm", "view", npmName, "version"], process.cwd(), {
    NPM_CONFIG_UPDATE_NOTIFIER: "false",
    npm_config_update_notifier: "false",
  })
  if (result.code !== 0) {
    throw new StackError(result.out.trim() || `npm view ${npmName} failed`)
  }
  const version = result.out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("npm"))
    .at(-1)
  if (!version) {
    throw new StackError(`npm view ${npmName} returned no version`)
  }
  return version
}
