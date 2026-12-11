#!/bin/sh
# verifyKit.sh: does the signature on the prod host match the one in this repo?
#
#   .claude/skills/inbox-zero/scripts/verifyKit.sh
#
# WHY THIS EXISTS. The kit that actually sends Ali's mail lives at /root/ali-signature on
# 95.216.199.47. It is copied up by hand and moves with NOTHING: not a merge, not a deploy, not a
# container rebuild. On 2026-12-05 the host was found still signing him "AI Systems Architect", a
# title he retired on 2026-11-17. It had been wrong on every email for three weeks, and a person
# reading a dry run spotted it. That is not a check.
#
# sendAsAli.js carries EXPECTED_SIG_SHA256 and refuses to send when the signature beside it does
# not match, which catches a PARTIAL copy. It cannot catch a host where every file is equally old,
# because nothing on the host knows what the repo says. This script is that half: it compares from
# the repo side, so "the host is simply behind" becomes a loud answer instead of a silent one.
#
# READ ONLY. It runs sha256sum over four files and changes nothing. Exit 0 = in sync, 1 = drift,
# 2 = could not tell (host unreachable, kit missing). Never exits 0 on a question it could not answer.
set -eu

HOST="${ALI_KIT_HOST:-root@95.216.199.47}"
KIT="${ALI_KIT_DIR:-/root/ali-signature}"
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SKILL=$(dirname -- "$HERE")

# LF-normalised, so a Windows checkout and the Linux host are compared on content and not on
# line endings. git converts endings on checkout; without this every file would read as drifted.
local_sha() { tr -d '\r' < "$1" | sha256sum | cut -d' ' -f1; }

printf '%s\n' "Comparing $KIT on $HOST against this checkout."

REMOTE=$(ssh -o BatchMode=yes -o ConnectTimeout=10 "$HOST" \
  "for f in ali_signature.html sendAsAli.js send.sh; do if [ -f $KIT/\$f ]; then printf '%s %s\n' \"\$f\" \"\$(tr -d '\r' < $KIT/\$f | sha256sum | cut -d' ' -f1)\"; else printf '%s MISSING\n' \"\$f\"; fi; done; if [ -f $KIT/ali_signature_logo.png ]; then printf 'ali_signature_logo.png %s\n' \"\$(sha256sum $KIT/ali_signature_logo.png | cut -d' ' -f1)\"; else printf 'ali_signature_logo.png MISSING\n'; fi" 2>/dev/null) || {
  printf '%s\n' "CANNOT TELL: $HOST did not answer. The signature in production is unverified." >&2
  exit 2
}

drift=0
check() {
  name=$1; mine=$2
  theirs=$(printf '%s\n' "$REMOTE" | awk -v n="$name" '$1==n{print $2}')
  if [ -z "$theirs" ]; then
    printf '  ? %-24s no answer from the host\n' "$name"; drift=1; return
  fi
  if [ "$theirs" = "MISSING" ]; then
    printf '  X %-24s NOT ON THE HOST\n' "$name"; drift=1; return
  fi
  if [ "$mine" = "$theirs" ]; then
    printf '  = %-24s in sync (%s)\n' "$name" "$(printf '%s' "$mine" | cut -c1-12)"
  else
    printf '  X %-24s DRIFTED  repo %s  host %s\n' "$name" "$(printf '%s' "$mine" | cut -c1-12)" "$(printf '%s' "$theirs" | cut -c1-12)"
    drift=1
  fi
}

check ali_signature.html      "$(local_sha "$SKILL/assets/ali_signature.html")"
check sendAsAli.js            "$(local_sha "$HERE/sendAsAli.js")"
# send.sh is load bearing and was NOT checked here until 2026-12-10. It is the wrapper that
# stages the kit into the container and pipes sendAsAli.js into node, so a drifted copy can
# stage the wrong assets, or stage none, while all three files it used to check match the
# repo exactly. sendAsAli.js cannot catch that: the fingerprint it holds is of the signature,
# not of the wrapper that put it there. Found by refreshing the host and noticing the guard
# reported "in sync" over a file it had never looked at.
check send.sh                 "$(local_sha "$HERE/send.sh")"
check ali_signature_logo.png  "$(sha256sum "$SKILL/assets/ali_signature_logo.png" | cut -d' ' -f1)"

if [ "$drift" -eq 0 ]; then
  printf '\n%s\n' "In sync. Mail going out as Ali carries the signature in this checkout."
  exit 0
fi

cat <<'MSG'

DRIFT. Mail going out as Ali is NOT the signature in this checkout.

Copy all three up together, never one of them, because sendAsAli.js checks the signature beside it
and will refuse to send on a half-updated kit:

  scp .claude/skills/inbox-zero/assets/ali_signature.html \
      .claude/skills/inbox-zero/assets/ali_signature_logo.png \
      .claude/skills/inbox-zero/scripts/sendAsAli.js \
      .claude/skills/inbox-zero/scripts/send.sh \
      root@95.216.199.47:/root/ali-signature/

Back up what is there first, and strip CRLF from anything that went through a Windows checkout
(sed -i 's/\r$//'). Ali approves a prod-host write before it happens.
MSG
exit 1
