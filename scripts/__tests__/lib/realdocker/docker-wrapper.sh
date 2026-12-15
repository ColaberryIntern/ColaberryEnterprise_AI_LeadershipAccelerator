#!/usr/bin/env bash
# `docker` for the real Docker test: first in PATH INSIDE the throwaway dind container,
# never on a real host. It runs the real docker client, and can act at exact points so
# the deploy script needs no test hooks. One hook per line in $DT/hooks:
#   when|text in the docker command line|action [args]
# when is before, after or instead. Each hook fires once, then is removed.
# Actions (functions below): kill, publish, ctr_rm, ctr_dangling, exit_code, real, chain,
# close_reader, kill_group, kill_client, rec_snap.
set -u
DT="${DT:-/dt}"
REAL=/usr/local/bin/docker
LINE="docker $*"
ARGS=("$@")   # hooks read the docker command's arguments from here, never from $@
printf '%s\n' "$LINE" >> "$DT/calls"
RC_OVERRIDE=""
ADD=""   # hooks added by `chain` while this command's hooks fire

kill() { command kill -"${1:-KILL}" "$(cat "$DT/pid")" 2>/dev/null; true; }
publish() { # publish <service> <digest>: both registry tags of a service now name that image
  . "$DT/src/regtag.sh"
  reg_tag "$1" "$2" main "sha-$(cat "$DT/head")"
}
ctr_rm() { ctr -n moby images rm "$1" >/dev/null 2>&1 || true; }
ctr_dangling() { # ctr_dangling <image>: make moby-dangling@<image> exist (models a pending deletion)
  local src; src="$(ctr -n moby images ls -q "target.digest==$1" | head -1)"
  ctr -n moby images tag --local "$src" "moby-dangling@$1" >/dev/null 2>&1 \
    || ctr -n moby images tag "$src" "moby-dangling@$1" >/dev/null 2>&1
}
exit_code() { RC_OVERRIDE="$1"; }
real() { "$REAL" "$@" >/dev/null 2>&1; }   # an extra real docker command, e.g. a late pull
chain() { ADD+="$1|$2|$3"$'\n'; }   # chain <when> <match> <action>: arm a hook for a LATER command
close_reader() { command kill -KILL "$(cat "$DT/reader")" 2>/dev/null; true; }   # the deploy's output reader goes away
kill_group() { command kill -"$1" 0; }   # the whole foreground group of the test terminal, this client included
kill_client() { # run the real command, and kill only that client process, at once
  "$REAL" "$@" >/dev/null 2>&1 & local p=$!
  command kill -KILL "$p" 2>/dev/null; wait "$p"; RC_OVERRIDE=$?
  printf 'client killed: rc=%s\n' "$RC_OVERRIDE" >> "$DT/calls"
}
rec_snap() { # rec_snap <file> <image>...: whether each image has its exact dangling record, now
  local f="$1" d; shift
  for d in "$@"; do
    if [ "$(ctr -n moby images ls -q "name==moby-dangling@$d,target.digest==$d")" = "moby-dangling@$d" ]; then
      echo "$d yes"; else echo "$d no"; fi
  done > "$f"
}

fire() { # fire <when>
  local f="$DT/hooks" keep="" when match action fired=0
  [ -s "$f" ] || return 1   # no hooks: nothing fired, so the real command runs
  while IFS='|' read -r when match action; do
    if [ "$fired" -eq 0 ] && [ "$when" = "$1" ] && [[ "$LINE" == *"$match"* ]]; then
      fired=1
      printf 'hook %s: %s\n' "$1" "$action" >> "$DT/calls"
      eval "$action"
    else
      keep+="$when|$match|$action"$'\n'
    fi
  done < "$f"
  printf '%s%s' "$keep" "$ADD" > "$f"; ADD=""
  [ "$fired" -eq 1 ]
}

fire before || true
if fire instead; then
  rc=0
else
  # Keep the real command's error output (the script often discards it) for the test's report.
  err="$DT/.err.$$"
  "$REAL" "$@" 2>"$err"
  rc=$?
  cat "$err" >&2
  if [ "$rc" -ne 0 ]; then { printf 'rc=%s %s\n' "$rc" "$LINE"; sed 's/^/    /' "$err"; } >> "$DT/stderr"; fi
  rm -f "$err"
fi
fire after || true
exit "${RC_OVERRIDE:-$rc}"
