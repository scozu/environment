// The desktop panel: one section per pool with a bar per window, the verdict,
// and recent usage. Data comes from the server part through the Beancounter RPC,
// which reuses the tool's five-minute cache, so refreshing here never runs
// `claude -p` more often than the tool does.
import { For, Show, createSignal, onCleanup } from "solid-js"
import { Command, MenuItem, Panel, Plugin, usePlugin, type PanelTab } from "@opencode/plugin/gui"
import { Beancounter } from "./rpc"
import type { PoolReading, Window } from "./pools/types"

const definition = Plugin.define({
  i18n: {
    en: {
      "panel.title": "Beancounter",
      "panel.refresh": "Refresh",
      "panel.loading": "Reading…",
      "panel.empty": "Nothing to show yet.",
      "panel.read": "read {{age}} ago",
      "panel.limited": "limited",
      "panel.resets": "resets in {{age}}",
      "panel.resetting": "resetting now",
      "panel.noreset": "reset unknown",
      "panel.source.live": "live",
      "panel.source.cache": "cached",
      "panel.source.log": "logged",
      "panel.source.none": "no reading",
      "usage.title": "Recent usage",
      "table.agent": "Agent",
      "table.model": "Model",
      "table.steps": "Steps",
      "table.tokens": "Tokens",
    },
  },
})

interface ReportRow {
  agent: string
  model: string
  steps: number
  tokens: { total: number }
}

interface Data {
  pools: Record<string, PoolReading>
  report?: { range: string; byAgentAndModel: ReportRow[] }
}

type Range = "24h" | "7d"

