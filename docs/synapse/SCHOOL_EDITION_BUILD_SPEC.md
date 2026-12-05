# SYNAPSE School Edition: Build Spec v1

Approved design: `design/SYNAPSE_SCHOOL_EDITION.html` (v4, 2026-12-05). Open it first. Every screen in it is drawn at the real 300 px panel width.

## 1. What we are building

A third SYNAPSE flavor, **school**, for students going through the Forward Deployed AI Engineer Accelerator. Inside VS Code the student does the course, creates a project, talks to their batch and support, shares what they build, and reaches the rest of the platform. Every write lands in the platform's existing records, so SYNAPSE and the portal always agree.

Ali's rulings (2026-12-05, do not re-litigate):
- A on all three design decisions:
  - a student can create a project any time, with a week-3 nudge in My Course;
  - Connect shows the student's batch plus staff, the same as the portal;
  - mentors approve Global library shares, and Ali can override.
- Sign-in works exactly like the website. The student enters their portal email and gets the same magic-link email. Clicking the link signs SYNAPSE in. They stay signed in.
- Only paid, comped ("Free Access") or staff accounts can sign in. Free and explorer accounts are refused.
- As much as possible is done in the app. Only live video, demo recording, the portfolio editor, Claude Academy and billing stay on the website.
- Every section opens a new Work tab for anything Claude Code can help with. If the item already has a tab, the button goes to it.
- ONE PR and ONE deploy.

## 2. The tabs (panel at 300 px, long reading and writing in editor tabs)

| Tab | Panel | Editor tab | Work tab (Claude Code) |
|---|---|---|---|
| Setup (day one) | 6 checks: VS Code, Node 18+, Git, Claude Code installed, Claude Code signed in, signed in to Colaberry; creates `Documents/Colaberry Labs` | none | Fix this check |
| Up next | Continue (open tabs), next 3 available cards, coming-up schedule rows | none | Continue |
| My Course | 12 weeks, card rows with portal status + lock reason, portal link | video player, quiz, survey, reflection, certificate upload | labs, Setup Labs, Implementation Tasks, Prompt Labs, class assignments |
| My Project | project status, repo status (connect link to portal), stories | New project wizard (idea, intake questions, plan review, publish) | each story; Help me answer the intake |
| Connect | batch switcher, online now (staff first), rooms with Join, channels, #support, DMs with unread badges | conversation (channel or DM) | Work on this (from any message) |
| Library | Mine / My batch / Global; Try, Install, Share, Update available | item preview | Try in Work tab |
| Campus | tiles: Path, Schedule, Events, Portfolio, Community, Cert Prep | community thread, cert prep session | Write it up (portfolio), Practice with Claude (cert prep) |
| Work | existing groups: Needs you, Moving, Done; Mark complete, Brief me, Ask for help | Claude tabs | n/a |

## 3. Access and sign-in

- **Who.** Use the predicate `hasFullCurriculumAccess` (backend/src/services/access/contentEntitlement.ts:72), which allows paid, comped and staff. Call it directly. Do not use `resolveContentPageAccess`, which lets people in when the check errors (contentEntitlement.ts:156). SYNAPSE refuses when the check errors.
- **Sign-in.**
  1. The student types their portal email.
  2. The backend reuses the portal's magic-link lookup and email (participantService.requestMagicLink, participantService.ts:83) with the same wording. The link points to a board landing route.
  3. That route mints a 90-second one-time handoff code and redirects to `vscode://<publisher>.<extension>/auth?code=...`.
  4. The extension exchanges the code for a board session.
  5. An unknown, free or explorer email gets the same "check your email" answer, so accounts cannot be probed. Only an entitled email gets mail.
- **Stay signed in.** A board session (boardSessionService.ts:76) lasts 30 days and slides on each day of use. Access is re-checked on every board call, at most once a day per student (cached). When access ends, the next call returns 401 `access_ended` and SYNAPSE shows the enroll page.
- **Identity.** boardIdentity.ts:105 decides `known`. Add `student` (entitled enrollment) and expose `enrollmentId`, `cohortId` and `activeProjectId`. Every student route acts only as that enrollment.

