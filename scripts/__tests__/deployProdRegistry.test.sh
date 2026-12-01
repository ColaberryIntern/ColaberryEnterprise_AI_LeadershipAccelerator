#!/usr/bin/env bash
# Tests for registry mode in scripts/deploy-prod.sh: only the image that was checked can go live.
# Stubs docker, git, flock, pgrep and sleep, so nothing touches a real stack or registry.
#   run:  bash scripts/__tests__/deployProdRegistry.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUT="$HERE/../deploy-prod.sh"
FAILS=0
SHA=1111111111111111111111111111111111111111
GOOD="sha256:$(printf 'a%.0s' $(seq 1 64))"
NGX="sha256:$(printf 'b%.0s' $(seq 1 64))"   # nginx's own image, so a mix-up between services shows
EVIL="sha256:$(printf 'e%.0s' $(seq 1 64))"
OLD="sha256:$(printf '0%.0s' $(seq 1 64))"
NGX_OLD="sha256:$(printf '9%.0s' $(seq 1 64))"

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; sed 's/^/      /' "$T/out"; fi; }

# A fake registry and host. The registry tags and the host's local tags are separate
# files, so a test can move one without the other, as a real publish would.
setup() {
  T="$(mktemp -d)"
  mkdir -p "$T/bin" "$T/stack" "$T/reg" "$T/local" "$T/run"
  : > "$T/calls"
  for s in backend nginx; do
    echo "$GOOD" > "$T/reg/$s.main"
    echo "$GOOD" > "$T/reg/$s.sha-$SHA"
    echo "$OLD" > "$T/local/$s"          # local :main before the deploy
    echo "$OLD" > "$T/run/$s"            # what the container runs
  done
  echo "$NGX" > "$T/reg/nginx.main"; echo "$NGX" > "$T/reg/nginx.sha-$SHA"
  echo "$NGX_OLD" > "$T/local/nginx"; echo "$NGX_OLD" > "$T/run/nginx"
  : > "$T/no_container"                  # services with no running container
  : > "$T/daemon_dies_at"                # "up" or "tag:<service>": Docker stops answering there
  echo 0 > "$T/daemon_back_after"        # failed calls before Docker answers again (0 = never)
  : > "$T/image_read_fails"              # "always", "after_up" or "empty_after_up"
  printf 'pgvector/pgvector:pg15\nrepo/backend:main\nrepo/nginx:main\n' > "$T/images"
  echo 0 > "$T/pull_rc"; echo 0 > "$T/tag_rc"; echo 0 > "$T/up_rc"
  : > "$T/pull_fails_for"                # a service whose pull fails
  : > "$T/tag_fails_for"                 # a service whose tag fails
  : > "$T/hijack.backend"; : > "$T/hijack.nginx"  # local tag another process sets just before `up`
  echo running > "$T/status"             # container state after `up`
  echo 0 > "$T/lookup_rc"; echo 0 > "$T/config_rc"
  : > "$T/inspect_fails"
  printf 'Name:      %%s\nMediaType: x\nDigest:    %%s\n' > "$T/report"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$T/bin/sleep"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$T/bin/flock"
  printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin/pgrep"
  cat > "$T/bin/git" <<EOF
#!/usr/bin/env bash
case "\$1" in rev-parse) echo $SHA ;; esac
exit 0
EOF
  cat > "$T/bin/docker" <<EOF
#!/usr/bin/env bash
echo "docker \$*" >> "$T/calls"
last="\${@: -1}"
svc_of() { local x="\${1#repo/}"; x="\${x%%@*}"; echo "\${x%%:*}"; }
if [ -f "$T/daemon_down" ]; then
  left="\$(cat "$T/daemon_back_after")"
  [ "\$left" = 1 ] && rm "$T/daemon_down"
  [ "\$left" -gt 0 ] && echo \$((left - 1)) > "$T/daemon_back_after"
  echo "Cannot connect to the Docker daemon" >&2; exit 1
