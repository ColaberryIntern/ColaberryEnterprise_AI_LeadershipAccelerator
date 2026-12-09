#!/usr/bin/env bash
# Tests for registry mode in scripts/deploy-prod.sh, on a modelled Docker image store
# (lib/fake_docker.py). Two promises are tested:
#   1. only an image checked against this commit's published image can become :main;
#   2. a RUNNING image keeps a record that prune protects, and is confirmed to, before
#      :main moves away from it, so the emergency restart (restart mode) keeps working.
# "prune" below is the model's `docker system prune -af` with NO age filter, which is
# stricter than the host's nightly cleanup.
#   run:  bash scripts/__tests__/deployProdRegistry.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../deploy-prod.sh"
. "$HERE/lib/registry_harness.sh"
BTAG="repo/backend:sha-$SHA"; NTAG="repo/nginx:sha-$SHA"

# --- the normal deploy --------------------------------------------------------------
setup; run "" backend nginx
check "a two-service deploy runs each service's checked image" \
  '[ $RC -eq 0 ] && [ "$(running backend)" = "$GOOD" ] && [ "$(running nginx)" = "$NGX" ] && said "backend: running the checked image"'
check "each old image got a protected record, and :main moved by image ID" \
  'has_dangling "$OLD" && has_dangling "$NGX_OLD" && [ "$(rec repo/backend:main)" = "$GOOD" ] && called "docker tag $GOOD repo/backend:main"'
check "it pulls the commit tag only: never :main and never a digest" \
  'called "docker pull $BTAG" && ! called "docker pull repo/backend:main" && ! fake calls | grep -q "docker pull .*@sha256"'
check "the protected record was confirmed BEFORE :main moved" \
  '[ "$(fake calls | grep -n "name==moby-dangling@$OLD" | head -1 | cut -d: -f1)" -lt "$(fake calls | grep -n "docker tag $GOOD repo/backend:main" | cut -d: -f1)" ]'
check "compose recreates with no pull and no build, and the deploy is recorded" \
  'called "up -d --no-deps --no-build --pull never backend nginx" && [ "$(wc -l < "$T/registry.log")" -eq 1 ]'
check "it made no digest record" '! fake show | grep -q "\"repo/[a-z]*@sha256"'
run "" backend nginx
check "running it again changes nothing and still succeeds" \
  '[ $RC -eq 0 ] && [ "$(running backend)" = "$GOOD" ] && ! called "docker pull repo/backend:sha-$SHA repo"'
prune
check "after a successful deploy, prune keeps what restart needs" 'restart_ok backend && restart_ok nginx'

# --- the original race ----------------------------------------------------------------
setup; hooks "[$(on before "docker pull $BTAG" "[\"publish\",\"$BTAG\",\"$EVIL\"]" "[\"publish\",\"repo/backend:main\",\"$EVIL\"]")]"
run "" backend nginx
check "THE RACE: an image published after the check, in both tags, never becomes :main" \
  '[ $RC -ne 0 ] && said "is not $GOOD" && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called " up -d " && [ "$(running backend)" = "$OLD" ]'
prune
check "after the race is refused, the running image survives prune and restart" 'restart_ok backend && restart_ok nginx'

setup; fake apply "[\"publish\",\"repo/backend:main\",\"$EVIL\"]"; run "" backend
check "refuses when the registry's :main is another image, with nothing changed" \
  '[ $RC -ne 0 ] && said "does not match" && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called "docker tag" && ! called "docker pull"'

setup; fake apply "[\"publish\",\"$BTAG\",\"$EVIL\"]"; fake apply "[\"publish\",\"repo/backend:main\",\"$EVIL\"]"; run "backend:$GOOD" backend
check "EXPECT_DIGEST refuses a rebuild of the same commit, with nothing changed" \
  '[ $RC -ne 0 ] && said "not the image named in EXPECT_DIGEST" && ! called "docker tag"'

# --- a pull that is cancelled, fails, or lands late (B1) --------------------------------
setup; faults "{\"pull:$BTAG\": \"cancel_after_move\"}"; run "" backend
check "a pull cancelled after its tag moved: :main stays on the running image" \
  '[ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$OLD" ] && ! has_dangling "$OLD" && ! called " up -d "'
prune
check "...and that image survives prune and restart" 'restart_ok backend'

setup; faults "{\"pull:$BTAG\": \"no_dangling\"}"; run "" backend
check "a pull that succeeds without making the protected record: stops at the record check" \
  '[ $RC -ne 0 ] && said "Docker did not make a protected record" && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called "docker tag $GOOD"'
