// The desktop panel, styled after the OpenCode Console: a hero line for the
// tightest limit, a card of limits per pool, and cards for the most used models
// and agents. Data comes from the server part through the Beancounter RPC, which
// reuses the tool's five-minute cache, so refreshing here never runs `claude -p`
// more often than the tool does.
import { For, Show, createSignal, onCleanup, type JSX } from "solid-js"
import { Command, MenuItem, Panel, Plugin, usePlugin, type PanelTab } from "@opencode/plugin/gui"
import { Beancounter } from "./rpc"
import type { PoolReading, Window } from "./pools/types"

// A clock with a counterclockwise arrow, as the Console marks reset times. The
// app's icon catalog has no such icon.
const history = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 8a5.5 5.5 0 1 0 1.65-3.93L2.5 5.7"/><path d="M2.5 2.7v3h3"/><path d="M8 5.25V8l2 1.25"/></svg>`

const definition = Plugin.define({
  icons: { history },
  i18n: {
    en: {
      "panel.title": "Beancounter",
      "panel.refresh": "Refresh",
      "panel.loading": "Reading…",
      "panel.empty": "Nothing to show yet.",
      "panel.error": "Couldn't read usage: {{message}}",
      "hero.title": "{{pool}} {{window}} {{used}}% used",
      "hero.renews": "Renews {{date}}",
      "hero.renewsIn": "Renews in {{age}}",
      "hero.read": "read {{age}} ago",
      "hero.readNow": "read just now",
      "hero.limited": "{{pool}} {{window}} limit reached",
      "hero.ahead": "Ahead of pace: {{used}}% used, {{pace}}% of the {{period}} gone",
      "hero.aheadOther": "{{pool}} {{window}} ahead of pace: {{used}}% used, {{pace}}% of the {{period}} gone",
      "pool.claude": "Claude",
      "pool.go": "OpenCode Go",
      "pool.short.claude": "Claude",
      "pool.short.go": "Go",
      "pool.none": "No limits to show.",
      "pool.logged": "from the usage log",
      "verdict.room": "Room to spare",
      "verdict.ok": "OK",
      "verdict.tight": "Tight",
      "window.session": "Session",
      "window.week": "Weekly",
      "window.5h": "5-hour window",
      "window.month": "Monthly",
      "window.short.session": "session",
      "window.short.week": "weekly",
      "window.short.5h": "5-hour",
      "window.short.month": "monthly",
      "period.session": "session",
      "period.week": "week",
      "period.5h": "window",
      "period.month": "month",
      "limit.used": "{{used}}% used",
      "limit.pace": "pace {{pace}}%",
      "limit.limited": "limited",
      "limit.tooltip": "{{window}}: {{reset}}",
      "limit.resets": "Resets in {{age}}",
      "limit.resetting": "Resetting now",
      "limit.unused": "Starts on first use",
      "limit.unknown": "Reset time unknown",
      "models.title": "Models",
      "agents.title": "Agents",
      "usage.24h": "Most used in the last 24 hours",
      "usage.7d": "Most used in the last 7 days",
      "usage.range": "Usage range",
      "usage.empty": "No usage in this range.",
    },
  },
})

interface Tokens {
  tokens: { total: number }
}

interface Data {
  pools: Record<string, PoolReading>
  report?: {
    range: string
    total: Tokens
    byModel: (Tokens & { model: string })[]
    byAgent: (Tokens & { agent: string })[]
  }
}

type Range = "24h" | "7d"

const MINUTE = 60_000
const DAY = 86_400_000

/** A duration as the Console writes it: 5d 5h, 3h 12m, 8m. */
function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes % 60}m`
  return `${minutes}m`
}

/** Short age of a reading: 2 min, 3h, 2d. */
function age(ms: number): string {
  const minutes = Math.round(ms / MINUTE)
  if (minutes < 60) return `${minutes} min`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`
  return `${Math.round(minutes / 1440)}d`
}

