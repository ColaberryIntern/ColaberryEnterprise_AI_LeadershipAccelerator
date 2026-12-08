#!/usr/bin/env bash
# Runs INSIDE the throwaway dind container started by deployProdRealDocker.test.sh.
# Never run this on a real host: it prunes every image of the Docker it talks to.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/env.sh"
. "$HERE/cases.sh"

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

# --- the six real mutations: each must make its named case fail -----------------------------
mutate() { # mutate <name> <case> <copy file> <description>
  local rc; WHY=0; SUT="$3" "case_$2" > "$DT/mut.out" 2>&1; rc=$?
  if [ "$rc" -eq 0 ] && [ "$WHY" -eq 0 ]; then bad "MUTATION $1 survived: $4"; sed 's/^/      /' "$DT/mut.out"
  else ok "MUTATION $1 caught by $2: $4"; grep 'why:' "$DT/mut.out" | head -1; fi
}
mutations() {
  local S="$STACK/scripts/deploy-prod.sh" M="$DT/mut"; mkdir -p "$M"
  mutate digest-pull R2 "$DT/src/deploy-prod.f4366.sh" "pull by digest, then docker tag :main (the PR 4593 script)"
  sub_once "$S" 'COMMIT_TAG="${IMAGE}:sha-${HEAD_SHA}"' 'COMMIT_TAG="${IMAGE}:main"' > "$M/v1a" &&
    sub_once "$M/v1a" '      set_tag "$A" "$COMMIT_TAG" "$NOT_MOVED"' '      :' > "$M/v1.sh" || stop "v1 copy"
  diff "$S" "$M/v1.sh" | sed 's/^/      v1 copy: /'
  mutate pull-main-no-record R6 "$M/v1.sh" "pull :main directly with no confirmed record (version 1's order)"
  sub_once "$S" '      [ "$ST" = found ] ||' '      true ||' > "$M/norec.sh" || stop "norec copy"
  mutate no-record-check R6b "$M/norec.sh" "the protected-record check after the pull removed"
  sub_once "$S" '    [ -n "$ID" ] && [ "$ID" = "${PINNED[$n]}" ] ||' '    true ||' > "$M/noid.sh" || stop "noid copy"
  mutate no-id-check R5 "$M/noid.sh" "the image ID check before :main moves removed"
  sub_once "$S" '      [ "$M" = "$A" ] || set_tag "$A" "${IMAGE}:main" "$NOT_MOVED"' '      :' > "$M/nostep2.sh" || stop "nostep2 copy"
  mutate no-step-2 R4 "$M/nostep2.sh" "step 2 (point :main at the running image) removed"
  sub_once "$S" 'timeout -k 5 60 docker tag "$1" "$2" >>"$BUILD_LOG" 2>&1 || rc=$?' 'timeout -k 5 60 docker tag "$1" "$2" >>"$BUILD_LOG" 2>&1 || true' > "$M/ignore.sh" || stop "ignore copy"
  mutate ignore-tag-exit R7b "$M/ignore.sh" "a nonzero docker tag exit ignored (step 3.1's C1)"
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
  : > "$DT/hooks"; : > "$DT/calls"
  ok "wrapper self-check: real commands run, unmatched hooks wait, instead hooks replace"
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
  run_case R6 "a cancelled pull's result: :main still protects the running image"
  run_case R6b "the same result reported as success: stops at the record check"
  run_case R7b "C1 in step 3.1: a timed-out tag stops before the pull"
  run_case R7c "C1 in step 2: a timed-out tag stops before the commit tag changes"
  run_case R7d "step 5 times out: no compose, the running image survives"
  run_case R9 "no record: deploy stops, restart fails, the plan's recovery blocks fix it"
  run_case R9_busy "recovery block 3 with the lock busy: exit 75, nothing changed"
  run_case R10 "compose fails before replacing: the old image keeps its protected record"
  limits
  interruptions
  mutations
  echo
  [ "$FAILS" -eq 0 ] && echo "ALL PASS" || { echo "$FAILS FAILED"; exit 1; }
}
main "$@"
