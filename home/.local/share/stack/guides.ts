import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { basename, join, relative } from "node:path"

import { StackError } from "./errors.ts"

const marker = "<!-- stack-guides -->"

export interface ExportDoc {
  name: string
  summary: string
}

export interface ParsedModule {
  intro: string
  exports: ExportDoc[]
}

export function guideForSource(relPath: string, source: string): string {
  const parsed = parseModule(source)
  const title = basename(relPath).replace(/\.tsx?$/, "")
  const lines = [marker, "", `# ${title}`, "", `\`${relPath.replaceAll("\\", "/")}\``, ""]
  if (parsed.intro) {
    lines.push(parsed.intro, "")
  }
  lines.push("## Exports", "")
  for (const item of parsed.exports) {
    lines.push(item.summary ? `- \`${item.name}\` — ${item.summary}` : `- \`${item.name}\``)
  }
  lines.push("")
  return lines.join("\n")
}

export function parseModule(source: string): ParsedModule {
  const lines = source.replaceAll("\r\n", "\n").split("\n")
  const exports: ExportDoc[] = []
  const seen = new Set<string>()
  let intro = ""
  let pending: string | null = null
  let sawExport = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    if (line.trim() === "") {
      continue
    }
    if (isCommentStart(line)) {
      const collected = [line]
      if (!commentEnds(line)) {
        i += 1
        while (i < lines.length && !commentEnds(lines[i] ?? "")) {
          collected.push(lines[i] ?? "")
          i += 1
        }
        if (i < lines.length) {
          collected.push(lines[i] ?? "")
        }
      }
      pending = collected.join("\n")
      continue
    }
    if (line.trimStart().startsWith("//")) {
      continue
    }
    if (isExport(line)) {
      const summary = pending ? summarize(stripComment(pending)) : ""
      for (const name of exportNames(line)) {
        if (seen.has(name)) {
          continue
        }
        seen.add(name)
        exports.push({ name, summary })
      }
      pending = null
      sawExport = true
      continue
    }
    if (pending && !sawExport && intro === "") {
      intro = summarize(stripComment(pending))
    }
    pending = null
  }

  return { intro, exports }
}

export interface GuideWrite {
  written: string[]
  kept: string[]
}

export function writeGuides(cwd: string): GuideWrite {
  const reference = join(cwd, ".reference")
  if (!existsSync(reference)) {
    throw new StackError("no .reference directory; run stack init first")
  }
  const guidesDir = join(cwd, ".guides")
  mkdirSync(guidesDir, { recursive: true })
  const written = new Set<string>()
  const kept: string[] = []

  for (const name of readdirSync(reference).sort()) {
    if (name.startsWith(".")) {
      continue
    }
    const root = join(reference, name)
    if (!statSync(root).isDirectory()) {
      continue
    }
    for (const file of moduleFiles(name, root)) {
      const stem = basename(file).replace(/\.tsx?$/, "")
      const outName = name === "effect" ? `${stem}.md` : `${name}-${stem}.md`
      const outPath = join(guidesDir, outName)
      if (!ownedByStack(outPath)) {
        kept.push(outName)
        continue
      }
      const rel = relative(root, file)
      writeFileSync(outPath, guideForSource(rel, readFileSync(file, "utf8")))
      written.add(outName)
    }
  }

  if (written.size === 0 && kept.length === 0) {
    throw new StackError("no modules under .reference")
  }

  const readme = join(guidesDir, "README.md")
  const listed = [...written, ...kept].sort()
  if (ownedByStack(readme)) {
    const index = [
      marker,
      "",
      "# Guides",
      "",
      ...listed.map((name) => `- [${name.replace(/\.md$/, "")}](./${name})`),
      "",
    ]
    writeFileSync(readme, index.join("\n"))
    written.add("README.md")
  } else {
    kept.push("README.md")
  }

  for (const name of readdirSync(guidesDir)) {
    if (!name.endsWith(".md") || written.has(name) || kept.includes(name)) {
      continue
    }
    const path = join(guidesDir, name)
    if (readFileSync(path, "utf8").startsWith(marker)) {
      unlinkSync(path)
    }
  }

  return { written: [...written].sort(), kept: kept.sort() }
}

