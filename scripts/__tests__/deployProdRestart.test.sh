#!/usr/bin/env bash
# Tests for DEPLOY_MODE=restart in scripts/deploy-prod.sh (load a changed .env, ship no code).
# Stubs docker, git, flock, pgrep and sleep, so nothing touches a real stack or registry.
#   run:  bash scripts/__tests__/deployProdRestart.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUT="$HERE/../deploy-prod.sh"
FAILS=0

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; sed 's/^/      /' "$T/out"; fi; }

# A fake host: running image sha256:old, env value "false" after a recreate, registry empty.
setup() {
  T="$(mktemp -d)"
  mkdir -p "$T/bin" "$T/stack"
  : > "$T/calls"
  echo "sha256:old" > "$T/image"        # what the container runs
  echo "sha256:old" > "$T/image_after"  # what it runs after `up`
  echo "repo/backend:main" > "$T/ref"
  echo 1 > "$T/gen"                     # container generation; `up` makes new containers
  : > "$T/absent"                       # services with no running container
  printf 'pgvector/pgvector:pg15\nrepo/backend:main\n' > "$T/images"
  echo "false" > "$T/env_value"
  echo 0 > "$T/up_rc"
  echo running > "$T/status"            # container state after `up`
  echo 0 > "$T/compose_dirty"
  echo 0 > "$T/lock_rc"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$T/bin/sleep"
  printf '#!/usr/bin/env bash\necho "flock $*" >> "%s/calls"\nexit "$(cat "%s/lock_rc")"\n' "$T" "$T" > "$T/bin/flock"
  printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin/pgrep"
  cat > "$T/bin/git" <<EOF
#!/usr/bin/env bash
echo "git \$*" >> "$T/calls"
case "\$1" in
  diff) exit "\$(cat "$T/compose_dirty")" ;;
  rev-parse) echo 1111111111111111111111111111111111111111 ;;
esac
EOF
  cat > "$T/bin/docker" <<EOF
#!/usr/bin/env bash
echo "docker \$*" >> "$T/calls"
last="\${@: -1}"
gen="\$(cat "$T/gen")"
case "\$*" in
  *" ps -q "*) grep -Fxq -- "\$last" "$T/absent" || echo "\$last-\$gen" ;;
  *" config --images "*) cat "$T/images" ;;
  *" up -d "*) cp "$T/image_after" "$T/image"; echo \$((gen + 1)) > "$T/gen"; exit "\$(cat "$T/up_rc")" ;;
  "inspect -f {{.Image}} "*) cat "$T/image.\${last%-*}" 2>/dev/null || cat "$T/image" ;;
  "inspect -f {{.Config.Image}} "*) cat "$T/ref" ;;
  "inspect -f {{.State.Status}} "*) cat "$T/status" ;;
  "buildx imagetools inspect "*) exit 1 ;;
  # A container that was replaced can no longer be asked.
  *" printenv "*) [ "\$2" = "backend-\$gen" ] && [ -s "$T/env_value" ] || exit 1; cat "$T/env_value" ;;
esac
EOF
  chmod +x "$T/bin/"*
}

# run <mode> <EXPECT_ENV> [service...] ; sets RC, output in $T/out
run() {
  local mode="$1" expect="$2"; shift 2
  PATH="$T/bin:$PATH" STACK_DIR="$T/stack" LOCK_FILE="$T/lock" REGISTRY_DEPLOY_LOG="$T/registry.log" \
    DEPLOY_MODE="$mode" EXPECT_ENV="$expect" DRY_RUN="${DRY:-0}" bash "$SUT" "$@" > "$T/out" 2>&1
  RC=$?
}
called() { grep -qF -- "$1" "$T/calls"; }
said() { grep -qF -- "$1" "$T/out"; }

setup; run restart ENABLE_VOICE_CALLS=false backend
check "restart works even when the registry has no image" '[ $RC -eq 0 ]'
check "recreates only the named service, with no pull and no build" \
  'called "up -d --no-deps --no-build --pull never --force-recreate backend"'
check "never pulls, fetches or asks the registry" \
  '! called "git pull" && ! called "git fetch" && ! called "imagetools inspect" && ! called " pull backend"'
check "points the local tag back at the running image" 'called "docker tag sha256:old repo/backend:main"'
check "confirms the value inside the container" 'said "ENABLE_VOICE_CALLS has the expected value"'
check "is not counted as a registry deploy" '[ ! -e "$T/registry.log" ]'

setup; run restart ENABLE_VOICE_CALLS=false backend; run restart ENABLE_VOICE_CALLS=false backend
check "running it twice gives the same result" '[ $RC -eq 0 ] && [ "$(cat "$T/image")" = sha256:old ]'