/** More than ten points further through the limit than through its period. */
const ahead = (window: Window) => window.pacePercent !== undefined && window.usedPercent - window.pacePercent > 10

/** 2 = limited, 1 = warning, 0 = fine. Drives the bar colour and the hero. */
const severity = (window: Window) => (window.limited ? 2 : ahead(window) || window.usedPercent >= 80 ? 1 : 0)

const STATE = ["success", "warning", "danger"] as const

const color = {
  bg: "var(--v2-background-bg-base)",
  card: "var(--v2-background-bg-layer-01)",
  raised: "var(--v2-background-bg-layer-02)",
  selected: "var(--v2-background-bg-layer-03)",
  track: "var(--v2-background-bg-layer-04)",
  text: "var(--v2-text-text-base)",
  muted: "var(--v2-text-text-muted)",
  border: "var(--v2-border-border-base)",
  divider: "var(--v2-border-border-muted)",
  strong: "var(--v2-border-border-strong)",
  success: "var(--v2-state-fg-success)",
  warning: "var(--v2-state-fg-warning)",
  danger: "var(--v2-state-fg-danger)",
}

const text = {
  hero: { margin: 0, "font-size": "21px", "line-height": "24px", "font-weight": 530 },
  title: { margin: 0, "font-size": "15px", "line-height": "20px", "font-weight": 530 },
  // No margin here: Solid writes spread styles after literal ones, so a margin
  // shorthand in this object would wipe the margin set beside it.
  muted: { color: color.muted },
  strong: { "font-weight": 530 },
} satisfies Record<string, JSX.CSSProperties>

// Keeps "75% used" together: a narrow limit row wraps between its parts.
const detail: JSX.CSSProperties = { color: color.muted, "white-space": "nowrap" }

const ellipsis: JSX.CSSProperties = { overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }

function Dot() {
  return <span style={{ margin: "0 6px", color: color.muted }}>·</span>
}

function Card(props: { title: string; subtitle: JSX.Element; action?: JSX.Element; children: JSX.Element }) {
  return (
    <section
      style={{
        background: color.card,
        border: `0.5px solid ${color.border}`,
        "border-radius": "6px",
        padding: "16px",
      }}
    >
      <header style={{ display: "flex", "align-items": "flex-start", gap: "12px" }}>
        <div style={{ flex: 1, "min-width": 0 }}>
          <h2 style={text.title}>{props.title}</h2>
          <p style={{ ...text.muted, margin: "4px 0 0" }}>{props.subtitle}</p>
        </div>
        {props.action}
      </header>
      {props.children}
    </section>
  )
}

/** The Console's two-segment bar: used, then what is left. */
function Bar(props: { window: Window }) {
  const used = () => Math.min(100, Math.max(0, props.window.usedPercent))
  const segment = (grow: number): JSX.CSSProperties => ({ flex: `${grow} 1 0%`, "border-radius": "2px" })
  return (
    <div aria-hidden="true" style={{ display: "flex", width: "100%", height: "8px", gap: "3px" }}>
      <Show when={used() > 0}>
        <div
          style={{
            ...segment(used()),
            "min-width": "2px",
            "background-color": color[STATE[severity(props.window)]],
            "background-image": "linear-gradient(180deg, var(--v2-alpha-light-20) 0%, var(--v2-alpha-light-0) 100%)",
            "box-shadow": `inset 0 0 0 0.5px ${color.strong}`,
          }}
        />
      </Show>
      <Show when={used() < 100}>
        <div
          style={{
            ...segment(100 - used()),
            background: color.track,
            "box-shadow": `inset 0 0 0 0.5px ${color.divider}`,
          }}
        />
      </Show>
    </div>
  )
}

