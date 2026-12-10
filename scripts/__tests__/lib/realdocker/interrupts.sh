# R8: realistic interruptions at fixed points, checked the way G3 requires. Sourced inside the
# dind container after env.sh and cases.sh.
#
# Closing the output reader does not stop a script that is not writing, and a full disk does
# not always fail at the same place, so some of these deploys can correctly finish. Each case
# records what actually ran (last Docker step, whether `up` ran, whether the container was
# replaced, the image it runs, the exit code), then checks the result the plan allows:
#   main     A's container still runs, and :main still points at A (before any prune)
#   both     ...and A also has its confirmed dangling record
#   dangling A's container still runs, and A has its confirmed dangling record
#   any      either A still runs with :main or its dangling record, or the deploy finished on
#            D with :main on D. No running container is its own result, and never passes.
#   closed   the reader-closed cases, pinned to the state CI run 48202078460 observed at all
#            five points: exit 141 (SIGPIPE at the first write after the first :main move),
#            `up` not run, A still runs, :main on D, and A has its confirmed dangling record.
# Every case then prunes and checks that restart mode works on whatever is running.

r8_result() { # r8_result <name> <want> [the hook action that must have fired]
  local name="$1" want="$2" need="${3:-}" A D now up=no rep=no last
  A="$(v $I old)"; D="$(v $I new)"
  if [ -n "$need" ] && ! grep -q "^hook [a-z]*: $need" "$DT/calls"; then
    bad "R8 $name: the interruption never happened at this point, so this proves nothing"
    log "      calls: $(grep -E '^(hook|docker (tag|pull))' "$DT/calls" | cut -c1-60 | tr '\n' ';')"
    log "      out: $(tail -n 3 "$DT/out" | tr '\n' ';')"
    return
  fi
  called " up -d " && up=yes
  now="$(running $I)"
  [ -n "$now" ] && [ "$now" != "$A" ] && rep=yes
  last="$(grep -E '^docker (tag|pull|compose .* up)' "$DT/calls" | tail -1 | cut -c1-70)"
  log "      R8 $name: last docker step '${last:-none}'; up ran: $up; replaced: $rep; image $(printf '%s' "$now" | cut -c8-19); exit $RC${READER:+; reader $READER}"
  if [ -n "${READER:-}" ]; then
    log "      calls: $(grep -E '^(hook|docker (tag|pull|image inspect))' "$DT/calls" | cut -c1-70 | tr '\n' ';')"
    log "      out: $(tail -n 3 "$DT/out" | tr '\n' ';')"
  fi
  READER=""
  if [ "$RC" -ne 0 ] && recorded; then bad "R8 $name: a failed deploy was recorded as a success"; return; fi
  if [ "$want" = closed ]; then
    [ "$RC" -eq 141 ] || { bad "R8 $name: expected exit 141 (SIGPIPE on the closed reader), got $RC"; return; }
    [ "$up" = no ] || { bad "R8 $name: up ran after the reader closed"; return; }
    [ "$now" = "$A" ] || { bad "R8 $name: A is not the running image: $(printf '%s' "$now" | cut -c8-19)"; return; }
    [ "$(main_of $I)" = "$D" ] || { bad "R8 $name: :main is not on D: $(main_of $I | cut -c8-19)"; return; }
    has_dangling "$A" || { bad "R8 $name: A has no confirmed dangling record: [$(recs "$A")]"; return; }
    prune
    if has_rec "$A" && restart_ok $I; then ok "R8 $name: exit 141, up not run, A runs, :main on D, A dangling; A survives prune and restart"
    else bad "R8 $name: A did not survive prune and restart"; fi
    return
  fi
  if [ "$RC" -eq 0 ] && [ "$want" != any ]; then bad "R8 $name: the deploy finished after a fixed stop point"; return; fi
  case "$now" in
    "$A")
      case "$want" in
        main)     [ "$(main_of $I)" = "$A" ] ;;
        both)     [ "$(main_of $I)" = "$A" ] && has_dangling "$A" ;;
        dangling) has_dangling "$A" ;;
        any)      [ "$(main_of $I)" = "$A" ] || has_dangling "$A" ;;
      esac || { bad "R8 $name: A does not have the record the plan promises here ($want): [$(recs "$A")], :main $(main_of $I | cut -c8-19)"; return; }
      prune
      if has_rec "$A" && restart_ok $I; then ok "R8 $name: stopped on A with its promised record ($want); A survives prune and restart"
      else bad "R8 $name: A did not survive prune and restart"; fi ;;
    "$D")
      [ "$want" = any ] || { bad "R8 $name: the checked image replaced A after a fixed stop point"; return; }
      [ "$(main_of $I)" = "$D" ] || { bad "R8 $name: the checked image runs, but :main is not on it"; return; }
      prune
      if restart_ok $I; then ok "R8 $name: the deploy finished on the checked image; :main is on it and restart works"
      else bad "R8 $name: restart failed on the checked image"; fi ;;
    "") bad "R8 $name: no running container (its own result; it cannot pass)" ;;
    *)  bad "R8 $name: an unexpected image is running" ;;
  esac
}