setup; echo "SENSITIVE" > "$T/env_value"; run restart ENABLE_VOICE_CALLS=false backend
check "fails when the container still has another value" '[ $RC -ne 0 ] && said "NOT the expected value"'
check "never prints the value it found" '! said SENSITIVE'

setup; : > "$T/env_value"; run restart ENABLE_VOICE_CALLS=false backend
check "fails when the variable is missing" '[ $RC -ne 0 ] && said "is not set"'

setup; echo "sha256:new" > "$T/image_after"; run restart "" backend
check "fails loudly if the image changed" '[ $RC -ne 0 ] && said "different image"'

setup; echo 1 > "$T/up_rc"; run restart "" backend
check "fails when compose fails" '[ $RC -ne 0 ] && said "build/up failed"'

for st in created exited; do
  setup; echo "$st" > "$T/status"; run restart ENABLE_VOICE_CALLS=false backend
  check "fails when the new container is $st" '[ $RC -ne 0 ] && said "not running" && ! said "has the expected value"'
done

setup; echo backend > "$T/absent"; run restart "" backend
check "refuses with no running container, before any recreate" '[ $RC -ne 0 ] && ! called " up -d "'

setup; echo "other/image:main" > "$T/ref"; run restart "" backend
check "refuses when the compose file uses another image" '[ $RC -ne 0 ] && ! called " up -d " && ! called "docker tag"'

setup; echo "repo/backend" > "$T/ref"; run restart "" backend
check "matches the whole image name, not part of it" '[ $RC -ne 0 ] && ! called " up -d "'

# Over 64 KB with the match first: an early-exiting grep would break the pipe every time.
setup; { echo "repo/backend:main"; for i in $(seq 1 4000); do echo "registry.example/other/image-$i:main"; done; } > "$T/images"
run restart "" backend
check "a match on the first of many images is not refused" '[ $RC -eq 0 ]'

setup; echo nginx > "$T/absent"; run restart "" backend nginx
check "checks every service before recreating any" '[ $RC -ne 0 ] && ! called " up -d " && ! called "docker tag"'

setup; echo "sha256:other" > "$T/image.nginx"; run restart "" backend nginx
check "refuses two services that share a tag but run different images" \
  '[ $RC -ne 0 ] && said "share repo/backend:main" && ! called " up -d " && ! called "docker tag"'

setup; run restart ENABLE_VOICE_CALLS=false backend nginx
check "with two services, checks the value in the first one's new container" \
  '[ $RC -eq 0 ] && called "docker exec backend-2 printenv ENABLE_VOICE_CALLS"'

setup; echo "a=b" > "$T/env_value"; run restart "X=a=b" backend
check "EXPECT_ENV values may contain =" '[ $RC -eq 0 ] && grep -q "printenv X$" "$T/calls"'

setup; echo 1 > "$T/lock_rc"; run restart "" backend
check "does nothing when another deploy keeps the lock" '[ $RC -ne 0 ] && called "flock -w" && ! called "docker"'

setup; echo 1 > "$T/compose_dirty"; run restart "" backend
check "refuses an edited compose file" '[ $RC -ne 0 ] && said "uncommitted edits" && ! called " up -d "'

setup; run restart ""
check "refuses when no service is named" '[ $RC -ne 0 ] && said "needs the service named" && [ ! -s "$T/calls" ]'

setup; run restart "novalue" backend
check "refuses a malformed EXPECT_ENV" '[ $RC -ne 0 ] && said "NAME=value" && [ ! -s "$T/calls" ]'

setup; run restrat "" backend
check "refuses a mistyped mode instead of building" '[ $RC -ne 0 ] && said "unknown DEPLOY_MODE" && [ ! -s "$T/calls" ]'

setup; run registry ENABLE_VOICE_CALLS=false backend
check "refuses EXPECT_ENV in a mode that would ignore it" '[ $RC -ne 0 ] && [ ! -s "$T/calls" ]'

setup; DRY=1 run restart "" backend
check "dry run changes nothing" '[ $RC -eq 0 ] && said "DRY RUN" && ! called " up -d " && ! called "docker tag"'

setup; run registry "" backend
check "registry mode still pulls main and refuses a missing image" \
  '[ $RC -ne 0 ] && called "git pull" && called "imagetools inspect" && ! called " up -d "'

setup; run build "" backend
check "build mode still builds" '[ $RC -eq 0 ] && called "up -d --build --no-deps backend"'

setup; run build ""
check "with no service named, a normal deploy still does backend and nginx" 'called "up -d --build --no-deps backend nginx"'

echo
[ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
