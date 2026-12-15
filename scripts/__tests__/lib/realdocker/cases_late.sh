# Late changes (R6's version 1 contrast, R7a, R7c's late tag, R7d, R7e's restart limit).
# Sourced inside the dind container after env.sh and cases.sh. Each case logs its starting
# records, when the late change happens, and the records after it.

# CONTRAST: version 1's order, modelled by a copy of the finished script ($DT/mut/v1.sh):
# it pulls :main itself, with no step 3.1 tag and no confirmed record. The same simulated
# pull result as R6, on :main. Before any prune, A must have no record and `docker tag <A>`
# must fail, and restart mode must fail. If not, R6 is not testing the problem.
case_R6v1() {
  reset tag
  local A; A="$(v $I old)"
  [ "$(names_of "$A")" = "$MI" ] || why "the start is wrong: A must have only :main, has [$(recs "$A")]"
  hook instead "pull $MI" "real pull \"\${ARGS[-1]}\"; ctr_rm moby-dangling@$A; exit_code 1"
  SUT="$DT/mut/v1.sh" deploy
  called "hook instead: real pull" || why "the simulated pull of :main never ran, so this proves nothing"
  [ "$(main_of $I)" = "$(v $I new)" ] || why ":main did not move to the new image, so this proves nothing"
  log "      v1: before any prune, A has [$(recs "$A")]"
  ! has_rec "$A" || why "before any prune, A still has a record: the cause may be wrong"
  if "$REAL" tag "$A" "${REG}$I:v1-probe" >/dev/null 2>&1; then why "docker tag <A> worked before any prune: the cause may be wrong"; fi
  ! restart_ok $I || why "restart mode worked: the cause may be wrong"
}

# R7a (1): the script is killed during the pull; the commit tag moves only after it has exited.
case_R7a() {
  reset tag
  local A; A="$(v $I old)"
  log "      start: :main on A; A has [$(recs "$A")]"
  hook instead "pull $(ctag $I)" "kill KILL; sleep 1; real pull \"\${ARGS[-1]}\""; deploy
  [ "$RC" -ne 0 ] || why "the script was not killed"
  [ "$("$REAL" image inspect -f '{{.Id}}' "$(ctag $I)" 2>/dev/null)" = "$(v $I new)" ] \
    || why "the late commit-tag change did not land, so this proves nothing"
  log "      after the late change: A has [$(recs "$A")]"
  ! called " up -d " || why "compose ran"
  [ "$(main_of $I)" = "$A" ] || why ":main is not on A after the late change"
  prune
  has_rec "$A" && restart_ok $I || why "A did not survive prune and restart"
}

# R7a (2): the commit tag moves to the new image right after step 3.1's read-back of A.
#   r7a_after_readback keep:   the move alone
#   r7a_after_readback remove: the move, then A's new dangling record is removed
# Allowed results: the deploy stops at step 3.3 with :main on A, OR step 3.3 confirmed A's
# exact dangling record (checked just before the first :main move) and the deploy finished.
r7a_after_readback() {
  reset tag
  local A act; A="$(v $I old)"
  log "      start: :main on A; A has [$(recs "$A")]"
  act="real pull \"\${ARGS[-1]}\""; [ "$1" = remove ] && act+="; ctr_rm moby-dangling@$A"
  hook after "image inspect -f {{.Id}} $(ctag $I)" "$act"
  hook before "tag $(v $I new) $MI" "rec_snap $DT/r7asnap $A"; deploy
  called "hook after: real pull" || why "the late change never ran, so this proves nothing"
  log "      exit $RC; A has [$(recs "$A")]"
  if grep -q "Docker did not make a protected record" "$DT/out"; then
    [ "$(main_of $I)" = "$A" ] && [ "$(running $I)" = "$A" ] || why "it stopped at step 3.3, but :main is not on A"
    ! recorded || why "a stopped deploy was recorded as a success"
  else
    [ "$RC" -eq 0 ] || why "it stopped somewhere other than step 3.3"
    [ "$(cat "$DT/r7asnap" 2>/dev/null)" = "$A yes" ] || why "it went past step 3.3 without A's exact dangling record"
  fi
  prune
  restart_ok $I || why "restart mode failed after prune"
}
case_R7a2() { r7a_after_readback keep; }
case_R7a3() { r7a_after_readback remove; }

# R7c, separate run: digest-only start, step 2 reports a timeout before the tag changes, and the
# late tag lands BEFORE prune. :main then points at A, so A survives.
case_R7c2() {
  reset elsewhere
  local A; A="$(v $I old)"
  log "      start: :main elsewhere; A has [$(recs "$A")]"
  hook instead "tag $A $MI" "exit_code 124"; deploy
  grep -q "exited 124" "$DT/out" || why "it did not stop on the timed-out tag"
  ! called "tag $A $(ctag $I)" || why "the commit tag changed after a failed step 2"
  "$REAL" tag "$A" "$MI" >/dev/null 2>&1 || why "the late tag could not be made"
  log "      after the late tag: A has [$(recs "$A")]"
  prune
  [ "$(main_of $I)" = "$A" ] && restart_ok $I || why "A did not survive: :main should protect it"
}

# R7d: step 5 for <svc> reports a timeout after A's dangling record was confirmed.
#   late:  before :main moves; the move lands after the script exits
#   first: :main moves first, then the timeout is reported
r7d() { # r7d <svc> <late|first>
  local svc="$1" how="$2" A D M s
  A="$(v $svc old)"; D="$(v $svc new)"; M="${REG}$svc:main"
  reset tag
  if [ "$how" = late ]; then hook instead "tag $D $M" "exit_code 124"
  else hook instead "tag $D $M" "real tag $D $M; exit_code 124"; fi
  deploy
  grep -q "exited 124" "$DT/out" || why "it did not stop on the timed-out :main move"
  ! called " up -d " || why "compose ran after a failed :main move"
  if [ "$how" = first ]; then [ "$(main_of $svc)" = "$D" ] || why ":main did not move first, so this proves nothing"
  else "$REAL" tag "$D" "$M" >/dev/null 2>&1 || why "the late :main move could not be made"; fi
  has_dangling "$A" || why "A's confirmed dangling record is gone"
  prune
  for s in $I $N; do has_rec "$(v $s old)" && restart_ok $s || why "$s's running image did not survive prune and restart"; done
}
case_R7d1() { r7d $I late; }
case_R7d2() { r7d $N late; }
case_R7d3() { r7d $I first; }
case_R7d4() { r7d $N first; }

# R7e (restart): a late :main change after restart mode's tag and before its `up`. A documented
# limit: report what starts and whether restart's existing image check fails. Never a pass.
r7e_restart() {
  reset tag
  local A D now; A="$(v $I old)"; D="$(v $I new)"
  "$REAL" pull -q "${REG}$I@$D" >/dev/null || stop "R7e: cannot pull the other image"
  hook after "tag $A $MI" "real tag $D $MI"; restart_hooked $I
  now="$(running $I)"
  if [ "$now" = "$D" ] && [ "$RC" -ne 0 ] && grep -q "different image than before the restart" "$DT/out.restart"; then
    ok "R7e LIMIT confirmed (restart): a late :main change before restart's up starts the other image; restart's image check reports a failure"
  else bad "R7e restart limit differs from the plan: started $(printf '%s' "$now" | cut -c8-19), exit $RC"; fi
}
