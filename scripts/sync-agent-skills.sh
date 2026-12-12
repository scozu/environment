#!/usr/bin/env bash
# Refresh the vendored agent skills (effect, tear, ultracite) from upstream.
# Copies into the Stow tree. Does not commit. Review the diff, then commit.
# OpenCode references (Effect, Alchemy, traits, effect-tsgo) refresh themselves.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$REPO/home/.config/opencode/skills"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

clone_skill() { # owner/repo  sparse-dir  dest-name
  local url="https://github.com/$1.git"
  local dir="$WORK/$3"
  git clone --depth 1 --filter=blob:none --sparse "$url" "$dir"
  git -C "$dir" sparse-checkout set "$2"
  echo "$1 $(git -C "$dir" rev-parse HEAD) ($3)"
}

echo "cloning..."
clone_skill kitlangton/skills skills/effect effect-src
clone_skill anomalyco/tear skills/tear tear-src
clone_skill haydenbleasel/ultracite skills/ultracite ultracite-src

rm -rf "$DEST/effect" "$DEST/tear" "$DEST/ultracite"
cp -R "$WORK/effect-src/skills/effect" "$DEST/effect"
cp -R "$WORK/tear-src/skills/tear" "$DEST/tear"
cp -R "$WORK/ultracite-src/skills/ultracite" "$DEST/ultracite"

echo "copied into home/.config/opencode/skills. Update the pins in skills/effect-stack/SKILL.md to the commits above, then review the diff."
