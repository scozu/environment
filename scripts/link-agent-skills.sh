#!/usr/bin/env bash
# link-agent-skills — point Claude, OpenCode, and Cursor at ~/.agents/skills.
#
# Stow --no-folding leaves ~/.agents/skills a real directory and links each
# repo skill into it, so other CLIs can install skills beside those links
# (rex skill setup writes ~/.agents/skills/rex/). A symlink kept inside the
# package (home/.claude/skills -> ../.agents/skills) is adopted by stow as a
# link to that package file, and the relative target then resolves inside
# the repo, hiding anything installed in $HOME. These three paths are
# therefore not stowed. This script owns them.
#
# Idempotent. Run it after stow on each machine. Pull does not retarget
# these links.
#
#   cd ~/Developer/environment
#   stow --no-folding -t "$HOME" home
#   scripts/link-agent-skills.sh
set -euo pipefail

die() { echo "link-agent-skills: $*" >&2; exit 1; }

canon="$HOME/.agents/skills"
[ -d "$canon" ] && [ ! -L "$canon" ] \
  || die "$canon must be a real directory — stow --no-folding -t \"\$HOME\" home first"

link_one() { # path
  local path=$1 dir
  dir=$(dirname "$path")
  if [ -L "$dir" ]; then
    die "$dir is a symlink; it must stay a real directory (stow --no-folding)"
  fi
  mkdir -p "$dir"
  if [ -L "$path" ] && [ "$(readlink "$path")" = "$canon" ]; then
    return 0
  fi
  if [ -e "$path" ] && [ ! -L "$path" ]; then
    die "$path exists and is not a symlink; move any extra skills into $canon, remove $path, and re-run"
  fi
  rm -f "$path"
  ln -s "$canon" "$path"
  echo "linked $path -> $canon"
}

link_one "$HOME/.config/opencode/skills"
link_one "$HOME/.claude/skills"
link_one "$HOME/.cursor/skills"
echo "skills -> $canon"