prune
check "...and the running image survives prune and restart" 'restart_ok backend'

setup; faults "{\"pull:$BTAG\": \"late_move\"}"; run "" backend; pending
check "a pull whose tag change lands after the script has gone: :main stays on the running image" \
  '[ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$OLD" ] && [ "$(rec "$BTAG")" = "$GOOD" ]'
prune
check "...and the running image survives prune and restart" 'restart_ok backend'
faults '{}'; run "" backend
check "deploying again after that late change still protects the running image first" \
  '[ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$OLD" ] || { [ $RC -eq 0 ] && has_dangling "$OLD"; }'

setup; faults "{\"pull:$NTAG\": \"fail\"}"; run "" backend nginx
check "a failed second pull moves no :main for either service and runs no compose" \
  '[ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$OLD" ] && [ "$(rec repo/nginx:main)" = "$NGX_OLD" ] && ! called " up -d " && said "FAILED: could not pull"'

# --- step 2: :main must point at the running image first ----------------------------------
setup; fake apply "[\"set\",\"repo/backend@$OLD\",\"$OLD\"]"; fake apply "[\"set\",\"repo/backend:main\",\"$OTHER\"]"
run "" backend
check ":main on another image (as a failed PR 4593 deploy left it) is pointed back first" \
  '[ $RC -eq 0 ] && called "docker tag $OLD repo/backend:main" && has_dangling "$OLD" && [ "$(running backend)" = "$GOOD" ]'

setup; fake apply "[\"set\",\"repo/backend@$OLD\",\"$OLD\"]"; fake apply '["delete","repo/backend:main"]'; run "" backend
check "a missing :main is created on the running image before anything else" \
  '[ $RC -eq 0 ] && called "docker tag $OLD repo/backend:main" && [ "$(running backend)" = "$GOOD" ]'

setup; fake apply '["delete","repo/backend:main"]'; run "" backend
check "a running image with NO record: stops, changes nothing, and says restart will fail" \
  '[ $RC -ne 0 ] && said "has NO image record. The emergency restart will fail" && ! called "docker tag" && ! called "docker pull"'
check "...and restart mode really does fail there" 'restart_fails backend'

setup; faults '{"ctr": "fail"}'; run "" backend
check "ctr cannot be reached: says it could not check, and changes nothing" \
  '[ $RC -ne 0 ] && said "cannot check" && ! said "has NO image record" && ! called "docker tag" && ! called "docker pull"'

# Step 4's ID read answers 0 but EMPTY: an empty ID is never a match, so nothing moves.
setup; hooks "[$(on after "docker pull $BTAG" "[\"fault\",\"image_inspect:$BTAG\",\"empty\"]")]"; run "" backend
check "an empty image ID at step 4 is refused: :main stays on the running image, no compose" \
  '[ $RC -ne 0 ] && said "the downloaded backend image" && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called " up -d "'

# ctr fails only AFTER the pull: step 3.3 must say it could not check (not "no record"), and move nothing.
setup; hooks "[$(on after "docker pull $BTAG" '["fault","ctr","fail"]')]"; run "" backend
check "ctr fails at step 3.3: says it cannot check the protected record, and :main stays on the running image" \
  '[ $RC -ne 0 ] && said "cannot check the protected record" && ! said "Docker did not make a protected record" && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called " up -d "'

# --- every docker tag must exit 0 AND read back (C1) ------------------------------------
setup; fake apply "[\"set\",\"moby-dangling@$OLD\",\"$OLD\"]"; faults "{\"tag:$BTAG\": \"timeout_pending\"}"; run "" backend
check "C1, step 3.1: a tag that reads back but timed out stops before the pull, with no retry" \
  '[ $RC -ne 0 ] && said "exited 124" && [ "$(rec "$BTAG")" = "$OLD" ] && ! called "docker pull" && [ "$(fake calls | grep -c "docker tag $OLD $BTAG")" -eq 1 ]'
pending; prune
check "...its late deletion lands, and :main still protects the running image" '[ "$(names "$OLD")" = "repo/backend:main" ] && restart_ok backend'

setup; fake apply "[\"set\",\"moby-dangling@$OLD\",\"$OLD\"]"; fake apply "[\"set\",\"repo/backend:main\",\"$OTHER\"]"
faults '{"tag:repo/backend:main": "timeout_pending"}'; run "" backend
check "C1, step 2: a timed-out tag of :main stops before the commit tag changes" \
  '[ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called "docker tag $OLD $BTAG"'
pending; prune
check "...after its late deletion, :main protects the running image" 'restart_ok backend'

