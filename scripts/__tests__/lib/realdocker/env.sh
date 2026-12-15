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
. "$(dirname "${BASH_SOURCE[0]}")/regtag.sh"
BUSYBOX='busybox@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec'
REGISTRY_IMG='registry@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373'
SERVICES_UNDER_TEST=(intelligence nginx)
FAILS=0
declare -A IMG   # IMG[svc:version] = digest

log() { printf '%s\n' "$*"; }
ok() { printf 'PASS  %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; FAILS=$((FAILS + 1)); }
stop() { printf 'STOP  %s\n' "$*" >&2; exit 2; }   # stderr: visible even inside a redirected function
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
  for t in bash git flock timeout pgrep sha256sum script mkfifo; do command -v "$t" >/dev/null || stop "missing $t"; done
  script --version 2>&1 | grep -q util-linux || stop "script is not util-linux script (R8 needs a real terminal)"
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

recs() { names_of "$1" | tr '\n' ' '; }

# F1 diagnostic (the owner's one-off approval after run 4). The old image's records are read
# RIGHT AFTER the pull that moves a tag away from it, before any cleanup, in three shapes:
#   only:   the moved tag is the old image's only record
#   second: the old image also has a second tag (the running image keeps :main in the design)
#   local:  as second, but the moved tag was made locally with docker tag (the design's step 3)
# Each shape starts from an empty image store. Returns 0 only if moby-dangling@old exists.
f1_case() { # f1_case <shape>
  local shape="$1" svc=intelligence r="${REG}intelligence" t="f1-$1" since o n
  o="${IMG[$svc:old]}"; n="${IMG[$svc:new]}"
  prune
  log "F1 $shape: start: [$(recs "$o")]"
  since="$(date +%s)"
  case "$shape" in
    only)   reg_tag "$svc" "$o" "$t" && "$REAL" pull -q "$r:$t" >/dev/null ;;
    second) reg_tag "$svc" "$o" "$t" && "$REAL" pull -q "$r:$t" >/dev/null && "$REAL" tag "$o" "$r:f1-keep" ;;
    local)  reg_tag "$svc" "$o" f1-src && "$REAL" pull -q "$r:f1-src" >/dev/null && "$REAL" tag "$o" "$r:$t" ;;
  esac || { log "F1 $shape: setup failed"; return 1; }
  log "F1 $shape: before the pull: [$(recs "$o")]"
  reg_tag "$svc" "$n" "$t" && "$REAL" pull -q "$r:$t" >/dev/null || { log "F1 $shape: the pull failed"; return 1; }
  log "F1 $shape: right after the pull: [$(recs "$o")]"
  local now=0; has_dangling "$o" && now=1
  sleep 2
  log "F1 $shape: 2s later: [$(recs "$o")]"
  log "F1 $shape: image events: $("$REAL" events --since "$since" --until "$(date +%s)" --filter type=image \
        --format '{{.Action}} {{.Actor.ID}} {{index .Actor.Attributes "name"}}' 2>&1 | tr '\n' ';')"
  [ "$now" -eq 1 ]
}

# Check every Docker operation the cases rely on, and report ALL that fail at once.
preflight() {
  local o n p bad_ops="" r="${REG}intelligence" s f1_bad=""
  o="${IMG[intelligence:old]}"; n="${IMG[intelligence:new]}"
  reg_tag intelligence "$o" pf && [ "$(digest_of "$r:pf")" = "$o" ] \
    || bad_ops+=" [the registry API cannot copy a tag]"
  "$REAL" pull -q "$r:pf" >/dev/null 2>&1 && [ "$("$REAL" image inspect -f '{{.Id}}' "$r:pf" 2>/dev/null)" = "$o" ] \
    || bad_ops+=" [a tag pull does not give a local ID equal to the registry digest]"
  "$REAL" tag "$o" "$r:pf-id" >/dev/null 2>&1 || bad_ops+=" [docker tag by image ID fails]"
  for s in only second local; do f1_case "$s" || f1_bad+=" $s"; done
  [ -z "$f1_bad" ] || bad_ops+=" [F1: no moby-dangling for the old image right after the pull, in shape(s):$f1_bad]"
  reg_tag intelligence "$n" pf && "$REAL" pull -q "$r:pf" >/dev/null 2>&1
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
  : > "$DT/hooks"; : > "$DT/calls"; : > "$DT/out"; : > "$DT/pid"; : > "$DT/stderr"; rm -f "$DT/deploys.log"
  for svc in "${SVCS[@]}"; do
    reg_tag "$svc" "${IMG[$svc:old]}" main || stop "cannot set the registry's $svc:main"
    "$REAL" pull -q "$REG$svc:main" >/dev/null
    [ "$how" = tag ] || "$REAL" pull -q "$REG$svc@${IMG[$svc:old]}" >/dev/null
  done
  ( cd "$STACK" && "$REAL" compose -f docker-compose.production.yml up -d >/dev/null 2>&1 ) || stop "compose up failed in reset"
  for svc in "${SVCS[@]}"; do
    if [ "$how" = elsewhere ]; then
      "$REAL" pull -q "$REG$svc@${IMG[$svc:other]}" >/dev/null
      "$REAL" tag "${IMG[$svc:other]}" "$REG$svc:main"
    fi
    reg_tag "$svc" "${IMG[$svc:new]}" main "sha-$(cat "$DT/head")" || stop "cannot publish $svc's new image"
  done
  for svc in "${SVCS[@]}"; do [ "$(running "$svc")" = "${IMG[$svc:old]}" ] || stop "reset: $svc is not on its old image"; done
}

