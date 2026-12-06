#!/usr/bin/env bash
# The real Docker test must refuse to touch Docker anywhere but a throwaway GitHub-hosted
# runner. These checks run it with ONLY a recording stub `docker` in PATH: no real client,
# no socket, so nothing here can reach a Docker daemon.
#   run:  bash scripts/__tests__/deployProdRealDockerGuards.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUT="$HERE/deployProdRealDocker.test.sh"
FAILS=0
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
cat > "$T/bin/docker" <<EOF
#!/usr/bin/env bash
echo "docker \$*" >> "$T/calls"
case "\$1" in ps) cat "$T/names" 2>/dev/null; exit 0 ;; esac
exit 99
EOF
chmod +x "$T/bin/docker"
STUB_PATH="$T/bin:$PATH"
[ "$(PATH="$STUB_PATH" command -v docker)" = "$T/bin/docker" ] || { echo "FAIL  the stub is not the docker that would run"; exit 1; }

# Never run without proof that no real Docker can be reached.
for v in DOCKER_HOST DOCKER_CONTEXT CONTAINERD_ADDRESS; do [ -z "${!v:-}" ] || { echo "FAIL  $v is set; refusing to run"; exit 1; }; done

run() { # run <names on the stub's docker ps> [VAR=value...]
  printf '%s\n' "$1" > "$T/names"; shift
  : > "$T/calls"
  env -i PATH="$STUB_PATH" HOME="$T" "$@" bash "$SUT" > "$T/out" 2>&1
  RC=$?
}
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; FAILS=$((FAILS + 1)); sed 's/^/      /' "$T/out" "$T/calls"; fi; }
nodocker() { [ ! -s "$T/calls" ]; }
onlyps() { [ "$(cat "$T/calls")" = "docker ps -a --format {{.Names}}" ]; }

run ""
check "no GitHub variables: refused before any Docker command" '[ $RC -eq 2 ] && nodocker'
run "" GITHUB_ACTIONS=true
check "not a GitHub-hosted runner: refused before any Docker command" '[ $RC -eq 2 ] && nodocker'
run "" GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=self-hosted DEPLOY_REAL_DOCKER_TEST=throwaway-github-runner
check "a self-hosted runner: refused before any Docker command" '[ $RC -eq 2 ] && nodocker'
run "" GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted
check "without the test variable: refused before any Docker command" '[ $RC -eq 2 ] && nodocker'
run "" GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted DEPLOY_REAL_DOCKER_TEST=yes
check "with the wrong test value: refused before any Docker command" '[ $RC -eq 2 ] && nodocker'
run "accelerator-backend" GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted DEPLOY_REAL_DOCKER_TEST=throwaway-github-runner
check "an accelerator container exists: refused after one read-only list, nothing started" \
  '[ $RC -eq 2 ] && onlyps && grep -q "accelerator-" "$T/out"'
if [ -e /opt/colaberry-accelerator ]; then
  echo "FAIL  /opt/colaberry-accelerator exists here: these tests must not run on a real host"; FAILS=$((FAILS + 1))
fi
grep -q '^\[ ! -e /opt/colaberry-accelerator \] || refuse' "$SUT" \
  && echo "PASS  the production directory check comes before any Docker command" \
  || { echo "FAIL  the production directory check is missing"; FAILS=$((FAILS + 1)); }
[ "$(grep -n 'refuse "/opt/colaberry-accelerator' "$SUT" | cut -d: -f1)" -lt "$(grep -n '^NAMES=' "$SUT" | cut -d: -f1)" ] \
  && echo "PASS  ...and before the first docker call" || { echo "FAIL  the directory check is after a docker call"; FAILS=$((FAILS + 1)); }

echo
[ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
