// beancounter: usage limits and headroom per pool, plus recent usage by agent
// and model. Ports home/.local/bin/ai-usage and ai-report into one server tool,
// and serves the desktop panel through the same read over RPC.
import { Plugin } from "@opencode/plugin"
import claude from "./pools/claude"
import go from "./pools/go"
import type { Ctx, Pool, PoolReading } from "./pools/types"
import { buildReport } from "./report"
import { Beancounter } from "./rpc"

// Add a pool here (for example gpt) and its windows and verdict appear beside
// the others; the tool output is keyed by pool id.
const pools: Pool[] = [claude, go]

/** One reading of every pool, plus the recent-usage report unless asked not to. */
async function readUsage(ctx: Ctx, input: { range?: string; report?: boolean }) {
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

export default Plugin.define({
  id: "beancounter",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "beancounter",
        description:
          "Current usage limits and headroom per pool (Claude, OpenCode Go), and recent usage by agent and model. " +
          "Call this before choosing models: it reports each pool's windows with used percent, pace, reset time and " +
          "whether it is limited, plus a verdict per pool: room or ok (no constraint), ahead (on track to overshoot before reset: still usable, prefer the other pool only for borderline work), tight (at or near a hard limit now: move work off it), with a reason. Set report to false to skip " +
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
          const result = await readUsage(ctx, input ?? {})
          return { content: JSON.stringify(result, null, 2) }
        },
      })
    })

    // The desktop panel reads through this RPC, so it gets the same cache the
    // tool does: claude -p is never run more often than the tool runs it.
    await ctx.rpc.register(Beancounter, {
      // RPC validates strict JSON: drop undefined fields (a window without a
      // pace) the way the tool's JSON.stringify does.
      read: async (input: { range?: string; report?: boolean }) =>
        JSON.parse(JSON.stringify(await readUsage(ctx, input ?? {}))),
    })
  },
})
