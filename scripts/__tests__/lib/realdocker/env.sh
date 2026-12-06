# Helpers for the real Docker test. Sourced INSIDE the throwaway dind container only.
# Everything here talks to the inner Docker daemon; the runner's Docker socket is not
# mounted in this container.
set -uo pipefail
DT=/dt
REAL=/usr/local/bin/docker
REG=localhost:5000/accelerator-
STACK=/opt/colaberry-accelerator
SVCS=(intelligence nginx)
export CONTAINERD_ADDRESS=/var/run/docker/containerd/containerd.sock
BUSYBOX='busybox@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec'
REGISTRY_IMG='registry@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373'
SERVICES_UNDER_TEST=(intelligence nginx)
FAILS=0
declare -A IMG   # IMG[svc:version] = digest

log() { printf '%s\n' "$*"; }
ok() { printf 'PASS  %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; FAILS=$((FAILS + 1)); }
stop() { printf 'STOP  %s\n' "$*"; exit 2; }
digest_of() { "$REAL" buildx imagetools inspect "$1" 2>/dev/null | awk '/^Digest:/ {print $2; exit}'; }
names_of() { ctr -n moby images ls -q "target.digest==$1"; }
has_rec() { [ -n "$(names_of "$1")" ]; }
has_dangling() { [ "$(ctr -n moby images ls -q "name==moby-dangling@$1,target.digest==$1")" = "moby-dangling@$1" ]; }
main_of() { "$REAL" image inspect -f '{{.Id}}' "$REG$1:main" 2>/dev/null; }
running() { local c; c="$(cd "$STACK" && "$REAL" compose -f docker-compose.production.yml ps -q "$1")"; [ -n "$c" ] && "$REAL" inspect -f '{{.Image}}' "$c"; }
prune() { "$REAL" system prune -af >/dev/null 2>&1; }   # NO age filter: stricter than the host
called() { grep -qF -- "$1" "$DT/calls"; }

# ---- one-time setup ---------------------------------------------------------------------
check_isolation() {
  [ -f /.dockerenv ] || stop "not inside the test container"
  [ ! -S /host/var/run/docker.sock ] || stop "a host Docker socket is visible"
  local id; id="$("$REAL" info -f '{{.ID}}')" || stop "inner Docker does not answer"
  [ -n "${OUTER_ID:-}" ] && [ "$id" != "$OUTER_ID" ] || stop "inner Docker is not separate from the runner's"
  [ "$("$REAL" version -f '{{.Server.Version}}')" = 29.2.1 ] || stop "Docker is not 29.2.1"
  "$REAL" info -f '{{.DriverStatus}}' | grep -q 'io.containerd.snapshotter.v1' || stop "not the containerd image store"
  # Both lines (client, then server) must say 2.2.1.
  [ "$(ctr version 2>/dev/null | grep -cE 'Version: +v?2\.2\.1$')" -eq 2 ] || stop "containerd/ctr is not 2.2.1: $(ctr version 2>&1 | grep Version | tr '\n' ' ')"
  for t in bash git flock timeout pgrep sha256sum; do command -v "$t" >/dev/null || stop "missing $t"; done
  flock --help 2>&1 | grep -q -- '--conflict-exit-code' || stop "flock has no -E"
  timeout --help 2>&1 | grep -q -- '--kill-after' || stop "timeout has no -k"
  log "versions: docker $("$REAL" version -f '{{.Server.Version}}'), $(ctr version | grep Version | tr -s ' ' | tr '\n' ' '), $(bash --version | head -1)"
}

build_images() {
  "$REAL" run -d --restart always --name registry -p 5000:5000 "$REGISTRY_IMG" >/dev/null || stop "registry did not start"
  for _ in $(seq 1 30); do wget -qO- http://localhost:5000/v2/ >/dev/null 2>&1 && break; sleep 1; done
  local svc v
  for svc in "${SVCS[@]}"; do
    for v in old new evil other; do
      # Single OCI manifests, as CI's published images are (provenance and SBOM off).
      printf 'FROM %s\nRUN echo %s-%s > /version\nCMD ["sleep", "86400"]\n' "$BUSYBOX" "$svc" "$v" \
        | "$REAL" buildx build -q --provenance=false --sbom=false \
            --output "type=image,name=$REG$svc:$v,push=true,oci-mediatypes=true" - >/dev/null 2>"$DT/build.err" \
        || stop "build $svc:$v failed: $(tail -3 "$DT/build.err" | tr '\n' ' ')"
      IMG[$svc:$v]="$(digest_of "$REG$svc:$v")"
      [[ "${IMG[$svc:$v]}" =~ ^sha256:[0-9a-f]{64}$ ]] || stop "no digest for $svc:$v"
      local mt; mt="$("$REAL" buildx imagetools inspect "$REG$svc:$v" | awk '/^MediaType:/ {print $2; exit}')"
      [ "$mt" = application/vnd.oci.image.manifest.v1+json ] || stop "$svc:$v is $mt, not a single OCI manifest"
    done
  done
  prune
}

# Check every Docker operation the cases rely on, and report ALL that fail at once.
preflight() {
  local o n p bad_ops="" r="${REG}intelligence"
  o="${IMG[intelligence:old]}"; n="${IMG[intelligence:new]}"
  "$REAL" buildx imagetools create --tag "$r:pf" "$r@$o" >/dev/null 2>&1 && [ "$(digest_of "$r:pf")" = "$o" ] \
    || bad_ops+=" [imagetools create cannot copy a tag in the local registry]"
  "$REAL" pull -q "$r:pf" >/dev/null 2>&1 && [ "$("$REAL" image inspect -f '{{.Id}}' "$r:pf" 2>/dev/null)" = "$o" ] \
    || bad_ops+=" [a tag pull does not give a local ID equal to the registry digest]"
  "$REAL" tag "$o" "$r:pf-id" >/dev/null 2>&1 || bad_ops+=" [docker tag by image ID fails]"
  "$REAL" buildx imagetools create --tag "$r:pf" "$r@$n" >/dev/null 2>&1
  "$REAL" pull -q "$r:pf" >/dev/null 2>&1
  "$REAL" rmi "$r:pf-id" >/dev/null 2>&1
  [ "$(ctr -n moby images ls -q "name==moby-dangling@$o,target.digest==$o")" = "moby-dangling@$o" ] \
    || bad_ops+=" [a tag pull did not make moby-dangling for the old image (F1)]"
  p="$(names_of "$n" | head -1)"
  { ctr -n moby images tag --local "$p" "moby-dangling@$n" >/dev/null 2>&1 || ctr -n moby images tag "$p" "moby-dangling@$n" >/dev/null 2>&1; } \
    && has_dangling "$n" || bad_ops+=" [ctr cannot make a dangling record]"
  ctr -n moby images rm "moby-dangling@$n" >/dev/null 2>&1 && ! has_dangling "$n" || bad_ops+=" [ctr cannot remove a record]"
  log "preflight records: $(ctr -n moby images ls -q | grep -c .) records; old image: $(names_of "$o" | tr '\n' ' ')"
  prune
  [ -z "$bad_ops" ] || stop "preflight failed:$bad_ops"
  ok "preflight: every Docker operation the cases use works on this daemon"
}

make_stack() {
  mkdir -p "$STACK/scripts" /var/lock /var/log
  printf 'services:\n' > "$STACK/docker-compose.production.yml"
  for svc in "${SVCS[@]}"; do
    printf '  %s:\n    image: %s%s:main\n' "$svc" "$REG" "$svc" >> "$STACK/docker-compose.production.yml"
  done
  cp "$DT/src/deploy-prod.sh" "$STACK/scripts/deploy-prod.sh"
  ( cd "$STACK" && git init -q -b main && git -c user.email=t@t -c user.name=t add -A \
      && git -c user.email=t@t -c user.name=t commit -qm stack \
      && git init -q --bare "$DT/origin.git" && git remote add origin "$DT/origin.git" \
      && git push -q origin main && git fetch -q origin ) || stop "stack repo setup failed"
  git -C "$STACK" rev-parse HEAD > "$DT/head"
  mkdir -p "$DT/bin" && cp "$DT/src/docker-wrapper.sh" "$DT/bin/docker" && chmod +x "$DT/bin/docker"
}

# ---- per case ----------------------------------------------------------------------------
# reset [tag|digest|elsewhere]: each service runs its OLD image; the registry then names NEW.
#   tag: OLD has only :main (tag-pulled). digest: also repo@OLD (as PR 4593 leaves it).
#   elsewhere: OLD has only its digest record and :main points at OTHER.
reset() {
  local how="${1:-tag}" svc
  ( cd "$STACK" && "$REAL" compose -f docker-compose.production.yml down --remove-orphans >/dev/null 2>&1 )
  prune
  : > "$DT/hooks"; : > "$DT/calls"; : > "$DT/out"; : > "$DT/pid"
  for svc in "${SVCS[@]}"; do
    "$REAL" buildx imagetools create --tag "$REG$svc:main" "$REG$svc@${IMG[$svc:old]}" >/dev/null 2>&1
    "$REAL" pull -q "$REG$svc:main" >/dev/null
    [ "$how" = tag ] || "$REAL" pull -q "$REG$svc@${IMG[$svc:old]}" >/dev/null
  done
  ( cd "$STACK" && "$REAL" compose -f docker-compose.production.yml up -d >/dev/null 2>&1 ) || stop "compose up failed in reset"
  for svc in "${SVCS[@]}"; do
    if [ "$how" = elsewhere ]; then
      "$REAL" pull -q "$REG$svc@${IMG[$svc:other]}" >/dev/null
      "$REAL" tag "${IMG[$svc:other]}" "$REG$svc:main"
    fi
    "$REAL" buildx imagetools create --tag "$REG$svc:main" --tag "$REG$svc:sha-$(cat "$DT/head")" "$REG$svc@${IMG[$svc:new]}" >/dev/null 2>&1
  done
  for svc in "${SVCS[@]}"; do [ "$(running "$svc")" = "${IMG[$svc:old]}" ] || stop "reset: $svc is not on its old image"; done
}

# deploy [VAR=value...]: runs the script under test (SUT) with the wrapper first in PATH; sets RC.
deploy() {
  ( cd "$STACK" && env PATH="$DT/bin:$PATH" REGISTRY_PREFIX="$REG" SKIP_PULL=1 LOCK_WAIT=5 HEALTH_WAIT=5 "$@" \
      bash "${SUT:-$STACK/scripts/deploy-prod.sh}" "${SERVICES_UNDER_TEST[@]}" ) >"$DT/out" 2>&1 &
  echo $! > "$DT/pid"
  wait $! 2>/dev/null
  RC=$?
}
hook() { printf '%s|%s|%s\n' "$1" "$2" "$3" >> "$DT/hooks"; }

# restart_ok <svc>: restart mode works for it, and keeps the image it was running.
restart_ok() {
  local before rc; before="$(running "$1")"
  ( cd "$STACK" && env DEPLOY_MODE=restart LOCK_WAIT=5 bash "$STACK/scripts/deploy-prod.sh" "$1" ) >"$DT/out.restart" 2>&1
  rc=$?
  [ "$rc" -eq 0 ] && [ "$(running "$1")" = "$before" ]
}