fi
case "\$*" in
  "buildx imagetools inspect "*)
    f="$T/reg/\$(svc_of "\$last").\${last##*:}"
    [ -f "\$f" ] || { echo "ERROR: \$last: not found" >&2; exit 1; }
    printf "\$(cat "$T/report")\n" "\$last" "\$(cat "\$f")"
    [ "\$(cat "$T/lookup_rc")" = 0 ] || exit 1
    # A publish that lands right after :main is checked: the race this mode must survive.
    case "\$last" in *:main) [ ! -f "$T/publish_after_check" ] || echo $EVIL > "\$f" ;; esac ;;
  *" config --images "*) cat "$T/images"; exit "\$(cat "$T/config_rc")" ;;
  # Old behavior: pulling :main takes whatever the registry's tag says now.
  "compose "*" pull "*) for s in backend nginx; do cp "$T/reg/\$s.main" "$T/local/\$s"; done ;;
  "pull "*)
    s="\$(svc_of "\$last")"
    grep -Fxq -- "\$s" "$T/pull_fails_for" && exit 1
    exit 0 ;;
  "image inspect "*:main) cat "$T/local/\$(svc_of "\$last")" ;;
  "image inspect "*) [ ! -s "$T/inspect_fails" ] || exit 1; echo "\${last##*@}" ;;
  "tag "*) [ "\$(cat "$T/tag_rc")" = 0 ] || exit 1
    if [ -f "$T/tag_fails_after_up" ] && [ -f "$T/up_ran" ]; then exit 1; fi
    if [ "\$(cat "$T/daemon_dies_at")" = "tag:\$(svc_of "\$3")" ]; then touch "$T/daemon_down"; exit 1; fi
    ! grep -Fxq -- "\$(svc_of "\$3")" "$T/tag_fails_for" || exit 1
    echo "\$2" > "$T/local/\$(svc_of "\$3")" ;;
  *" up -d "*)
    for s in backend nginx; do [ ! -s "$T/hijack.\$s" ] || cp "$T/hijack.\$s" "$T/local/\$s"; done
    touch "$T/up_ran"
    if [ "\$(cat "$T/daemon_dies_at")" = up ]; then touch "$T/daemon_down"; exit 1; fi
    [ ! -f "$T/up_does_nothing" ] || exit 0
    # up_rc 1 fails before replacing anything; 2 fails after replacing the containers.
    [ "\$(cat "$T/up_rc")" != 1 ] || exit 1
    case "\$*" in *backend*) cp "$T/local/backend" "$T/run/backend" ;; esac
    case "\$*" in *nginx*) cp "$T/local/nginx" "$T/run/nginx" ;; esac
    exit "\$(cat "$T/up_rc")" ;;
  *" ps -q "*) [ ! -f "$T/ps_fails" ] || exit 1
    grep -Fxq -- "\$last" "$T/no_container" || echo "ctr-\$last" ;;
  "inspect -f {{.Image}} "*)
    case "\$(cat "$T/image_read_fails")" in
      always) exit 1 ;;
      after_up) [ ! -f "$T/up_ran" ] || exit 1 ;;
      empty_after_up) [ ! -f "$T/up_ran" ] || exit 0 ;;
    esac
    cat "$T/run/\${last#ctr-}" ;;
  "inspect -f {{.Config.Image}} "*) echo "repo/\${last#ctr-}:main" ;;
  "inspect -f {{.State.Status}} "*) cat "$T/status" ;;
esac
EOF
  chmod +x "$T/bin/"*
}

# run <EXPECT_DIGEST> [service...] ; sets RC, output in $T/out
# "" leaves EXPECT_DIGEST unset. EMPTY sets it to nothing, like a failed lookup would.
run() {
  local expect="$1"; shift
  local pin=(-u EXPECT_DIGEST)
  case "$expect" in '') ;; EMPTY) pin=(EXPECT_DIGEST=) ;; *) pin=("EXPECT_DIGEST=$expect") ;; esac
  env "${pin[@]}" PATH="$T/bin:$PATH" STACK_DIR="$T/stack" LOCK_FILE="$T/lock" REGISTRY_DEPLOY_LOG="$T/registry.log" \
    REGISTRY_PREFIX=repo/ DEPLOY_MODE="${MODE:-registry}" DRY_RUN="${DRY:-0}" SKIP_PULL=1 \
    bash "$SUT" "$@" > "$T/out" 2>&1
  RC=$?
}
called() { grep -qF -- "$1" "$T/calls"; }
said() { grep -qF -- "$1" "$T/out"; }
untouched() { ! called " up -d " && ! called "docker tag" && [ "$(cat "$T/local/backend")" = "$OLD" ] && [ "$(cat "$T/run/backend")" = "$OLD" ]; }