setup; faults "{\"tag:$BTAG\": \"ok_no_change\"}"; run "" backend
check "a tag that exits 0 but does not read back stops the deploy" \
  '[ $RC -ne 0 ] && said "does not read back" && ! called "docker pull"'

setup; faults "{\"tag:$BTAG\": \"fail_after\"}"; run "" backend
check "a tag that took effect but exited 1 stops the deploy, and is not retried" \
  '[ $RC -ne 0 ] && said "exited 1" && ! called "docker pull"'

# The unsafe order this rule prevents: ignore step 3.1's exit, let the late deletion land
# after :main has moved, and stop before compose. The running image is left with no record.
UNSAFE="$T/../unsafe-$$.sh"
sed 's/timeout -k 5 60 docker tag "\$1" "\$2" >>"\$BUILD_LOG" 2>&1 || rc=\$?/timeout -k 5 60 docker tag "$1" "$2" >>"$BUILD_LOG" 2>\&1 || true/' "$SCRIPT" > "$UNSAFE"
[ "$(diff "$SCRIPT" "$UNSAFE" | grep -c '^>')" -eq 1 ] && pass "the unsafe copy differs from the script in exactly one line" \
  || fail "the unsafe copy differs from the script in exactly one line"
setup; fake apply "[\"set\",\"moby-dangling@$OLD\",\"$OLD\"]"; faults "{\"tag:$BTAG\": \"timeout_pending\"}"
hooks "[$(on after "docker tag $GOOD repo/backend:main" '["pending"]' '["kill","KILL"]')]"
SUT="$UNSAFE" run "" backend
check "CONTRAST: ignoring that exit leaves the running image with NO record (restart fails)" \
  'no_record "$OLD" && restart_fails backend'
rm -f "$UNSAFE"

# ctr failing on just the :main read must stop the deploy, not read as "no :main".
setup; faults '{"ctr:name==repo/backend:main": "fail"}'; run "" backend
check "ctr fails only on the :main read: stops before any tag, :main unchanged" \
  '[ $RC -ne 0 ] && said "cannot read repo/backend:main" && ! called "docker tag" && [ "$(rec repo/backend:main)" = "$OLD" ]'

# A record read that returns the record plus another line is not "found".
setup; faults "{\"ctr_extra:name==moby-dangling@$OLD,target.digest==$OLD\": \"yes\"}"; run "" backend
check "a record read with an extra line is not counted as found: stops, :main stays on the running image" \
  '[ $RC -ne 0 ] && said "cannot check the protected record for backend" && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called " up -d "'

# --- step 5 and the checks before it ----------------------------------------------------
setup; hooks "[$(on before "docker tag $GOOD repo/backend:main" "[\"delete\",\"moby-dangling@$OLD\"]")]"; run "" backend
check "CONTROL: a record deleted just BEFORE :main moves is made again by Docker" \
  '[ $RC -eq 0 ] && has_dangling "$OLD"'

setup; hooks "[$(on after "docker pull $NTAG" "[\"delete\",\"moby-dangling@$OLD\"]")]"; run "" backend nginx
check "the recheck before :main moves notices a lost record, and moves nothing" \
  '[ $RC -ne 0 ] && said "protected record for backend" && [ "$(rec repo/backend:main)" = "$OLD" ] && [ "$(rec repo/nginx:main)" = "$NGX_OLD" ]'
prune
check "...and both running images survive prune and restart" 'restart_ok backend && restart_ok nginx'

# The same for the SECOND service: its record is lost after its own step 3.3 confirmed it
# (the 3rd read of repo/nginx:main), so only the recheck before step 5 can see it.
setup; hooks "[{\"when\":\"after\",\"match\":\"image inspect -f {{.Id}} repo/nginx:main\",\"nth\":3,\"do\":[[\"delete\",\"moby-dangling@$NGX_OLD\"]]}]"
run "" backend nginx
check "the recheck before :main moves covers the second service too, and moves nothing" \
  '[ $RC -ne 0 ] && said "protected record for nginx" && [ "$(rec repo/backend:main)" = "$OLD" ] && [ "$(rec repo/nginx:main)" = "$NGX_OLD" ]'

setup; faults '{"tag:repo/nginx:main": "fail_before"}'; run "" backend nginx
check "the second :main move fails: compose does not run" \
  '[ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$GOOD" ] && [ "$(rec repo/nginx:main)" = "$NGX_OLD" ] && ! called " up -d "'
prune
check "...and both running images still survive prune and restart" 'restart_ok backend && restart_ok nginx'

setup; faults '{"tag:repo/backend:main": "timeout_late"}'; run "" backend; pending
check "a :main move that times out and lands later: stops before compose" \
  '[ $RC -ne 0 ] && ! called " up -d " && has_dangling "$OLD"'
