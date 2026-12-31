# Session CC-20261221-on7m: SYNAPSE 1.111.6 staff and student release

- [x] Release SYNAPSE 1.111.6 to the staff and student downloads (was 1.103.0)
  - Date: 2026-12-31
  - Session: CC-20261221-on7m
  - What changed: backend/public/board tab-board-intern.vsix + manifest.json and tab-board-school.vsix + manifest-school.json rebuilt by backend/src/scripts/releaseBoard.js from a snapshot of the SYNAPSE source at 1.111.6; fixtures/board-library/enterprise.js re-copied and its SHA-256 and boardVersion updated in SOURCE.json (enterprise.js changed since 1.103.0: governed refusal issues passed through).
  - Verification: releaseBoard.js exit 0; checkInternVsix PASS (160 files) and checkSchoolVsix PASS (49 files); fixtureVersion reports no differing file; jest boardRelease, boardDownloadRoutes, boardDownloadLatest, boardSchoolDownload, libraryEndToEnd: 5 suites passed, 68 tests passed, 13 skipped (DB-backed, run in CI's integration tier).
  - Notes: asked for by Kes Delele (2026-12-30, "Needs you" Newest/Oldest, in 1.111.5); Ali chose to release to staff on 2026-12-31. Carries every change from 1.104.0 to 1.111.6. Staff boards on 1.68.3+ offer the update within the hour after the backend deploys.
