// The desktop panel, styled after the OpenCode Console: a card of limits per
// pool and a card for the most used models. Data comes from the server part through the Beancounter RPC, which
// reuses the tool's five-minute cache, so refreshing here never runs `claude -p`
// more often than the tool does.
import { For, Match, Show, Switch, createSignal, onCleanup, type JSX } from "solid-js"
import { Command, MenuItem, Panel, Plugin, usePlugin, type PanelTab } from "@opencode/plugin/gui"
import { Beancounter } from "./rpc"
import type { PoolReading, Window } from "./pools/types"

// A clock with a counterclockwise arrow, as the Console marks reset times. The
// app's icon catalog has no such icon.
// Provider marks, as the Console shows them: Anthropic from models.dev, Go from the Console.
import anthropic from "./logos/anthropic.svg?raw"
import goLogo from "./logos/opencode-go.webp?inline"
const history = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 8a5.5 5.5 0 1 0 1.65-3.93L2.5 5.7"/><path d="M2.5 2.7v3h3"/><path d="M8 5.25V8l2 1.25"/></svg>`

const definition = Plugin.define({
  icons: { history, anthropic },
  i18n: {
    en: {
      "panel.title": "Beancounter",
      "panel.refresh": "Refresh",
      "panel.loading": "Reading…",
      "panel.empty": "Nothing to show yet.",
      "panel.error": "Couldn't read usage: {{message}}",
      "hero.read": "Last updated {{age}} ago",
      "hero.readNow": "Last updated just now",
      "pool.claude": "Claude",
      "pool.go": "OpenCode Go",
      "pool.none": "No limits to show.",
      "pool.logged": "from the usage log",
      "verdict.room": "Room to spare",
      "verdict.ok": "OK",
      "verdict.ahead": "Ahead of pace",
      "verdict.tight": "Tight",
      "window.session": "Session",
      "window.week": "Weekly",
      "window.5h": "5-hour window",
      "window.month": "Monthly",
      "window.short.session": "session",
      "window.short.week": "weekly",
      "window.short.5h": "5-hour",
      "window.short.month": "monthly",
      "limit.used": "{{used}}% used",
      "limit.pace": "pace {{pace}}%",
      "limit.projected": "on track for {{projected}}%",
      "limit.limited": "limited",
      "limit.resetsAt": "Resets in {{age}} · {{date}}",
      "limit.resetting": "Resetting now",
      "limit.unused": "Starts on first use",
      "limit.unknown": "Reset time unknown",
      "models.title": "Models",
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

/** 2 = limited, 1 = warning, 0 = fine. Drives the bar colour. */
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
    const when = Date.parse(at)
    const left = when - props.now
    if (left <= 0) return ctx.t("limit.resetting")
    // Within a week the weekday is enough; further out, the date.
    const format = new Intl.DateTimeFormat(ctx.locale.locale(), {
      ...(left < 6 * 86_400_000 ? { weekday: "short" } : { weekday: "short", month: "short", day: "numeric" }),
      hour: "numeric",
      minute: "2-digit",
    })
    return ctx.t("limit.resetsAt", { age: duration(left), date: format.format(when) })
  }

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
          <Show when={(props.window.projectedPercent ?? 0) >= 100}>
            <Dot />
            <span style={{ color: color.warning }}>
              {ctx.t("limit.projected", { projected: props.window.projectedPercent! })}
            </span>
          </Show>
          <Show when={props.window.limited}>
            <Dot />
            <span style={{ color: color.danger }}>{ctx.t("limit.limited")}</span>
          </Show>
        </div>
      </div>
      <Bar window={props.window} />
      <p style={{ ...detail, margin: "8px 0 0" }}>{reset()}</p>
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
          <span style={{ color: props.reading.verdict === "tight" ? color.danger : props.reading.verdict === "ahead" ? color.warning : color.success }}>
            {ctx.t(`verdict.${props.reading.verdict}`)}
          </span>
          <Show when={props.reading.reason}>
            <Dot />
            {props.reading.reason}
          </Show>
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

/** A slim bar above the cards: when the readings were taken, and Refresh. */
function Toolbar(props: { pools: PoolReading[]; now: number; action: JSX.Element }) {
  const ctx = usePlugin<typeof definition>()
  const read = () => {
    const times = props.pools.map((reading) => reading.readAt).filter((at): at is string => !!at).map(Date.parse)
    if (times.length === 0) return undefined
    const old = props.now - Math.min(...times)
    return old < MINUTE ? ctx.t("hero.readNow") : ctx.t("hero.read", { age: age(old) })
  }
  return (
    <div style={{ display: "flex", "align-items": "center", gap: "12px" }}>
      <span style={{ ...text.muted, flex: 1, "min-width": 0 }}>{read() ?? ""}</span>
      {props.action}
    </div>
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
  /** Provider ID, for the logo. */
  provider?: string
}

/** A 28px tile: the provider's mark when known, else the name's first letters. */
function Logo(props: { name: string; provider?: string }) {
  const ctx = usePlugin<typeof definition>()
  const tile = {
    display: "grid",
    "place-items": "center",
    flex: "none",
    width: "28px",
    height: "28px",
    "border-radius": "6px",
    overflow: "hidden",
    background: color.bg,
    "box-shadow": `inset 0 0 0 0.5px ${color.border}`,
    color: color.muted,
    "font-size": "11px",
    "font-weight": 530,
    "text-transform": "uppercase",
  } as const
  return (
    <span aria-hidden="true" style={tile}>
      <Switch fallback={props.name.slice(0, 2)}>
        <Match when={props.provider === "opencode-go"}>
          <img src={goLogo} alt="" width={28} height={28} draggable={false} style={{ display: "block" }} />
        </Match>
        <Match when={props.provider === "claude-agent" || props.provider === "anthropic"}>
          <span style={{ color: color.text, display: "flex" }}>
            <ctx.ui.Icon name={ctx.icons.anthropic} size="normal" />
          </span>
        </Match>
      </Switch>
    </span>
  )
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
            <Logo name={row.name} provider={row.provider} />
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

/** One row per provider and model: "provider/model#variant" without the variant. */
function modelShares(rows: (Tokens & { model: string })[]): Share[] {
  const models = new Map<string, Share>()
  for (const row of rows) {
    const slash = row.model.indexOf("/")
    const provider = slash > 0 ? row.model.slice(0, slash) : undefined
    const name = row.model.slice(slash + 1).split("#")[0]!
    const key = `${provider}/${name}`
    const share = models.get(key) ?? { name, provider, tokens: 0 }
    share.tokens += row.tokens.total
    models.set(key, share)
  }
  return [...models.values()]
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
        <Toolbar
          pools={pools()}
          now={now()}
          action={
            <ctx.ui.Tooltip value={ctx.t("panel.refresh")} placement="left">
              <ctx.ui.IconButton
                icon="refresh"
                label={ctx.t("panel.refresh")}
                variant="neutral"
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
