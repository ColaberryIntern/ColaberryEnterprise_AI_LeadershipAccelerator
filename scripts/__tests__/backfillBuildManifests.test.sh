#!/usr/bin/env bash
# Tests the verdict logic in scripts/backfillBuildManifests.js: a backfilled
# manifest must never claim a typecheck pass that CI did not actually record.
# Pure function, no network and no gh, so this runs offline.
#   run:  bash scripts/__tests__/backfillBuildManifests.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUT="$HERE/../backfillBuildManifests.js"
FAILS=0

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }

# Asserts verdict(<json array of conclusions>) reports <expected status>.
check_status() {
  local label="$1" conclusions="$2" expected="$3" got
  got="$(node -e "
    const { verdict } = require(process.argv[1]);
    process.stdout.write(verdict(JSON.parse(process.argv[2]), 'in a test').status);
  " "$SUT" "$conclusions" 2>&1)"
  if [ "$got" = "$expected" ]; then
    pass "$label"
  else
    fail "$label  (expected $expected, got: $got)"
  fi
}

echo "--- verdict(): CI conclusions to manifest status ---"

# The defect this guards: the script used to hardcode status 'pass' for every
# commit it walked, on the reasoning that "every recent sprint passed tsc".
check_status "all checks succeeded reports a pass"            '["success","success","success"]' pass
check_status "one failure refuses to report a pass"           '["success","failure","success"]' fail
check_status "a timeout refuses to report a pass"             '["success","timed_out"]'         fail
check_status "a failure alone reports a fail"                 '["failure"]'                     fail

# Anything not concluded must not be rounded up to a pass.
check_status "still pending reports skipped, never pass"      '["pending"]'                     skipped
check_status "pending beside a success is not a pass"         '["success","pending"]'           skipped
check_status "a cancelled run reports skipped, never pass"    '["cancelled"]'                   skipped
check_status "a skipped run reports skipped"                  '["skipped"]'                     skipped

# An empty list reaching verdict() must not read as "nothing failed, so pass".
check_status "no conclusions at all is not a pass"            '[]'                              skipped

echo "--- provenance ---"
DETAILS="$(node -e "
  const { verdict } = require(process.argv[1]);
  process.stdout.write(verdict(['success'], 'at PR #10 head abc1234').details);
" "$SUT" 2>&1)"
case "$DETAILS" in
  *"at PR #10 head abc1234"*) pass "details name where the evidence came from" ;;
  *) fail "details name where the evidence came from  (got: $DETAILS)" ;;
esac

echo
if [ "$FAILS" -eq 0 ]; then
  echo "All checks passed."
else
  echo "$FAILS check(s) failed."
fi
exit $((FAILS > 0))