/** Short relative age, as the panel writes it: 42s, 12 min, 3h, 2d. */
function relative(ms: number): string {
  const seconds = Math.max(0, Math.round(Math.abs(ms) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.round(hours / 24)}d`
}

function compact(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`
  return String(tokens)
}

const muted = "var(--color-v2-text-text-muted, #71717a)"
const faint = "var(--color-v2-text-text-faint, #a1a1aa)"
const ink = "var(--color-v2-text-text-base, #18181b)"
const line = "var(--color-v2-border-border-muted, #d4d4d8)"
const accent = "var(--color-v2-text-text-accent, #2563eb)"
const good = "var(--color-v2-state-fg-success, #15803d)"
const warn = "var(--color-v2-state-fg-warning, #b45309)"

function Bar(props: { window: Window }) {
  const used = () => Math.min(100, Math.max(0, props.window.usedPercent))
  const pace = () => props.window.pacePercent
  return (
    <div
      style={{
        position: "relative",
        height: "6px",
        "border-radius": "3px",
        background: line,
        overflow: "hidden",
      }}
    >
      <div style={{ width: `${used()}%`, height: "100%", background: accent }} />
      <Show when={pace() !== undefined}>
        <div
          title={`pace ${pace()}%`}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${Math.min(100, pace()!)}%`,
            width: "2px",
            background: ink,
          }}
        />
      </Show>
    </div>
  )
}

function Pool(props: { reading: PoolReading; now: number }) {
  const ctx = usePlugin<typeof definition>()
  const color = () => (props.reading.verdict === "tight" ? warn : good)
  const verdict = () => props.reading.verdict
  const reset = (window: Window) => {
    if (!window.resetsAt) return ctx.t("panel.noreset")
    const left = Date.parse(window.resetsAt) - props.now
    return left <= 0 ? ctx.t("panel.resetting") : ctx.t("panel.resets", { age: relative(left) })
  }

  return (
    <section style={{ "border-bottom": `1px solid ${line}`, padding: "10px 0" }}>
      <header style={{ display: "flex", "align-items": "center", gap: "8px" }}>
        <strong style={{ "font-size": "13px", color: ink }}>{props.reading.pool}</strong>
        <span
          style={{
            "font-size": "10px",
            "text-transform": "uppercase",
            "letter-spacing": "0.04em",
            color: color(),
            border: `1px solid ${color()}`,
            "border-radius": "999px",
            padding: "0 6px",
          }}
        >
          {verdict()}
        </span>
        <span style={{ "margin-left": "auto", "font-size": "11px", color: faint }}>
          {props.reading.source === "none" ? ctx.t("panel.source.none") : ctx.t(`panel.source.${props.reading.source}`)}
        </span>
      </header>
      <Show when={props.reading.note}>
        {(note) => (
          <p style={{ margin: "4px 0 0", "font-size": "11px", color: muted }}>{note()}</p>
        )}
      </Show>
      <For each={props.reading.windows}>
        {(window) => (
          <div style={{ "margin-top": "8px" }}>
            <div
              style={{
                display: "flex",
                "align-items": "baseline",
                gap: "6px",
                "font-size": "11px",
                color: muted,
                "margin-bottom": "3px",
              }}
            >
              <span style={{ color: ink }}>{window.name}</span>
              <span>{window.usedPercent}% used</span>
              <Show when={window.pacePercent !== undefined}>
                <span style={{ color: faint }}>pace {window.pacePercent}%</span>
              </Show>
              <Show when={window.limited}>
                <span style={{ color: warn }}>{ctx.t("panel.limited")}</span>
              </Show>
              <span style={{ "margin-left": "auto", color: faint }}>{reset(window)}</span>
            </div>
            <Bar window={window} />
          </div>
        )}
      </For>
    </section>
  )
}

function Usage() {
  const ctx = usePlugin<typeof definition>()
  const [range, setRange] = createSignal<Range>("24h")
  const [data, setData] = createSignal<Data>()
  const [error, setError] = createSignal<string>()
  const [loading, setLoading] = createSignal(false)
  const [readAt, setReadAt] = createSignal(0)
  const [now, setNow] = createSignal(Date.now())

  let generation = 0
  const load = async (next: Range) => {
    const current = ++generation
    setLoading(true)
    try {
      const result = (await ctx.client.rpc(Beancounter).read({ range: next })) as unknown as Data
      if (current !== generation) return
      setData(result)
      setError(undefined)
      setReadAt(Date.now())
      setNow(Date.now())
    } catch (cause) {
      if (current === generation) setError((cause as Error).message)
    } finally {
      if (current === generation) setLoading(false)
    }
  }
  void load("24h")

  // Five minutes matches the server's Claude cache, so polling never adds a
  // `claude -p` run the tool would not have made. The clock only ages the note.
  const refresh = setInterval(() => void load(range()), 5 * 60_000)
  const clock = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => {
    clearInterval(refresh)
    clearInterval(clock)
  })

  const chooseRange = (next: Range) => {
    setRange(next)
    void load(next)
  }
  const pools = () => Object.values(data()?.pools ?? {})
  const rows = () => data()?.report?.byAgentAndModel.slice(0, 20) ?? []

  return (
    <div style={{ padding: "10px 12px", "font-size": "12px", color: ink }}>
      <div style={{ display: "flex", "align-items": "center", gap: "8px", "margin-bottom": "4px" }}>
        <strong style={{ "font-size": "13px" }}>{ctx.t("panel.title")}</strong>
        <Show when={readAt() > 0}>
          <span style={{ "font-size": "11px", color: faint }}>
            {ctx.t("panel.read", { age: relative(now() - readAt()) })}
          </span>
        </Show>
        <span style={{ "margin-left": "auto" }} />
        <ctx.ui.Button
          size="small"
          variant="ghost"
          busy={loading()}
          disabled={loading()}
          onClick={() => void load(range())}
        >
          {loading() ? ctx.t("panel.loading") : ctx.t("panel.refresh")}
        </ctx.ui.Button>
      </div>

      <Show when={error()}>
        {(message) => <p style={{ color: warn, "font-size": "11px" }}>{message()}</p>}
      </Show>
      <Show when={data() && pools().length > 0} fallback={
        <Show when={!loading()}>
          <p style={{ color: muted }}>{ctx.t("panel.empty")}</p>
        </Show>
      }>
        <For each={pools()}>{(reading) => <Pool reading={reading} now={now()} />}</For>
      </Show>

      <div style={{ display: "flex", "align-items": "center", gap: "8px", "margin": "12px 0 6px" }}>
        <strong style={{ "font-size": "13px" }}>{ctx.t("usage.title")}</strong>
        <span style={{ "margin-left": "auto" }} />
        <ctx.ui.Select<Range>
          label={ctx.t("usage.title")}
          value={range()}
          onChange={chooseRange}
          options={[
            { value: "24h", label: "24h" },
            { value: "7d", label: "7d" },
          ]}
        />
      </div>
      <Show when={rows().length > 0} fallback={<p style={{ color: muted }}>{ctx.t("panel.empty")}</p>}>
        <table style={{ width: "100%", "border-collapse": "collapse", "font-size": "11px" }}>
          <thead>
            <tr style={{ color: faint, "text-align": "left" }}>
              <th style={{ "font-weight": "500", padding: "3px 0" }}>{ctx.t("table.agent")}</th>
              <th style={{ "font-weight": "500" }}>{ctx.t("table.model")}</th>
              <th style={{ "font-weight": "500", "text-align": "right" }}>{ctx.t("table.steps")}</th>
              <th style={{ "font-weight": "500", "text-align": "right" }}>{ctx.t("table.tokens")}</th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(row) => (
                <tr style={{ "border-top": `1px solid ${line}` }}>
                  <td style={{ padding: "3px 0" }}>{row.agent}</td>
                  <td style={{ color: muted }}>{row.model}</td>
                  <td style={{ "text-align": "right" }}>{row.steps}</td>
                  <td style={{ "text-align": "right" }}>{compact(row.tokens.total)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
    </div>
  )
}

export default Plugin.define({
  ...definition,
  setup(ctx) {
    const tab: PanelTab = {
      id: "usage",
      get title() {
        return ctx.t("panel.title")
      },
      closable: "compact",
      fallback: true,
    }

    ctx.add(Panel, {
      id: "usage",
      region: "side",
      mobile: {
        get title() {
          return ctx.t("panel.title")
        },
        order: 60,
        kind: "menu",
        icon: "status",
      },
      list: (input) => (input.open.includes("usage") ? [tab] : []),
      render: () => <Usage />,
    })

    const open = () => {
      const session = ctx.sessions.current()
      if (session) ctx.layout.toggle(`${ctx.id}:usage`, session)
    }

    ctx.add(Command, () => ({
      id: "open",
      title: ctx.t("panel.title"),
      keywords: "usage limits beancounter claude go",
      run: open,
    }))

    ctx.add(MenuItem, () => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel",
        id: "usage",
        title: ctx.t("panel.title"),
        icon: "status",
        opened: !!session && ctx.layout.state(`${ctx.id}:usage`, session) !== "closed",
        run: open,
      }
    })
  },
})