# deploy [VAR=value...]: runs the script under test (SUT) with the wrapper first in PATH; sets RC.
# `exec` makes $DT/pid the deploy script itself, so `kill` reaches the script and nothing else.
#   VIA=reader: output goes through a reader process that a hook can kill (close_reader).
#   VIA=tty:    under util-linux `script`, so the deploy is a terminal's foreground group (kill_group).
# A successful deploy appends to $DT/deploys.log (the script's REGISTRY_DEPLOY_LOG).
deploy() {
  local mode="${VIA:-plain}" extra=""; READER=""
  [ "$#" -eq 0 ] || extra="$(printf '%q ' "$@")"   # never an empty word: env would run it as the command
  printf 'cd %q && exec env PATH=%q REGISTRY_PREFIX=%q REGISTRY_DEPLOY_LOG=%q SKIP_PULL=1 LOCK_WAIT=5 HEALTH_WAIT=5 %s bash %q %s\n' \
    "$STACK" "$DT/bin:$PATH" "$REG" "$DT/deploys.log" "$extra" "${SUT:-$STACK/scripts/deploy-prod.sh}" \
    "${SERVICES_UNDER_TEST[*]}" > "$DT/run.sh"
  case "$mode" in
    plain) bash "$DT/run.sh" >"$DT/out" 2>&1 & echo $! > "$DT/pid"; wait $! 2>/dev/null; RC=$? ;;
    reader)
      rm -f "$DT/fifo"; mkfifo "$DT/fifo"
      cat "$DT/fifo" > "$DT/out" & echo $! > "$DT/reader"
      bash "$DT/run.sh" >"$DT/fifo" 2>&1 & echo $! > "$DT/pid"; wait $! 2>/dev/null; RC=$?
      # Whether the reader was still there when the script ended: a reader that went away
      # without close_reader would make the case test something other than its named point.
      if command kill -0 "$(cat "$DT/reader")" 2>/dev/null; then READER=alive
        command kill "$(cat "$DT/reader")" 2>/dev/null; wait "$(cat "$DT/reader")" 2>/dev/null
      else wait "$(cat "$DT/reader")" 2>/dev/null; READER="gone (reader exit $?)"; fi ;;
    tty)
      # stdin stays open (a sleeping writer) so `script` waits for the deploy, not for stdin's end.
      sleep 300 | script -qefc "bash $DT/run.sh" /dev/null >"$DT/out" 2>&1 & local s=$!
      wait "$s" 2>/dev/null; RC=$?
      pkill -P $$ -x sleep 2>/dev/null; true ;;
    *) stop "unknown deploy mode $mode" ;;
  esac
  wait_quiet
}
# Docker clients the script started can outlive a killed script. Wait for them (at most 20s),
# so every check reads the state they leave.
wait_quiet() {
  local i
  for i in $(seq 1 100); do pgrep -f "$DT/bin/docker" >/dev/null || return 0; sleep 0.2; done
  log "      note: a docker client was still running after 20s"
}
recorded() { [ -s "$DT/deploys.log" ]; }   # the deploy recorded itself as a success
hook() { printf '%s|%s|%s\n' "$1" "$2" "$3" >> "$DT/hooks"; }

# restart_ok <svc>: restart mode works for it, and keeps the image it was running.
restart_ok() {
  local before rc; before="$(running "$1")"
  ( cd "$STACK" && env DEPLOY_MODE=restart LOCK_WAIT=5 bash "$STACK/scripts/deploy-prod.sh" "$1" ) >"$DT/out.restart" 2>&1
  rc=$?
  [ "$rc" -eq 0 ] && [ "$(running "$1")" = "$before" ]
}
# restart_hooked <svc>: restart mode with the wrapper first in PATH, so hooks can act; sets RC.
restart_hooked() {
  ( cd "$STACK" && exec env PATH="$DT/bin:$PATH" DEPLOY_MODE=restart LOCK_WAIT=5 bash "$STACK/scripts/deploy-prod.sh" "$1" ) >"$DT/out.restart" 2>&1
  RC=$?
  wait_quiet
}
