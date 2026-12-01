// beancounter: usage limits and headroom per pool, plus recent usage by agent
// and model. Ports home/.local/bin/ai-usage and ai-report into one server tool.
import { Plugin } from "@opencode/plugin"
import claude from "./pools/claude"
import go from "./pools/go"
import type { Pool, PoolReading } from "./pools/types"
import { buildReport } from "./report"

// Add a pool here (for example gpt) and its windows and verdict appear beside
// the others; the tool output is keyed by pool id.
const pools: Pool[] = [claude, go]

export default Plugin.define({
  id: "beancounter",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "beancounter",
        description:
          "Current usage limits and headroom per pool (Claude, OpenCode Go), and recent usage by agent and model. " +
          "Call this before choosing models: it reports each pool's windows with used percent, pace, reset time and " +
          "whether it is limited, plus a verdict (room/tight for Claude, ok/tight for Go). Set report to false to skip " +
          "the recent-usage section.",
        input: {
          type: "object",
          properties: {
            range: {
              type: "string",
              description: 'Range for the usage report: 90m, 24h (default) or 7d.',
            },
            report: {
              type: "boolean",
              description: "Include recent usage by agent and model (default true).",
            },
          },
          additionalProperties: false,
        },
        execute: async (input: { range?: string; report?: boolean }) => {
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
          return { content: JSON.stringify(result, null, 2) }
        },
      })
    })
  },
})