function Limit(props: { window: Window; now: number; first: boolean }) {
  const ctx = usePlugin<typeof definition>()
  const name = () => ctx.t(`window.${props.window.name}` as "window.week")
  const reset = () => {
    const at = props.window.resetsAt
    if (!at) return ctx.t(props.window.usedPercent === 0 ? "limit.unused" : "limit.unknown")
    const left = Date.parse(at) - props.now
    return left <= 0 ? ctx.t("limit.resetting") : ctx.t("limit.resets", { age: duration(left) })
  }
  const label = () => ctx.t("limit.tooltip", { window: name(), reset: reset() })

  return (
    <div
      style={{
        "padding-top": props.first ? 0 : "16px",
        "border-top": props.first ? "none" : `0.5px solid ${color.divider}`,
      }}
    >
      <div style={{ display: "flex", "align-items": "center", "margin-bottom": "12px" }}>
        <div style={{ flex: 1, "min-width": 0 }}>
          <strong style={text.strong}>{name()}</strong>
          <Dot />
          <span style={detail}>{ctx.t("limit.used", { used: props.window.usedPercent })}</span>
          <Show when={props.window.pacePercent !== undefined}>
            <Dot />
            <span style={detail}>{ctx.t("limit.pace", { pace: props.window.pacePercent! })}</span>
          </Show>
          <Show when={props.window.limited}>
            <Dot />
            <span style={{ color: color.danger }}>{ctx.t("limit.limited")}</span>
          </Show>
        </div>
        {/* The negative margin keeps the row at text height around the button. */}
        <div style={{ display: "flex", margin: "-4px -4px -4px 8px" }}>
          <ctx.ui.Tooltip value={label()} placement="left">
            <ctx.ui.IconButton icon={ctx.icons.history} label={label()} variant="ghost-muted" size="small" />
          </ctx.ui.Tooltip>
        </div>
      </div>
      <Bar window={props.window} />
    </div>
  )
}

function Pool(props: { reading: PoolReading; now: number }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <Card
      title={ctx.t(`pool.${props.reading.pool}` as "pool.go")}
      subtitle={
        <>
          <span style={{ color: props.reading.verdict === "tight" ? color.warning : color.success }}>
            {ctx.t(`verdict.${props.reading.verdict}`)}
          </span>
          <Show when={props.reading.source === "log"}>
            <Dot />
            {ctx.t("pool.logged")}
          </Show>
        </>
      }
    >
      <div style={{ display: "flex", "flex-direction": "column", gap: "16px", "margin-top": "24px" }}>
        <For
          each={props.reading.windows}
          fallback={<p style={{ ...text.muted, margin: 0 }}>{props.reading.note ?? ctx.t("pool.none")}</p>}
        >
          {(window, index) => <Limit window={window} now={props.now} first={index() === 0} />}
        </For>
      </div>
    </Card>
  )
}

