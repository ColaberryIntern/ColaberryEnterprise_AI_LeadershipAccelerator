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
EVIL="sha256:$(printf 'e%.0s' $(seq 1 64))"
OLD="sha256:$(printf '0%.0s' $(seq 1 64))"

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
  printf 'pgvector/pgvector:pg15\nrepo/backend:main\nrepo/nginx:main\n' > "$T/images"
  echo 0 > "$T/pull_rc"; echo 0 > "$T/tag_rc"; echo 0 > "$T/up_rc"
  : > "$T/pull_fails_for"                # a service whose pull fails
  : > "$T/hijack"                        # local tag another process sets just before `up`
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
case "\$*" in
  "buildx imagetools inspect "*)
    f="$T/reg/\$(svc_of "\$last").\${last##*:}"
    [ -f "\$f" ] || { echo "ERROR: \$last: not found" >&2; exit 1; }
    printf "\$(cat "$T/report")\n" "\$last" "\$(cat "\$f")"
    # A publish that lands right after :main is checked: the race this mode must survive.
    case "\$last" in *:main) [ ! -f "$T/publish_after_check" ] || echo $EVIL > "\$f" ;; esac ;;
  *" config --images "*) cat "$T/images" ;;
  # Old behavior: pulling :main takes whatever the registry's tag says now.
  "compose "*" pull "*) for s in backend nginx; do cp "$T/reg/\$s.main" "$T/local/\$s"; done ;;
  "pull "*)
    s="\$(svc_of "\$last")"
    grep -Fxq -- "\$s" "$T/pull_fails_for" && exit 1
    exit 0 ;;
  "image inspect "*) [ ! -s "$T/inspect_fails" ] || exit 1; echo "\${last##*@}" ;;
  "tag "*) [ "\$(cat "$T/tag_rc")" = 0 ] || exit 1; echo "\$2" > "$T/local/\$(svc_of "\$3")" ;;
  *" up -d "*)
    [ -s "$T/hijack" ] && cp "$T/hijack" "$T/local/backend"
    [ "\$(cat "$T/up_rc")" = 0 ] || exit 1
    case "\$*" in *backend*) cp "$T/local/backend" "$T/run/backend" ;; esac
    case "\$*" in *nginx*) cp "$T/local/nginx" "$T/run/nginx" ;; esac ;;
  *" ps -q "*) echo "ctr-\$last" ;;
  "inspect -f {{.Image}} "*) cat "$T/run/\${last#ctr-}" ;;
  "inspect -f {{.State.Status}} "*) echo running ;;
esac
EOF
  chmod +x "$T/bin/"*
}

# run <EXPECT_DIGEST> [service...] ; sets RC, output in $T/out
run() {
  local expect="$1"; shift
  PATH="$T/bin:$PATH" STACK_DIR="$T/stack" LOCK_FILE="$T/lock" REGISTRY_DEPLOY_LOG="$T/registry.log" \
    REGISTRY_PREFIX=repo/ DEPLOY_MODE="${MODE:-registry}" EXPECT_DIGEST="$expect" SKIP_PULL=1 \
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
check "a failed tag replaces no container" '[ $RC -ne 0 ] && said "No container was replaced" && ! called " up -d "'

setup; printf 'repo/backend:other\n' > "$T/images"; run "" backend
check "refuses when compose does not use the verified tag" '[ $RC -ne 0 ] && said "does not run backend" && untouched && ! called "docker pull"'

setup; echo "$EVIL" > "$T/hijack"; run "" backend
check "a local tag moved before the recreate is reported, not recorded as a success" \
  '[ $RC -ne 0 ] && said "UNREVIEWED CODE MAY BE LIVE" && [ ! -e "$T/registry.log" ]'

setup; echo 1 > "$T/up_rc"; run "" backend
check "fails when compose fails" '[ $RC -ne 0 ] && said "build/up failed" && [ ! -e "$T/registry.log" ]'

setup; run "" backend nginx
check "with two services, both run their verified image" \
  '[ $RC -eq 0 ] && [ "$(cat "$T/run/backend")" = "$GOOD" ] && [ "$(cat "$T/run/nginx")" = "$GOOD" ]'

setup; echo "$EVIL" > "$T/reg/nginx.main"; run "" backend nginx
check "checks every service before pulling any" '[ $RC -ne 0 ] && untouched && ! called "docker pull"'

setup; run "backend:$GOOD" backend nginx
check "EXPECT_DIGEST allows the reviewed image" '[ $RC -eq 0 ] && [ "$(cat "$T/run/backend")" = "$GOOD" ]'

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

for m in build restart; do
  setup; MODE=$m run "backend:$GOOD" backend
  check "refuses EXPECT_DIGEST in $m mode, which would ignore it" '[ $RC -ne 0 ] && said "only checked with DEPLOY_MODE=registry" && [ ! -s "$T/calls" ]'
done

echo
[ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
