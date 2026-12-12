import { StackError } from "./errors.ts"

// Core Effect traits from devinjameson/effect-traits.
// Effect UI and test-runner traits stay out until a project asks for them.
export const defaultTraits = [
  "derive-tagged-constructors",
  "dispatch-unions-exhaustively",
  "explain-surprises-not-statements",
  "keep-effect-import-names",
  "keep-predicates-pure",
  "prefer-direct-types",
  "prefer-effect-array-helpers",
  "prefer-union-variant-guards",
  "qualify-variant-constructors",
  "read-time-and-randomness-through-effect",
  "represent-missing-lookups-explicitly",
  "sequence-effects-with-gen",
  "tag-each-failure-reason",
  "use-named-combinators",
] as const

const traitName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function traitFile(name: string): string {
  if (!traitName.test(name)) {
    throw new StackError(`invalid trait name ${name}`)
  }
  return `${name}.md`
}
