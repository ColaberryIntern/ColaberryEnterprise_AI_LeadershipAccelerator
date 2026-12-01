# Session CC-20261201-hn2n: SYNAPSE (the Tab Board for interns)

Ali paused the Shared Library build on 2026-12-01 to get the board ready for class. This work has its own log, so it does not conflict with the Library's.

- [x] SYNAPSE 1.29.0: new name, launch page, video, live status and linked repos
  - Date: 2026-12-01
  - Session: CC-20261201-hn2n
  - What changed:
    - **Page:** `/api/board/download` is now the SYNAPSE page (boardDownloadPage.ts). It has the download, video, 6 illustrated steps, what is live and what is coming, a diagram, what other people can see, and help. It also shows how many people are live, as a number only.
    - **Live status:** `POST /api/board/presence` checks a signed-in board in about every 30 seconds and returns who is live: names and roles, never emails. Approvers also see who is offline and when they were last online. It adds one nullable column, `board_sessions.last_active_at`. Nothing else uses it.
    - **Repos:** `GET /api/board/repos` lists only the repos linked to the caller's own enrollments. Only plain https GitHub addresses are sent. VS Code copies the repo with the person's own GitHub sign-in.
    - **Extension 1.29.0:** live.js, liveview.js and a new icon. The name people see is SYNAPSE. The internal name is still `tab-board`, so installing it updates the copy people already have.
  - Verification: in a full run of tests with "board" in the path, 605 tests passed. Three unrelated suites could not start because this computer is missing jsdom or pdfkit. `tsc` shows no errors in board files. Its other errors were not fully checked, so CI's full run decides. Route and secret checks pass. 27 board extension suites passed, not counting the 2 Library suites. Intern package check: PASS, 34 files. In Edge, the page at 360, 768 and 1280 px and the panel at 240, 300 and 520 px did not scroll sideways. A local copy of the page ran under the live site's stricter script rules. The video played and its 15 captions loaded.
  - Not checked: a real install and sign-in in VS Code, copying a real repo, two people live at once, Mac or Linux, and how the video sounds.
  - Failure: if a check-in fails, the board marks its list as out of date and tries again in 30 seconds. If the count fails, the page hides it. If a video file is missing, the page leaves the video out.
  - Rollback: deploy the previous commit. The new column can stay. Boards on 1.29.0 keep working, but live status and the repo list will not load.
  - Assumptions: "our private repo" means each person's own linked repo. The Enterprise repo is public, so the app does not point people to it.

- [x] SYNAPSE 1.29.0 is live (backend only)
  - Date: 2026-12-01
  - Session: CC-20261201-hn2n
  - What changed: Ali approved deploying main `c67bbd09b`, which is #4601 plus #4546. #4546's backend was reviewed first. Ali also approved deploying with 2 known test failures. The backend restarted at 9:43:53 AM CST. Its image is sha256:8a11b870... An earlier try stopped safely because #4546 had just merged and had no image yet.
  - Verification: the live download is 1.29.0 with sha256 9d1a4fec..., the same file that was committed. It has no Library files. In Edge at 390 px, the page showed all 6 steps and the live count, and the download button worked. A signed-out check-in and repo request each got a 401. Starting sign-in with a made-up email returned the usual answer. The new column exists. All 12 active interns with a stored repo get at least one from the new lookup. The only backend error logs seen were 5 `intel_card_incomplete` lines. They also appeared after earlier restarts, and their cause was not checked.
  - Problem: the video, its cover image and captions are a 404, because nginx answers links ending in .mp4, .jpg or .vtt itself. The local test did not include nginx. The same links work with "/" at the end.
  - Not checked: a real sign-in, two people live at once, copying a real repo, real VS Code, Mac or Linux.
- [x] Fixes: media links that get past nginx, and a test that failed after a fixed time
  - Date: 2026-12-01
  - Session: CC-20261201-hn2n
  - What changed: the page's three media links now end in "/". The admissions freshness test uses the real time instead of 9:00 AM on 2026-12-01. Its code reads the real clock, so 2 of its 11 tests failed later that morning. With the clock set to 8:49 AM, all 11 pass. At 9:25 and 9:40 AM, the same 2 fail.
  - Verification: both test files pass (28 tests), including new checks of the three links. In production, all three links work with "/" at the end, the video there matches the committed file, and part of the video can be requested.

