#!/usr/bin/env bash
#
# deploy-prod.sh — serialise production deploys, and prove the result.
#
# WHY THIS EXISTS
#
# On 2026-08-28 a production deploy raced another session's, exited 1 on a
# container-naming collision, and left `accelerator-backend` in `Created` state —
# not running — for about four minutes. The site returned 200 the whole time,
# because nginx serves the static frontend without the backend, so from outside it
# looked healthy while every API call failed.
#
# That was the SIXTH concurrent-deploy collision in a single session. Each time,
# the deploying session had checked for a running deploy first and found none —
# but a check is a snapshot, and another deploy can start between the check and
# the build. Waiting-and-looking is not a control. A lock is.
#
# TWO THINGS THIS SCRIPT DOES THAT A BARE COMPOSE COMMAND DOES NOT
#
#   1. Holds an exclusive flock for the whole deploy, so two deploys cannot
#      interleave no matter how they are launched.
#
#   2. Verifies the containers are actually RUNNING afterwards. The incident was
#      not caught by the exit code alone in previous deploys — a pipe through
#      `tail` had masked it once before — and it would not have been caught by the
#      site responding either. The only honest check is: did the thing come up.
#
# It also refuses to build from a dirty tree, because a dirty tree silently
# rebuilds stale code, and confirms HEAD matches origin/main.
#
# USAGE
#   ./scripts/deploy-prod.sh                 # deploy backend + nginx (the usual)
#   ./scripts/deploy-prod.sh backend         # one service
#   ./scripts/deploy-prod.sh backend nginx
#   LOCK_WAIT=900 ./scripts/deploy-prod.sh   # wait longer for a busy box
#   SKIP_PULL=1 ./scripts/deploy-prod.sh     # deploy what is already checked out
#
#   # load a changed .env value WITHOUT shipping any code (see RESTART MODE below):
#   DEPLOY_MODE=restart EXPECT_ENV=ENABLE_VOICE_CALLS=false ./scripts/deploy-prod.sh backend
#
#   # dev, which needs its own project name and deploys detached commits:
#   STACK_DIR=/opt/acc-rename COMPOSE_FILE=docker-compose.dev.yml \
#     COMPOSE_PROJECT=accelerator-dev SKIP_PULL=1 ALLOW_DETACHED_HEAD=1 \
#     DIRTY_ALLOW=.env.dev \
#     ./scripts/deploy-prod.sh backend
#
set -euo pipefail

STACK_DIR="${STACK_DIR:-/opt/colaberry-accelerator}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.production.yml}"
# Dev compose ALWAYS needs an explicit -p; without it the project name is derived
# from the directory and the containers are not the ones you think they are.
COMPOSE_PROJECT="${COMPOSE_PROJECT:-}"
# ONE LOCK PER BOX, not per stack, and deliberately so. Dev and production share a
# Docker daemon, CPU and a Postgres on this host, and parallel builds have OOM-ed
# Postgres here before. A dev deploy queueing behind a production one is correct
# behaviour rather than an inconvenience.
LOCK_FILE="${LOCK_FILE:-/var/lock/colaberry-deploy.lock}"
# Dev runs detached at whatever commit is being tested, so the origin/main check is
# skipped there. It stays ON by default: silently letting production build something
# other than main is exactly the mistake that check exists to prevent.
ALLOW_DETACHED_HEAD="${ALLOW_DETACHED_HEAD:-0}"
# Paths permitted to differ from the checkout. EMPTY by default, so production keeps
# refusing any modification. Dev needs `.env.dev`, which is tracked and legitimately
# differs per environment - without this the dirty-tree guard blocks every dev deploy,
# and a guard that always fires gets bypassed rather than heeded.
#
# Space-separated exact paths, never a pattern: a pattern is how this quietly grows
# until it covers the file that actually mattered.
DIRTY_ALLOW="${DIRTY_ALLOW:-}"
# Long enough to queue behind a real build, short enough to fail rather than hang
# forever if a lock is somehow orphaned.
LOCK_WAIT="${LOCK_WAIT:-600}"

