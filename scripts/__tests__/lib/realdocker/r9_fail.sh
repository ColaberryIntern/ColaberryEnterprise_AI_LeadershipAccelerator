# R9's failure cases. The approved recovery blocks run unchanged (only SVC= and REPO=), in one
# clean interactive bash, as the operator would. A marked TEST ACTION line between blocks makes
# the failure happen. After each failure the test stops, as the operator must, and checks that
# nothing else ran and that the tags and records are as the recovery notes say: any failure
# other than exit 75 means a tag may still change later, and :main must not be pointed at A.

r9_setup() { # the running image A loses every record; the blocks are extracted and hash-checked
  reset tag
  local A nm; A="$(v $I old)"
  for nm in $(names_of "$A"); do ctr -n moby images rm "$nm" >/dev/null; done
  ! has_rec "$A" || stop "R9: could not remove the records"
  recovery_script > "$DT/recovery.sh" || stop "R9: could not extract the recovery blocks"
  : > "$DT/hooks"; : > "$DT/calls"
}
rec_session() { # rec_session <input> [dir first in PATH]
  ( cd /root && env -i HOME=/root PATH="${2:+$2:}/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" DT="$DT" \
      CONTAINERD_ADDRESS="$CONTAINERD_ADDRESS" bash --norc --noprofile -i < "$1" ) > "$DT/rec.out" 2>/dev/null
}
act_line() { printf 'bash %s/act.sh >/dev/null 2>&1   # TEST ACTION, not part of the recovery\n' "$DT"; }
block1_ok() { # block 1 printed what it must, so the failure later is the one under test
  grep -qF "rc=0 $(v $I old)" "$DT/rec.out" && [ "$(grep -c '^ok$' "$DT/rec.out")" -eq 2 ] \
    && grep -qF "Digest:    $(v $I old)" "$DT/rec.out"
}
last_rc() { grep -E '^rc=[0-9]+' "$DT/rec.out" | tail -1; }

case_R9_moved() { # the container changes to another image before block 3
  r9_setup
  local A O d="$DT/rb"; A="$(v $I old)"; O="$(v $I other)"
  printf '%s\n' "set -e" "$REAL pull -q ${REG}$I@$O" "$REAL tag $O $MI" \
    "cd $STACK && $REAL compose -f docker-compose.production.yml up -d --force-recreate --no-deps $I" > "$DT/act.sh"
  { cat "$d/b1y" "$d/b2"; act_line; cat "$d/b3"; } > "$DT/in"
  rec_session "$DT/in"
  block1_ok || why "block 1 did not pass, so this proves nothing"
  [ "$(running $I)" = "$O" ] || why "the container did not change, so this proves nothing"
  local rc; rc="$(last_rc)"
  [ "$rc" != "rc=0" ] && [ "$rc" != "rc=75" ] || why "block 3 did not refuse the changed container ($rc)"
  [ "$(main_of $I)" = "$O" ] || why ":main moved although block 3 refused"
  [ "$(names_of "$A")" = "${REG}$I@$A" ] || why "A's records are not just block 2's download: [$(recs "$A")]"
  log "      R9 moved: block 3 $rc; :main stays on the other image; A has [$(recs "$A")]"
}

case_R9_pullfail() { # block 2's download fails (the registry is down)
  r9_setup
  local A d="$DT/rb"; A="$(v $I old)"
  printf '%s\n' "$REAL stop registry" > "$DT/act.sh"
  { cat "$d/b1y"; act_line; cat "$d/b2"; } > "$DT/in"
  rec_session "$DT/in"
  "$REAL" start registry >/dev/null 2>&1
  local i; for i in $(seq 1 30); do wget -qO- http://localhost:5000/v2/ >/dev/null 2>&1 && break; sleep 1; done
  block1_ok || why "block 1 did not pass, so this proves nothing"
  grep -qE '^rc=[1-9][0-9]*$' "$DT/rec.out" || why "block 2's pull did not report a failure"
  ! has_rec "$A" || why "A has a record after the failed pull: [$(recs "$A")]"
  [ -z "$(main_of $I)" ] || why ":main exists after the failed pull"
  log "      R9 pull failed: block 2 $(grep -E '^rc=[1-9]' "$DT/rec.out" | head -1); A still has no record; :main absent"
}

case_R9_tagtimeout() { # block 3's tag takes effect, then times out
  r9_setup
  local A d="$DT/rb"; A="$(v $I old)"
  hook instead "tag $A ${REG}$I:main" "real tag $A ${REG}$I:main; exit_code 124"
  { cat "$d/b1y" "$d/b2" "$d/b3"; } > "$DT/in"
  rec_session "$DT/in" "$DT/bin"
  block1_ok || why "block 1 did not pass, so this proves nothing"
  called "hook instead: real tag" || why "the simulated tag never ran, so this proves nothing"
  [ "$(last_rc)" = "rc=124" ] || why "block 3 did not report the timeout ($(last_rc))"
  [ "$(main_of $I)" = "$A" ] || why "the tag did not take effect, so this proves nothing"
  log "      R9 tag timed out: block 3 rc=124; :main on A (took effect); A has [$(recs "$A")]; the operator stops here"
}