prune
check "...and the running image survives prune and restart" 'restart_ok backend'

# --- compose and what runs afterwards -----------------------------------------------------
setup; faults '{"up": "fail_before"}'; run "" backend
check "compose fails before replacing: not recorded, :main stays on the checked image, and the old image keeps its record" \
  '[ $RC -ne 0 ] && said "It keeps its protected record" && [ ! -e "$T/registry.log" ] && [ "$(rec repo/backend:main)" = "$GOOD" ] && has_dangling "$OLD"'
prune
check "...and that still-running image survives prune and restart" 'restart_ok backend'

setup; faults '{"up": "fail_after"}'; run "" backend
check "compose fails after replacing: reported as running the checked image, not recorded" \
  '[ $RC -ne 0 ] && said "backend: running the checked image" && [ ! -e "$T/registry.log" ]'

setup; faults '{"up": "noop"}'; run "" backend
check "compose succeeds but replaces nothing: the deploy fails and is not recorded" \
  '[ $RC -ne 0 ] && said "still on the image from before" && [ ! -e "$T/registry.log" ]'

setup; hooks "[$(on before "up -d" "[\"set\",\"repo/backend:main\",\"$OLD\"]" "[\"set\",\"repo/backend:main\",\"$EVIL\"]")]"
fake apply "[\"set\",\"repo/backend:keep\",\"$EVIL\"]"; run "" backend
check "an unexpected image after compose is reported as possibly unreviewed" \
  '[ $RC -ne 0 ] && said "UNREVIEWED CODE MAY BE LIVE" && [ ! -e "$T/registry.log" ]'

# --- containers -----------------------------------------------------------------------------
setup; fake json '{"containers": {"backend": {"gen": 1, "image": "'"$OLD"'", "config_image": "repo/backend:main", "running": true}}}'
run "" backend nginx
check "a service with no container is deployed with only the image check" \
  '[ $RC -eq 0 ] && [ "$(running nginx)" = "$NGX" ] && ! called "docker tag $NGX_OLD"'

setup; faults '{"ps": "fail"}'; run "" backend
check "Docker cannot say what is running: stops before anything changes" \
  '[ $RC -ne 0 ] && said "cannot read which image backend is running. Nothing was changed" && ! called "docker tag"'

setup; run "" backend backend
check "a service named twice is refused" '[ $RC -ne 0 ] && said "named twice" && ! called "docker tag"'

# --- interruptions at fixed points (the script is killed; Docker finishes) -----------------
for point in "docker tag $OLD $BTAG" "docker pull $BTAG" "name==moby-dangling@$OLD,target" "docker tag $GOOD repo/backend:main"; do
  setup; hooks "[$(on after "$point" '["kill","KILL"]')]"; run "" backend
  check "killed after '${point:0:40}': the running image keeps a protected record through prune" \
    'prune; [ "$(running backend)" = "$OLD" ] && restart_ok backend'
done

# Output dropped (like an SSH link): check what actually ran, not where we hoped it stopped.
for point in "docker tag $OLD $BTAG" "docker pull $BTAG" "docker tag $GOOD repo/backend:main"; do
  setup; hooks "[$(on after "$point" "[\"touch\",\"$T/close\"]")]"; CLOSE_AT=1 run "" backend
  check "output dropped after '${point:0:40}': whatever runs, restart still works after prune" \
    'prune; if [ "$(running backend)" = "$OLD" ]; then restart_ok backend; else [ "$(running backend)" = "$GOOD" ] && restart_ok backend; fi'
done

# --- docker tag's own steps (G1): count -> make dangling -> remove name -> new name ----------
# A dangling record deleted late by an EARLIER command. Only the late points can leave the
# running image with no record; that is a documented limit, not something the script prevents.
setup; hooks "[$(on before "docker tag $GOOD repo/backend:main" "[\"delete\",\"moby-dangling@$OLD\"]")]"; run "" backend
check "G1 control, deleted BEFORE the tag: Docker makes the record again (:main was the last one)" \
  '[ $RC -eq 0 ] && has_dangling "$OLD"'
for when in tag_counted tag_named; do
  setup; hooks "[$(on $when "docker tag $GOOD repo/backend:main" "[\"delete\",\"moby-dangling@$OLD\"]"), $(on after "docker tag $GOOD repo/backend:main" '["kill","KILL"]')]"
  run "" backend
  check "G1 LIMIT, deleted at '$when': the running image is left with no record, restart fails" \
    'no_record "$OLD" && restart_fails backend'
done