# build | registry.
#
# `registry` pulls the images CI already built instead of building on this host.
# That matters because building here is the largest recurring memory spike on a
# box that also runs five Postgres instances: the kernel journal recorded 344 OOM
# kills, and the 2026-09-08 cascade opens with "docker-buildx invoked oom-killer".
#
# It WAS opt-in, because the build path had years of mileage and this one had a
# single proven run (2026-09-10, all three services, digests verified).
#
# DECISION, Ali, 2026-09-10: leave it opt-in and flip the default after it has
# more runs behind it. "More runs" was deliberately not left to memory — every
# successful registry deploy appends a line to REGISTRY_DEPLOY_LOG below, so the
# bar was checkable rather than felt:
#
#   THE BAR: flip DEPLOY_MODE's default to `registry` once that log shows at
#   least 5 successful registry deploys spanning at least 14 days.
#
# The 2026-09-10 run was deliberately NOT seeded into that log: it happened before
# this recording existed, and back-writing a line for it would have been inventing
# evidence. The count started at zero and the real bar was six runs.
#
# ---------------------------------------------------------------------------
# THE BAR IS MET, and this is that decision executing rather than a new one.
# Flipped 2026-10-18, re-measured rather than recalled:
#
#   successful registry deploys   134   (bar: 5)
#   span                           30 days, 2026-09-16 .. 2026-10-17  (bar: 14)
#   distinct commits               95   — not one commit deployed 134 times
#
# That last figure is the one that makes the count mean anything: 134 deploys of a
# single commit would prove nothing about the path.
#
# The pressure this relieves has roughly doubled since the paragraph above was
# written: 344 kernel OOM kills then, 670 on 2026-10-18. Building here remains the
# largest recurring memory spike on a box that also runs five Postgres instances,
# and the 2026-09-08 cascade opens with "docker-buildx invoked oom-killer".
#
# WHAT CHANGES FOR A DEPLOYER. Registry mode needs CI to have published an image
# for the EXACT commit. If it has not, the guard below refuses and says so — a
# loud, actionable stop rather than a silent older build. Two ways past it:
#
#   DEPLOY_MODE=build ./scripts/deploy-prod.sh    # build on the host, as before
#   or wait for the "Build images" workflow to finish, then re-run
#
# TO REVERT: put `build` back on the line below. One word, nothing else.
#
# Check the log with: wc -l < /var/log/colaberry-registry-deploys.log
DEPLOY_MODE="${DEPLOY_MODE:-registry}"
# RESTART MODE (2026-11-30). An emergency stop that is an .env change needs the
# container recreated, not a deploy. The other modes pull main first, and registry
# mode then refuses when main's newest commit has no image yet, so the container
# keeps running with the OLD value. `restart` never pulls or fetches, never asks the
# registry and never builds: it recreates the named services from the image each one is ALREADY
# running, then proves the image did not change. It uses the compose file as it is
# on the host, so it refuses if that file has uncommitted edits. A COMMITTED compose
# change that was pulled but never deployed is applied, and so is every other pending
# .env change.
#
# EXPECT_ENV=NAME=value: after a restart, the first named service must have exactly
# this value. The value is never printed, because it could be a secret.
EXPECT_ENV="${EXPECT_ENV:-}"
# Durable record of registry-mode deploys. Only successful ones are recorded, so
# the count means "this path worked", not "this path was attempted".
REGISTRY_DEPLOY_LOG="${REGISTRY_DEPLOY_LOG:-/var/log/colaberry-registry-deploys.log}"
# Where CI publishes. Public packages, so no registry credential is needed here.
REGISTRY_PREFIX="${REGISTRY_PREFIX:-ghcr.io/colaberryintern/accelerator-}"
# How long to wait for the backend to answer on 3001 after it comes up. The boot
# window has measured 60-90s; a 502 inside it is timing, past it is a failure.
HEALTH_WAIT="${HEALTH_WAIT:-150}"
# Prove the change is IN the container, not just that a container is up.
#   EXPECT_MARKER=resolveProjectForPush EXPECT_IN=backend:dist/routes/webhookRoutes.js
#   EXPECT_MARKER=pjw-banner           EXPECT_IN=nginx:/usr/share/nginx/html/static
# A relative path is searched under the backend image's /app. Every deploy this
# week was verified this way by hand; a deploy that cannot name what it shipped
# has only proved that something restarted.
EXPECT_MARKER="${EXPECT_MARKER:-}"
EXPECT_IN="${EXPECT_IN:-}"
# Print the plan after every guard has passed, then stop before touching Docker.
DRY_RUN="${DRY_RUN:-0}"