r8_start() { # r8_start <tag|elsewhere>: reset, and log the exact starting records
  reset "$1"
  log "      R8 start ($1): A has [$(recs "$(v $I old)")], :main $(main_of $I | cut -c8-19)"
}

fill_tmp() { printf 'dd if=/dev/zero of=/tmp/fill bs=4k >/dev/null 2>&1; true'; }

interruptions() {
  local A D CT act sig
  A="$(v $I old)"; D="$(v $I new)"; CT="$(ctag $I)"
  # Five fixed points. At each: KILL to the script alone, then its output reader closed.
  for act in "kill KILL" close_reader; do
    local via=plain lab=KILL; [ "$act" = close_reader ] && { via=reader; lab=reader-closed; }
    local w2=main w31=main wp=main w33=both w5=dangling
    [ "$via" = reader ] && { w2=closed; w31=closed; wp=closed; w33=closed; w5=closed; }
    r8_start elsewhere   # step 2 runs only when :main is not on A
    hook after "tag $A $MI" "chain after \"image inspect -f {{.Id}} $MI\" \"$act\""; VIA=$via deploy
    r8_result "$lab after step 2" $w2 "$act"
    r8_start tag
    hook after "image inspect -f {{.Id}} $CT" "$act"; VIA=$via deploy
    r8_result "$lab after step 3.1" $w31 "$act"
    r8_start tag
    hook instead "pull $CT" "$act; sleep 1; real pull \"\${ARGS[-1]}\""; VIA=$via deploy
    r8_result "$lab during the real pull" $wp "$act"
    r8_start tag
    hook after "pull $CT" "chain after \"image inspect -f {{.Id}} $MI\" \"$act\""; VIA=$via deploy
    r8_result "$lab after step 3.3" $w33 "$act"
    r8_start tag
    hook after "tag $D $MI" "$act"; VIA=$via deploy
    r8_result "$lab after the first :main move" $w5 "$act"
  done
  # During the pull: TERM to the script alone.
  r8_start tag
  hook instead "pull $CT" "kill TERM; sleep 1; real pull \"\${ARGS[-1]}\""; deploy
  r8_result "TERM during the real pull" main "kill TERM"
  # During the pull: HUP and INT to the whole foreground group of a real terminal.
  for sig in HUP INT; do
    r8_start tag
    hook instead "pull $CT" "kill_group $sig"; VIA=tty deploy
    called "hook instead: kill_group $sig" || bad "R8 $sig to the group: the signal was never sent"
    r8_result "$sig to the terminal's foreground group during the pull" main "kill_group $sig"
  done
  # During the pull: only the real docker pull client is killed.
  r8_start tag
  hook instead "pull $CT" 'kill_client "${ARGS[@]}"'; deploy
  called "client killed" || bad "R8 client kill: the client was never killed"
  r8_result "only the docker pull client killed" main "kill_client"
  # The deploy log's disk (a small, separate /tmp) fills: before the pull, and before the first :main move.
  r8_start tag; mount -t tmpfs -o size=128k tmpfs /tmp || stop "cannot mount a small /tmp"
  hook after "image inspect -f {{.Id}} $CT" "$(fill_tmp)"; deploy
  umount -l /tmp 2>/dev/null
  r8_result "the log disk fills before the pull" any "dd if=/dev/zero"
  r8_start tag; mount -t tmpfs -o size=128k tmpfs /tmp || stop "cannot mount a small /tmp"
  hook before "tag $D $MI" "$(fill_tmp)"; deploy
  umount -l /tmp 2>/dev/null
  r8_result "the log disk fills before the first :main move" any "dd if=/dev/zero"
}