/** The tightest limit across pools, as the Console heads its Activity page. */
function Hero(props: { pools: PoolReading[]; now: number; action: JSX.Element }) {
  const ctx = usePlugin<typeof definition>()
  const all = () =>
    props.pools
      .flatMap((reading) => reading.windows.map((window) => ({ reading, window })))
      .sort((a, b) => severity(b.window) - severity(a.window) || b.window.usedPercent - a.window.usedPercent)
  const top = () => all()[0]
  // The hero's own window when it is ahead of pace, else the tightest that is.
  const hot = () => all().find((entry) => ahead(entry.window))
  const names = (entry: { reading: PoolReading; window: Window }) => ({
    pool: ctx.t(`pool.short.${entry.reading.pool}` as "pool.short.go"),
    window: ctx.t(`window.short.${entry.window.name}` as "window.short.week"),
  })
  const renews = (window: Window) => {
    if (!window.resetsAt) return undefined
    const at = Date.parse(window.resetsAt)
    const left = at - props.now
    if (left <= 0) return ctx.t("limit.resetting")
    if (left < DAY) return ctx.t("hero.renewsIn", { age: duration(left) })
    const date = new Intl.DateTimeFormat(ctx.locale.locale(), { month: "short", day: "numeric" }).format(at)
    return ctx.t("hero.renews", { date })
  }
  const read = (reading: PoolReading) => {
    if (!reading.readAt) return undefined
    const old = props.now - Date.parse(reading.readAt)
    return old < MINUTE ? ctx.t("hero.readNow") : ctx.t("hero.read", { age: age(old) })
  }
  const meta = () => {
    const entry = top()
    if (!entry) return []
    return [names(entry).pool, renews(entry.window), read(entry.reading)].filter((part) => part !== undefined)
  }

  return (
    <header style={{ padding: "4px 0 8px" }}>
      <div style={{ display: "flex", "align-items": "flex-start", gap: "12px" }}>
        <h1 style={{ ...text.hero, flex: 1, "min-width": 0 }}>
          <Show when={top()} fallback={ctx.t("panel.title")}>
            {(entry) => ctx.t("hero.title", { ...names(entry()), used: entry().window.usedPercent })}
          </Show>
        </h1>
        {props.action}
      </div>
      <Show when={meta().length > 0}>
        <p style={{ ...text.muted, margin: "4px 0 0" }}>
          <For each={meta()}>
            {(part, index) => (
              <>
                <Show when={index() > 0}>
                  <Dot />
                </Show>
                {part}
              </>
            )}
          </For>
        </p>
      </Show>
      <Show when={top()?.window.limited && top()}>
        {(entry) => (
          <p style={{ ...text.strong, margin: "12px 0 0", color: color.danger }}>
            {ctx.t("hero.limited", names(entry()))}
          </p>
        )}
      </Show>
      <Show when={hot()}>
        {(entry) => (
          <p style={{ ...text.strong, margin: "12px 0 0", color: color.warning }}>
            {ctx.t(entry().window === top()?.window ? "hero.ahead" : "hero.aheadOther", {
              ...names(entry()),
              used: entry().window.usedPercent,
              pace: entry().window.pacePercent!,
              period: ctx.t(`period.${entry().window.name}` as "period.week"),
            })}
          </p>
        )}
      </Show>
    </header>
  )
}

function RangeToggle(props: { value: Range; onChange: (range: Range) => void }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <div
      role="group"
      aria-label={ctx.t("usage.range")}
      style={{
        display: "flex",
        gap: "2px",
        padding: "2px",
        "border-radius": "6px",
        background: color.bg,
        border: `0.5px solid ${color.divider}`,
      }}
    >
      <For each={["24h", "7d"] as const}>
        {(range) => (
          <button
            type="button"
            aria-pressed={props.value === range}
            onClick={() => props.value !== range && props.onChange(range)}
            style={{
              font: "inherit",
              "font-size": "12px",
              "line-height": "16px",
              "font-weight": 530,
              padding: "2px 8px",
              border: "none",
              "border-radius": "4px",
              cursor: "pointer",
              background: props.value === range ? color.selected : "transparent",
              color: props.value === range ? color.text : color.muted,
            }}
          >
            {range}
          </button>
        )}
      </For>
    </div>
  )
}

interface Share {
  name: string
  tokens: number
}

/** Top five by tokens, each as a share of every token in the range. */
function Shares(props: { rows: Share[]; total: number }) {
  const ctx = usePlugin<typeof definition>()
  const top = () => [...props.rows].filter((row) => row.tokens > 0).sort((a, b) => b.tokens - a.tokens).slice(0, 5)
  const percent = (tokens: number) => {
    const share = (tokens * 100) / props.total
    return share < 1 ? "<1%" : `${Math.round(share)}%`
  }
  return (
    <div style={{ "margin-top": "12px" }}>
      <For each={top()} fallback={<p style={{ ...text.muted, margin: 0 }}>{ctx.t("usage.empty")}</p>}>
        {(row, index) => (
          <div
            style={{
              display: "flex",
              "align-items": "center",
              gap: "12px",
              padding: "12px 8px",
              "border-top": index() === 0 ? "none" : `0.5px solid ${color.divider}`,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                display: "grid",
                "place-items": "center",
                flex: "none",
                width: "28px",
                height: "28px",
                "border-radius": "6px",
                background: color.bg,
                border: `0.5px solid ${color.border}`,
                color: color.muted,
                "font-size": "11px",
                "font-weight": 530,
                "text-transform": "uppercase",
              }}
            >
              {row.name.slice(0, 2)}
            </span>
            <span title={row.name} style={{ ...ellipsis, ...text.strong, flex: 1, "min-width": 0 }}>
              {row.name}
            </span>
            <span style={{ "font-variant-numeric": "tabular-nums" }}>{percent(row.tokens)}</span>
          </div>
        )}
      </For>
    </div>
  )
}

