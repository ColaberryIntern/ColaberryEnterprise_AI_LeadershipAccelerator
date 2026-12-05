#!/usr/bin/env bash
# SYNAPSE School starter installer for macOS (SE2.2, CC-20261205-sch1).
# Installs what the Forward Deployed AI Engineer Accelerator needs: VS Code, Git, Node, Claude Code and SYNAPSE, and
# makes the lab folder Documents/Colaberry Labs. Safe to run again: every step checks first and says
# "already installed" when there is nothing to do. Nothing is removed or upgraded.
#
#   bash install-mac.sh             install what is missing
#   bash install-mac.sh --dry-run   say what it would do, change nothing
#
# Needs Homebrew (https://brew.sh) for VS Code, Git and Node; without it those steps say so and the script exits 1
# after the remaining steps. Failure: each step reports its own result; the script ends non-zero when any step failed.
set -u

DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1
BASE="${COLABERRY_BASE:-https://enterprise.colaberry.ai}"
LABS="${COLABERRY_LABS_DIR:-$HOME/Documents/Colaberry Labs}"
VSIX_URL="$BASE/api/board/download/tab-board-school.vsix/"
FAILED=0

have() { command -v "$1" >/dev/null 2>&1; }
say() { printf '%-16s %s\n' "$1" "$2"; }
run() { # run a command, or only describe it in a dry run
  if [ "$DRY" = 1 ]; then say "$STEP" "would run: $*"; return 0; fi
  "$@"
}

step_brew() { # $1 name, $2 command that proves it is there, $3.. brew arguments
  STEP="$1"; local probe="$2"; shift 2
  if have "$probe"; then say "$STEP" "already installed"; return; fi
  if ! have brew; then say "$STEP" "missing: install Homebrew from https://brew.sh, then run this again"; FAILED=1; return; fi
  if run brew install "$@"; then say "$STEP" "installed"; else say "$STEP" "FAILED"; FAILED=1; fi
}

step_brew "VS Code" code --cask visual-studio-code
step_brew "Git" git git
step_brew "Node" node node

STEP="Claude Code"
if have claude || [ -x "$HOME/.local/bin/claude" ]; then say "$STEP" "already installed" # the native installer puts it there, often off PATH
elif ! have npm && [ "$DRY" = 0 ]; then say "$STEP" "needs Node first"; FAILED=1
elif run npm install -g @anthropic-ai/claude-code; then say "$STEP" "installed"
else say "$STEP" "FAILED"; FAILED=1; fi

STEP="SYNAPSE"
if have code && code --list-extensions 2>/dev/null | grep -qi '^ali-local\.tab-board$'; then say "$STEP" "already installed"
elif [ "$DRY" = 1 ]; then say "$STEP" "would download $VSIX_URL and install it in VS Code"
elif ! have code; then say "$STEP" "needs VS Code first"; FAILED=1
else
  TMP="$(mktemp -d)"; F="$TMP/tab-board-school.vsix"
  if curl -fsSL --max-time 120 -D "$TMP/h" -o "$F" "$VSIX_URL"; then
    WANT="$(tr -d '\r' <"$TMP/h" | awk -F': ' 'tolower($1)=="x-content-sha256"{print $2}')"
    GOT="$(shasum -a 256 "$F" | awk '{print $1}')"
    if [ -n "$WANT" ] && [ "$WANT" = "$GOT" ] && code --install-extension "$F" >/dev/null; then say "$STEP" "installed"
    else say "$STEP" "FAILED: the download did not match its checksum, or VS Code refused it"; FAILED=1; fi
  else say "$STEP" "FAILED: could not download $VSIX_URL"; FAILED=1; fi
  rm -rf "$TMP"
fi

STEP="Lab folder"
if [ -d "$LABS" ]; then say "$STEP" "already there: $LABS"
elif run mkdir -p "$LABS"; then [ "$DRY" = 1 ] || say "$STEP" "made: $LABS"
else say "$STEP" "FAILED"; FAILED=1; fi

[ "$FAILED" = 0 ] && echo "Done. Open VS Code and click SYNAPSE in the left bar to sign in." || echo "Some steps need you: see above."
exit "$FAILED"