function ownedByStack(path: string): boolean {
  if (!existsSync(path)) {
    return true
  }
  return readFileSync(path, "utf8").startsWith(marker)
}

function moduleFiles(name: string, root: string): string[] {
  if (name === "effect") {
    const effectSrc = join(root, "packages", "effect", "src")
    if (existsSync(effectSrc)) {
      return listTs(effectSrc)
    }
  }
  const packages = join(root, "packages")
  if (existsSync(packages)) {
    const files: string[] = []
    for (const pkg of readdirSync(packages).sort()) {
      const src = join(packages, pkg, "src")
      if (existsSync(src) && statSync(src).isDirectory()) {
        files.push(...listTs(src))
      }
    }
    if (files.length > 0) {
      return files
    }
  }
  const src = join(root, "src")
  if (existsSync(src)) {
    return listTs(src)
  }
  return []
}

function listTs(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".d.ts") && name !== "index.ts")
    .sort()
    .map((name) => join(dir, name))
}

function isCommentStart(line: string): boolean {
  const trimmed = line.trimStart()
  return trimmed.startsWith("/**") || trimmed.startsWith("/*")
}

function commentEnds(line: string): boolean {
  const start = line.indexOf("/*")
  const end = line.indexOf("*/")
  if (end < 0) {
    return false
  }
  return start < 0 || end > start + 1
}

function isExport(line: string): boolean {
  return /^\s*export\s/.test(line)
}

function exportNames(line: string): string[] {
  const brace = /^\s*export\s+(?:type\s+)?\{([^}]*)\}/.exec(line)
  if (brace) {
    return (brace[1] ?? "")
      .split(",")
      .map((part) => exportedName(part.trim()))
      .filter((name) => name.length > 0)
  }
  if (/^\s*export\s+(?:type\s+)?\*\s+from\s/.test(line)) {
    return []
  }
  const decl =
    /^\s*export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:default\s+)?(?:interface|type|class|function|const|let|var|enum)\s+([A-Za-z_$][\w$]*)/.exec(
      line,
    )
  return decl?.[1] ? [decl[1]] : []
}

function exportedName(part: string): string {
  const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(part)
  if (alias?.[2]) {
    return alias[2]
  }
  return /^[A-Za-z_$][\w$]*/.exec(part)?.[0] ?? ""
}

function stripComment(comment: string): string {
  return comment
    .replace(/^\s*\/\*\*?/, "")
    .replace(/\*\/\s*$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, ""))
    .join("\n")
}

function summarize(stripped: string): string {
  const text = stripped.replace(/```[\s\S]*?```/g, "").replace(/^\s*@\w+.*$/gm, "")
  const intro = firstParagraph(text.split(/\n\s*\*\*/)[0] ?? "")
  const when = sectionSentence(text, "**When to use**")
  if (when && !intro.includes(when)) {
    return `${intro} ${when}`.trim()
  }
  return intro
}

function sectionSentence(text: string, heading: string): string {
  const index = text.indexOf(heading)
  if (index < 0) {
    return ""
  }
  const rest = text.slice(index + heading.length)
  const next = /\n\s*\*\*[^*]/.exec(rest)
  return firstSentence(next ? rest.slice(0, next.index) : rest)
}

function firstParagraph(text: string): string {
  const paragraph = text.split(/\n\s*\n/).find((part) => part.trim().length > 0) ?? ""
  return collapse(paragraph)
}

function firstSentence(text: string): string {
  const flat = collapse(text)
  const match = /^.{1,280}?\.(?:\s|$)/.exec(flat)
  return (match ? match[0] : flat.slice(0, 280)).trim()
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}
