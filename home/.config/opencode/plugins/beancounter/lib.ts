// Small helpers shared by the pools and the report.
import { execFile } from "node:child_process"

/** Runs a command with a hard timeout and returns stdout. Empty output or a non-zero exit throws. */
export function runCommand(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 1 << 26,
        // claude finds its subscription login through USER, as ai-usage notes.
        env: { ...process.env, USER: process.env.USER || "" },
      },
      (error, stdout) => {
        if (error) return reject(error)
        const text = String(stdout).trim()
        if (!text) return reject(new Error(`${command} produced no output`))
        resolve(text)
      },
    )
  })
}

const MONTHS: Record<string, number> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
}

/** Offset of a time zone at an instant, in milliseconds (local wall clock minus UTC). */
function zoneOffsetMs(epochMs: number, timeZone: string): number {
  const epoch = Math.floor(epochMs / 1000) * 1000
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(epoch))
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"))
  return wall - epoch
}

/** Epoch for a wall-clock time in an IANA zone. */
function zonedEpoch(
  year: number,
  monthIndex: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const wall = Date.UTC(year, monthIndex, day, hour, minute)
  let guess = wall
  for (let i = 0; i < 3; i++) guess = wall - zoneOffsetMs(guess, timeZone)
  return guess
}

/** Epoch of a Claude "Nov 27 at 2:30pm (Europe/London)" reset, rolling the year like ai-usage does. */
export function claudeResetEpoch(
  month: string,
  day: string,
  time: string,
  timeZone: string,
  nowMs: number,
): number | undefined {
  const monthIndex = MONTHS[month]
  const clock = /^(\d{1,2})(?::(\d{2}))?([ap]m)$/i.exec(time)
  if (monthIndex === undefined || !clock) return undefined
  let hour = Number(clock[1]) % 12
  if (clock[3].toLowerCase() === "pm") hour += 12
  const minute = clock[2] ? Number(clock[2]) : 0
  const dayOfMonth = Number(day)
  const year = new Date(nowMs).getFullYear()
  try {
    let epoch = zonedEpoch(year, monthIndex, dayOfMonth, hour, minute, timeZone)
    if (epoch < nowMs - 30 * 86400_000) {
      epoch = zonedEpoch(year + 1, monthIndex, dayOfMonth, hour, minute, timeZone)
    }
    return epoch
  } catch {
    return undefined
  }
}
