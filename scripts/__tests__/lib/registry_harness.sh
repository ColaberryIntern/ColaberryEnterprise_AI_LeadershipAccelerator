# Shared setup for deployProdRegistry.test.sh. Source it; do not run it.
# Builds a throwaway fake host in $T: a modelled Docker image store (lib/fake_docker.py),
# shims for docker, ctr, git, flock, pgrep and sleep, and a stack directory. Nothing here
# can reach a real Docker daemon: docker and ctr on PATH are the shims.

export PYTHONDONTWRITEBYTECODE=1  # no __pycache__ beside the tests
HARNESS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FAKE="$HARNESS_DIR/fake_docker.py"
SHA=1111111111111111111111111111111111111111
d() { printf 'sha256:%s' "$(printf "$1%.0s" $(seq 1 64))"; }
OLD="$(d 0)"; GOOD="$(d a)"; NGX_OLD="$(d 9)"; NGX="$(d b)"; EVIL="$(d e)"; OTHER="$(d 7)"

PY=""
for c in python3 python; do   # on Windows, python3 can be a store shortcut that does not run
  p="$(command -v "$c" 2>/dev/null)" && "$p" -c 'import json' >/dev/null 2>&1 && { PY="$p"; break; }
done
[ -n "$PY" ] || { echo "FAIL  python 3 is needed for the fake Docker"; exit 1; }

FAILS=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; sed 's/^/      /' "$T/out"; echo "      records: $(fake show)"; fi; }

fake() { FAKE_STATE="$T/state.json" "$PY" "$FAKE" ctl "$@"; }
rec() { fake target "$1"; }                     # where a record points, or nothing
names() { fake names "$1"; }                    # every record name pointing at an image
running() { fake running "$1"; }
has_dangling() { [ "$(rec "moby-dangling@$1")" = "$1" ]; }
no_record() { [ -z "$(names "$1")" ]; }
called() { fake calls | grep -qF -- "$1"; }
said() { grep -qF -- "$1" "$T/out"; }
hooks() { fake json "{\"hooks\": $1}"; }        # JSON list of hooks
faults() { fake json "{\"faults\": $1}"; }      # JSON object of faults
pending() { fake apply '["pending"]'; }         # late Docker effects happen now
prune() { fake prune; }                          # docker system prune -af, no age filter
# on <when> <text in the docker/ctr line> <JSON action>... -> one hook, as JSON
on() { local w="$1" m="$2"; shift 2; local IFS=,; printf '{"when":"%s","match":"%s","do":[%s]}' "$w" "$m" "$*"; }

# setup: two services, each running a tag-pulled image (only :main), and CI has published
# this commit for both: backend -> GOOD, nginx -> NGX.
setup() {
  T="$(mktemp -d)"
  mkdir -p "$T/bin" "$T/stack"
  cat > "$T/state.json" <<EOF
{"prefix": "repo/", "pid": 0, "calls": [], "hooks": [], "faults": {}, "pending": [],
 "compose_images": ["pgvector/pgvector:pg15", "repo/backend:main", "repo/nginx:main"],
 "registry": {"repo/backend:main": "$GOOD", "repo/backend:sha-$SHA": "$GOOD",
              "repo/nginx:main": "$NGX", "repo/nginx:sha-$SHA": "$NGX"},
 "records": {"repo/backend:main": "$OLD", "repo/nginx:main": "$NGX_OLD"},
 "containers": {
   "backend": {"gen": 1, "image": "$OLD", "config_image": "repo/backend:main", "running": true},
   "nginx": {"gen": 1, "image": "$NGX_OLD", "config_image": "repo/nginx:main", "running": true}}}
EOF
  for tool in docker ctr; do
    cat > "$T/bin/$tool" <<EOF
#!/usr/bin/env bash
FAKE_STATE="$T/state.json" "$PY" "$FAKE" $tool "\$@"
rc=\$?
if [ -f "$T/killreq" ]; then
  sig="\$(cat "$T/killreq")"; rm -f "$T/killreq"
  for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$T/pid" ] && break; command sleep 0.1; done
  kill -"\$sig" "\$(cat "$T/pid")" 2>/dev/null
fi
exit \$rc
EOF
  done
  printf '#!/usr/bin/env bash\nexit 0\n' > "$T/bin/sleep"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$T/bin/flock"
  printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin/pgrep"
  printf '#!/usr/bin/env bash\ncase "$1" in rev-parse) echo %s ;; esac\nexit 0\n' "$SHA" > "$T/bin/git"
  chmod +x "$T/bin/"*
}

# run <EXPECT_DIGEST> [service...]: runs the real script on the fake host; sets RC.
# "" leaves EXPECT_DIGEST unset; EMPTY sets it to nothing. MODE, DRY and SUT can be set.
run() {
  local expect="$1"; shift
  local pin=(-u EXPECT_DIGEST)
  case "$expect" in '') ;; EMPTY) pin=(EXPECT_DIGEST=) ;; *) pin=("EXPECT_DIGEST=$expect") ;; esac
  : > "$T/pid"
  rm -f "$T/close"
  local sink="$T/out"
  if [ "${CLOSE_AT:-}" = 1 ]; then
    # The output reader exits as soon as a hook creates $T/close, like a dropped SSH link.
    env "${pin[@]}" PATH="$T/bin:$PATH" STACK_DIR="$T/stack" LOCK_FILE="$T/lock" REGISTRY_DEPLOY_LOG="$T/registry.log" \
      REGISTRY_PREFIX=repo/ DEPLOY_MODE="${MODE:-registry}" DRY_RUN="${DRY:-0}" SKIP_PULL=1 \
      bash "${SUT:-$SCRIPT}" "$@" > >(while IFS= read -r l; do printf '%s\n' "$l" >>"$T/out"; [ ! -f "$T/close" ] || exit 0; done) 2>&1 &
  else
    env "${pin[@]}" PATH="$T/bin:$PATH" STACK_DIR="$T/stack" LOCK_FILE="$T/lock" REGISTRY_DEPLOY_LOG="$T/registry.log" \
      REGISTRY_PREFIX=repo/ DEPLOY_MODE="${MODE:-registry}" DRY_RUN="${DRY:-0}" SKIP_PULL=1 \
      bash "${SUT:-$SCRIPT}" "$@" >"$sink" 2>&1 &
  fi
  echo $! > "$T/pid"
  wait $! 2>/dev/null
  RC=$?
  : >> "$T/out"
}

# restart_ok <service>: the emergency restart (restart mode) works and keeps the image.
restart_ok() {
  local before; before="$(running "$1")"
  local saved_rc=$RC; cp "$T/out" "$T/out.deploy"
  # Faults and hooks belong to the deploy being tested, not to this restart.
  faults '{}'; hooks '[]'
  MODE=restart run "" "$1"
  local ok=1
  [ "$RC" -eq 0 ] && [ "$(running "$1")" = "$before" ] || ok=0
  RC=$saved_rc; cp "$T/out" "$T/out.restart"; cp "$T/out.deploy" "$T/out"
  [ "$ok" -eq 1 ]
}
restart_fails() { ! restart_ok "$1"; }
