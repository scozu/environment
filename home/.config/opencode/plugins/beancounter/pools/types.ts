// Shared shape for usage pools (Claude, OpenCode Go, later GPT).

// The server plugin context. Kept loose on purpose: the SDK types are only
// available once OpenCode loads the plugin, and every call we make is covered
// by the docs for `setup(ctx)`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Ctx = any

export type Verdict = "room" | "tight" | "ok"

export interface Window {
  /** "session", "week", "5h", "month" */
  name: string
  /** Percent of the window already used, as the provider reports it. */
  usedPercent: number
  /** Percent of the window already elapsed; absent when the reset is unknown. */
  pacePercent?: number
  /** ISO timestamp of the next reset, when known. */
  resetsAt?: string
  limited: boolean
}

export interface PoolReading {
  pool: string
  verdict: Verdict
  windows: Window[]
  /** live = read now, cache = reused under an hour, log = ai-usage.log, none = no reading. */
  source: "live" | "cache" | "log" | "none"
  /** When the reading itself was taken (ISO); absent with source none. */
  readAt?: string
  /** Age of a reused reading, in seconds. */
  ageSeconds?: number
  /** Why a reading is missing or could not be refreshed. */
  note?: string
}

export interface Pool {
  id: string
  read(ctx: Ctx): Promise<PoolReading>
}

/** Percent of the window already elapsed, clamped to 0..100 (same as ai-usage). */
export function pacePercent(nowMs: number, resetMs: number, windowSeconds: number): number {
  const pace = Math.floor(((nowMs - (resetMs - windowSeconds * 1000)) * 100) / (windowSeconds * 1000))
  return Math.min(100, Math.max(0, pace))
}
