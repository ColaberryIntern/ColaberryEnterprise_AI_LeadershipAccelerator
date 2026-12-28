# Run Synapse Connect (Ali's card: every person met becomes a lead under the event)

## 1. Purpose
Ali hands out his card in person. Each event, walk or meeting gets its own **field lead source** with a QR code. A visitor who scans it lands on `/ali`, reads what Ali does without giving anything, and taps **Exchange** only if they want to share their details. That one tap makes or matches exactly one lead, attributed to where Ali met them, with no intake, no Basecamp list, no calendar event, no campaign enrollment and no email. Ali then sees where he met every lead in Admin leads. This directive covers Release 1 (lead sources, the card's first screen and live content, Exchange to a lead, the Admin leads filter). Release 2 to 4 sections are added as they ship.

## 2. Inputs
- Env (prod `/opt/colaberry-accelerator/.env`; template `backend/.env.example`):
  - `ENABLE_SYNAPSE_CONNECT`: `true` turns everything on. Off means every `/api/ali/*` and `/api/admin/connect/*` path answers 404, the Admin leads lookups `/api/admin/leads/field-sources` and `/api/admin/leads/:id/field-source` answer 404, and the leads list and CSV export ignore `?field_source`, so Admin leads shows no "Where Ali met them" filter, card, or card form types (read once at boot, so a change needs a restart).
  - `SYNAPSE_CONNECT_OPERATORS`: comma-separated admin emails allowed on `/ali/connect`. The default is Ali only.
  - `SYNAPSE_CONNECT_VCARD_EMAIL`, `SYNAPSE_CONNECT_VCARD_PHONE`, `SYNAPSE_CONNECT_VCARD_ADDRESS`: optional lines in the "Save" vCard. Each is left out while unset or malformed. The address is `street|city|region|postal code`, with an optional fifth `|country` (default USA). Production sets the phone (2026-12-26) and, after this change deploys, the address.
- Code:
  - Services: `backend/src/services/synapseConnect/mount.ts` (the flag guard).
  - Public routes: `backend/src/routes/aliPublicRoutes.ts` and `backend/src/routes/aliExchangeRoutes.ts`.
  - Operator routes: `backend/src/routes/admin/connectRoutes.ts`.
  - Admin leads: `backend/src/controllers/adminLeadFieldSourceController.ts`.
- The only path to a lead: `backend/src/services/synapseConnect/connectLeadBridge.ts`, called by `backend/src/services/synapseConnect/cardExchange.ts`.
- Schema: `backend/src/db/ensureSynapseConnectSchema.ts` runs at boot, adds only, and is idempotent. Seeds are in `backend/src/db/synapseConnectSeeds.ts`: one registry lead source `synapse-connect` and five entry points, both seeded inactive (they are provenance ids for the bridge only, so the public `/api/leads/ingest?source=synapse-connect` keeps answering 400), and the default "Printed business card" source. Models are in `backend/src/models/synapseConnectModels.ts`.
- Pages:
  - `frontend/src/pages/ali/AliCardPage.tsx` (public card)
  - `frontend/src/components/ali/ExchangeSheet.tsx`
  - `frontend/src/pages/synapseConnect/ConnectCapturePage.tsx` (Ali's `/ali/connect`)
  - `frontend/src/components/admin/lead/LeadFieldSource.tsx` (Admin leads)
- Design source: `docs/synapse-connect/R0_DESIGN_NOTE.md` and the approved look in `docs/synapse-connect/reference/business-card-experience.html`.

## 3. Steps (what happens; each has a signal)
1. **Boot.** The schema is ensured and seeded, including the standing **Email signature** source (slug `email-signature`, code `sig`, active, no owner; SC8.4) behind Ali's signature link `https://enterprise.colaberry.ai/ali?s=sig` (the line to paste is in `docs/synapse-connect/EMAIL_SIGNATURE.md`). Signal: log `synapse_connect_schema_ensured`. A second boot changes nothing.
2. **Ali sets up a source on his phone** at `/ali/connect`: a new event, or "Start a walk" with the area. It becomes his active source and its QR is one tap away. Signal: `synapse_connect_source_created` or `synapse_connect_source_activated`. A non-operator gets 403 and the log shows `synapse_connect_operator_refused`.
3. **A visitor scans the QR** (`/ali?s=<code>`). A session opens on that source, or on the printed-card default when the code is missing, unknown or switched off. Signal: `synapse_connect_session_started`, then `synapse_connect_card_served`. A repeat visit from the same browser resumes the session.
4. **Panels read live content** without asking for anything:
   - the next Open House date line (`synapse_connect_open_house_unavailable` when the schedule cannot be read, and the line hides)
   - published Enterprise stories (`synapse_connect_stories_served`)
   - "Save" downloads the vCard (`synapse_connect_vcard_served`)
5. **The visitor taps Exchange** (or an offering's inquiry, which opens Exchange with that interest picked) and submits. The bridge looks the person up by email, then phone, and attaches or creates. Signals:
   - `synapse_connect_exchange_shared`
   - `synapse_connect_lead_created` or `synapse_connect_lead_attached`
   - a bad body logs `synapse_connect_exchange_invalid` with field names only
6. **The visitor taps "Get my AI Blueprint"** on a library opportunity (Release 2, SC4.4). The blueprint is saved to a private link, `/ali/b/<token>`, live for 90 days. With an email (and a name), the visitor becomes a Lead (`form_type` `card_blueprint`) and the link is emailed to them, link only. Signals:
   - `synapse_connect_blueprint_saved`, then `synapse_connect_blueprint_answered`
   - with an email: `synapse_connect_lead_created` or `synapse_connect_lead_attached`, then `synapse_connect_blueprint_email_sent`, `synapse_connect_blueprint_email_skipped` (kill switch, dev, Mandrill unset) or `synapse_connect_blueprint_email_failed` (with its error class)
   - opening the link: `synapse_connect_blueprint_viewed`; an unknown or lapsed link logs `synapse_connect_blueprint_link_missing` and the page shows the standard card
7. **Every tap is recorded for the visit** (Release 5, SC8.2): the card batches its taps (tile, Save, LinkedIn, Exchange, the answer button, an opportunity, the sliders, Watch them work, Get my AI Blueprint, a story) to `POST /api/ali/session/:id/events`, keyed by the visit id, and says so in one line under the tiles: "This card records what you open so Ali can follow up usefully." Only names from the allowlist and key-like targets (an opportunity key, a tile key, a story slug); typed text is never sent or stored. Signals: `synapse_connect_events_recorded`; a bad body logs `synapse_connect_events_invalid` with field names only. When Exchange or the blueprint email links the visit to a lead, one Activity row summarizes the visit's taps (`metadata.subtype` `synapse_connect_taps`).
7a. **Sign up on the card** (Release 5, SC8.3): `POST /api/ali/session/:id/signup` with name, email and an optional company. In order: the bridge makes or matches one lead with `form_type` `card_signup` (no updates consent); the visit stores the lead and the lowercased `signup_email`; `registerManager` makes or finds the enterprise account with no welcome email, no 30-day sign-in token, and no CRM push (`crmSync: false`, so a card signup never reaches GHL or its outbound calling tags); then exactly one email goes out, the enterprise sign-in email with a fresh 15-minute link ("This link works for 15 minutes.") that lands on `/portal/client/card/<visit id>`. No intake, campaign enrollment or Basecamp item. Signals: `synapse_connect_signup_sent`; `synapse_connect_signup_invalid` (field names only), `synapse_connect_signup_no_session`, `synapse_connect_signup_account_failed`, `synapse_connect_signup_email_failed`, `synapse_connect_signup_failed`.
7a-ui. **On the card** (SC8.4): after Exchange and after a saved blueprint, "Create my account" is offered, prefilled with what the visitor typed (the saved-blueprint page offers none). One tap sends the signup once (a double tap sends once); success shows "Check your email. We sent a sign-in link to <email>. It works for 15 minutes."; a failure shows the server's words. Tap: `signup_sent`.
7a-link. **Every portal sign-in link works once** (SC8.3a, R5_DESIGN_NOTE.md D2; not only card signups). The emailed link opens `/portal/verify`, which shows one "Sign in" button (an email scanner opening the link no longer spends it); the button sends `POST /api/portal/verify` (`GET` still answers for pages opened before the deploy), and `verifyMagicLink` spends the token with one conditional update, so a second use, or the loser of two simultaneous uses, gets 401 "This link has been used or has ended. Send me a new one." and the new-link page. A browser already signed in that opens a used link just continues to the link's page (the check-in email carries two links with one token). A server fault re-arms the button. Asking again before using a link resends the same one (portalToken.ts); after a use it mints a new one. The admin "portal link" (`GET /api/admin/accelerator/enrollments/:id/portal-link`) no longer touches the person's link: it returns `/portal/sign-in-as#t=<1-hour session>`. Rollback: revert the merge; there is no switch and no schema change.
7b. **The person claims the visit** after signing in (SC8.4 page `/portal/client/card/<visit id>`, `frontend/src/pages/portal/CardClaimPage.tsx`, where the sign-in link lands; it claims once and continues to `/ai-project`, explains a 403 or 409, offers Try again on a failure, and sends a signed-out visitor to sign-in with itself as next): `POST /api/portal/org/claim-card-session` (participant login) with `{ "session_id" }`. One conditional update sets `connect_sessions.enrollment_id` only when it is empty and the signed-in email equals the stored `signup_email`. Answers: 200 claimed or already theirs, 401 not signed in, 403 a different email, 404 no such signup visit, 409 claimed by another account. Signals: `synapse_connect_card_claim`, `synapse_connect_card_claim_failed`. A claimed visit shows as confirmed on the lead's 360 profile.
7c. **A draft intake starts at the claim** (Release 5, SC9.1, R5_DESIGN_NOTE.md D4). After every 200 claim (claimed or already theirs), one row is made in `enterprise_intake_drafts`, one per account (UNIQUE `enrollment_id`; a second claim adds nothing). Its answers are prefilled from the person (name, lowercased email, company) and the card visit: `process` is what they typed, else the picked opportunity's title, else their own problem (at most 5,000 characters); `hoursPerWeek` comes from the sliders (per week times minutes, over 60, one decimal); `peopleCount` from the company size. Industry, place, hourly rate and recovery are not carried (the intake has no field for them). No draft is made when the account or the email already has an intake. A draft is a separate table, so no scheduler, Basecamp list, email or Admin intake view ever sees it. A draft failure never fails the claim: the claim still answers 200 and logs `synapse_connect_draft_create_failed`. Signals: `synapse_connect_draft_created` with `result` `created`, `exists` or `has_intake`.
7d. **What is still missing, and promotion** (SC9.1; the client-site screens in 7e call it). The completeness rule is the intake form's own schema (`intakeFormSchema`: name, email, company, phone, the process, and the contact consent), listed in form order. `promoteDraft` turns a complete draft into one real intake through `createEnterpriseIntake`: it claims the draft with one conditional update first (not promoted, fewer than 3 attempts, and no claim younger than 10 minutes), links an intake that already exists for the lead or the email instead of making a second one, and records the intake id on the draft. The create has a 30-second timeout; on a timeout the claim is kept so a second try cannot race the first, and the next try after 10 minutes links whatever the first made. Any other error releases the claim; after the third failed attempt promotion stops for manual review. Signals: `synapse_connect_draft_promoted` (`linked` true or false), `synapse_connect_draft_promote_timeout`, `synapse_connect_draft_promote_failed`, `synapse_connect_draft_promote_capped`.
7e. **Finish your intake on the client site** (SC9.2, R5_DESIGN_NOTE.md D5). After the claim the person lands on `/ai-project` (`frontend/src/pages/client/ClientPage.tsx`). With no AI project yet and a draft, the page shows "Finish your intake" (`ClientIntake.tsx`) instead of the "No AI project" card: four steps with /demo-pilot's own questions (Your process; The two figures; About you; How we reach you, with the phone permission tick beside the phone), a meter of steps done, and it opens at the first missing step. Email is the sign-in email and is not editable. Each step saves on its own (`PUT /api/portal/org/intake-draft` with `{ step, answers }`; only that step's fields, checked by the intake schema, merged into the stored answers in one statement); saving the last step sends the intake once (`POST /api/portal/org/intake-draft/promote`, 7d). Routes (`backend/src/routes/clientIntakeDraftRoutes.ts`): participant login plus org manager, and the draft must belong to the caller's org; `GET` answers `{ draft: null }` when there is none. Answers: 400 with field names only (an empty or oversized answer, a field from another step, consent unticked), 403 another company's draft, 404 no draft or the switch off, 409 already sent or a send in progress, 502 "That did not save. Try again." (answers kept), and after three tries a message to email info@colaberry.com. A read-only View-as session can read but not save or send. `client_portals.enabled` is not touched: the full client site still needs staff to switch it on. Signals: `synapse_connect_draft_saved`, `synapse_connect_draft_save_invalid`, `synapse_connect_draft_refused`, `synapse_connect_draft_route_failed`.
7f. **Where they stand** (SC9.3, R5_DESIGN_NOTE.md D6). One stage line, from the visit, the draft and the intake (`backend/src/services/synapseConnect/connectStages.ts`): Opened the card; Signed up; Intake n of N (the client-site meter), Intake sent, or Intake not started; Demo started or Demo not started. The lead page shows it above "Explored on the card" (the card-taps read returns `stages`); the client site shows it under "Finish your intake" and on "Your intake is in." (the draft read returns `stages`). The demo itself starts only for a complete intake (directives/run-enterprise-intake.md step 7a).
7g. **Build this with Ali, and /demo-pilot when signed in** (SC9.4, R5_DESIGN_NOTE.md D7). On the card's blueprint, "Build this with Ali" is the account: signed out, it opens the sign-up form at once (7a-ui's "Create my account", same email, same 15-minute link); signed in, it goes to `/portal/client/card/<visit>` (7b), which claims the visit and lands on `/ai-project`. With no visit it still opens Exchange with the words and numbers. On `/demo-pilot` (`frontend/src/pages/publicV2/demoPilotDraft.ts`): signed in with a draft, the form is filled from the draft (email shown, not editable; the two optional extras "How would you like to grow" and "What brought you here?" are not asked, because the draft has no place for them), and the submit saves the four steps into the draft and then promotes it (7d), so there is never a second intake; the AI interview then opens as for everyone. A draft already sent shows "Your intake is in." and a link to the AI project. Signed out, signed in with no draft, a read-only View-as tab, or the draft route answering 401, 403 or 404 (the switch off): the public page, unchanged. Any other read failure: the public page with one line, "We could not load your saved answers, so this is the regular form." Rollback: switch off (`ENABLE_SYNAPSE_CONNECT`) makes the draft route 404, so /demo-pilot ignores the session, and the card itself is off (every `/api/ali/*` path answers 404), so the button never shows. To keep the card on but restore the old button, revert the merge.
8. **Ali reviews** in Admin leads. "Where Ali met them" filters to one source: the leads the card created there plus anyone who was already a lead and exchanged there (linked through `connect_sessions.lead_id`; their original source is kept). Leads the card created carry a badge. The lead's 360 profile (Acquisition tab; /admin/leads/:id redirects there) shows the source name, kind, date and how the person arrived ("Already a lead, met through the card" for the second kind). "Explored on the card" lists each linked visit's taps in order, labelled "email not yet confirmed" until the person signs in and claims the visit (SC8.3).

## 4. Outputs
- Rows:
  - `field_lead_sources` and `connect_sessions` (the session's `lead_id` is set once, to the first lead)
  - `leads`, with `source` `synapse_connect`, `form_type` `card_exchange`, `utm_source` `business_card`, `utm_medium` `in_person` and `utm_campaign` = the source slug. A new lead also gets `source_id`, `entry_point_id` and `linkedin_url` when given.
  - one `activities` row per request, with `metadata.subtype` `synapse_connect`, the interests and the `correlation_id`
  - a saved blueprint: `connect_sessions.blueprint_token` and `blueprint_expires_at` (one live token per session), with the pick and inputs on `selected_key` and `inputs`
  - card taps: `connect_events` rows (session, seq, name, target), at most 2,000 a visit; a replayed batch adds nothing (UNIQUE session_id + seq)
  - a draft intake after a claim: one `enterprise_intake_drafts` row per account (answers JSONB, the visit, `promoted_intake_id` once promoted, `promoting_at`, `promote_attempts`); an `enterprise_intakes` row only when a complete draft is promoted (SC9.2 screens)
  - an emailed blueprint link: one `email_send_ledger` row keyed on (recipient, "Your AI Blueprint", `synapse-connect-blueprint-<token>`)
- Structured JSON log lines named in section 8, each with a `correlation_id`.
- Nothing else: no intake (a draft is not an intake), no Basecamp, no calendar, no enrollment, and no email except the two a visitor asks for: the blueprint link ("Get my AI Blueprint") and the signup's sign-in email (7a). Both are stated exceptions in section 7. An `enterprise_intakes` row comes only from the person's own send of a complete draft (7d, 7e, 7g), and from then on it is an ordinary intake (directives/run-enterprise-intake.md).

## 5. Verification
- Flag off: `curl -s -o /dev/null -w "%{http_code}" https://enterprise.colaberry.ai/api/ali/card` prints `404`.
- Flag on: the same curl prints `200`, and the body has `session_id` and six `tiles`.
- One Exchange with Ali's test address answers `{"shared":true}`:
  ```
  curl -s -X POST https://enterprise.colaberry.ai/api/ali/session/<session_id>/exchange -H "Content-Type: application/json" -d '{"name":"Connect Test","email":"ali+connecttest@colaberry.com","interests":["staying_connected"],"updates":false}'
  ```
- Read-only database checks for that address:
  - exactly one `leads` row with `source = 'synapse_connect'` and `form_type = 'card_exchange'`
  - zero `enterprise_intakes` rows for that lead
  - zero campaign enrollments for that lead
  - one `synapse_connect` activity per request
- Get my AI Blueprint (Release 2), on a session that has answered and selected:
  - `POST /api/ali/session/<session_id>/blueprint` with `{"key":"<offered key>"}` answers `{"path":"/ali/b/<token>","expires_at":"...","email":"none"}`
  - `curl -sI https://enterprise.colaberry.ai/ali/b/<token>` shows `X-Robots-Tag: noindex, nofollow`; so does `GET /api/ali/b/<token>`
  - a made-up token answers 404 from the API, and the page shows the standard card
- Admin leads with `?field_source=<slug>` lists only that source's leads. `?field_source=bad%20slug` answers 400.
- Sign up, sign in, and the draft (Release 5), with Ali's test address:
  - `POST /api/ali/session/<session_id>/signup` with `{"name":"Connect Test","email":"ali+connecttest@colaberry.com"}` answers `{"sent":true}`, and one sign-in email arrives.
  - Opening its link and pressing "Sign in" lands on `/portal/client/card/<session_id>`, then `/ai-project`. Using the same link again in a signed-out browser (or another device) shows "This link has been used or has ended." (log `portal_sign_in_link_verify` with `outcome` `failure`). A browser that is already signed in just continues to the link's page (7a-link), so test this signed out.
  - Read only: one `enterprise_intake_drafts` row for that account, with `source_session_id` = the visit.
  - Signed in as that account, `GET /api/portal/org/intake-draft` answers the draft with `steps`, `missing` and `stages`. Saving each step (`PUT`) then sending (`POST .../promote`) answers `{"intakeId":"<id>"}`. Sending again answers the same id. Read only: exactly one `enterprise_intakes` row for the lead.
  - `/demo-pilot` signed in as that account shows the form filled from the draft. Signed out it is the public page.
  - The lead page (Acquisition tab) shows the stage line above "Explored on the card" (log `synapse_connect_admin_card_taps_read`).
- Tests:
  - `cd backend && npx jest synapseConnect aliCard aliExchange aliBlueprint aliSignup cardSessionClaim clientIntakeDraftRoutes connectBlueprint connectStages enterpriseIntakeDemo adminLeadCardTaps leadFieldSourceFilter everyPhoneFormAsksPermission`
  - `cd frontend && npx react-scripts test --watchAll=false src/pages/ali src/components/ali src/pages/client src/pages/publicV2 src/components/admin/lead LeadFieldSource`
  - The Postgres suites (`*.integration.test.ts`) run in CI's integration tier.

## 6. Edge cases / failure modes
- **The same person exchanges twice.** One lead. The second request adds an "attached" activity.
- **A retried request** with the same `X-Correlation-ID` adds nothing.
- **Someone already in leads from another source** is attached, never re-sourced and never enrolled.
- **Abuse:**
  - 5 Exchange calls per 15 minutes per IP plus session, then 429.
  - 60 per hour per IP across sessions.
  - **Open:** behind Cloudflare and nginx, `req.ip` is probably the Cloudflare edge, so the per-IP ceiling may be shared by everyone on one edge. Ali decides before the Release 1 deploy.
- **The session's source is gone, or the session is unknown:** 404, "This visit has ended. Reload the card and try again."
- **The Open House schedule is down or slow** (5 s timeout): the date line hides and the card still loads.
- **A missing registry entry point:** the lead is still made, its stamps are skipped, and `synapse_connect_entry_point_missing` warns. Re-run boot to reseed.
- **The schema or a seed fails at boot:** the server still starts, and the failed step is logged (`synapse_connect_schema_stmt_skipped`, `synapse_connect_seed_failed`, `synapse_connect_seed_run_failed`, `synapse_connect_schema_verify_failed`, or `SchemaInvariantViolation` naming the missing columns or indexes). `synapse_connect_schema_ensured` then reports `outcome` `partial`. Fix the cause, then restart the backend: every step is create-if-missing, so a re-run is safe.
- **Get my AI Blueprint twice with the same email:** one lead and one email; the link stays the same. A save after the link lapsed gets a new link (and its own one email).
- **The blueprint email fails:** the link still works and the visitor is told the email did not go; `synapse_connect_blueprint_email_failed` carries the error class. Tapping again retries, and the email ledger sends it at most once.
- **The visitor's own problem** (no library key) has no saved link yet; its "Get my AI Blueprint" reaches Ali through Exchange.
- **Card taps:** 1 to 50 a batch (0 or 51 is a 400). Past 2,000 in one visit the route still answers 200 and drops the rest, with one `synapse_connect_events_capped` warning. 30 batches a minute per IP plus visit and 300 a minute per IP, then 429 (the card sends at most one every 3 seconds). The card retries a failed batch once, then drops it: taps are best effort and never block the card. A store error is a 500 with `synapse_connect_events_failed` and its class. A failed Activity summary logs `synapse_connect_taps_summary_failed` and never undoes the lead.
- **Card signup fails part way.** The lead stays (it is the same lead on a retry). An account failure is a 502 "That did not go through. Try again."; an email failure (or portal access disabled) is a 502 "We could not send the email. Try again."; a refused bridge is a 400 "Check your details and try again." and nothing else happens. Retrying is safe: one lead, one account, a fresh link each time (each email is its own request). The signup shares Exchange's limits (5 per 15 minutes per IP plus visit), keyed `signup:`.
- **The Email signature source is missing or wrong.** Boot logs `SchemaInvariantViolation` naming `field_lead_sources:email-signature` when no active row has slug `email-signature` AND code `sig` (an operator row holding either keeps the seed from inserting). Until fixed, `/ali?s=sig` visits count as the printed card. Fix: change the conflicting row's slug or code, then restart the backend (the seed inserts; nothing is edited).
- **Two accounts claim one visit at once:** the conditional update lets exactly one win; the other gets 409. After a claim, a new signup on that visit cannot change its `signup_email`.
- **A draft fails at the claim** (for example the database is down): the claim still answers 200, no draft is made, and `synapse_connect_draft_create_failed` carries the error class. The next claim by the same account makes it.
- **Two promotions of one draft at once:** the conditional claim lets one through; the other answers `in_progress`. A promotion after the intake exists answers `already_promoted` with the same id.
- **Promotion times out:** the intake may still be made. The claim is held for 10 minutes; the next try links the intake it finds for the lead or email, so there is never a second intake.
- **Promotion fails three times:** it stops (`synapse_connect_draft_promote_capped`, error class `PromoteAttemptsExhausted`); the third failure logs at error with `triage`. Fix the cause, then reset `promote_attempts` to 0 on that one draft.
- **A database error on Exchange:** a plain 500 and `synapse_connect_exchange_failed` with its error class. The visitor taps again, which is safe.

## 6a. Promotion recovery runbook (a draft that will not send)
A draft promotes when the person sends it (7d). Each send takes a claim on the draft (`promoting_at` set, `promote_attempts` + 1, in one conditional update in `backend/src/services/synapseConnect/intakeDraft.ts`). After 3 claims it stops. Every claim counts: a timeout or a retaken stale claim counts too, so the cap is 3 tries, not 3 failures.
1. **Find it.** The signal is `synapse_connect_draft_promote_capped` (level error, error class `PromoteAttemptsExhausted`, context `draft_id`, `enrollment_id`, `attempts`), or the third `synapse_connect_draft_promote_failed` (level error, with `triage: "promotion stopped; manual review"`, the error class and a 200-character message). The person saw "That did not save, and it will not retry. Email info@colaberry.com and we will finish it with you."
2. **Read the row (read only).** `SELECT id, lead_id, answers->>'email' AS email, promoted_intake_id, promoting_at, promote_attempts FROM enterprise_intake_drafts WHERE id = '<draft_id>';` then `SELECT id, created_at FROM enterprise_intakes WHERE lead_id = <lead_id> OR lower(email) = '<email>';`
3. **Decide.**
   - `promoted_intake_id` is set: it is sent. Nothing to do; tell the person.
   - While `promote_attempts` is 3, no send claims, links or retakes anything: every send answers the "will not retry" message until step 5's reset. So for the two cases below, do steps 4 and 5; never fix it by creating an intake.
   - An intake already exists but `promoted_intake_id` is empty (the create finished after a timeout): do not make another. After the reset, the next send links it.
   - `promoting_at` is less than 10 minutes old: a create may still be running. Wait until it is 10 minutes old before the reset; after it, the next send retakes the claim and links the intake if one was made. Never clear `promoting_at` by hand.
4. **Fix the cause** named by the error class (for example `TimeoutError` or a database error) before resetting. Otherwise the reset only spends three more tries.
5. **Reset that one draft (a production write: Ali approves it first).** `UPDATE enterprise_intake_drafts SET promote_attempts = 0 WHERE id = '<draft_id>' AND promoted_intake_id IS NULL;` It must report `UPDATE 1`. Then the person sends again from `/ai-project` or `/demo-pilot`.
6. **Confirm.** `synapse_connect_draft_promoted` with that `draft_id` (`linked: true` when it found the existing intake). The draft's `promoted_intake_id` is set, and the lead has exactly one `enterprise_intakes` row.

## 7. Safety constraints
- **Approval.** A card lead triggers no `enterprise_intakes` row, Basecamp list, calendar event, project, campaign enrollment or email without Ali's approval. `synapse_connect` is in the lead service's external sources, so warm nurture never enrolls these leads. A test proves this at every release. The one path to an intake (Release 5, execution contract criterion 3 as amended in R5_DESIGN_NOTE.md): a person who signed up, signed in, claimed the visit and finished every intake step on the client site sends it themselves (7e), and that intake then follows the normal /demo-pilot path; a card lead alone still creates none.
- **The one visitor-requested email (Release 2, stated exception to the approval rule above).** "Get my AI Blueprint" with an email sends that visitor the link they asked for: a fixed template, link only, from Ali with Ali on BCC, through `sendFirstContactAsAli` (kill switch, style lint, email ledger). No other card email goes out without Ali's approval. Called out in the Release 2 PR for Ali's explicit OK.
- **The signup sign-in email (Release 5, stated exception).** "Create my account" (7a) sends that visitor exactly one email per request: the enterprise sign-in email with a 15-minute link that works once (7a-link) and lands on the claim page. No welcome email, no 30-day token, no CRM push. It is the person's own request, like the blueprint link, and is called out in the Release 5 PR for Ali's explicit OK. Single-use links apply to every portal sign-in link, not only the card's; rollback for that is reverting the merge (there is no switch).
- **Private stays private.** A visitor's details are stored only when they tap Exchange. The updates box is separate and starts unticked, and it alone sets `consent_contact`. Panels never ask for details. Log lines carry field names, never emails, phones or notes.
- **No phone on Exchange** until the shared phone-consent checkbox is wired: `backend/src/services/consent/__tests__/everyPhoneFormAsksPermission.test.ts` blocks a public phone field without it, and the server refuses a phone.
- **The return figure (M0 C2, the stated exception).** The return figure is shown on the card only, as staff time recovered, computed from inputs on the same screen. It never appears in email (the blueprint email is guarded by `blueprintEmail.ts`, which refuses any dollar amount, hours, percent or workdays), and it is never shown as cash savings or revenue. It arrives with Release 2.
- **Saved links are private pages.** `/ali/b/` is noindex at nginx (`location ^~ /ali/b/`, pinned by `aliBlueprint.nginx.test.ts`) and at the API, and a token is 24 random bytes.
- **Copy:** no em dashes, no emojis, nothing offered as no-cost or a giveaway, American spelling, Central times with the zone written out, no client names or deal terms (the repo is public).
- **Taps are first-party and minimal.** No fingerprint, no third-party script, no typed text (the target pattern refuses spaces); keyed only by the visit id the server issued. Deleting a visit deletes its taps (ON DELETE CASCADE). Retention is not set in Release 5 (watch item W1: revisit at 100k rows).
- **Idempotency:** a contact on lowercased email, a source on slug, the activity on correlation id, and the session's lead set once.
- **Retention (kit NF-7).** Release 1 stores no card photos, voice audio or transcripts. Sessions hold no identity until Exchange, and a lead follows the normal lead retention. The retention period and delete path for photos, audio and transcripts are written here when they ship (the SC7.7a retention job).
- **Rollback.** Set the line to `ENABLE_SYNAPSE_CONNECT=false` (never delete it), then run `DEPLOY_MODE=restart EXPECT_ENV=ENABLE_SYNAPSE_CONNECT=false bash scripts/deploy-prod.sh backend`. Every Synapse Connect route then answers like a route that does not exist (the card, the capture page and the two Admin leads lookups; on production an unsigned caller gets the same 401 as any unknown /api path, a signed-in admin gets 404), Admin leads drops the filter, card, row badge, card form types and the "Synapse Connect" Website group (also out of the sales default and saved views), and rows stay untouched. Card leads already captured stay in Admin leads with source synapse_connect, outside every Website group (not under Other), until the switch is back on. The schema adds only, so a code revert needs no database step. With the switch off no claim runs, so no draft is made, the draft routes answer 404, and `/ai-project` shows the "No AI project" card as before; drafts already made stay unread (nothing reads `enterprise_intake_drafts` except promotion and the switched-off draft routes).

## 8. Log line names
- Boot and sources:
  - `synapse_connect_schema_ensured`
  - `synapse_connect_schema_stmt_skipped`, `synapse_connect_schema_verify_failed`, `SchemaInvariantViolation`
  - `synapse_connect_seed_failed`, `synapse_connect_seed_run_failed`
  - `synapse_connect_source_created`, `synapse_connect_source_create_failed`
  - `synapse_connect_source_activated`, `synapse_connect_source_activate_failed`
  - `synapse_connect_walk_start_failed`
  - `synapse_connect_deactivate_all_failed`
  - `synapse_connect_sources_list_failed`
  - `synapse_connect_qr_failed`
  - `synapse_connect_operator_refused`
- Card:
  - `synapse_connect_session_started`
  - `synapse_connect_events_recorded`, `synapse_connect_events_invalid`, `synapse_connect_events_capped`, `synapse_connect_events_failed`, `synapse_connect_taps_summary_failed`
  - `synapse_connect_card_served`, `synapse_connect_card_failed`
  - `synapse_connect_vcard_served`
  - `synapse_connect_stories_served`, `synapse_connect_stories_failed`
  - `synapse_connect_open_house_unavailable`, `synapse_connect_open_house_failed`
- Exchange and leads:
  - `synapse_connect_exchange_shared`
  - `synapse_connect_exchange_invalid`
  - `synapse_connect_exchange_no_session`
  - `synapse_connect_exchange_failed`
  - `synapse_connect_lead_created`, `synapse_connect_lead_attached`, `synapse_connect_lead_refused`
  - `synapse_connect_entry_point_missing`
- Sign up and claim:
  - `synapse_connect_signup_sent`, `synapse_connect_signup_invalid`, `synapse_connect_signup_no_session`, `synapse_connect_signup_account_failed`, `synapse_connect_signup_email_failed`, `synapse_connect_signup_failed`
  - `synapse_connect_card_claim`, `synapse_connect_card_claim_failed`
  - `portal_sign_in_link_verify` (every portal sign-in link, 7a-link; never the token)
- Lead page:
  - `synapse_connect_admin_card_taps_read`, `synapse_connect_admin_card_taps_failed`
- Draft intake:
  - `synapse_connect_draft_created`, `synapse_connect_draft_create_failed`
  - `synapse_connect_draft_promoted`, `synapse_connect_draft_promote_timeout`, `synapse_connect_draft_promote_failed`, `synapse_connect_draft_promote_capped`
  - `synapse_connect_draft_saved`, `synapse_connect_draft_save_invalid`, `synapse_connect_draft_refused`, `synapse_connect_draft_route_failed`
- Get my AI Blueprint:
  - `synapse_connect_blueprint_saved`, `synapse_connect_blueprint_answered`
  - `synapse_connect_blueprint_invalid`, `synapse_connect_blueprint_refused`, `synapse_connect_blueprint_failed`
  - `synapse_connect_blueprint_email_sent`, `synapse_connect_blueprint_email_skipped`, `synapse_connect_blueprint_email_failed`
  - `synapse_connect_blueprint_viewed`, `synapse_connect_blueprint_link_missing`, `synapse_connect_blueprint_read_failed`
