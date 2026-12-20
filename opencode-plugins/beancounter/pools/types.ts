// Shared shape for usage pools (ChatGPT Plus, OpenCode Go).

// The server plugin context. Kept loose on purpose: the SDK types are only
// available once OpenCode loads the plugin, and every call we make is covered
// by the docs for `setup(ctx)`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Ctx = any

// ok/room: no constraint. ahead: on track to overshoot before reset; still
// usable, prefer the other pool for borderline work. tight: at or near a hard
// limit now; move work off it. unknown: no reading.
export type Verdict = "room" | "ok" | "ahead" | "tight" | "unknown"

export interface Window {
  /** "session", "week", "5h", "month" */
  name: string
  /** Percent of the window already used, as the provider reports it. */
  usedPercent: number
  /** Percent of the window already elapsed; absent when the reset is unknown. */
  pacePercent?: number
  /** Where used ends up at reset at the current rate (used x 100 / pace); absent early in a window. */
  projectedPercent?: number
  /** ISO timestamp of the next reset, when known. */
  resetsAt?: string
  limited: boolean
}

export interface PoolReading {
  pool: string
  verdict: Verdict
  windows: Window[]
  /** live = read now, cache = reused under an hour, log = beancounter.log, none = no reading. */
  source: "live" | "cache" | "log" | "none"
  /** When the reading itself was taken (ISO); absent with source none. */
  readAt?: string
  /** Age of a reused reading, in seconds. */
  ageSeconds?: number
  /** Why the verdict is ahead or tight, in a few words. */
  reason?: string
  /** Why a reading is missing or could not be refreshed. */
  note?: string
}

export interface Pool {
  id: string
  read(ctx: Ctx): Promise<PoolReading>
}

/** Percent of the window already elapsed, clamped to 0..100. */
export function pacePercent(nowMs: number, resetMs: number, windowSeconds: number): number {
  const pace = Math.floor(((nowMs - (resetMs - windowSeconds * 1000)) * 100) / (windowSeconds * 1000))
  return Math.min(100, Math.max(0, pace))
}

/** Used at reset at the current rate, once enough of the window has passed to say. */
export function projectedPercent(used: number, pace: number | undefined): number | undefined {
  if (pace === undefined || pace < 10) return undefined
  return Math.round((used * 100) / pace)
}