## SYNAPSE Connect v2 (Basecamp list 10563385210)
- [x] SC0.1 and SC0.2: facts re-verified; plan audited
  - Date: 2026-12-01
  - Session: CC-20261201-hn2n
  - What changed: run directory `.loop-architect/runs/2026-12-01-synapse-connect/` (not in git): repo-facts.md, plan.md.
  - Verification: loop-plan-auditor cycle 1 FAIL 10/20, cycle 2 PASS 20/20. Its six non-blocking notes are applied in the plan addendum.
  - Notes: the extension source was already at 1.29.1 when this started. That change hides "New build from idea" for interns and packs effscan.js. It was not in any PR, and who made it is not verified. It ships in this PR as logged scope expansion.
- [x] SC1.1 to SC1.3: Connect your tools card, setup steps, two read-only buttons, guide online
  - Date: 2026-12-01
  - Session: CC-20261201-hn2n
  - What changed: extension 1.30.0 (`extension/connect.js`, new, and edits to entwire, entview, liveview and extension.js); `backend/src/routes/board/boardDownloadPage.ts` (Connect your tools section, guide link); `boardDownloadRoutes.ts` (serves the guide at /api/board/download/guide/); `backend/public/board/site/guide.html`; the intern build and its manifest.
  - Verification: 31 of 31 extension suites; connecttest.js 7 of 7; 7 of 7 protection removals caught; checkInternVsix PASS with 36 files, including connect.js; the clean-profile install passed 2 of 3 steps (VS Code could not launch because an update is staged); boardDownloadRoutes and boardPresence 28 of 28; tsc control error found, then clean; Edge at 360, 768 and 1280 px, page and guide, all PASS.
  - Not checked: a real Claude account using the Gmail or Basecamp connector from these prompts, and whether interns' Claude plans include connectors.
- [x] SYNAPSE Connect, round 2 fixes after the first independent checks
  - Date: 2026-12-01
  - Session: CC-20261201-hn2n
  - What changed: The Basecamp step now matches claude.ai: Customize > Plugins > Basecamp by 37signals > Add > Connect > read only. The plan note now says Gmail needs Pro, Max, Ultra, Team or Enterprise, and an owner must turn it on for Team and Enterprise. The tests require the exact read-only sentence and reject any wording that permits a write. A tab that cannot open now shows a warning and frees the button. A second press while a tab is opening does nothing. Connect tabs go through the board's one-at-a-time queue, and the double-click guard uses a clock that cannot move backward. The real Mac and Linux path is now tested. The page is built the same way every time and keeps the setup section when the video is missing.
  - Verification: SC1.2 passed with 11/12. SC0.1, SC0.2 and SC1.3 failed their first checks with 8/12, and these fixes address them. 31 of 31 extension suites pass, and 10 of 10 tests in connecttest.js. All 14 protection removals were caught, including the three the checker said would slip through. The packaging check passed, the backend board tests are 29 of 29, tsc shows no board errors, and the Edge checks pass 6 of 6.
- [x] SYNAPSE Connect: all build tickets passed and closed; release PR opened
  - Date: 2026-12-01
  - Session: CC-20261201-hn2n
  - What changed: Tests only after fa73a87e6. The extension test files (not in git) now include frozen prompts, the one-tab queue, the warning path, the default clock and the page-to-extension route. The release file is unchanged: the committed 1.30.0 vsix (sha256 13bfd32e) was built before another tab's 1.31.0 edits (session CC-20261201-4x3a) and contains none of them.
  - Verification: Plan audits scored 10, 20 and 19 out of 20, all saved word for word in the run directory. Independent checks: SC0.1 11/12, SC0.2 11/12, SC1.1 11/12, SC1.2 12/12, SC1.3 12/12. Each ticket was closed in Basecamp list 10563385210 with two PDFs. All 33 extension suites pass. 24 of the producer's protection removals and 28 of the checker's were caught.
  - Not checked: a real Claude account using these connectors; a fresh VS Code window (a pending VS Code update blocked it).
