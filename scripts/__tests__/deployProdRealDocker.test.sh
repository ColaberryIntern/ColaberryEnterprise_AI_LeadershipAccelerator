#!/usr/bin/env bash
# Runs scripts/deploy-prod.sh against REAL Docker 29.2.1 (containerd image store) inside a
# throwaway docker:dind container, on a GitHub-hosted runner ONLY. It proves that the
# running image keeps a record prune protects when a deploy is interrupted, and that the
# older orders (PR 4593's script, version 1 of the plan) do not.
#
# SAFETY: everything destructive (prune, tag, deploy) runs against the Docker daemon INSIDE
# the dind container. The runner's Docker is used only to create, copy into, exec in and
# remove that one container and its one volume. The guards below run before any Docker
# command, and refuse anywhere but a GitHub-hosted runner. Never run this on a real host.
#   CI: DEPLOY_REAL_DOCKER_TEST=throwaway-github-runner bash scripts/__tests__/deployProdRealDocker.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIND='docker:29.2.1-dind@sha256:68f6d9ab84623d1116c5432a3b924a07ee09960e6129ca1cb03ef14010588cb4'

refuse() { echo "REFUSED: $*" >&2; exit 2; }
[ "${GITHUB_ACTIONS:-}" = true ] || refuse "not GitHub Actions"
[ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || refuse "not a GitHub-hosted runner"
[ "${DEPLOY_REAL_DOCKER_TEST:-}" = throwaway-github-runner ] || refuse "DEPLOY_REAL_DOCKER_TEST is not set for a throwaway runner"
[ ! -e /opt/colaberry-accelerator ] || refuse "/opt/colaberry-accelerator exists: this may be a real host"
NAMES="$(docker ps -a --format '{{.Names}}')" || refuse "cannot list containers"
! grep -q '^accelerator-' <<<"$NAMES" || refuse "an accelerator-* container exists: this may be a real host"

RUN="deploytest-${GITHUB_RUN_ID:-local}-$$"
WORK="$(mktemp -d)"
cleanup() {
  docker rm -f "$RUN" >/dev/null 2>&1
  docker volume rm "$RUN" >/dev/null 2>&1
  rm -rf "$WORK"
}
trap cleanup EXIT

# Fixed inputs: this branch's script, the PR 4593 script for the contrast case, the helpers.
git -C "$HERE/../.." show f4366faa01f474dbe75e9c0ce20ab968397ec530:scripts/deploy-prod.sh > "$WORK/deploy-prod.f4366.sh" \
  || refuse "cannot read the PR 4593 script (f4366faa0); CI must fetch full history"
cp "$HERE/../deploy-prod.sh" "$HERE/lib/realdocker/"{docker-wrapper.sh,env.sh,regtag.sh,cases.sh,cases_late.sh,interrupts.sh,r9_fail.sh,inner.sh,recovery-blocks.md} "$WORK/"

OUTER_ID="$(docker info -f '{{.ID}}')"
docker run -d --privileged --name "$RUN" --label "deploytest=$RUN" -v "$RUN:/var/lib/docker" "$DIND" --debug >/dev/null \
  || refuse "could not start the dind container"
for _ in $(seq 1 60); do docker exec "$RUN" docker info >/dev/null 2>&1 && break; sleep 1; done
docker exec "$RUN" docker info >/dev/null 2>&1 || refuse "the inner Docker did not start"
docker exec "$RUN" mkdir -p /dt/src
for f in "$WORK"/*; do docker cp "$f" "$RUN:/dt/src/" >/dev/null; done
docker exec "$RUN" apk add --no-cache -q bash git util-linux coreutils procps findutils grep curl >/dev/null \
  || refuse "could not install test tools in the dind container"
docker exec -e OUTER_ID="$OUTER_ID" "$RUN" bash /dt/src/inner.sh
RC=$?
if [ "$RC" -ne 0 ]; then
  echo "--- inner Docker daemon log (debug), image lines only ---"
  docker logs "$RUN" 2>&1 | grep -iE 'dangling|untag|image (create|update|delete)|ImageDelete|pullTag|f1-' | tail -120
fi
exit "$RC"