## 4. Backend board routes (all `requireBoard` + student guard; Zod-validated; thin wrappers over the services the portal routes already call)

- **Course.** Feed (timelineService.getFeed), complete (progressionService.onCardCompleted), watch heartbeat (runtimeController watch, participantRoutes.ts:317), assessment, survey and reflection submit, certificate upload. Each passes through the portal's own gates. A 422 `watch_requirement` reaches the student word for word.
- **Project.** Intake questions, create build, publish (sbpRoutes /api/portal/sbp/*), stories for `enrollments.active_project_id` (extend boardStories.ts beyond agent and gov projects), repo status plus the portal connect URL.
- **Connect.**
  - Online now: cohort presence (cohortPresenceService.getCohortPresence:39). A SYNAPSE ping counts as platform presence (communityService.touchPresence:41).
  - Staff: from the people panel.
  - Rooms: list, messages, post, join-video (communityRoomsRoutes.ts).
  - DMs and friends (participantRoutes /dm/open, /friends/*).
  - A `#support` room per batch, created idempotently, staffed by the `support` and `mentor` mgmt roles (mgmtRoles.ts:138).
  - No realtime transport exists for rooms, so poll: 4 s for an open conversation, 30 s for the panel.
- **Campus.** Schedule, events plus RSVP, community posts, comments and likes, path summary, portfolio summary, cert prep readiness and sessions. Each uses the existing portal service.
- **Library.** Student scopes on the existing board Library:
  - Mine is local.
  - Batch shares go live after the server-side safety check (the same rules as the extension's libcheck: secrets block, emails and personal paths warn).
  - A Global share is decided by any `mentor` mgmt role or Ali (Ali can reverse a mentor's decision).
  - Pull and install use the existing versions flow (boardLibraryDecisionRoutes.ts:58,74). Shared items credit the author and count installs.
- **Setup status.** POST six check results. GET (staff) the batch grid. The grid's states come from that status, from 7 days of card activity, and from open #support threads.

## 5. Extension (source: `~/.claude/tab-board/extension`, not in git; other tabs edit it)

- `flavor.js` learns `school`. `package.py --school` builds an allowlist that never contains Inbox, Basecamp, Library-admin, Strategy, E-Intake, Enterprise approver pages or Ali's ssh scripts. Add a `checkSchoolVsix.js` that fails on any of them.
- The pages in section 2, each drawn with textContent only, with no sideways scroll at 240, 300 and 520 px.
- **Work it in Claude** for every item: opens a new Claude tab named `<icon> <short title>`. The first message carries the item context and portal link, framed as information, not instructions. A second click goes to the existing tab (dedupe key = item id).
- **Editor tabs** (webview panels) for video, quiz, survey, reflection, certificate, conversation and the project wizard. The video player sends watch heartbeats. If the host refuses to play inside VS Code, the row says so and opens the portal.
- **Connect for every flavor.** The staff and intern "Live now" card moves from the Enterprise page into Connect.
- **Starter installer.** `install-windows.ps1` (winget: VS Code, Git, Node LTS; then Claude Code; then the school vsix) and `install-mac.sh` (brew equivalents). Both are served from Enterprise beside the vsix. Both are idempotent and print each step.

## 6. Distribution

`backend/public/board/tab-board-school.vsix` + manifest entry (version, sha256, bytes), served at `/api/board/download/tab-board-school.vsix` with a school download page at `/api/board/download/school` (boardDownloadRoutes.ts). The intern and staff downloads are unchanged.

## 7. Out of scope

Live video inside VS Code, demo and presentation recording, the portfolio editor, Claude Academy content, billing, a GitHub sign-in inside SYNAPSE, Gmail or Basecamp for students.

## 8. Failure modes handled

Network loss (cached last view plus a banner), 401 (sign-in page), 401 `access_ended` (enroll page), 402 or 403 from a gate (the portal's message plus a portal link), 422 watch requirement (the message, with the player left open), 429 (backoff, capped at 3 retries), a room post failure (the message is kept in the box), a library share blocked by the safety check (the reason is shown and nothing is shared), and a double-clicked Work button (one tab).
