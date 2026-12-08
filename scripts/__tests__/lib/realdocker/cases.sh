# The real Docker cases (R1 to R10) and the six real mutations. Sourced inside the dind
# container after env.sh. Each case function returns 0 when the behavior the plan
# promises happened; `why` says which check failed. Every prune has NO age filter.
I=intelligence; N=nginx
v() { printf '%s' "${IMG[$1:$2]}"; }
MI="${REG}intelligence:main"
ctag() { printf '%s%s:sha-%s' "$REG" "$1" "$(cat "$DT/head")"; }
WHY=0
why() {
  WHY=1
  printf '      why: %s\n' "$*"; tail -n 6 "$DT/out" | sed 's/^/      out: /'
  if [ -s "$DT/stderr" ]; then tail -n 12 "$DT/stderr" | sed 's/^/      docker error: /'; : > "$DT/stderr"; fi
  return 1
}

case_R1() { # a normal two-service deploy
  reset tag; deploy
  [ "$RC" -eq 0 ] || why "deploy exit $RC"
  [ "$(running $I)" = "$(v $I new)" ] && [ "$(running $N)" = "$(v $N new)" ] || why "not running the checked images"
  has_dangling "$(v $I old)" && has_dangling "$(v $N old)" || why "an old image has no protected record"
  ! names_of "$(v $I new)" | grep -q '@sha256' || why "a digest record was made"
  called "pull $(ctag $I)" && ! called "pull $MI" || why "pulled the wrong reference"
}
case_R2() { # transition from a PR 4593 state; killed after :main moved, before compose
  reset digest
  hook after "tag $(v $I new) $MI" "kill KILL"; deploy
  [ "$(main_of $I)" = "$(v $I new)" ] || why ":main did not move before the kill"
  prune
  has_rec "$(v $I old)" || why "the running image lost every record"
  restart_ok $I || why "restart mode failed"
}
case_R3() { # CONTRAST: the PR 4593 script, killed after its docker tag moved :main
  reset digest
  hook after "tag $(v $I new) $MI" "kill KILL"; SUT="$DT/src/deploy-prod.f4366.sh" deploy
  [ "$(main_of $I)" = "$(v $I new)" ] || why ":main did not move, so this proves nothing"
  log "      records of the running image before prune: $(names_of "$(v $I old)" | tr '\n' ' ')"
  prune
  ! has_rec "$(v $I old)" || why "the running image kept a record: the cause may be wrong"
  ! restart_ok $I || why "restart mode worked: the cause may be wrong"
}
case_R4() { # :main elsewhere and only a digest record; killed right after step 2
  reset elsewhere
  hook after "tag $(v $I old) $MI" "kill KILL"; deploy
  called "tag $(v $I old) $MI" || why "step 2 did not run"
  [ "$(main_of $I)" = "$(v $I old)" ] || why ":main is not on the running image after step 2"
  prune
  restart_ok $I || why "restart mode failed after step 2"
}
case_R5() { # the race: both registry tags change after the check, before the pull
  reset tag
  hook before "pull $(ctag $I)" "publish $I $(v $I evil)"; deploy
  [ "$RC" -ne 0 ] || why "the deploy succeeded with an unchecked image"
  grep -q "image ($(ctag $I)) is not $(v $I new)" "$DT/out" || why "it was not the image ID check that stopped it"
  [ "$(main_of $I)" = "$(v $I old)" ] || why ":main moved to the unchecked image"
  prune
  restart_ok $I || why "restart mode failed"
}
case_R6() { # a cancelled pull's result: tag moved, no protected record, error returned
  reset tag
  hook instead "pull ${REG}$I:" "real pull \"\${ARGS[-1]}\"; ctr_rm moby-dangling@$(v $I old); exit_code 1"; deploy
  [ "$RC" -ne 0 ] || why "the deploy did not stop"
  called "hook instead: real pull" || why "the simulated pull never ran, so this proves nothing"
  [ "$("$REAL" image inspect -f '{{.Id}}' "$(ctag $I)" 2>/dev/null)" = "$(v $I new)" ] || why "the pull did not move the commit tag, so this proves nothing"
  has_rec "$(v $I old)" || why "the running image has no record at all before prune"
  ! has_dangling "$(v $I old)" || why "the simulated state is wrong: a dangling record remains"
  [ "$(main_of $I)" = "$(v $I old)" ] || why ":main is not on the running image"
  prune
  restart_ok $I || why "restart mode failed"
}
case_R6b() { # the same result, but the pull returns success: must stop at the record check
  reset tag
  hook instead "pull $(ctag $I)" "real pull \"\${ARGS[-1]}\"; ctr_rm moby-dangling@$(v $I old); exit_code 0"
  hook after "tag $(v $I new) $MI" "kill KILL"; deploy
  called "hook instead: real pull" || why "the simulated pull never ran, so this proves nothing"
  [ "$("$REAL" image inspect -f '{{.Id}}' "$(ctag $I)" 2>/dev/null)" = "$(v $I new)" ] || why "the pull did not move the commit tag, so this proves nothing"
  grep -q "Docker did not make a protected record" "$DT/out" || why "it did not stop at the record check"
  [ "$(main_of $I)" = "$(v $I old)" ] || why ":main moved without a confirmed record"
  prune
  restart_ok $I || why "restart mode failed"
}
case_R7b() { # C1 in step 3.1: the tag reads back, but timed out with its deletion pending
  reset tag; ctr_dangling_now "$(v $I old)"
  hook instead "tag $(v $I old) $(ctag $I)" "real tag $(v $I old) $(ctag $I); ctr_dangling $(v $I old); exit_code 124"
  hook after "tag $(v $I new) $MI" "ctr_rm moby-dangling@$(v $I old); kill KILL"; deploy
  grep -q "exited 124" "$DT/out" || why "it did not stop on the timed-out tag"
  ! called "pull $(ctag $I)" || why "it pulled after a failed tag"
  ctr -n moby images rm "moby-dangling@$(v $I old)" >/dev/null 2>&1   # the late deletion lands
  prune
  restart_ok $I || why "restart mode failed"
}
case_R7c() { # C1 in step 2: :main elsewhere, the running image has only a dangling record
  reset elsewhere; ctr_dangling_now "$(v $I old)"; ctr -n moby images rm "${REG}$I@$(v $I old)" >/dev/null 2>&1
  hook instead "tag $(v $I old) $MI" "real tag $(v $I old) $MI; ctr_dangling $(v $I old); exit_code 124"; deploy
  ! called "tag $(v $I old) $(ctag $I)" || why "the commit tag changed after a failed step 2"
  ctr -n moby images rm "moby-dangling@$(v $I old)" >/dev/null 2>&1
  prune
  restart_ok $I || why "restart mode failed: :main should protect it"
}
case_R7d() { # step 5 times out before :main moves; the move lands after the script exits
  reset tag
  hook instead "tag $(v $I new) $MI" "exit_code 124"; deploy
  ! called "up -d" || why "compose ran after a failed :main move"
  "$REAL" tag "$(v $I new)" "$MI" >/dev/null 2>&1
  prune
  has_rec "$(v $I old)" && restart_ok $I || why "the running image did not survive"
}
case_R10() { # compose fails before replacing; :main is on the checked image
  reset tag
  hook instead "up -d" "exit_code 1"; deploy
  [ "$RC" -ne 0 ] && [ "$(main_of $I)" = "$(v $I new)" ] || why "unexpected state after the failed compose"
  has_dangling "$(v $I old)" || why "the running image has no protected record"
  prune
  restart_ok $I || why "restart mode failed"
}
ctr_dangling_now() { local s; s="$(names_of "$1" | head -1)"; ctr -n moby images tag --local "$s" "moby-dangling@$1" >/dev/null 2>&1 || ctr -n moby images tag "$s" "moby-dangling@$1" >/dev/null 2>&1; has_dangling "$1" || stop "cannot make a dangling record with ctr"; }

