// Claude Pro plan limits, the single implementation behind the beancounter tool and command.
//
// Readings come from `claude -p "/usage"` (slow, so they are cached for five
// minutes in plugin storage), then from that cache under an hour old, then from
// a line the beancounter command logged under an hour ago. No reading at all is "tight".
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { claudeResetEpoch, runCommand } from "../lib"
import { pacePercent, projectedPercent, type Ctx, type Pool, type PoolReading, type Window } from "./types"

const SESSION_SECONDS = 18000
const WEEK_SECONDS = 604800
const CACHE_KEY = "claude/reading"
const CACHE_MS = 5 * 60_000
const FALLBACK_MS = 3600_000

interface Fields {
  used: number
  pace: number
  resetsAt?: number
}

interface Reading {
  at: number
  session: Fields
  week: Fields
}

/** Logs the `beancounter` command writes, newest reading wins. ai-usage.log is the old name, read during the transition. */
const logPaths = () => [
  process.env.BEANCOUNTER_LOG || join(homedir(), ".local/state/beancounter.log"),
  join(homedir(), ".local/state/ai-usage.log"),
]

/** Parses "Current session: 12% used, resets Nov 27 at 2:30pm (Europe/London)". */
function parseWindow(text: string, label: RegExp, windowSeconds: number, now: number): Fields | undefined {
  const line = text.split("\n").find((l) => label.test(l))
  if (!line) return undefined
  const used = /(\d{1,3})% used/.exec(line)
  if (!used) return undefined
  // Right after a reset, and until the window is used again, claude omits the reset: pace is 0.
  if (!line.includes("resets")) return { used: Number(used[1]), pace: 0 }
  const reset = /resets ([A-Za-z]{3}) (\d{1,2}) at (\d{1,2}(?::\d{2})?[ap]m) \(([^)]+)\)/.exec(line)
  if (!reset) return undefined
  const epoch = claudeResetEpoch(reset[1], reset[2], reset[3], reset[4], now)
  if (epoch === undefined) return undefined
  return { used: Number(used[1]), pace: pacePercent(now, epoch, windowSeconds), resetsAt: epoch }
}

async function readLive(now: number) {
  const text = await runCommand("claude", ["-p", "/usage"], 12_000)
  const session = parseWindow(text, /Current session:/, SESSION_SECONDS, now)
  const week = parseWindow(text, /Current week \(all models\):/, WEEK_SECONDS, now)
  // A partial reading is no reading: both windows are required.
  if (!session || !week) throw new Error("claude /usage output did not parse")
  return { session, week }
}

/** Newest fresh (not itself cached) Claude line the command logged under an hour ago. */
async function readLog(now: number): Promise<Reading | undefined> {
  let best: Reading | undefined
  for (const path of logPaths()) {
    let text: string
    try {
      text = await readFile(path, "utf8")
    } catch {
      continue
    }
    for (const line of text.split("\n").reverse()) {
      // The trailing " |" excludes lines that were themselves cached.
      const match = /^(\S+) claude session (\d+)% \(pace (\d+)%\) week (\d+)% \(pace (\d+)%\) \|/.exec(line)
      if (!match) continue
      const at = Date.parse(match[1])
      if (!Number.isFinite(at) || at > now || now - at >= FALLBACK_MS) break
      if (!best || at > best.at)
        best = {
          at,
          session: { used: Number(match[2]), pace: Number(match[3]) },
          week: { used: Number(match[4]), pace: Number(match[5]) },
        }
      break
    }
  }
  return best
}

function isReading(value: unknown): value is Reading {
  const reading = value as Reading | undefined
  return Boolean(
    reading &&
      typeof reading.at === "number" &&
      typeof reading.session?.used === "number" &&
      typeof reading.session?.pace === "number" &&
      typeof reading.week?.used === "number" &&
      typeof reading.week?.pace === "number",
  )
}

function toReading(reading: Reading, source: PoolReading["source"], now: number): PoolReading {
  const window = (name: string, fields: Fields): Window => ({
    name,
    usedPercent: fields.used,
    pacePercent: fields.pace,
    projectedPercent: projectedPercent(fields.used, fields.pace),
    resetsAt: fields.resetsAt ? new Date(fields.resetsAt).toISOString() : undefined,
    limited: fields.used >= 100,
  })
  // tight: week at 90%+ or session at 80%+.
  // ahead: week more than 25 points over pace, or on track for 110%+ once 30%
  // of the week has passed (earlier projections swing too much).
  const { week, session } = reading
  const weekProjected = week.pace >= 30 ? projectedPercent(week.used, week.pace) : undefined
  const hard = [
    week.used >= 90 ? `week at ${week.used}%` : undefined,
    session.used >= 80 ? `session at ${session.used}%` : undefined,
  ].filter((reason): reason is string => reason !== undefined)
  const soft = [
    week.used > week.pace + 25 ? `week ${week.used}% vs pace ${week.pace}%` : undefined,
    (weekProjected ?? 0) >= 110 ? `week on track for ${weekProjected}% by reset` : undefined,
  ].filter((reason): reason is string => reason !== undefined)
  const reasons = hard.length > 0 ? hard : soft
  return {
    pool: "claude",
    verdict: hard.length > 0 ? "tight" : soft.length > 0 ? "ahead" : "room",
    ...(reasons.length > 0 ? { reason: reasons.join("; ") } : {}),
    windows: [window("session", reading.session), window("week", reading.week)],
    source,
    readAt: new Date(reading.at).toISOString(),
    ageSeconds: Math.round((now - reading.at) / 1000),
  }
}

export const claude: Pool = {
  id: "claude",
  async read(ctx: Ctx): Promise<PoolReading> {
    const now = Date.now()
    const stored = await ctx.storage.get(CACHE_KEY)
    const cached = isReading(stored) ? stored : undefined
    if (cached && now - cached.at >= 0 && now - cached.at < CACHE_MS) return toReading(cached, "cache", now)

    let live: { session: Fields; week: Fields } | undefined
    for (let attempt = 0; attempt < 2 && !live; attempt++) {
      // One retry, two seconds apart.
      if (attempt) await new Promise((done) => setTimeout(done, 2000))
      try {
        live = await readLive(now)
      } catch {
        live = undefined
      }
    }
    if (live) {
      const reading: Reading = { at: now, session: live.session, week: live.week }
      await ctx.storage.set(CACHE_KEY, reading).catch(() => {})
      return toReading(reading, "live", now)
    }

    if (cached && now - cached.at >= 0 && now - cached.at < FALLBACK_MS) return toReading(cached, "cache", now)
    const logged = await readLog(now)
    if (logged) return toReading(logged, "log", now)
    return {
      pool: "claude",
      verdict: "tight",
      reason: "no reading",
      windows: [],
      source: "none",
      note: "no Claude reading now, and none logged in the last hour",
    }
  },
}

export default claude
