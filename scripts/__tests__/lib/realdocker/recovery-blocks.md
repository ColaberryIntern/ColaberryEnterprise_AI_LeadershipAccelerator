# Recovery blocks, copied byte for byte from deploy-tag-plan.md (SHA-256 40b4e60b7468b61f).
# The real Docker test (R9) checks each block against hashes recorded from that plan.
# Do not edit: a change here needs a new plan audit and the owner's approval.

```bash
# 1. Read-only. Continue only if every result matches the comment beside it.
cd /opt/colaberry-accelerator
SVC=backend                                   # the approved service
REPO=ghcr.io/colaberryintern/accelerator-$SVC
CID=$(timeout -k 5 10 docker compose -f docker-compose.production.yml ps -q "$SVC"); echo "rc=$?"      # rc=0
printf '%s\n' "$CID" | grep -cE '^[0-9a-f]{64}$'                                                      # 1
A=$(timeout -k 5 10 docker inspect -f '{{.Image}}' "$CID"); echo "rc=$? $A"                            # rc=0 and the approved image ID
[[ "$A" =~ ^sha256:[0-9a-f]{64}$ ]] && echo ok                                                         # ok
[ "$(timeout -k 5 10 docker inspect -f '{{.Config.Image}}' "$CID")" = "$REPO:main" ] && echo ok        # ok
OUT=$(timeout -k 5 10 ctr -n moby images ls -q "target.digest==$A"); echo "rc=$? [$OUT]"               # rc=0 []
timeout -k 5 60 docker buildx imagetools inspect "$REPO@$A" | grep '^Digest:'                          # Digest: and the same image ID
```

```bash
# 2. Download that exact image. No deploy lock. :main does not move.
timeout -k 5 900 docker pull "$REPO@$A"; echo "rc=$?"                                                  # rc=0
OUT=$(timeout -k 5 10 ctr -n moby images ls -q "target.digest==$A"); echo "rc=$? [$OUT]"               # rc=0 and at least one name
```

```bash
# 3. Holding the deploy lock, check again that the container still runs this image. Then point :main to it.
flock -n -E 75 -o /var/lock/colaberry-deploy.lock timeout -k 5 45 bash -c 'set -eu
  cid=$(docker compose -f docker-compose.production.yml ps -q "$1")
  [ -n "$cid" ]
  [ "$(docker inspect -f "{{.Image}}" "$cid")" = "$3" ]
  docker tag "$3" "$2:main"
  [ "$(docker image inspect -f "{{.Id}}" "$2:main")" = "$3" ]' _ "$SVC" "$REPO" "$A"; echo "rc=$?"      # rc=0
```

```bash
# 4. Read-only. Continue only if every result matches.
[ "$(timeout -k 5 10 docker inspect -f '{{.Image}}' "$(timeout -k 5 10 docker compose -f docker-compose.production.yml ps -q "$SVC")")" = "$A" ] && echo "still running"   # still running
OUT=$(timeout -k 5 10 ctr -n moby images ls -q "name==$REPO:main,target.digest==$A"); echo "rc=$? [$OUT]"   # rc=0 and [<REPO>:main]
grep -q 'DEPLOY_MODE" = "restart"' scripts/deploy-prod.sh && echo supported || echo STOP               # supported
```
