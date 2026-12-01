// OpenCode Go limits, ported from home/.local/bin/ai-usage.
//
// The limits live behind the server's own HTTP API and no plugin call exposes
// them, so this shells out to `opencode api get`, exactly like ai-usage. No
// reading is "ok", so an unknown Go reading never blocks model choice.
import { runCommand } from "../lib"
import { pacePercent, projectedPercent, type Ctx, type Pool, type PoolReading, type Window } from "./types"

const WINDOWS = [
  { key: "rolling", name: "5h", seconds: 18000, paceKnown: false },
  { key: "weekly", name: "week", seconds: 604800, paceKnown: true },
  { key: "monthly", name: "month", seconds: 2592000, paceKnown: true },
] as const

interface Limits {
  percent: number
  limited: boolean
  resetsAt?: number
}

function readWindow(raw: unknown): Limits | undefined {
  const value = raw as { percent?: unknown; limited?: unknown; resetsAt?: unknown } | undefined
  if (!value || typeof value.percent !== "number" || typeof value.limited !== "boolean") return undefined
  return {
    percent: value.percent,
    limited: value.limited,
    resetsAt: typeof value.resetsAt === "number" ? value.resetsAt : undefined,
  }
}

export const go: Pool = {
  id: "go",
  async read(ctx: Ctx): Promise<PoolReading> {
    void ctx
    const now = Date.now()
    let body: { data?: { go?: Record<string, unknown> } }
    try {
      body = JSON.parse(await runCommand("opencode", ["api", "get", "/api/experimental/usage/limits"], 6000))
    } catch (error) {
      return {
        pool: "go",
        verdict: "ok",
        windows: [],
        source: "none",
        note: `no Go reading: ${(error as Error).message.split("\n")[0]}`,
      }
    }

    const limits = Object.fromEntries(
      WINDOWS.map((window) => [window.key, readWindow(body.data?.go?.[window.key])]),
    ) as Record<(typeof WINDOWS)[number]["key"], Limits | undefined>

    // ai-usage only answers when all three windows parse.
    if (!limits.rolling || !limits.weekly || !limits.monthly) {
      return { pool: "go", verdict: "ok", windows: [], source: "none", note: "Go limits incomplete" }
    }

    const windows: Window[] = WINDOWS.map((window) => {
      const value = limits[window.key]!
      const pace =
        window.paceKnown && value.resetsAt !== undefined
          ? pacePercent(now, value.resetsAt, window.seconds)
          : undefined
      return {
        name: window.name,
        usedPercent: value.percent,
        pacePercent: pace,
        projectedPercent: projectedPercent(value.percent, pace),
        resetsAt: value.resetsAt !== undefined ? new Date(value.resetsAt).toISOString() : undefined,
        limited: value.limited,
      }
    })

    // tight: a hard limit now (any window limited, or 5h at 80%+).
    // ahead: on track to overshoot (week more than 15 points over pace, or the
    // month on track for 110%+ by reset). Go stays the cheap default when ahead.
    const over = (used: number, pace: number | undefined) => pace !== undefined && used > pace + 15
    const week = windows.find((w) => w.name === "week")!
    const month = windows.find((w) => w.name === "month")!
    const hard = [
      limits.rolling.limited || limits.weekly.limited || limits.monthly.limited ? "a window is limited" : undefined,
      limits.rolling.percent >= 80 ? `5h at ${limits.rolling.percent}%` : undefined,
    ].filter((reason): reason is string => reason !== undefined)
    const soft = [
      over(week.usedPercent, week.pacePercent) ? `week ${week.usedPercent}% vs pace ${week.pacePercent}%` : undefined,
      (month.projectedPercent ?? 0) >= 110 ? `month on track for ${month.projectedPercent}% by reset` : undefined,
    ].filter((reason): reason is string => reason !== undefined)
    const verdict = hard.length > 0 ? "tight" : soft.length > 0 ? "ahead" : "ok"
    const reasons = hard.length > 0 ? hard : soft

    return {
      pool: "go",
      verdict,
      ...(reasons.length > 0 ? { reason: reasons.join("; ") } : {}),
      windows,
      source: "live",
      readAt: new Date(now).toISOString(),
    }
  },
}

export default go
