# Employee SYNAPSE onboarding

Owner: Ali. Built CC-20261201-4x3a, 2026-12-03.

## Purpose

Get every Colaberry employee (an `@colaberry.com` staff member) set up on SYNAPSE and using it each week, so their Claude Code tabs, Enterprise work, email, Basecamp and team presence live in one VS Code panel. Interns follow their own guide at `/api/board/download/guide/`. This procedure covers employees only.

## Inputs

- **Roster.** Enterprise staff with a management role and an `@colaberry.com` email: `community_members.role = 'staff'`, `mgmt_role IS NOT NULL`, joined to `enrollments.email`. Read by `backend/src/services/board/boardStaffOnboarding.ts`. To add someone, give them a staff community membership with a management role in Enterprise. There is no separate list.
- **Sign-in history.** `board_sessions` (first `created_at`, latest `last_seen_at`).
- **Invite kit.** All public, and none of it names anyone:
  - The staff page: https://enterprise.colaberry.ai/api/board/download/staff/ (`backend/public/board/site/staff.html`).
  - The 63-second video `staff.mp4`, with its poster and captions. `scripts/synapseStaffVideo/build.js` builds them from `scenes.html`.
  - The download, `tab-board-intern.vsix`, which is the same public build interns use.
- **The card.** "Team onboarding" on an approver's SYNAPSE Enterprise page (Tab Board 1.52.0+), which reads `GET /api/board/onboarding`. Approvers only.

## Steps

1. **Send the group invite.** In SYNAPSE, go to Enterprise > Team onboarding and press **Copy WhatsApp invite**. Paste it in the staff WhatsApp group.
   - Success: the card's "Not signed in yet" count starts falling within a day.
2. **Day 2: nudge everyone still under "Not signed in yet".** Press **Nudge** next to each person, then choose **Copy WhatsApp text** (paste it to them) or **Open email draft**. The email draft opens in your own mail app, addressed to them, with the subject and body filled in. Ali sends it himself; the board never sends anything.
   - Success: that person moves to "Signed in" or "Live this week".
3. **Day 5: nudge again.** Nudge anyone still "Not signed in yet", and anyone "Signed in, not seen this week". Their draft asks them to open SYNAPSE so they show green.
4. **Answer stuck replies.** Every message asks people to reply with the step they are stuck on.
   - Install problems: see the Install step on the staff page.
   - Sign-in code not arriving: check the spam folder, then press Sign in again. The newest code is the one that works.
   - Gmail connector missing: their Claude plan needs Pro, Max, Team or Enterprise. On Team and Enterprise, an owner must turn it on.
5. **Done.** Everyone on the roster is under "Live this week", and the card reads "N of N staff live on SYNAPSE this week".
6. **Weekly after that.** Glance at the card on Mondays, and nudge anyone who has slipped to "Signed in, not seen this week".

## Outputs

- Staff signed in to SYNAPSE: rows in `board_sessions`.
- Presence: `last_seen_at` refreshes while SYNAPSE is open.
- No email, WhatsApp message, or Basecamp item is produced by the system. Ali sends every message from his own accounts.

## Verification

- `curl -s -o /dev/null -w '%{http_code}' https://enterprise.colaberry.ai/api/board/download/staff/` returns `200`, and so do `staff.mp4/`, `staff-poster.jpg/` and `staff-captions.vtt/`.
- `curl -s -o /dev/null -w '%{http_code}' https://enterprise.colaberry.ai/api/board/onboarding` returns `401` without a sign-in.
- In Ali's SYNAPSE, the Team onboarding card lists every staff member. The count matches this query on prod: `SELECT count(DISTINCT lower(e.email)) FROM community_members cm JOIN enrollments e ON e.id = cm.enrollment_id WHERE cm.role = 'staff' AND cm.mgmt_role IS NOT NULL AND lower(e.email) LIKE '%@colaberry.com'`, minus Ali.
- Tests:
  - `backend/src/services/board/__tests__/boardStaffOnboarding.test.ts`, `backend/src/routes/__tests__/boardOnboardingRoutes.test.ts`, and the staff block in `boardDownloadRoutes.test.ts`.
  - On the board: `onboardtest.js`, `onboardpagetest.js`, and the "Team onboarding" tests in `enttest.js`.

## Edge cases / failure modes

- **Someone is missing from the card.** They are not Enterprise staff with a management role, or their enrollment email is not `@colaberry.com`. Fix the membership in Enterprise; the card picks them up on its next read (about a minute).
- **The card says "could not be read".** The route is down or not deployed yet (404), or the database errored (500, logged as `board_onboarding_failed`). The rest of the board keeps working. Press Refresh after it is fixed.
- **Someone signs in with a personal email.** Their sign-in does not count toward their staff row, because the card matches on the `@colaberry.com` enrollment email. Ask them to sign out and sign in with their company address.
- **"Live this week" is a seven-day window.** Someone who used SYNAPSE eight days ago shows as "Signed in, not seen this week". This is intended.
- **The video needs a change.** Edit `scripts/synapseStaffVideo/scenes.html` and the narration in `build.js`, then run `build.js`. It measures the joined video with ffprobe and refuses to copy a file whose length does not match the plan.

## Safety constraints

- `GET /api/board/onboarding` is read only, and only approvers can call it, because it carries staff emails and last-seen times. A non-approver gets 403 and nothing is read.
- The staff page, the video and the captions are public. They name nobody and carry no addresses; the route test scans the page for the same identifiers `checkInternVsix.js` forbids, and for staff names.
- The board never sends a message. Nudge copies text or opens a draft. Re-pressing it only produces the same draft again, so there is nothing to deduplicate.
- Draft text rules: the one action first, full https links, no em dashes, no sign-off (Ali's signature appends itself), and never the word "free".
