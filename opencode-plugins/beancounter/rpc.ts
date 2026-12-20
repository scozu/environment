// The RPC between the server part and the desktop panel. The panel calls it
// through ctx.client.rpc instead of reading ChatGPT or the usage API itself.
import { Rpc } from "@opencode/plugin/rpc"

export const Beancounter = Rpc.define({
  id: "beancounter",
  methods: {
    // Same input as the tool: an optional range for the usage report, and
    // report false to skip it.
    read: {
      input: {
        type: "object",
        properties: {
          range: { type: "string", enum: ["90m", "24h", "7d"] },
          report: { type: "boolean" },
        },
        additionalProperties: false,
      },
      // The readings and the report are described by pools/types.ts and
      // report.ts; they are passed through as they come.
      output: {
        type: "object",
        properties: {
          generatedAt: { type: "string" },
          pools: { type: "object" },
          report: { type: "object" },
        },
        required: ["generatedAt", "pools"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})