setup; run "" backend
check "a normal deploy runs the verified image" \
  '[ $RC -eq 0 ] && [ "$(cat "$T/run/backend")" = "$GOOD" ] && said "backend: running the verified image"'
check "pulls the checked digest, never a tag" \
  'called "docker pull repo/backend@$GOOD" && ! called "docker pull repo/backend:" && ! called " pull backend"'
check "recreates with no pull and no build" 'called "up -d --no-deps --no-build --pull never backend"'
check "a successful deploy is recorded" '[ "$(wc -l < "$T/registry.log")" -eq 1 ]'

run "" backend
check "running it twice gives the same result" '[ $RC -eq 0 ] && [ "$(cat "$T/run/backend")" = "$GOOD" ]'

setup; touch "$T/publish_after_check"; run "" backend
check "THE RACE: an image published after the check never goes live" \
  '[ $RC -eq 0 ] && [ "$(cat "$T/reg/backend.main")" = "$EVIL" ] && [ "$(cat "$T/run/backend")" = "$GOOD" ]'

setup; echo "$EVIL" > "$T/reg/backend.main"; run "" backend
check "refuses when :main is another image" '[ $RC -ne 0 ] && said "does not match" && untouched && ! called "docker pull"'

setup; rm "$T/reg/backend.sha-$SHA"; run "" backend
check "refuses, and says why, when this commit has no image" '[ $RC -ne 0 ] && said "CI has not published" && untouched'

setup; rm "$T/reg/backend.main"; run "" backend
check "refuses, and says why, when :main is missing" '[ $RC -ne 0 ] && said "cannot be compared" && untouched'

setup; rm "$T/reg/backend.main" "$T/reg/backend.sha-$SHA"; run "" backend
check "two missing tags never count as a match" '[ $RC -ne 0 ] && ! said ":main matches" && untouched'

setup; : > "$T/reg/backend.main"; : > "$T/reg/backend.sha-$SHA"; run "" backend
check "two empty digests never count as a match" '[ $RC -ne 0 ] && ! said ":main matches" && untouched'

setup; echo "sha256:abc" > "$T/reg/backend.main"; echo "sha256:abc" > "$T/reg/backend.sha-$SHA"; run "" backend
check "two malformed digests never count as a match" '[ $RC -ne 0 ] && ! said ":main matches" && untouched'

setup; printf 'Name: %%s\nDigest:    %%s\nDigest:    sha256:other\n' > "$T/report"; run "" backend
check "refuses a report with more than one top-level digest" '[ $RC -ne 0 ] && untouched'

setup; printf 'Name: %%s\nDigest:    %%s\nManifests:\n  Digest:    sha256:child\n' > "$T/report"; run "" backend
check "ignores indented child entries in a report" '[ $RC -eq 0 ] && [ "$(cat "$T/run/backend")" = "$GOOD" ]'

setup; echo nginx > "$T/pull_fails_for"; run "" backend nginx
check "a failed second pull changes no tag and no container" '[ $RC -ne 0 ] && said "could not pull" && untouched'

setup; echo 1 > "$T/inspect_fails"; run "" backend
check "refuses when the pulled image cannot be read" '[ $RC -ne 0 ] && said "cannot read the pulled image" && untouched'

setup; echo 1 > "$T/tag_rc"; run "" backend
check "a failed tag replaces no container, says what to check, and gives no false warning" \
  '[ $RC -ne 0 ] && said "This script replaced no container" && said "a service marked TAG NOT CONFIRMED" && ! said "backend: TAG NOT CONFIRMED" && [ "$(cat "$T/local/backend")" = "$OLD" ] && ! called " up -d "'

