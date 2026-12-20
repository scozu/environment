// ChatGPT Plus plan limits, the single implementation behind the beancounter
// tool and command.
//
// Credentials come from the ChatGPT desktop app / Codex OAuth file
// `~/.codex/auth.json`. They are read in memory only: tokens and account IDs
// are never logged, and this pool never refreshes or rewrites that file.
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { pacePercent, projectedPercent, type Ctx, type Pool, type PoolReading, type Window } from "./types"

const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"
const SESSION_SECONDS = 18000
const WEEK_SECONDS = 604800
const FETCH_MS = 8000

const WINDOWS = [
  { seconds: SESSION_SECONDS, name: "5h" },
  { seconds: WEEK_SECONDS, name: "week" },
] as const

interface Credentials {
  accessToken: string
  accountId?: string
}

interface ParsedWindow {
  name: string
  seconds: number
  usedPercent: number
  resetMs?: number
}

function unknown(note: string): PoolReading {
  return { pool: "chatgpt", verdict: "unknown", windows: [], source: "none", note }
}

function authPath() {
  return join(process.env.HOME || homedir(), ".codex/auth.json")
}

/** Reads Codex OAuth credentials from disk into memory. Never logs secrets. */
export async function readCodexAuth(path = authPath()): Promise<Credentials | undefined> {
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch {
    return undefined
  }
  try {
    const parsed = JSON.parse(text) as { tokens?: { access_token?: unknown; account_id?: unknown } }
    const accessToken = parsed.tokens?.access_token
    if (typeof accessToken !== "string" || accessToken.length === 0) return undefined
    const accountId = parsed.tokens?.account_id
    return {
      accessToken,
      ...(typeof accountId === "string" && accountId.length > 0 ? { accountId } : {}),
    }
  } catch {
    return undefined
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function resetMs(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined
  // The usage API reports unix seconds; tolerate milliseconds if they appear.
  return value < 1e12 ? value * 1000 : value
}

/** Identify a window by duration, not by primary vs secondary position. */
export function parseWindow(raw: unknown): ParsedWindow | undefined {
  const value = asRecord(raw)
  if (!value) return undefined
  const seconds = value.limit_window_seconds
  const used = value.used_percent
  if (typeof seconds !== "number" || typeof used !== "number" || !Number.isFinite(used)) return undefined
  const known = WINDOWS.find((window) => window.seconds === seconds)
  if (!known) return undefined
  return {
    name: known.name,
    seconds: known.seconds,
    usedPercent: used,
    resetMs: resetMs(value.reset_at),
  }
}

export function parseUsage(body: unknown, now: number): PoolReading | undefined {
  const root = asRecord(body)
  const rate = asRecord(root?.rate_limit)
  if (!rate) return undefined

  const parsed = [parseWindow(rate.primary_window), parseWindow(rate.secondary_window)].filter(
    (window): window is ParsedWindow => window !== undefined,
  )
  if (parsed.length === 0) return undefined

  const allowed = rate.allowed
  const limitReached = rate.limit_reached === true
  const blocked = allowed === false || limitReached

  const windows: Window[] = WINDOWS.flatMap((spec) => {
    const match = parsed.find((window) => window.seconds === spec.seconds)
    if (!match) return []
    const pace = match.resetMs !== undefined ? pacePercent(now, match.resetMs, match.seconds) : undefined
    return [
      {
        name: match.name,
        usedPercent: match.usedPercent,
        pacePercent: pace,
        projectedPercent: projectedPercent(match.usedPercent, pace),
        resetsAt: match.resetMs !== undefined ? new Date(match.resetMs).toISOString() : undefined,
        limited: blocked || match.usedPercent >= 100,
      },
    ]
  })
  if (windows.length === 0) return undefined

  const session = windows.find((window) => window.name === "5h")
  const week = windows.find((window) => window.name === "week")
  const weekProjected = week && (week.pacePercent ?? 0) >= 30 ? week.projectedPercent : undefined
  const hard = [
    blocked ? "limit reached" : undefined,
    week && week.usedPercent >= 90 ? `week at ${week.usedPercent}%` : undefined,
    session && session.usedPercent >= 80 ? `5h at ${session.usedPercent}%` : undefined,
  ].filter((reason): reason is string => reason !== undefined)
  const soft = [
    week && week.pacePercent !== undefined && week.usedPercent > week.pacePercent + 25
      ? `week ${week.usedPercent}% vs pace ${week.pacePercent}%`
      : undefined,
    (weekProjected ?? 0) >= 110 ? `week on track for ${weekProjected}% by reset` : undefined,
  ].filter((reason): reason is string => reason !== undefined)
  const reasons = hard.length > 0 ? hard : soft
  return {
    pool: "chatgpt",
    verdict: hard.length > 0 ? "tight" : soft.length > 0 ? "ahead" : "room",
    ...(reasons.length > 0 ? { reason: reasons.join("; ") } : {}),
    windows,
    source: "live",
    readAt: new Date(now).toISOString(),
  }
}

async function fetchUsage(credentials: Credentials): Promise<{ status: number; body?: unknown }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${credentials.accessToken}`,
    Accept: "application/json",
  }
  if (credentials.accountId) headers["ChatGPT-Account-Id"] = credentials.accountId
  const response = await fetch(USAGE_URL, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(FETCH_MS),
  })
  if (response.status === 401) return { status: 401 }
  if (!response.ok) return { status: response.status }
  try {
    return { status: response.status, body: await response.json() }
  } catch {
    return { status: response.status }
  }
}

export const chatgpt: Pool = {
  id: "chatgpt",
  async read(ctx: Ctx): Promise<PoolReading> {
    void ctx
    const credentials = await readCodexAuth()
    if (!credentials) return unknown("no ChatGPT credentials in ~/.codex/auth.json")

    let result: { status: number; body?: unknown }
    try {
      result = await fetchUsage(credentials)
    } catch {
      return unknown("ChatGPT usage request failed")
    }
    if (result.status === 401) return unknown("ChatGPT usage returned 401")
    if (result.body === undefined) return unknown(`ChatGPT usage returned ${result.status}`)

    const reading = parseUsage(result.body, Date.now())
    return reading ?? unknown("ChatGPT usage response did not parse")
  },
}

export default chatgpt
