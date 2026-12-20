import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chatgpt, parseUsage, parseWindow, readCodexAuth } from "./chatgpt"

const NOW = Date.parse("2026-12-20T12:00:00Z")
const SESSION_RESET = Math.floor(NOW / 1000) + 3600
const WEEK_RESET = Math.floor(NOW / 1000) + 3 * 86400

const originalFetch = globalThis.fetch
const originalHome = process.env.HOME

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
})

describe("parseWindow", () => {
  test("identifies windows by duration, not by primary vs secondary position", () => {
    expect(
      parseWindow({ used_percent: 12, limit_window_seconds: 604800, reset_at: WEEK_RESET }),
    ).toEqual({ name: "week", seconds: 604800, usedPercent: 12, resetMs: WEEK_RESET * 1000 })
    expect(
      parseWindow({ used_percent: 40, limit_window_seconds: 18000, reset_at: SESSION_RESET }),
    ).toEqual({ name: "5h", seconds: 18000, usedPercent: 40, resetMs: SESSION_RESET * 1000 })
  })

  test("ignores unknown durations and incomplete windows", () => {
    expect(parseWindow({ used_percent: 10, limit_window_seconds: 3600, reset_at: SESSION_RESET })).toBeUndefined()
    expect(parseWindow({ limit_window_seconds: 18000 })).toBeUndefined()
    expect(parseWindow(null)).toBeUndefined()
  })
})

describe("parseUsage", () => {
  test("reads swapped primary/secondary windows from used_percent and reset_at", () => {
    const reading = parseUsage(
      {
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: { used_percent: 22, limit_window_seconds: 604800, reset_at: WEEK_RESET },
          secondary_window: { used_percent: 15, limit_window_seconds: 18000, reset_at: SESSION_RESET },
        },
      },
      NOW,
    )
    expect(reading?.pool).toBe("chatgpt")
    expect(reading?.verdict).toBe("room")
    expect(reading?.windows.map((window) => window.name)).toEqual(["5h", "week"])
    expect(reading?.windows[0]?.usedPercent).toBe(15)
    expect(reading?.windows[1]?.usedPercent).toBe(22)
    expect(reading?.windows[0]?.resetsAt).toBe(new Date(SESSION_RESET * 1000).toISOString())
  })

  test("marks the pool tight when the limit is reached", () => {
    const reading = parseUsage(
      {
        rate_limit: {
          allowed: false,
          limit_reached: true,
          primary_window: { used_percent: 100, limit_window_seconds: 18000, reset_at: SESSION_RESET },
          secondary_window: { used_percent: 40, limit_window_seconds: 604800, reset_at: WEEK_RESET },
        },
      },
      NOW,
    )
    expect(reading?.verdict).toBe("tight")
    expect(reading?.windows.every((window) => window.limited)).toBe(true)
  })
})

describe("chatgpt pool", () => {
  test("returns unknown when auth.json is missing and does not create it", async () => {
    const home = await mkdtemp(join(tmpdir(), "beancounter-chatgpt-"))
    process.env.HOME = home
    const reading = await chatgpt.read({})
    expect(reading.verdict).toBe("unknown")
    expect(reading.note).toContain("auth.json")
    expect(await readCodexAuth(join(home, ".codex/auth.json"))).toBeUndefined()
  })

  test("returns unknown on 401 and never rewrites auth.json", async () => {
    const home = await mkdtemp(join(tmpdir(), "beancounter-chatgpt-"))
    process.env.HOME = home
    const dir = join(home, ".codex")
    await mkdir(dir)
    const auth = {
      tokens: { access_token: "secret-token-value", account_id: "acct-secret-id" },
    }
    const path = join(dir, "auth.json")
    await writeFile(path, JSON.stringify(auth))
    const before = await readFile(path, "utf8")

    globalThis.fetch = (async () => new Response("nope", { status: 401 })) as unknown as typeof fetch
    const reading = await chatgpt.read({})
    expect(reading.verdict).toBe("unknown")
    expect(reading.note).toBe("ChatGPT usage returned 401")
    expect(JSON.stringify(reading)).not.toContain("secret-token-value")
    expect(JSON.stringify(reading)).not.toContain("acct-secret-id")
    expect(await readFile(path, "utf8")).toBe(before)
  })

  test("sends bearer and account headers and parses a live reading", async () => {
    const home = await mkdtemp(join(tmpdir(), "beancounter-chatgpt-"))
    process.env.HOME = home
    await mkdir(join(home, ".codex"))
    await writeFile(
      join(home, ".codex/auth.json"),
      JSON.stringify({ tokens: { access_token: "secret-token-value", account_id: "acct-secret-id" } }),
    )

    let seen: Headers | undefined
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seen = new Headers(init?.headers)
      return Response.json({
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: { used_percent: 9, limit_window_seconds: 18000, reset_at: SESSION_RESET },
          secondary_window: { used_percent: 18, limit_window_seconds: 604800, reset_at: WEEK_RESET },
        },
      })
    }) as unknown as typeof fetch

    const reading = await chatgpt.read({})
    expect(seen?.get("Authorization")).toBe("Bearer secret-token-value")
    expect(seen?.get("ChatGPT-Account-Id")).toBe("acct-secret-id")
    expect(reading.verdict).toBe("room")
    expect(reading.windows).toHaveLength(2)
    expect(JSON.stringify(reading)).not.toContain("secret-token-value")
    expect(JSON.stringify(reading)).not.toContain("acct-secret-id")
  })
})
