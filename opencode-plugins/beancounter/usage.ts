// One reading of every pool, plus the recent-usage report. Shared by the
// plugin (index.ts) and the `beancounter` terminal command (cli.ts), so there is
// one implementation of the usage rules.
import claude from "./pools/claude"
import go from "./pools/go"
import type { Ctx, Pool, PoolReading } from "./pools/types"
import { buildReport } from "./report"

// Add a pool here (for example gpt) and its windows and verdict appear beside
// the others; the tool output is keyed by pool id.
export const pools: Pool[] = [claude, go]

export async function readUsage(ctx: Ctx, input: { range?: string; report?: boolean }) {
  const readings = await Promise.all(pools.map((pool) => pool.read(ctx)))
  const result: {
    generatedAt: string
    pools: Record<string, PoolReading>
    report?: Awaited<ReturnType<typeof buildReport>>
  } = {
    generatedAt: new Date().toISOString(),
    pools: Object.fromEntries(readings.map((reading) => [reading.pool, reading])),
  }
  if (input?.report !== false) result.report = await buildReport(ctx, input?.range)
  return result
}