setup; echo nginx > "$T/tag_fails_for"; run "" backend nginx
check "when the second tag fails, the first one is put back on the running image" \
  '[ $RC -ne 0 ] && called "docker tag $GOOD repo/backend:main" && [ "$(cat "$T/local/backend")" = "$OLD" ] && ! called " up -d "'

setup; printf 'repo/backend:other\n' > "$T/images"; run "" backend
check "refuses when compose does not use the verified tag" '[ $RC -ne 0 ] && said "does not run backend" && untouched && ! called "docker pull"'

setup; echo 1 > "$T/lookup_rc"; run "" backend
check "refuses a lookup that prints a digest but fails" '[ $RC -ne 0 ] && said "registry did not answer" && untouched'

setup; echo 1 > "$T/config_rc"; run "" backend
check "refuses when the compose config cannot be read" '[ $RC -ne 0 ] && said "cannot read the compose config" && untouched'

setup; printf 'repo/backend:main-old\n' > "$T/images"; run "" backend
check "matches the whole compose image name, not part of it" '[ $RC -ne 0 ] && said "does not run backend" && untouched'

grep -q 'timeout 60 docker buildx imagetools inspect' "$SUT" \
  && pass "registry lookups have a time limit" || fail "registry lookups have a time limit"

setup; echo "$EVIL" > "$T/hijack.nginx"; run "" backend nginx
check "the running-image check covers every service, not just the first" \
  '[ $RC -ne 0 ] && said "backend: running the verified image" && said "nginx: on an UNEXPECTED image" && [ ! -e "$T/registry.log" ]'

setup; echo "$EVIL" > "$T/hijack.backend"; echo restarting > "$T/status"; run "" backend
check "still warns about an unexpected image when the container is not running" \
  '[ $RC -ne 0 ] && said "UNREVIEWED CODE MAY BE LIVE" && said "services are not running"'

setup; echo "$EVIL" > "$T/hijack.backend"; echo 2 > "$T/up_rc"; run "" backend
check "still warns about an unexpected image when compose fails after replacing it" \
  '[ $RC -ne 0 ] && said "UNREVIEWED CODE MAY BE LIVE" && said "build/up failed"'

setup; echo "$EVIL" > "$T/hijack.backend"; run "" backend
check "a local tag moved before the recreate is reported, not recorded as a success" \
  '[ $RC -ne 0 ] && said "UNREVIEWED CODE MAY BE LIVE" && [ ! -e "$T/registry.log" ]'

setup; echo 1 > "$T/up_rc"; run "" backend
check "when compose fails first, says the old image is still running, with no false alarm" \
  '[ $RC -ne 0 ] && said "build/up failed" && said "still on the image from before" && ! said "UNREVIEWED" && [ ! -e "$T/registry.log" ]'
# Otherwise the nightly cleanup could delete the running image, which restart mode needs.
check "when compose fails first, the local tag is put back on the running image" \
  'called "docker tag $GOOD repo/backend:main" && [ "$(cat "$T/local/backend")" = "$OLD" ] && said "now points to that image" && ! said "backend: TAG NOT CONFIRMED"'

setup; echo 2 > "$T/up_rc"; run "" backend
check "when compose fails after the replacement, the new image keeps the tag" \
  '[ $RC -ne 0 ] && said "backend: running the verified image" && [ "$(cat "$T/local/backend")" = "$GOOD" ]'

setup; run "" backend nginx
check "with two services, both run their verified image" \
  '[ $RC -eq 0 ] && [ "$(cat "$T/run/backend")" = "$GOOD" ] && [ "$(cat "$T/run/nginx")" = "$NGX" ]'

setup; echo "$EVIL" > "$T/reg/nginx.main"; run "" backend nginx
check "checks every service before pulling any" '[ $RC -ne 0 ] && untouched && ! called "docker pull"'

setup; run "backend:$GOOD" backend nginx
check "EXPECT_DIGEST allows the reviewed image, and says it matched" '[ $RC -eq 0 ] && said "backend: matches EXPECT_DIGEST" && [ "$(cat "$T/run/backend")" = "$GOOD" ]'