SERVICES=("$@")

log() { printf '[deploy] %s\n' "$*"; }
fail() { printf '[deploy] FAILED: %s\n' "$*" >&2; exit 1; }

# An unknown mode used to fall through to a full build on the host.
case "$DEPLOY_MODE" in
  registry|build) [ -z "$EXPECT_ENV" ] || fail "EXPECT_ENV is only checked with DEPLOY_MODE=restart" ;;
  restart)
    [ ${#SERVICES[@]} -gt 0 ] || fail "restart mode needs the service named, e.g. backend"
    case "$EXPECT_ENV" in ''|[A-Za-z_]*=*) ;; *) fail "EXPECT_ENV must be NAME=value" ;; esac ;;
  *) fail "unknown DEPLOY_MODE '$DEPLOY_MODE' (registry, build or restart)" ;;
esac
if [ ${#SERVICES[@]} -eq 0 ]; then
  SERVICES=(backend nginx)
fi

command -v flock >/dev/null 2>&1 || fail "flock not available; cannot serialise deploys"
cd "$STACK_DIR" || fail "stack directory not found: $STACK_DIR"

COMPOSE_ARGS="-f $COMPOSE_FILE"
if [ -n "$COMPOSE_PROJECT" ]; then
  COMPOSE_ARGS="-p $COMPOSE_PROJECT $COMPOSE_ARGS"
fi

# ---------------------------------------------------------------------------
# The lock. Everything below runs while holding it.
# ---------------------------------------------------------------------------
exec 9>"$LOCK_FILE" || fail "cannot open lock file $LOCK_FILE"

if ! flock -w "$LOCK_WAIT" -x 9; then
  fail "another deploy has held the lock for over ${LOCK_WAIT}s. Not racing it."
fi

# Recorded inside the lock so a stuck deploy can be attributed rather than guessed at.
printf 'pid=%s user=%s started=%s services=%s\n' \
  "$$" "${SUDO_USER:-${USER:-unknown}}" "$(date -u +%FT%TZ)" "${SERVICES[*]}" >&9 || true

log "lock acquired; deploying: ${SERVICES[*]}"

# The lock only binds deploys that go through this script. A session running
# `docker compose ... up` by hand holds nothing, and three of this week's deploys
# met exactly that. So also wait for any raw compose up to finish before
# starting, bounded by the same LOCK_WAIT. This process's own command line does
# not contain "docker compose", so pgrep cannot match itself here.
RAW_WAITED=0
while pgrep -f "docker compose .* up" >/dev/null 2>&1; do
  [ "$RAW_WAITED" -lt "$LOCK_WAIT" ] || fail "a compose up started outside this script has been running for over ${LOCK_WAIT}s. Not racing it."
  [ "$RAW_WAITED" -eq 0 ] && log "a compose up is running outside this script; waiting for it"
  sleep 10; RAW_WAITED=$((RAW_WAITED + 10))
done

if [ "$DEPLOY_MODE" = "restart" ]; then
  # No git pull, fetch or origin/main check: nothing from git is being shipped.
  git diff --quiet HEAD -- "$COMPOSE_FILE" || fail "$COMPOSE_FILE has uncommitted edits; a restart would apply them."
  RUN_IDS=()
  RUN_REFS=()
  for svc in "${SERVICES[@]}"; do
    CID="$(docker compose $COMPOSE_ARGS ps -q "$svc" || true)"
    [ -n "$CID" ] || fail "$svc has no running container, so there is no running image to keep."
    ID="$(docker inspect -f '{{.Image}}' "$CID")" || fail "cannot read the image $svc is running"
    REF="$(docker inspect -f '{{.Config.Image}}' "$CID")" || fail "cannot read the image name of $svc"
    # --images also lists dependencies' images, so match the name instead of taking a line.
    IMAGES="$(docker compose $COMPOSE_ARGS config --images "$svc")" || fail "cannot read the compose config for $svc"
    # Not `printf | grep -q`: grep can exit on an early match, and under pipefail the
    # SIGPIPE that gives printf would turn a match into a refusal.
    grep -Fx -- "$REF" >/dev/null <<<"$IMAGES" || fail "$svc runs $REF, which $COMPOSE_FILE does not use. Not guessing."
    # One tag cannot point at two images. Refuse before anything is retagged.
    for n in "${!RUN_REFS[@]}"; do
      if [ "${RUN_REFS[$n]}" = "$REF" ] && [ "${RUN_IDS[$n]}" != "$ID" ]; then
        fail "$svc and ${SERVICES[$n]} share $REF but run different images. Restart them one at a time."
      fi
    done
    RUN_IDS+=("$ID")
    RUN_REFS+=("$REF")
  done
  if [ "$DRY_RUN" = "1" ]; then
    log "DRY RUN: would recreate ${SERVICES[*]} from the running images; guards passed; stopping here."
    exit 0
  fi
else
# ---------------------------------------------------------------------------
# Preflight. A dirty tree silently rebuilds stale code.
# ---------------------------------------------------------------------------
DIRTY="$(git status --porcelain | grep -v '^??' || true)"
for allowed in $DIRTY_ALLOW; do
  # Drop only lines whose path is exactly this entry.
  DIRTY="$(printf '%s\n' "$DIRTY" | awk -v f="$allowed" '$NF != f' || true)"
done
DIRTY="$(printf '%s' "$DIRTY" | sed '/^[[:space:]]*$/d')"
if [ -n "$DIRTY" ]; then
  printf '%s\n' "$DIRTY" >&2
  fail "tracked files are modified. Build would ship something other than origin/main."
fi

if [ "${SKIP_PULL:-0}" != "1" ]; then
  log "pulling origin/main"
  git pull origin main --quiet || fail "git pull failed"
fi

git fetch origin --quiet || true
HEAD_SHA="$(git rev-parse HEAD)"
MAIN_SHA="$(git rev-parse origin/main)"
if [ "$HEAD_SHA" != "$MAIN_SHA" ] && [ "$ALLOW_DETACHED_HEAD" != "1" ]; then
  fail "HEAD ($HEAD_SHA) is not origin/main ($MAIN_SHA). Refusing to build."
fi

if [ "$DRY_RUN" = "1" ]; then
  log "DRY RUN: would deploy ${SERVICES[*]} at ${HEAD_SHA:0:8} in $DEPLOY_MODE mode; guards passed; stopping here."
  exit 0
fi
fi
BUILD_LOG="$(mktemp /tmp/deploy-XXXXXX.log)"

if [ "$DEPLOY_MODE" = "registry" ]; then
  # -------------------------------------------------------------------------
  # THE GUARD THAT MAKES THIS SAFE. `:main` is a moving tag. If CI has not yet
  # finished publishing for THIS commit, pulling `:main` deploys an OLDER build
  # while every other check in this script still passes — HEAD matches
  # origin/main, the tree is clean, the containers come up. Nothing would look
  # wrong. So the digest behind `:main` must equal the digest behind the tag for
  # this exact commit, or we refuse.
  # -------------------------------------------------------------------------
  log "registry mode: verifying published images match $HEAD_SHA"
  for svc in "${SERVICES[@]}"; do
    IMAGE="${REGISTRY_PREFIX}${svc}"

    # -----------------------------------------------------------------------
    # Hash the manifest only AFTER proving there is one.
    #
    # This used to pipe `docker manifest inspect` straight into sha256sum and
    # test the result with `-z`. sha256sum always emits a hash, so an absent
    # image did not produce an empty string, it produced
    # e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 — the
    # sha256 of empty input. The `-z` guard therefore could never fire, and
    # when BOTH tags were missing the two empty-input hashes compared EQUAL,
    # so the equality check passed too and the script reported
    # "  <svc>: :main matches sha-<sha>" for an image that does not exist.
    # Observed 9 Nov 2026 on accelerator-frontend: both reads returned
    # e3b0c442... and the verification announced a match. The guard graded its
    # own instrument instead of the registry.
    # -----------------------------------------------------------------------
    M_MOVING="$(docker manifest inspect "${IMAGE}:main" 2>/dev/null)"
    M_PINNED="$(docker manifest inspect "${IMAGE}:sha-${HEAD_SHA}" 2>/dev/null)"

    if [ -z "$M_PINNED" ]; then
      fail "no image ${IMAGE}:sha-${HEAD_SHA}. CI has not published this commit yet — wait for the Build images workflow, or use DEPLOY_MODE=build."
    fi
    if [ -z "$M_MOVING" ]; then
      fail "no image ${IMAGE}:main. The moving tag is missing, so it cannot be compared against sha-${HEAD_SHA}."
    fi

    D_MOVING="$(printf '%s' "$M_MOVING" | sha256sum | awk '{print $1}')"
    D_PINNED="$(printf '%s' "$M_PINNED" | sha256sum | awk '{print $1}')"
    if [ "$D_MOVING" != "$D_PINNED" ]; then
      fail "${IMAGE}:main does not match sha-${HEAD_SHA}. Pulling :main would deploy a different commit."
    fi
    log "  $svc: :main matches sha-${HEAD_SHA}"
  done

  log "pulling images for $HEAD_SHA"
  set +e
  docker compose $COMPOSE_ARGS pull "${SERVICES[@]}" >"$BUILD_LOG" 2>&1
  BUILD_EXIT=$?
  set -e
  if [ "$BUILD_EXIT" -ne 0 ]; then
    tail -n 20 "$BUILD_LOG"
    fail "docker compose pull failed (exit $BUILD_EXIT) — full log at $BUILD_LOG"
  fi

  log "recreating containers from pulled images"
  set +e
  docker compose $COMPOSE_ARGS up -d --no-deps "${SERVICES[@]}" >>"$BUILD_LOG" 2>&1
  BUILD_EXIT=$?
  set -e
elif [ "$DEPLOY_MODE" = "restart" ]; then
  # A pull that was never deployed moves the local tag. Point it back at the running
  # image, or compose would recreate from code that has not been released here.
  for n in "${!SERVICES[@]}"; do
    docker tag "${RUN_IDS[$n]}" "${RUN_REFS[$n]}" || fail "cannot keep ${SERVICES[$n]} on its running image"
  done
  log "recreating ${SERVICES[*]} from the running images (no pull, no build)"
  set +e
  docker compose $COMPOSE_ARGS up -d --no-deps --no-build --pull never --force-recreate "${SERVICES[@]}" >"$BUILD_LOG" 2>&1
  BUILD_EXIT=$?
  set -e
else
  log "building $HEAD_SHA"

  # -------------------------------------------------------------------------
  # The build. NOT piped — a pipe makes $? the exit code of the pipe's last
  # command, which has already reported a build failure as success in this repo.
  # -------------------------------------------------------------------------
  set +e
  docker compose $COMPOSE_ARGS up -d --build --no-deps "${SERVICES[@]}" >"$BUILD_LOG" 2>&1
  BUILD_EXIT=$?
  set -e
fi

tail -n 20 "$BUILD_LOG"

if [ "$BUILD_EXIT" -ne 0 ]; then
  log "compose exited $BUILD_EXIT — full log at $BUILD_LOG"
  # Name the specific failure that caused the outage, because the recovery is
  # non-obvious and the error text alone does not suggest it.
  if grep -q "No such container" "$BUILD_LOG"; then
    log "This looks like the container-naming race. Check for an orphaned"
    log "container (docker ps -a | grep _accelerator-) and remove it, then rerun."
  fi
  fail "build/up failed (exit $BUILD_EXIT)"
fi

# ---------------------------------------------------------------------------
# Prove it came up. This is the check the incident actually needed: exit 0 and a
# 200 from the site were both true while the backend was down.
# ---------------------------------------------------------------------------
sleep 3
BAD=0
for svc in "${SERVICES[@]}"; do
  CID="$(docker compose $COMPOSE_ARGS ps -q "$svc" || true)"
  if [ -z "$CID" ]; then
    log "NOT RUNNING: $svc has no container"
    BAD=1
    continue
  fi
  STATE="$(docker inspect -f '{{.State.Status}}' "$CID" 2>/dev/null || echo unknown)"
  log "$svc: $STATE"
  # `created` is exactly the state the outage left the backend in.
  [ "$STATE" = "running" ] || BAD=1
done

[ "$BAD" -eq 0 ] || fail "one or more services are not running. Production may be degraded."

log "all requested services are running"

if [ "$DEPLOY_MODE" = "restart" ]; then
  for n in "${!SERVICES[@]}"; do
    CID="$(docker compose $COMPOSE_ARGS ps -q "${SERVICES[$n]}")"
    NOW_ID="$(docker inspect -f '{{.Image}}' "$CID")"
    [ "$NOW_ID" = "${RUN_IDS[$n]}" ] || fail "${SERVICES[$n]} is on a different image than before the restart"
    log "${SERVICES[$n]}: same image as before the restart"
  done
  if [ -n "$EXPECT_ENV" ]; then
    E_NAME="${EXPECT_ENV%%=*}"
    CID="$(docker compose $COMPOSE_ARGS ps -q "${SERVICES[0]}")"
    E_NOW="$(docker exec "$CID" printenv "$E_NAME")" || fail "$E_NAME is not set in ${SERVICES[0]}"
    [ "$E_NOW" = "${EXPECT_ENV#*=}" ] || fail "$E_NAME in ${SERVICES[0]} is NOT the expected value. The change did not take effect."
    log "$E_NAME has the expected value in ${SERVICES[0]}"
  fi
fi

# ---------------------------------------------------------------------------
# Running is not answering. The backend binds 3001 some 60-90s after its
# container starts; a deploy that returns before that hands the caller a box
# that looks done and 502s. Any HTTP status counts (the health path is behind
# auth on some builds); what is being proved is that the process is serving.
# ---------------------------------------------------------------------------
for svc in "${SERVICES[@]}"; do
  [ "$svc" = "backend" ] || continue
  CID="$(docker compose $COMPOSE_ARGS ps -q backend)"
  WAITED=0
  until docker exec "$CID" node -e 'fetch("http://127.0.0.1:3001/api/health").then(()=>process.exit(0)).catch(()=>process.exit(1))' >/dev/null 2>&1; do
    [ "$WAITED" -lt "$HEALTH_WAIT" ] || fail "backend has not answered on 3001 after ${HEALTH_WAIT}s"
    sleep 5; WAITED=$((WAITED + 5))
  done
  log "backend answering after ${WAITED}s"
done

# ---------------------------------------------------------------------------
# The change is in the container, or the deploy did not do what it was for.
# ---------------------------------------------------------------------------
if [ -n "$EXPECT_MARKER" ]; then
  [ -n "$EXPECT_IN" ] || fail "EXPECT_MARKER set without EXPECT_IN (svc:path)"
  M_SVC="${EXPECT_IN%%:*}"; M_PATH="${EXPECT_IN#*:}"
  M_CID="$(docker compose $COMPOSE_ARGS ps -q "$M_SVC" || true)"
  [ -n "$M_CID" ] || fail "no container for $M_SVC to check the marker in"
  case "$M_PATH" in /*) ;; *) M_PATH="/app/$M_PATH" ;; esac
  if docker exec "$M_CID" grep -rqF -- "$EXPECT_MARKER" "$M_PATH" 2>/dev/null; then
    log "marker '$EXPECT_MARKER' present in $M_SVC:$M_PATH"
  else
    fail "marker '$EXPECT_MARKER' NOT found in $M_SVC:$M_PATH. The running container does not carry the change this deploy was for."
  fi
fi

# Recorded only here, AFTER the running-state check, so the count cannot include
# a deploy that pulled cleanly and then failed to come up. Never allowed to fail
# the deploy: an unwritable log is a bookkeeping problem, not a production one.
if [ "$DEPLOY_MODE" = "registry" ]; then
  printf '%s %s services=%s
' "$(date -u +%FT%TZ)" "$HEAD_SHA" "${SERVICES[*]}"     >>"$REGISTRY_DEPLOY_LOG" 2>/dev/null || log "note: could not write $REGISTRY_DEPLOY_LOG"
  RUNS="$(wc -l <"$REGISTRY_DEPLOY_LOG" 2>/dev/null || echo '?')"
  log "registry-mode deploys recorded: $RUNS (default flips at 5 spanning 14 days)"
fi
log "NOTE: containers up, backend answering, marker checked if given. Not proved: the surface itself."
log "Verify the surface through the real hostname — localhost does not match"
log "server_name and falls through to a default block that 404s /api."
