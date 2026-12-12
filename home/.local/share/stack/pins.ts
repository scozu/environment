import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { StackError } from "./errors.ts"

export interface PackagePin {
  name: string
  npm: string
  version: string
}

export interface RepoPin {
  name: string
  repository: string
  commit: string
}

export interface Pins {
  packages: PackagePin[]
  repos: RepoPin[]
}

interface Table {
  headers: string[]
  rows: string[][]
}

export function parsePins(markdown: string): Pins {
  const section = sectionBody(markdown, "## Effect stack")
  const packages: PackagePin[] = []
  const repos: RepoPin[] = []
  for (const table of parseTables(section)) {
    if (table.headers.includes("npm") && table.headers.includes("Version")) {
      for (const row of table.rows) {
        packages.push({
          name: cell(table.headers, row, "Name"),
          npm: cell(table.headers, row, "npm"),
          version: cell(table.headers, row, "Version"),
        })
      }
    } else if (
      table.headers.includes("Repository") &&
      table.headers.includes("Commit")
    ) {
      for (const row of table.rows) {
        repos.push({
          name: cell(table.headers, row, "Name"),
          repository: cell(table.headers, row, "Repository"),
          commit: cell(table.headers, row, "Commit"),
        })
      }
    }
  }
  if (packages.length === 0 || repos.length === 0) {
    throw new StackError("Effect stack tables in docs/tools.md are empty")
  }
  return { packages, repos }
}

export function packagePin(pins: Pins, name: string): PackagePin {
  const found = pins.packages.find((pin) => pin.name === name)
  if (!found) {
    throw new StackError(`docs/tools.md has no Effect stack pin for ${name}`)
  }
  return found
}

export function repoPin(pins: Pins, name: string): RepoPin {
  const found = pins.repos.find((pin) => pin.name === name)
  if (!found) {
    throw new StackError(`docs/tools.md has no reference pin for ${name}`)
  }
  return found
}

export function loadPins(): Pins {
  const path = process.env.STACK_TOOLS_MD ?? findToolsMd()
  return parsePins(readFileSync(path, "utf8"))
}

function findToolsMd(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, "docs", "tools.md")
    if (existsSync(candidate)) {
      return candidate
    }
    const parent = dirname(dir)
    if (parent === dir) {
      break
    }
    dir = parent
  }
  throw new StackError("could not find docs/tools.md")
}

function sectionBody(markdown: string, heading: string): string {
  const match = new RegExp(`^${heading}\\s*$`, "m").exec(markdown)
  if (!match) {
    throw new StackError(`docs/tools.md has no "${heading}" section`)
  }
  const after = markdown.slice(match.index + match[0].length)
  const next = /\n## /.exec(after)
  return next ? after.slice(0, next.index) : after
}

function parseTables(section: string): Table[] {
  const tables: Table[] = []
  let headers: string[] | null = null
  let rows: string[][] = []
  const flush = () => {
    if (headers) {
      tables.push({ headers, rows })
    }
    headers = null
    rows = []
  }
  for (const line of section.split("\n")) {
    if (!line.trim().startsWith("|")) {
      flush()
      continue
    }
    const cells = line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim())
    if (cells.every((cell) => /^:?-+:?$/.test(cell))) {
      continue
    }
    if (!headers) {
      headers = cells
    } else {
      rows.push(cells)
    }
  }
  flush()
  return tables
}

function cell(headers: string[], row: string[], name: string): string {
  const index = headers.indexOf(name)
  const value = index < 0 ? "" : (row[index] ?? "")
  if (!value) {
    throw new StackError(`Effect stack table is missing ${name}`)
  }
  return value
}
