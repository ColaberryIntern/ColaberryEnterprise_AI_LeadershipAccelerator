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
[ -f "$T/allok" ] && exit 0   # the planned-commands case: every command "succeeds", none runs
exit 99
EOF
chmod +x "$T/bin/docker"
# git is stubbed too, so a copy of this folder outside a repository can still be checked.
printf '#!/usr/bin/env bash\necho "git $*" >> "%s/calls.git"\necho "# stub of an older deploy-prod.sh"\n' "$T" > "$T/bin/git"
chmod +x "$T/bin/git"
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
run "" RUNNER_ENVIRONMENT=github-hosted DEPLOY_REAL_DOCKER_TEST=throwaway-github-runner
check "no GitHub variables (only GITHUB_ACTIONS missing, the rest set): refused before any Docker command" '[ $RC -eq 2 ] && nodocker'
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

# Planned commands: with every check passed and a stub that answers 0, record every Docker
# command the real test WOULD run, and run none. Each must be one the design allows: no host
# socket, no prune and no other endpoint on the runner's Docker, and only this run's container
# and volume removed. The PATH holds no real Docker client (proved first), only the stub.
planned_path() { # the stub first, then the system tools, with no real docker anywhere in it
  local d real="" sys="$T/sys"
  local IFS=:
  for d in $PATH; do [ -n "$d" ] && [ -x "$d/docker" ] && real=1; done
  unset IFS
  if [ -z "$real" ]; then printf '%s' "$STUB_PATH"; return; fi
  mkdir -p "$sys"
  for d in bash dirname mktemp cp rm seq sleep grep cat env; do ln -sf "$(command -v "$d")" "$sys/$d"; done
  printf '%s' "$T/bin:$sys"
}
PLANNED_PATH="$(planned_path)"
if [ "$(PATH="$PLANNED_PATH" type -ap docker)" != "$T/bin/docker" ]; then
  echo "FAIL  planned commands: cannot prove that only the stub docker is reachable"; FAILS=$((FAILS + 1))
else
  : > "$T/calls"; printf '\n' > "$T/names"; touch "$T/allok"
  env -i PATH="$PLANNED_PATH" HOME="$T" GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted \
    DEPLOY_REAL_DOCKER_TEST=throwaway-github-runner GITHUB_RUN_ID=7 bash "$SUT" > "$T/out" 2>&1
  RC=$?; rm -f "$T/allok"
  RUNNAME="$(sed -n 's/^docker run .*--name \([^ ]*\) .*/\1/p' "$T/calls" | head -1)"
  planned_bad() {
    local l
    [[ "$RUNNAME" =~ ^deploytest-7-[0-9]+$ ]] || { echo "no run of a deploytest container"; return; }
    while IFS= read -r l; do
      case "$l" in *docker.sock*|*" -H "*|*" --host"*|*" --context"*|*prune*) echo "forbidden: $l"; continue ;; esac
      case "$l" in
        "docker ps -a --format {{.Names}}"|"docker info -f {{.ID}}") ;;
        "docker run -d --privileged --name $RUNNAME --label deploytest=$RUNNAME -v $RUNNAME:/var/lib/docker docker:29.2.1-dind@sha256:"*" --debug")
          [ "$(wc -w <<<"$l")" -eq 12 ] || echo "extra run options: $l" ;;
        "docker exec $RUNNAME docker info"|"docker exec $RUNNAME mkdir -p /dt/src"|"docker exec $RUNNAME apk add "*) ;;
        "docker exec -e OUTER_ID= $RUNNAME bash /dt/src/inner.sh") ;;
        "docker cp "*" $RUNNAME:/dt/src/") ;;
        "docker rm -f $RUNNAME"|"docker volume rm $RUNNAME") ;;
        *) echo "not allowed: $l" ;;
      esac
    done < "$T/calls"
    grep -qx "docker rm -f $RUNNAME" "$T/calls" && grep -qx "docker volume rm $RUNNAME" "$T/calls" || echo "this run's container and volume are not removed"
  }
  BAD="$(planned_bad)"
  check "planned commands: only this run's dind container is made, used and removed; no host socket, prune or other endpoint" \
    '[ $RC -eq 0 ] && [ -z "$BAD" ] && grep -q "^docker exec -e OUTER_ID= $RUNNAME bash /dt/src/inner.sh$" "$T/calls"'
  [ -z "$BAD" ] || printf '      %s\n' "$BAD"
fi

echo
[ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
