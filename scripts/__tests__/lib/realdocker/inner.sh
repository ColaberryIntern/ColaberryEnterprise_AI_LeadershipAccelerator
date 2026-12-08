#!/usr/bin/env bash
# Runs INSIDE the throwaway dind container started by deployProdRealDocker.test.sh.
# Never run this on a real host: it prunes every image of the Docker it talks to.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/env.sh"
. "$HERE/cases.sh"
. "$HERE/cases_late.sh"
. "$HERE/interrupts.sh"
. "$HERE/r9_fail.sh"

# The plan's recovery blocks, checked against hashes taken from the approved plan
# (40b4e60b7468b61f) before this test was written. Never computed from this file.
BLOCK_SHA=(c797e9c3109971533b0962c99088ae0f1ffa2d5a17e0f00d7748725f7513b5b9
           7971a6005a7e1c5e45df94b44b32fcb0ba2b7d4fd84182e4f450f318a19e2d0b
           bee3e777d40657438be2cee70b739d420ea2703e9083626257c678ec676c24bd
           d880a3056be833483d35cba8e0d9458dcb01e3b5b34635ffac8ed399312af68c)

sub_once() { # sub_once <file> <old> <new>: prints the file with <old> replaced; fails unless it occurs once
  OLD="$2" NEW="$3" awk 'BEGIN { o = ENVIRON["OLD"]; n = ENVIRON["NEW"] }
    { i = index($0, o); if (i) { c++; $0 = substr($0, 1, i - 1) n substr($0, i + length(o)) } print }
    END { if (c != 1) exit 3 }' "$1"
}

changed_lines() { # changed_lines <a> <b>: lines that differ; a different line count adds 1000
  awk 'NR == FNR { a[FNR] = $0; n = FNR; next } { if (a[FNR] != $0) c++; m = FNR }
       END { if (m != n) c += 1000; print c + 0 }' "$1" "$2"
}

recovery_script() { # the four blocks, with only the SVC= and REPO= lines changed
  local d="$DT/rb" n
  rm -rf "$d"; mkdir -p "$d"
  awk -v d="$d" '/^```bash$/ { n++; f = d "/b" n; next } /^```$/ { f = "" } f { print > f }' "$DT/src/recovery-blocks.md"
  for n in 1 2 3 4; do
    [ "$(sha256sum < "$d/b$n" | cut -d' ' -f1)" = "${BLOCK_SHA[$((n - 1))]}" ] || stop "recovery block $n differs from the approved plan"
  done
  sub_once "$d/b1" 'SVC=backend                                   # the approved service' "SVC=$I" > "$d/b1x" || stop "SVC line"
  sub_once "$d/b1x" 'REPO=ghcr.io/colaberryintern/accelerator-$SVC' 'REPO=localhost:5000/accelerator-$SVC' > "$d/b1y" || stop "REPO line"
  [ "$(changed_lines "$d/b1" "$d/b1y")" -eq 2 ] || stop "block 1 must differ from the plan in exactly two lines, found $(changed_lines "$d/b1" "$d/b1y")"
  diff "$d/b1" "$d/b1y" | sed 's/^/      changed: /' >&2   # stderr: stdout is the recovery script itself
  cat "$d/b1y" "$d/b2" "$d/b3" "$d/b4"
}

