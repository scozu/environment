// Recent usage by agent and model, ported from home/.local/bin/ai-report.
// Reads sessions and their messages through the plugin context (the server
// client), not `opencode api`: ctx.session.list and ctx.session.context.
import type { Ctx } from "./pools/types"

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 }

interface Row {
  steps: number
  input: number
  read: number
  write: number
  output: number
  cost: number
}

const empty = (): Row => ({ steps: 0, input: 0, read: 0, write: 0, output: 0, cost: 0 })

const total = (row: Row) => row.input + row.read + row.write + row.output

function add(row: Row, message: { tokens: Record<string, any>; cost?: number }) {
  const tokens = message.tokens
  row.steps += 1
  row.input += tokens.input ?? 0
  row.read += tokens.cache?.read ?? 0
  row.write += tokens.cache?.write ?? 0
  row.output += (tokens.output ?? 0) + (tokens.reasoning ?? 0)
  row.cost += message.cost ?? 0
}

/** "provider/model#variant", as ai-report prints it. */
function modelName(model: { providerID?: string; id?: string; variant?: string } | undefined) {
  if (!model?.providerID || !model.id) return "unknown"
  return `${model.providerID}/${model.id}${model.variant && model.variant !== "default" ? `#${model.variant}` : ""}`
}

/** Lists recent sessions, newest first. Falls back to the plainest input if order is rejected. */
async function listSessions(ctx: Ctx, since: number) {
  const sessions: any[] = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page++) {
    const input: Record<string, unknown> = { limit: 100, order: "desc" }
    if (cursor) input.cursor = cursor
    let result: any
    try {
      result = await ctx.session.list(input)
    } catch {
      result = page === 0 ? await ctx.session.list({ limit: 100 }) : undefined
    }
    if (!result) break
    const data: any[] = result.data ?? []
    sessions.push(...data)
    if (!data.length || data.length < 100) break
    // Stop once the page is entirely older than the range.
    if (data.every((session) => (session.time?.updated ?? 0) < since)) break
    cursor = result.cursor?.next
    if (!cursor) break
  }
  return sessions.filter((session) => (session.time?.updated ?? session.time?.created ?? 0) >= since)
}

export async function buildReport(ctx: Ctx, rangeInput?: unknown) {
  const requested = typeof rangeInput === "string" ? rangeInput.trim() : "24h"
  const match = /^(\d+)([mhd])$/.exec(requested)
  const range = match ? requested : "24h"
  const since = Date.now() - (match ? Number(match[1]) * UNITS[match[2]] : UNITS.h)

  const sessions = await listSessions(ctx, since)
  const queue = [...sessions]
  const rows = new Map<string, Row & { agent: string; model: string }>()
  const agents = new Map<string, Row>()
  const models = new Map<string, Row>()
  const seen = new Set<string>()
  const sum = empty()

  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let session = queue.shift(); session; session = queue.shift()) {
        let messages: any[]
        try {
          messages = (await ctx.session.context({ sessionID: session.id })) ?? []
        } catch {
          continue
        }
        for (const message of messages) {
          if (!message.tokens || (message.time?.created ?? 0) < since || seen.has(message.id)) continue
          seen.add(message.id)
          const agent = message.agent ?? message.type ?? "unknown"
          const model = modelName(message.model)
          const key = `${agent}\t${model}`
          if (!rows.has(key)) rows.set(key, { agent, model, ...empty() })
          if (!agents.has(agent)) agents.set(agent, empty())
          if (!models.has(model)) models.set(model, empty())
          add(rows.get(key)!, message)
          add(agents.get(agent)!, message)
          add(models.get(model)!, message)
          add(sum, message)
        }
      }
    }),
  )

  const shape = (row: Row) => ({
    steps: row.steps,
    tokens: { input: row.input, read: row.read, write: row.write, output: row.output, total: total(row) },
    cost: Number(row.cost.toFixed(4)),
  })
  const sorted = (values: Map<string, Row>) =>
    [...values.entries()].sort((a, b) => total(b[1]) - total(a[1]))

  return {
    range,
    since: new Date(since).toISOString(),
    sessions: sessions.length,
    total: shape(sum),
    byAgent: sorted(agents).map(([agent, row]) => ({ agent, ...shape(row) })),
    byModel: sorted(models).map(([model, row]) => ({ model, ...shape(row) })),
    byAgentAndModel: [...rows.values()]
      .sort((a, b) => total(b) - total(a))
      .map((row) => ({ agent: row.agent, model: row.model, ...shape(row) })),
  }
}
