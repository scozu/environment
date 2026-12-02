// The `beancounter` terminal command (home/.local/bin/beancounter runs this with
// bun). It runs the plugin's own pools and report code with a small stand-in for
// the plugin context: file-backed storage under ~/.cache/beancounter and
// ctx.session over `opencode api get`.
//
//   beancounter              one line: both pools, then a verdict per pool
//   beancounter --json       the tool's JSON (report false)
//   beancounter report [range]   usage by agent and model; range 90m, 24h (default), 7d
//
// Each plain run logs its line to ~/.local/state/beancounter.log (machine-local,
// never committed), skipping a line identical to one logged in the last 60s.
// pools/claude.ts reads that log as a fallback when `claude` gives no reading.
// Exits 0 whatever a pool says; a source that fails prints as "unknown".
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import type { PoolReading } from "./pools/types"
import { runCommand } from "./lib"
import { buildReport } from "./report"
import { readUsage } from "./usage"

const HELP = `usage: beancounter [--json | report [range] | --help]

  (no args)        one line of Claude plan and OpenCode Go usage, ending in a
                   verdict per pool; logged to ~/.local/state/beancounter.log
  --json           the same JSON the beancounter tool returns, without the report
  report [range]   steps and tokens by agent and model; range is 90m, 24h
                   (default) or 7d

Verdicts: room/ok = no constraint; ahead = on track to overshoot before reset
(still usable, prefer the other pool only for borderline work); tight = at or
near a hard limit now (move work off the pool). The rules are in pools/claude.ts
and pools/go.ts in the beancounter plugin.`

const home = homedir()
const cacheFile = join(process.env.BEANCOUNTER_CACHE || join(home, ".cache/beancounter"), "storage.json")
const logFile = process.env.BEANCOUNTER_LOG || join(home, ".local/state/beancounter.log")

/** Storage stand-in: a JSON object in one file. */
const storage = {
  async read(): Promise<Record<string, unknown>> {
    try {
      return JSON.parse(await readFile(cacheFile, "utf8"))
    } catch {
      return {}
    }
  },
  async get(key: string) {
    return (await this.read())[key]
  },
  async set(key: string, value: unknown) {
    const all = await this.read()
    all[key] = value
    await mkdir(dirname(cacheFile), { recursive: true })
    await writeFile(cacheFile, JSON.stringify(all))
  },
}

async function api(path: string) {
  const body = JSON.parse(await runCommand("opencode", ["api", "get", path], 60_000))
  if (!Array.isArray(body.data)) throw new Error(`${path}: ${JSON.stringify(body).slice(0, 200)}`)
  return body as { data: any[]; cursor?: { next?: string } }
}

/** ctx.session stand-in. `since` ends message paging early, as ai-report did. */
function session(since: number) {
  return {
    async list(input: { limit?: number; order?: string; cursor?: string }) {
      const query = new URLSearchParams()
      if (input.limit) query.set("limit", String(input.limit))
      if (input.order) query.set("order", input.order)
      if (input.cursor) query.set("cursor", input.cursor)
      return api(`/api/session?${query}`)
    },
    async context({ sessionID }: { sessionID: string }) {
      const all: any[] = []
      let query: string | undefined = "limit=200&order=desc"
      while (query) {
        const { data, cursor } = await api(`/api/session/${sessionID}/message?${query}`)
        all.push(...data)
        if (!data.length || data.some((m) => (m.time?.created ?? 0) < since)) break
        query = cursor?.next ? `cursor=${encodeURIComponent(cursor.next)}` : undefined
      }
      return all
    },
  }
}

const RANGE_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 }

function context(range = "24h") {
  const match = /^(\d+)([mhd])$/.exec(range)
  const since = Date.now() - (match ? Number(match[1]) * RANGE_MS[match[2]] : RANGE_MS.h)
  return { storage, session: session(since) }
}

/** "claude session 15% (pace 19%) week 32% (pace 18%) (cached 3m)" and its Go twin. */
function part(reading: PoolReading | undefined) {
  const name = reading?.pool ?? "?"
  if (!reading || reading.windows.length === 0) return `${name} unknown`
  const windows = reading.windows
    .map((w) => `${w.name} ${w.usedPercent}%${w.pacePercent !== undefined ? ` (pace ${w.pacePercent}%)` : ""}`)
    .join(" ")
  const cached = reading.source === "live" ? "" : ` (cached ${Math.floor((reading.ageSeconds ?? 0) / 60)}m)`
  return `${name} ${windows}${cached}`
}

function verdict(reading: PoolReading | undefined) {
  return `${reading?.pool ?? "?"}: ${reading?.verdict ?? "unknown"}${reading?.reason ? ` (${reading.reason})` : ""}`
}

async function loggedRecently(line: string) {
  try {
    const since = new Date(Date.now() - 60_000).toISOString()
    const recent = (await readFile(logFile, "utf8")).trimEnd().split("\n").slice(-50)
    return recent.some((entry) => {
      const space = entry.indexOf(" ")
      return entry.slice(0, space) >= since && entry.slice(space + 1) === line
    })
  } catch {
    return false
  }
}

async function summary() {
  const { pools } = await readUsage(context(), { report: false })
  // The log line carries the verdict-free part of the old format first, so
  // pools/claude.ts reads it back: "<ts> claude session N% (pace N%) week N% (pace N%) | ...".
  const line = `${part(pools.claude)} | ${part(pools.go)} | ${verdict(pools.claude)} | ${verdict(pools.go)}`
  console.log(line)
  try {
    if (!(await loggedRecently(line))) {
      await mkdir(dirname(logFile), { recursive: true })
      await appendFile(logFile, `${new Date().toISOString().replace(/\.\d+Z$/, "Z")} ${line}\n`)
    }
  } catch {}
}

const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`)

function table(head: string[], rows: string[][]) {
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)))
  for (const r of [head, ...rows])
    console.log(r.map((c, i) => (i < 2 ? c.padEnd(width[i]) : c.padStart(width[i]))).join("  ").trimEnd())
}

async function report(range: string) {
  const result = await buildReport(context(range), range)
  console.log(`beancounter: last ${result.range} (since ${result.since.slice(0, 16)}Z), ${result.sessions} sessions`)
  if (!result.total.steps) return console.log("no model use in range")
  const cells = (r: { steps: number; tokens: Record<string, number>; cost: number }) => [
    `${r.steps}`,
    short(r.tokens.input),
    short(r.tokens.read),
    short(r.tokens.write),
    short(r.tokens.output),
    `$${r.cost.toFixed(2)}`,
  ]
  table(
    ["agent", "model", "steps", "input", "cache-read", "cache-write", "output", "cost"],
    [...result.byAgentAndModel.map((r) => [r.agent, r.model, ...cells(r)]), ["total", "", ...cells(result.total)]],
  )
}

async function main(args: string[]) {
  const [first, second] = args
  if (first === "-h" || first === "--help" || first === "help") return console.log(HELP)
  if (args.length === 0) return summary()
  if (first === "--json" && args.length === 1) {
    return console.log(JSON.stringify(await readUsage(context(), { report: false }), null, 2))
  }
  if (first === "report" && args.length <= 2 && /^(\d+[mhd])?$/.test(second ?? "")) return report(second || "24h")
  console.error(HELP)
  process.exitCode = 2
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`beancounter: ${String(error?.message ?? error).split("\n")[0]}`)
  process.exit(1)
})
