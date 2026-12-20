// beancounter: usage limits and headroom per pool, plus recent usage by agent
// and model, as a server tool, and serves the desktop panel through the same
// read over RPC. The `beancounter` terminal command (cli.ts) shares the code.
import { Plugin } from "@opencode/plugin"
import { Beancounter } from "./rpc"
import { readUsage } from "./usage"

export default Plugin.define({
  id: "beancounter",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "beancounter",
        description:
          "Current usage limits and headroom per pool (ChatGPT Plus, OpenCode Go), and recent usage by agent and model. " +
          "Call this before choosing models: it reports each pool's windows with used percent, pace, reset time and " +
          "whether it is limited, plus a verdict per pool: room or ok (no constraint), ahead (on track to overshoot before reset: still usable, prefer the other pool only for borderline work), tight (at or near a hard limit now: move work off it), unknown (no reading), with a reason. Set report to false to skip " +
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
        execute: async (input: unknown) => {
          const parsed = (input ?? {}) as { range?: string; report?: boolean }
          const result = await readUsage(ctx, parsed)
          return { content: JSON.stringify(result, null, 2) }
        },
      })
    })

    // The desktop panel reads through this RPC, so it gets the same live
    // reading the tool does.
    await ctx.rpc.register(Beancounter, {
      // RPC validates strict JSON: drop undefined fields (a window without a
      // pace) the way the tool's JSON.stringify does.
      read: async (input: unknown) => {
        const parsed = (input ?? {}) as { range?: string; report?: boolean }
        return JSON.parse(JSON.stringify(await readUsage(ctx, parsed)))
      },
    })
  },
})