setup; echo "$EVIL" > "$T/reg/backend.main"; echo "$EVIL" > "$T/reg/backend.sha-$SHA"; run "backend:$GOOD" backend
check "EXPECT_DIGEST refuses a rebuild of the same commit" \
  '[ $RC -ne 0 ] && said "not the image named in EXPECT_DIGEST" && untouched && ! called "docker pull"'

setup; echo "$EVIL" > "$T/reg/nginx.main"; echo "$EVIL" > "$T/reg/nginx.sha-$SHA"; run "nginx:$GOOD" backend nginx
check "EXPECT_DIGEST is checked for a service that is not first" '[ $RC -ne 0 ] && untouched && ! called "docker pull"'

for bad in "$GOOD" "backend:sha256:abc" "backend:$GOOD extra"; do
  setup; run "$bad" backend
  check "refuses a malformed EXPECT_DIGEST (${bad:0:22})" '[ $RC -ne 0 ] && said "must be service:sha256" && [ ! -s "$T/calls" ]'
done

setup; run "nginx:$GOOD" backend
check "refuses EXPECT_DIGEST for a service that is not being deployed" '[ $RC -ne 0 ] && said "not being deployed" && [ ! -s "$T/calls" ]'

for m in registry build; do
  setup; MODE=$m run EMPTY backend
  check "refuses EXPECT_DIGEST that is set but empty ($m mode)" '[ $RC -ne 0 ] && said "EXPECT_DIGEST is" && [ ! -s "$T/calls" ]'
done

setup; MODE=build run "backend:$GOOD" backend
check "refuses EXPECT_DIGEST in build mode, which would ignore it" '[ $RC -ne 0 ] && said "only checked with DEPLOY_MODE=registry" && [ ! -s "$T/calls" ]'

# Restart is the emergency stop, so a leftover variable must never block it.
for v in EMPTY garbage "backend:$GOOD" "nginx:$GOOD"; do
  setup; MODE=restart run "$v" backend
  check "restart mode warns about EXPECT_DIGEST but still restarts (${v:0:12})" \
    '[ $RC -eq 0 ] && said "WARNING: EXPECT_DIGEST is NOT checked" && called "--force-recreate backend" && ! called "imagetools"'
done

setup; DRY=1 run "backend:$EVIL" backend
check "a dry run says the digest was NOT compared" \
  '[ $RC -eq 0 ] && said "EXPECT_DIGEST was NOT compared" && said "images were NOT checked" && ! said "; guards passed" && [ ! -s "$T/calls" ]'

setup; DRY=1 run EMPTY backend
check "a dry run refuses a set-but-empty digest" '[ $RC -ne 0 ] && said "set but empty"'

# --- Docker stops answering, or the running image cannot be read -------------------
setup; echo up > "$T/daemon_dies_at"; run "" backend
check "Docker lost during the recreate: says the tag was not put back, and why it matters" \
  '[ $RC -ne 0 ] && said "build/up failed" && said "was NOT put back and may point to the new image" && said "backend: TAG NOT CONFIRMED" && said "an emergency restart needs it" && ! said "now points to that image"'
check "Docker lost during the recreate: never guesses a tag, and gives up after three tries" \
  '[ "$(cat "$T/local/backend")" = "$GOOD" ] && ! called "docker tag $OLD" && [ "$(grep -c " ps -q backend" "$T/calls")" -eq 4 ]'

setup; echo tag:nginx > "$T/daemon_dies_at"; run "" backend nginx
check "Docker lost at the second tag: warns about both services, and claims nothing about tags" \
  '[ $RC -ne 0 ] && said "backend: TAG NOT CONFIRMED" && said "nginx: TAG NOT CONFIRMED" && said "a service marked TAG NOT CONFIRMED may have its tag on the new image" && ! said "now points to" && ! said "whether each local tag was put back" && ! called " up -d " && [ "$(cat "$T/local/backend")" = "$GOOD" ]'

setup; echo up > "$T/daemon_dies_at"; echo 2 > "$T/daemon_back_after"; run "" backend
check "Docker comes back in time: the tag is put back, with no warning" \
  '[ $RC -ne 0 ] && said "still on the image from before" && said "now points to that image" && ! said "TAG NOT CONFIRMED" && [ "$(cat "$T/local/backend")" = "$OLD" ]'

