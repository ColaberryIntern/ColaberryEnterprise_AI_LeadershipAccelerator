# Board sign-in actually slides (CC-20261221-on7m, 2027-01-01)

- [x] Board tokens no longer expire on their own 30-day date; the session row decides
  - Date: 2027-01-01
  - Session: CC-20261221-on7m
  - What changed: `verifyBoardToken` verifies the signature with `ignoreExpiration: true`; the live, unrevoked, unexpired, same-email `board_sessions` row is what keeps a sign-in alive (30 days from last use).
  - Verification: new test in `boardServices.test.ts` (an out-of-date token with a live row is accepted; wrong secret, wrong role, expired row and revoked row still refused); mutant without the fix fails it; board services + board routes jest 117 suites / 1696 tests pass.
  - Notes: Cause found from prod (read only): Ali's session row was created 2026-12-01 04:55:07Z and slid to 2027-01-29, but the JWT carried a fixed 30-day exp, so his board got a 401 on 2026-12-31 and dropped the token ("Sign in to Enterprise first" on E-Intake). 11 live staff sessions were past day 30 at the time. School tokens (400-day exp) had the same latent cliff. Tokens already dropped by a board need one fresh sign-in; tokens still held are rescued by the deploy.