run_case() { # run_case <name> <description>
  local t0=$SECONDS rc
  WHY=0; "case_$1"; rc=$?
  # A case passes only if it returned 0 AND no check inside it called `why`.
  if [ "$rc" -eq 0 ] && [ "$WHY" -eq 0 ]; then ok "$1 $2 ($((SECONDS - t0))s)"; else bad "$1 $2 ($((SECONDS - t0))s)"; fi
}

# --- documented limits: shown, never counted as a pass for the design ----------------------
limits() {
  reset tag; ctr_dangling_now "$(v $I old)"
  hook after "tag $(v $I new) $MI" "ctr_rm moby-dangling@$(v $I old); kill KILL"; deploy
  if ! has_rec "$(v $I old)"; then ok "R7e LIMIT confirmed: an earlier command's late deletion after :main moves leaves no record"
  else bad "R7e the documented limit did not reproduce as described"; fi
  reset elsewhere; hook instead "tag $(v $I old) $MI" "exit_code 124"; deploy; prune
  if ! has_rec "$(v $I old)"; then ok "R7c LIMIT confirmed: with only a digest record, a timed-out step 2 leaves it to prune"
  else bad "R7c the digest-only limit did not reproduce as described"; fi
  reset tag; hook instead "up -d" "exit_code 1"; deploy
  "$REAL" tag "$(v $I old)" "${REG}$I:by-hand" >/dev/null 2>&1; prune
  if ! restart_ok $I; then ok "R10 manual tag confirmed: tagging the earlier image by hand loses its protection"
  else bad "R10 tagging by hand did not lose the protection: the warning may be wrong"; fi
}

# --- R8: realistic interruptions -----------------------------------------------------------
interruptions() {
  local p
  for p in "tag $(v $I old) $(ctag $I)" "pull $(ctag $I)" "tag $(v $I new) $MI"; do
    reset tag; hook after "$p" "kill KILL"; deploy; prune
    if restart_ok $I; then ok "R8 killed after '${p:0:30}': restart works after prune"; else bad "R8 killed after '${p:0:30}'"; fi
    reset tag; hook after "$p" "kill TERM"; deploy; prune
    if restart_ok $I; then ok "R8 TERM after '${p:0:30}': restart works after prune"; else bad "R8 TERM after '${p:0:30}'"; fi
  done
  reset tag; hook before "pull $(ctag $I)" "cancel_pull 0.2"; deploy
  [ "$(main_of $I)" = "$(v $I old)" ] || [ "$RC" -eq 0 ] || bad "R8 cancelled real pull moved :main without finishing"
  prune
  if restart_ok $I; then ok "R8 the real pull client killed mid-pull: restart works after prune"; else bad "R8 real pull client killed"; fi
  reset tag; mount -t tmpfs -o size=128k tmpfs /tmp
  hook after "tag $(v $I old) $(ctag $I)" "dd if=/dev/zero of=/tmp/fill bs=4k >/dev/null 2>&1; true"; deploy
  umount /tmp 2>/dev/null
  log "      full disk: deploy exit $RC, running $(running $I | cut -c1-19)"
  prune
  if restart_ok $I; then ok "R8 log disk full before the pull: whatever ran, restart works after prune"; else bad "R8 log disk full"; fi
}