for how in after_up empty_after_up; do
  setup; echo $how > "$T/image_read_fails"; run "" backend
  check "compose succeeds but the running image cannot be read ($how): fails and is not recorded" \
    '[ $RC -ne 0 ] && said "cannot confirm that every service" && said "TAG NOT CONFIRMED" && [ ! -e "$T/registry.log" ]'
done

setup; echo always > "$T/image_read_fails"; run "" backend
check "stops before any tag changes when the current image cannot be read" \
  '[ $RC -ne 0 ] && said "No tag or container was changed" && untouched'

# A failed lookup is not "no container": that would let the deploy go on blind.
setup; touch "$T/ps_fails"; run "" backend
check "stops before any tag changes when Docker cannot say whether a container is running" \
  '[ $RC -ne 0 ] && said "cannot read which image backend is running. No tag or container was changed" && untouched'

setup; echo nginx > "$T/no_container"; run "" backend nginx
check "a service with no container gets past the first read, then fails the running check" \
  '[ $RC -ne 0 ] && called " up -d " && said "nginx: cannot confirm" && said "services are not running"'

setup; echo backend > "$T/no_container"; echo 1 > "$T/up_rc"; run "" backend
check "a failed first deploy warns instead of raising a false alarm about unreviewed code" \
  '[ $RC -ne 0 ] && said "no running container, or Docker did not answer" && said "TAG NOT CONFIRMED" && ! said "UNREVIEWED"'

setup; touch "$T/up_does_nothing"; run "" backend
check "compose succeeds but replaces nothing: fails, is not recorded, and puts the tag back" \
  '[ $RC -ne 0 ] && said "still on the image from before" && [ "$(cat "$T/local/backend")" = "$OLD" ] && [ ! -e "$T/registry.log" ]'

setup; echo 1 > "$T/up_rc"; run "" backend nginx
check "each service is compared with, and tagged to, its own old image" \
  '[ $RC -ne 0 ] && ! said "UNREVIEWED" && [ "$(cat "$T/local/backend")" = "$OLD" ] && [ "$(cat "$T/local/nginx")" = "$NGX_OLD" ]'

setup; echo "$GOOD" > "$T/run/backend"; echo "$EVIL" > "$T/hijack.backend"; echo 1 > "$T/up_rc"; run "" backend
check "same-image deploy fails after another process moves the tag: the tag returns to the running image" \
  '[ $RC -ne 0 ] && said "backend: running the verified image" && [ "$(cat "$T/local/backend")" = "$GOOD" ]'

setup; echo "$GOOD" > "$T/run/backend"; echo "$EVIL" > "$T/hijack.backend"; echo 1 > "$T/up_rc"; touch "$T/tag_fails_after_up"; run "" backend
check "the verified image is running but its tag cannot be put back: warns" \
  '[ $RC -ne 0 ] && said "backend: running the verified image" && said "backend: TAG NOT CONFIRMED" && [ "$(cat "$T/local/backend")" = "$EVIL" ]'

setup; echo 1 > "$T/up_rc"; touch "$T/tag_fails_after_up"; run "" backend
check "the old image is running but its tag cannot be put back: warns" \
  '[ $RC -ne 0 ] && said "still on the image from before" && said "backend: TAG NOT CONFIRMED" && ! said "now points to" && [ "$(cat "$T/local/backend")" = "$GOOD" ]'

setup; echo "$EVIL" > "$T/hijack.backend"; echo 2 > "$T/up_rc"; run "" backend
check "an unexpected image also gets the tag warning, and its tag is left alone" \
  '[ $RC -ne 0 ] && said "UNREVIEWED CODE MAY BE LIVE" && said "backend: TAG NOT CONFIRMED" && [ "$(cat "$T/local/backend")" = "$EVIL" ]'

setup; run "" backend
check "a successful deploy prints no tag warning, and tags only once" \
  '[ $RC -eq 0 ] && ! said "TAG NOT CONFIRMED" && [ "$(grep -c "^docker tag" "$T/calls")" -eq 1 ]'

echo
[ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