# --- two services, step 5 ----------------------------------------------------------------------
setup; faults '{"tag:repo/nginx:main": "timeout_pending"}'; run "" backend nginx; pending
check "the second service's :main move times out: stops before compose" \
  '[ $RC -ne 0 ] && said "exited 124" && [ "$(rec repo/backend:main)" = "$GOOD" ] && ! called " up -d "'
prune
check "...and both still-running images survive prune and restart" 'restart_ok backend && restart_ok nginx'

# --- a container that only shows up on a later read -------------------------------------------
setup; fake json '{"containers": {"backend": {"gen": 1, "image": "'"$OLD"'", "config_image": "repo/backend:main", "running": true}, "nginx": {"gen": 1, "image": "'"$NGX_OLD"'", "config_image": "repo/nginx:main", "running": false}}}'
hooks "[$(on after "ps -q nginx" "[\"container\",\"nginx\",\"$NGX_OLD\"]")]"; run "" backend nginx
check "a container found only on the 2nd read is protected like any other" \
  '[ $RC -eq 0 ] && has_dangling "$NGX_OLD" && [ "$(running nginx)" = "$NGX" ]'
STOPPED='{"containers": {"backend": {"gen": 1, "image": "'"$OLD"'", "config_image": "repo/backend:main", "running": true}, "nginx": {"gen": 1, "image": "'"$NGX_OLD"'", "config_image": "repo/nginx:main", "running": false}}}'
setup; fake json "$STOPPED"
hooks "[{\"when\":\"after\",\"match\":\"ps -q nginx\",\"nth\":2,\"do\":[[\"container\",\"nginx\",\"$NGX_OLD\"]]}]"; run "" backend nginx
check "a container found only on the 3rd read is protected like any other" \
  '[ $RC -eq 0 ] && has_dangling "$NGX_OLD" && [ "$(running nginx)" = "$NGX" ] && [ "$(fake calls | grep -c "ps -q nginx")" -ge 3 ]'

# A container that exists but is not running is NOT protected by this design (a listed limit):
# `ps -q` does not show it, so the service is deployed with only the image check.
setup; fake json "$STOPPED"; run "" backend nginx
check "a container that exists but is not running gets only the image check; its image is not protected" \
  '[ $RC -eq 0 ] && said "running no container" && ! called "docker tag $NGX_OLD" && [ "$(running nginx)" = "$NGX" ]'

# --- the deploy log cannot be written (a full disk) --------------------------------------------
if "$PY" -c 'import os,sys; sys.exit(0 if os.name == "posix" else 1)' 2>/dev/null; then
  setup; hooks "[$(on after "docker tag $OLD $BTAG" '["break_log"]')]"; run "" backend
  check "the log breaks before the pull: no pull, no :main move" \
    '[ -f "$T/log_broken" ] && [ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called " up -d "'
  prune
  check "...and the running image survives prune and restart" 'restart_ok backend'
  setup; hooks "[{\"when\":\"after\",\"match\":\"name==moby-dangling@$OLD\",\"nth\":2,\"do\":[[\"break_log\"]]}]"; run "" backend
  check "the log breaks just before :main moves: the tag never runs" \
    '[ -f "$T/log_broken" ] && [ $RC -ne 0 ] && [ "$(rec repo/backend:main)" = "$OLD" ] && ! called " up -d "'
  prune
  check "...and the running image survives prune and restart" 'restart_ok backend'
elif [ "${GITHUB_ACTIONS:-}" = true ]; then
  fail "the full-disk cases must run in CI"
else
  echo "SKIP  the full-disk cases need a POSIX python (CI runs them)"
fi

# --- EXPECT_DIGEST and dry run ---------------------------------------------------------------
setup; run "backend:$GOOD" backend nginx
check "EXPECT_DIGEST allows the reviewed image, and says it matched" '[ $RC -eq 0 ] && said "backend: matches EXPECT_DIGEST"'
for m in registry build; do
  setup; MODE=$m run EMPTY backend
  check "EXPECT_DIGEST set but empty is refused ($m mode)" '[ $RC -ne 0 ] && said "EXPECT_DIGEST is" && ! called "docker"'
done
setup; MODE=restart run EMPTY backend
check "restart mode warns about a leftover EXPECT_DIGEST, and still restarts" '[ $RC -eq 0 ] && said "WARNING: EXPECT_DIGEST is NOT checked"'
setup; DRY=1 run "backend:$EVIL" backend
check "a dry run says the digest was NOT compared, and touches nothing" \
  '[ $RC -eq 0 ] && said "EXPECT_DIGEST was NOT compared" && ! called "docker"'

echo
[ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