case_R9() { # the running image has NO record: deploy stops, restart fails, the plan's recovery works
  reset tag
  local A; A="$(v $I old)"
  for nm in $(names_of "$A"); do ctr -n moby images rm "$nm" >/dev/null; done
  ! has_rec "$A" || why "could not remove the records"
  ! restart_ok $I || why "restart mode worked without any record"
  deploy
  grep -q "has NO image record. The emergency restart will fail" "$DT/out" || why "the deploy did not stop with the warning"
  recovery_script > "$DT/recovery.sh" || return 1
  ( cd /root && env -i HOME=/root PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" CONTAINERD_ADDRESS="$CONTAINERD_ADDRESS" \
      bash --norc --noprofile -i < "$DT/recovery.sh" ) > "$DT/rec.out" 2>/dev/null
  local out; out="$(cat "$DT/rec.out")"
  for want in "rc=0 $A" "ok" "rc=0 []" "Digest:    $A" "still running" "rc=0 [localhost:5000/accelerator-$I:main]" "supported"; do
    grep -qF -- "$want" <<<"$out" || why "recovery output is missing: $want"
  done
  [ "$(grep -c '^ok$' <<<"$out")" -eq 2 ] || why "block 1 did not print ok twice"
  [ "$(grep -c '^rc=0$' <<<"$out")" -ge 3 ] || why "a block did not end with rc=0"
  restart_ok $I || why "restart mode still fails after the recovery"
}

case_R9_busy() { # the lock is busy: block 3 changes nothing and exits 75
  reset tag
  local A; A="$(v $I old)"
  for nm in $(names_of "$A"); do ctr -n moby images rm "$nm" >/dev/null; done
  recovery_script > "$DT/recovery.sh" || return 1
  head -n "$(( $(wc -l < "$DT/rb/b1y") + $(wc -l < "$DT/rb/b2") + $(wc -l < "$DT/rb/b3") ))" "$DT/recovery.sh" > "$DT/recovery3.sh"
  flock -x /var/lock/colaberry-deploy.lock sleep 60 & local holder=$!
  sleep 1
  ( cd /root && env -i HOME=/root PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" CONTAINERD_ADDRESS="$CONTAINERD_ADDRESS" \
      bash --norc --noprofile -i < "$DT/recovery3.sh" ) > "$DT/rec.out" 2>/dev/null
  pkill -P "$holder" 2>/dev/null; kill "$holder" 2>/dev/null; wait "$holder" 2>/dev/null
  flock -w 10 /var/lock/colaberry-deploy.lock true || stop "R9_busy: the test's lock holder did not release the lock"
  tail -1 "$DT/rec.out" | grep -qx 'rc=75' || why "block 3 did not exit 75 with the lock busy"
  ! ctr -n moby images ls -q "name==${REG}$I:main,target.digest==$A" | grep -q . || why ":main changed while the lock was busy"
}

# --- the six real mutations: each must make its named case fail FOR ITS NAMED REASON (G5) ---------
# The first `why` the case prints must match <reason>; failing some other check is not a catch.
mutate() { # mutate <name> <case> <copy file> <description> <reason ERE>
  local rc first; WHY=0; SUT="$3" "case_$2" > "$DT/mut.out" 2>&1; rc=$?
  first="$(grep -m1 'why:' "$DT/mut.out")"
  if [ "$rc" -eq 0 ] && [ "$WHY" -eq 0 ]; then bad "MUTATION $1 survived: $4"; sed 's/^/      /' "$DT/mut.out"
  elif grep -qE -- "$5" <<<"$first"; then ok "MUTATION $1 caught by $2 for its named reason: $4"; printf '%s\n' "$first"
  else bad "MUTATION $1 failed $2 for another reason: $4"; sed 's/^/      /' "$DT/mut.out"; fi
}
# Version 1's order, modelled from the finished script with two named, checked text changes:
# it pulls :main itself, and step 3.1's temporary commit tag is left out. The diff goes in the log.
make_v1() {
  local S="$STACK/scripts/deploy-prod.sh" M="$DT/mut"; mkdir -p "$M"
  sub_once "$S" 'COMMIT_TAG="${IMAGE}:sha-${HEAD_SHA}"' 'COMMIT_TAG="${IMAGE}:main"' > "$M/v1a" &&
    sub_once "$M/v1a" '      set_tag "$A" "$COMMIT_TAG" "$NOT_MOVED"' '      :' > "$M/v1.sh" || stop "v1 copy"
  [ "$(changed_lines "$S" "$M/v1.sh")" -eq 2 ] || stop "the v1 copy must differ in exactly two lines"
  diff "$S" "$M/v1.sh" | sed 's/^/      v1 copy: /'
}
mutations() {
  local S="$STACK/scripts/deploy-prod.sh" M="$DT/mut"; mkdir -p "$M"
  make_v1
  mutate digest-pull R2 "$DT/src/deploy-prod.f4366.sh" "pull by digest, then docker tag :main (the PR 4593 script)" \
    'lost every record|restart mode failed'
  # Version 1's order: caught when, run through R6's simulated pull result, A is left with no
  # record before any prune, `docker tag <A>` fails, and restart mode fails (case_R6v1).
  WHY=0; case_R6v1 > "$DT/mut.out" 2>&1
  if [ "$?" -eq 0 ] && [ "$WHY" -eq 0 ]; then
    ok "MUTATION pull-main-no-record caught by R6 (version 1's order): before any prune A has no record, docker tag <A> fails, restart mode fails"
    grep 'v1:' "$DT/mut.out"
  else bad "MUTATION pull-main-no-record: version 1's order did not lose A as R6 requires"; sed 's/^/      /' "$DT/mut.out"; fi
  sub_once "$S" '      [ "$ST" = found ] ||' '      true ||' > "$M/norec.sh" || stop "norec copy"
  mutate no-record-check R6b "$M/norec.sh" "the protected-record check after the pull removed" \
    'did not stop at the record check'
  sub_once "$S" '    [ -n "$ID" ] && [ "$ID" = "${PINNED[$n]}" ] ||' '    true ||' > "$M/noid.sh" || stop "noid copy"
  mutate no-id-check R5 "$M/noid.sh" "the image ID check before :main moves removed" \
    'image ID check|unchecked image'
  sub_once "$S" '      [ "$M" = "$A" ] || set_tag "$A" "${IMAGE}:main" "$NOT_MOVED"' '      :' > "$M/nostep2.sh" || stop "nostep2 copy"
  mutate no-step-2 R4 "$M/nostep2.sh" "step 2 (point :main at the running image) removed" \
    'step 2 did not run|not on the running image after step 2'
  sub_once "$S" 'timeout -k 5 60 docker tag "$1" "$2" >>"$BUILD_LOG" 2>&1 || rc=$?' 'timeout -k 5 60 docker tag "$1" "$2" >>"$BUILD_LOG" 2>&1 || true' > "$M/ignore.sh" || stop "ignore copy"
  mutate ignore-tag-exit R7b "$M/ignore.sh" "a nonzero docker tag exit ignored (step 3.1's C1)" \
    'timed-out tag|pulled after a failed tag'
  # R7b's contrast: with the exit ignored, the late deletion leaves the running image with NO record.
  if ! SUT="$M/ignore.sh" case_R7b >/dev/null 2>&1 && ! has_rec "$(v $I old)" && ! restart_ok $I; then
    ok "R7b CONTRAST: ignoring that exit leaves the running image with no record, and restart fails"
  else bad "R7b CONTRAST did not reproduce: the C1 rule may not be needed as described"; fi
}

wrapper_selfcheck() { # the wrapper runs the real command unless a hook says otherwise
  local W="$DT/bin/docker" out rc
  : > "$DT/hooks"
  out="$("$W" version -f '{{.Server.Version}}' 2>/dev/null)"
  [ "$out" = 29.2.1 ] || stop "wrapper self-check: with no hooks the real command did not run (got '$out')"
  hook before "no-such-command-text" "exit_code 9"
  out="$("$W" version -f '{{.Server.Version}}' 2>/dev/null)"; rc=$?
  [ "$out" = 29.2.1 ] && [ "$rc" -eq 0 ] || stop "wrapper self-check: a hook that does not match changed the command"
  [ -s "$DT/hooks" ] || stop "wrapper self-check: a hook that did not match was removed"
  : > "$DT/hooks"
  hook instead "version -f" "exit_code 7"
  out="$("$W" version -f '{{.Server.Version}}' 2>/dev/null)"; rc=$?
  [ -z "$out" ] && [ "$rc" -eq 7 ] || stop "wrapper self-check: an instead hook did not replace the command"
  [ ! -s "$DT/hooks" ] || stop "wrapper self-check: a fired hook was not removed"
  hook instead "version -f" 'printf "%s" "${ARGS[-1]}" > "$DT/argcheck"'
  "$W" version -f '{{.Server.Version}}' >/dev/null 2>&1
  [ "$(cat "$DT/argcheck" 2>/dev/null)" = '{{.Server.Version}}' ] || stop "wrapper self-check: a hook cannot read the command's arguments"
  : > "$DT/hooks"
  hook instead "version -f" 'chain instead "info -f" "exit_code 5"; exit_code 6'
  "$W" version -f '{{.Server.Version}}' >/dev/null 2>&1; rc=$?
  [ "$rc" -eq 6 ] && grep -qx 'instead|info -f|exit_code 5' "$DT/hooks" || stop "wrapper self-check: chain did not arm the next hook"
  "$W" info -f '{{.ID}}' >/dev/null 2>&1; rc=$?
  [ "$rc" -eq 5 ] && [ ! -s "$DT/hooks" ] || stop "wrapper self-check: a chained hook did not fire once"
  : > "$DT/hooks"; : > "$DT/calls"
  ok "wrapper self-check: real commands run, unmatched hooks wait, instead hooks replace, chained hooks fire once"
}

main() {
  check_isolation
  build_images
  preflight
  make_stack
  wrapper_selfcheck
  run_case R1 "a two-service deploy runs the checked images and protects the old ones"
  run_case R2 "from a PR 4593 state, killed after :main moved: the running image survives prune"
  run_case R3 "CONTRAST: the PR 4593 script, killed after its tag, loses the running image"
  run_case R4 "step 2 points :main back at the running image before anything else"
  run_case R5 "the race: an image published after the check never becomes :main"
  run_case R6 "a cancelled pull's result: :main still protects the running image; a retry keeps it protected"
  run_case R6b "the same result reported as success: stops at the record check; a retry keeps it protected"
  run_case R7a "R7a: killed during the pull, the commit tag moves after exit: :main keeps A"
  run_case R7a2 "R7a: the commit tag moves after step 3.1's read-back: stops unless 3.3 confirms A's record"
  run_case R7a3 "R7a: ...and A's new record is removed: stops at step 3.3 with :main on A"
  run_case R7b "C1 in step 3.1: a timed-out tag stops before the pull"
  run_case R7c "C1 in step 2: a timed-out tag stops before the commit tag changes"
  run_case R7c2 "R7c: digest-only start, the late tag lands before prune: :main protects A"
  run_case R7d "step 5 times out: no compose, the running image survives"
  run_case R7d1 "R7d: 1st service, timeout before :main moves, the move lands after exit"
  run_case R7d2 "R7d: 2nd service, timeout before :main moves, the move lands after exit"
  run_case R7d3 "R7d: 1st service, :main moves first, then a timeout is reported"
  run_case R7d4 "R7d: 2nd service, :main moves first, then a timeout is reported"
  run_case R9 "no record: deploy stops, restart fails, the plan's recovery blocks fix it"
  run_case R9_busy "recovery block 3 with the lock busy: exit 75, nothing changed"
  run_case R9_moved "recovery: the container changes before block 3: block 3 refuses, :main stays"
  run_case R9_pullfail "recovery: block 2's download fails: stop, nothing changed"
  run_case R9_tagtimeout "recovery: block 3's tag takes effect, then times out: stop"
  run_case R10 "compose fails before replacing: the old image keeps its protected record"
  limits
  interruptions
  mutations
  echo
  [ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
}
main "$@"