/** One row per model: "provider/model#variant" without provider or variant. */
function modelShares(rows: (Tokens & { model: string })[]): Share[] {
  const models = new Map<string, number>()
  for (const row of rows) {
    const name = row.model.slice(row.model.indexOf("/") + 1).split("#")[0]!
    models.set(name, (models.get(name) ?? 0) + row.tokens.total)
  }
  return [...models].map(([name, tokens]) => ({ name, tokens }))
}

function Usage() {
  const ctx = usePlugin<typeof definition>()
  const [range, setRange] = createSignal<Range>("24h")
  const [data, setData] = createSignal<Data>()
  const [error, setError] = createSignal<string>()
  const [loading, setLoading] = createSignal(false)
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
      setNow(Date.now())
    } catch (cause) {
      if (current === generation) setError((cause as Error).message)
    } finally {
      if (current === generation) setLoading(false)
    }
  }
  void load("24h")

  // Five minutes matches the server's Claude cache, so polling never adds a
  // `claude -p` run the tool would not have made. The clock only ages the text.
  const refresh = setInterval(() => void load(range()), 5 * MINUTE)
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
  const report = () => data()?.report
  const subtitle = () => ctx.t(report()?.range === "7d" ? "usage.7d" : "usage.24h")

  return (
    <div
      style={{
        height: "100%",
        "overflow-y": "auto",
        "box-sizing": "border-box",
        padding: "16px",
        background: color.bg,
        color: color.text,
        "font-size": "13px",
        "line-height": "20px",
        "font-weight": 440,
        "letter-spacing": "-0.04px",
      }}
    >
      <div style={{ display: "flex", "flex-direction": "column", gap: "12px" }}>
        <Hero
          pools={pools()}
          now={now()}
          action={
            <ctx.ui.Tooltip value={ctx.t("panel.refresh")} placement="left">
              <ctx.ui.IconButton
                icon="refresh"
                label={ctx.t("panel.refresh")}
                variant="ghost-muted"
                busy={loading()}
                onClick={() => void load(range())}
              />
            </ctx.ui.Tooltip>
          }
        />

        <Show when={error()}>
          {(message) => <p style={{ ...text.muted, margin: 0 }}>{ctx.t("panel.error", { message: message() })}</p>}
        </Show>
        <Show
          when={pools().length > 0}
          fallback={
            <Show when={!error()}>
              <p style={{ ...text.muted, margin: 0 }}>{ctx.t(loading() ? "panel.loading" : "panel.empty")}</p>
            </Show>
          }
        >
          {/* Keyed by id so a refresh updates cards in place and keeps focus. */}
          <For each={pools().map((reading) => reading.pool)}>
            {(id) => <Pool reading={data()!.pools[id]!} now={now()} />}
          </For>
        </Show>

        <Show when={report()}>
          {(current) => (
            <>
              <Card
                title={ctx.t("models.title")}
                subtitle={subtitle()}
                action={<RangeToggle value={range()} onChange={chooseRange} />}
              >
                <Shares rows={modelShares(current().byModel)} total={current().total.tokens.total} />
              </Card>
              <Card title={ctx.t("agents.title")} subtitle={subtitle()}>
                <Shares
                  rows={current().byAgent.map((row) => ({ name: row.agent, tokens: row.tokens.total }))}
                  total={current().total.tokens.total}
                />
              </Card>
            </>
          )}
        </Show>
      </div>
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
      width: "narrow",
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
