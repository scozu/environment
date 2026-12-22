import { StackError } from "./errors.ts"
import { check } from "./check.ts"
import { drift } from "./drift.ts"
import { writeGuides } from "./guides.ts"
import { init } from "./init.ts"
import { references } from "./references.ts"

type Command =
  | { readonly _tag: "init"; readonly infra: boolean; readonly traits: readonly string[] }
  | { readonly _tag: "guides" }
  | { readonly _tag: "refs"; readonly infra: boolean }
  | { readonly _tag: "check" }
  | { readonly _tag: "drift" }
  | { readonly _tag: "help" }

const help = `stack init [--infra] [--trait name]
stack refs [--infra]
stack guides
stack check
stack drift

init    Ultracite oxlint, tsconfig, lefthook, traits, Effect reference
        --infra also sets up Alchemy
refs    restore and print external reference paths without changing the project
guides  write .guides from cached references
check   lint and typecheck; one line, details on failure
drift   compare docs/tools.md pins with npm
`

function main(): number {
  try {
    const command = parse(process.argv.slice(2))
    switch (command._tag) {
      case "init":
        init(process.cwd(), command.infra, command.traits)
        process.stdout.write("ok\n")
        return 0
      case "refs":
        for (const source of references(process.cwd(), { infra: command.infra })) {
          process.stdout.write(`${source.name}: ${source.root}\n`)
        }
        return 0
      case "guides": {
        const guides = writeGuides(process.cwd())
        process.stdout.write("ok\n")
        if (guides.kept.length > 0) {
          process.stderr.write(`${guides.kept.map((name) => `kept .guides/${name}`).join("\n")}\n`)
        }
        return 0
      }
      case "check": {
        const result = check(process.cwd())
        process.stdout.write(result.text)
        return result.code
      }
      case "drift": {
        const result = drift()
        process.stdout.write(result.text)
        return result.code
      }
      case "help":
        process.stdout.write(help)
        return 0
      default: {
        const unreachable: never = command
        throw new StackError(`unknown command ${String(unreachable)}`)
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`stack: ${message}\n`)
    return 1
  }
}

function parse(argv: readonly string[]): Command {
  const [command, ...rest] = argv
  switch (command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      return { _tag: "help" }
    case "init":
      return parseInit(rest)
    case "refs":
      if (rest.length && (rest.length !== 1 || rest[0] !== "--infra")) {
        throw new StackError("usage: stack refs [--infra]")
      }
      return { _tag: "refs", infra: rest.length === 1 }
    case "guides":
      rejectArgs(command, rest)
      return { _tag: "guides" }
    case "check":
      rejectArgs(command, rest)
      return { _tag: "check" }
    case "drift":
      rejectArgs(command, rest)
      return { _tag: "drift" }
    default:
      throw new StackError(`unknown command ${command}`)
  }
}

function parseInit(argv: readonly string[]): Command {
  let infra = false
  const traits: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--infra") {
      infra = true
      continue
    }
    if (arg === "--trait") {
      const name = argv[i + 1]
      if (!name || name.startsWith("--")) {
        throw new StackError("--trait needs a name")
      }
      traits.push(name)
      i += 1
      continue
    }
    throw new StackError(`unknown argument ${arg ?? ""}`)
  }
  return { _tag: "init", infra, traits }
}

function rejectArgs(command: string, argv: readonly string[]): void {
  if (argv.length > 0) {
    throw new StackError(`stack ${command} takes no arguments`)
  }
}

if (import.meta.main) {
  process.exit(main())
}
