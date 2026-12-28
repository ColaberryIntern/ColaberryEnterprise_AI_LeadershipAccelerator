# Synapse Connect: Release 5 design note (SC8.1)

Release 5 turns Ali's card and email signature into a quick signup and moves the enterprise intake behind the login. This note fixes the facts and the decisions before any code (ticket SC8.1, list 10636746475).

- **Checked against:** `origin/main` at `19cc9dacb`, worktree `C:/dev/wt-sc5`, through `git show` and `git grep` only.
- **Paths:** backend paths are relative to `backend/src/` unless they start with `frontend/`.
- **Ali's answers that govern this note:**
  - 2026-12-26 direction change, all A: tracking is first-party with a notice; signup is name and email with an emailed link; `/demo-pilot` stays public; finish SC4.4 first.
  - M5, all A: Release 5 runs right after Release 2; self-signups get an intake-only view; the demo needs a complete intake and a finished interview; sign-in links are single-use, with 15 minutes for requested links; Ali pastes his own signature line.

---

## 1. Facts, re-verified

| # | Fact on main | Evidence | Status |
|---|---|---|---|
| F1 | The client site lives at `/ai-project` and `/ai-project/:screen`, behind `ClientGate`. A signed-out visitor goes to `/portal/login?next=%2Fportal%2Fclient`. | `frontend/src/routes/clientRoutes.tsx:19-23, 28-29` | Holds |
| F2 | Sign-in uses `POST /api/portal/request-link` and `GET /api/portal/verify`. An enterprise account's link lands on `/portal/client`. A `member` tier skips the company lookup. | `routes/participantRoutes.ts:122-123`; `services/participantService.ts:148, 152` | Holds; the line numbers have moved |
| F3 | `verifyMagicLink` keeps the token on purpose: "Keep token reusable ... don't clear it ... This lets users bookmark". | `participantService.ts:162-201` (the comment is at 175-176) | Holds; the range has moved |
| F3a | The session is a 7-day participant JWT with claims `{sub, email, cohort_id, role:'participant'}`. | `participantService.ts:19-30` | Added |
| F3b | A requested link is a `randomUUID()`, lives 24 h, and is re-sent while more than 1 h remains. | `portalToken.ts:31-48` | Added |
| F4 | `ensureClientAccount` calls `registerManager({ accountType:'enterprise_customer', signIn:true })`. | `enterpriseIntake/enterpriseClientAccount.ts:56-63` | Holds |
| F4a | `registerManager` works as follows (detail in F4b to F4d). | `orgService.ts:225-436`; input type `:82-110`; returns `{jwt, existing_account, organization, enrollment, lead_id}` at `:419-435` | Holds; the range has moved |
| F4b | It finds or creates the enrollment, the Organization (`:264-273`) and the manager row (`:283-293`). | `orgService.ts:225-436` | Holds |
| F4c | It links an existing Lead by email, or creates one with `Lead.create`, never `createLead`, so nothing is enrolled in nurture (`:313-338`). | `orgService.ts:313-338` | Holds |
| F4d | It sends the welcome only when it created the organization. With `signIn`, that welcome carries a 30-day `portal_token` (`:362-405`; `INVITE_TOKEN_TTL_MS` at `:28`). | `orgService.ts:362-405` | Holds |
| F4e | The earlier claim "no model has a password column" was imprecise. | `AdminUser.password_hash` (`models/AdminUser.ts:41`) | Corrected: staff have password hashes. No client, enrollment or lead model has one, so client sign-in stays passwordless. |
| F5 | `requireClientPortal` answers 403 with no client company and 404 when the switch is off. | `clientPortal/clientPortalAccess.ts:59-80` | Holds |
| F5a | The switch is `client_portals.enabled`, a boolean, default false, keyed on `org_id`. Only `setPortalEnabled` writes it, called from the staff route `PUT /api/admin/enterprise-clients/:id/portal` (requireAdmin). | `db/clientPortalTableSpecs.ts:55-58`; `clientPortalSwitch.ts:29-35`; `routes/admin/enterpriseClientPortalRoutes.ts:26` | Holds |
| F6 | `POST /api/enterprise/intake` (`leadRoutes.ts:124`) validates `intakeFormSchema`. That schema requires fullName, email, company, phone, process, and `consentContact: z.literal(true)`. | `enterpriseIntakeService.ts:50-97` | Holds |
| F6a | Later intake steps use `/api/enterprise/intake/:token/...`. `DemoPilotV2.tsx` resumes with `?intake=`. | `leadRoutes.ts:125-136`; `DemoPilotV2.tsx:68, 116, 153-166` | Holds |
| F6b | The statuses are form, call_requested, interviewed, signed, lost. | `models/EnterpriseIntake.ts:20-25` | Holds |
| F6c | Creating an intake immediately fires `openClientListSoon` (a Basecamp list) and `accountSoon`. | `enterpriseIntakeService.ts:241-262` | Added |
| F7 | `recordInterviewed` leads to `demoSoon`, then `startDemoOnce`, then `startClientDemo`. `demoCanStillStart` requires engagement `build` plus an interview, and never checks whether the form is complete. | `enterpriseIntakeService.ts:304-335`; `enterpriseIntakeDemo.ts:64-72, 84-133` | Holds; the engagement condition is new to this note |
| F8 | The tracker keys on a fingerprint and runs only when `enableVisitorTracking` is on. | `visitorTrackingService.ts:106-132, 380-430`; `env.ts:220`; `trackingController.ts:193` | Holds |
| F8a | Tracking consent is browser-only, and the `ConsentChannel` type has no tracking channel. | `frontend/src/config/v2Consent.ts:90-91`; `ConsentRecord.ts:16` | Holds |
| F8b | The only `connect_sessions` create sets `visitor_id: null`. | `synapseConnect/connectSessionService.ts:36` | Holds |
| F9 | `BridgeInput.visitorId` is a number and is stamped onto `leads.visitor_id`, which is a UUID. The only caller passes null. | `synapseConnect/connectLeadBridge.ts:55, 177`; `models/Lead.ts:129, 347-349`; `cardExchange.ts:96` | Holds |

### Facts this note adds

- **About 20 scheduled finders scan `enterprise_intakes` without filtering on status.** Examples: `enterpriseIntakeBasecamp.ts:298, 313`, `enterpriseIntakeResearch.ts:382, 398`, `enterpriseIntakeReminders.ts:96`, `enterpriseIntakeReadyEmail.ts:129`, `enterpriseIntakeDemo.ts:140`, `enterpriseIntakeSync.ts:287, 305`, `enterpriseClientAccount.ts:84`. The admin and board lists (`routes/admin/enterpriseClientsRoutes.ts:45`, `routes/board/boardEIntakeRoutes.ts:81`) list every row. (`git grep -nE "EnterpriseIntake\.(findAll|update)\(" origin/main -- backend/src`.)
- **`enterprise_intakes.status` is `STRING(30)`, not a Postgres enum** (`EnterpriseIntake.ts:246`).
- **At the database level a row needs only `full_name` and `email`.** Text fields default to `''` (`:247-261`).
- **`portal_token` has many writers:**
  - `portalToken.ts:41-48` (requested links, also used by `privateCohort/checkinAccountEmail.ts:67`)
  - `orgService.ts:378` (welcome, 30 days) and `:498` (team invite, 30 days)
  - `acceleratorService.ts:846-853`: the admin one-click login. It reuses the student's token on purpose.
  - `welcome/sendPortalWelcome.ts:329`
  - `enterpriseIntake/enterpriseIntakeReadyEmail.ts:61-64` (7-day reuse)
  - seeds and test scripts
- **`portal_token` readers:** `participantService.ts:167`, `acceleratorService.ts:811`, `dayNinetyReportService.ts:335`, `runInboxWatcher30h.ts:144`. `sponsors.portal_token` is a different column and is out of scope.
- **`PortalVerifyPage.tsx:39-72` verifies inside a `useEffect` with no run-once guard,** and `frontend/src/index.tsx:44` turns on `React.StrictMode`.
- **A client site exists when the switch is off:** `GET /api/portal/org/client-overview` with `requireParticipant, requireOrgManager` (`participantRoutes.ts:556`), rendered by `ClientPage`.
- **Screens are listed per engagement** (`enterpriseEngagement.ts:30-34`, enforced by `requirePortalScreen` at `clientPortalAccess.ts:86-99`), and **portal roles** are viewer, contributor and admin (`:104-112`).

---

## 2. Decisions

### D1. The account for a card signup (SC8.3)

`POST /api/ali/session/:id/signup { name, email, company? }` runs three existing functions, in this order:

1. **`bridgeToLead`** (`connectLeadBridge.ts`), with method `card_signup` and a new seeded entry point. It finds or creates the Lead and stamps the source.
   - The session is then linked the way Exchange links it on main: `ConnectSession.update({ lead_id }, { where: { id, lead_id: null } })` (`cardExchange.ts:71`). On the Release 2 branch this is `store.linkLead` (`connectBlueprint.ts:85`).
   - The lead page labels the card section "Explored on the card (email not yet confirmed)" until step 4.
2. **`registerManager({ name, email, company, accountType: 'enterprise_customer', signIn: true, sendWelcome: false })`.** `signIn: true` is required: it is what keeps account creation quiet (`orgService.ts:252`). Without it, a new account also gets the training portal welcome (`freeSignupService.ts:564-567`), the Reese and Maya greetings (`:356-361`), and a 30-day link, which breaks the rule that enterprise clients get no training emails (`freeSignupService.ts:60-63`). It finds or creates the enrollment, organization and manager, and links the Lead from step 1 by email (F4c), so no second Lead is created.
   - `sendWelcome` is the only change to `registerManager`: a new optional input that defaults to true. Every other caller behaves as before. The exactly-one-email test also watches `sendPortalWelcome` and `runSignupWelcomes`, and checks that the stored token is the 15-minute one.
   - The audit found that the welcome goes out whenever an organization is created (`orgService.ts:367`), even for someone who already had an enrollment. Turning it off here means the card never sends two emails.
3. **Exactly one email:** `requestMagicLink(email, '/portal/client?cs=<session id>', { ttlMs: 15 min, fresh: true })` (`participantService.ts:83-157`).
   - The new options, which default off, mint a fresh 15-minute token instead of re-sending an existing one.
   - The path is the same whether the person is new or already has an account.
   - SC8.3 tests that a brand-new account passes `requestMagicLink`'s filter (`status: 'active', portal_enabled: true`, `participantService.ts:94`) and receives the link.
4. **The account is joined only after the email is proven.** On first sign-in, the client page calls `POST /api/portal/org/claim-card-session { session_id }` (requireParticipant). It sets `connect_sessions.enrollment_id` only if every one of these holds:
   - the session's `signup_email` (lowercased at signup) equals the signed-in email;
   - the session is not already claimed by a different enrollment.

   It then creates the draft intake (D4). Both columns are add-only and nullable. Before the claim, nobody can push taps or prefill onto someone else's account.

**Failure paths**
- The bridge refuses: the visitor sees "Check your details and try again", and nothing else runs.
- `registerManager` fails after the lead exists: the visitor sees "That did not go through. Try again". The lead stays, as it does for Exchange, and the retry is idempotent on `lower(email)`.
- The email fails: logged with its error class. The visitor sees "We could not send the email. Try again", and the retry mints a fresh link.

**Why not `ensureClientAccount`:** it is keyed on an intake row (`enterpriseClientAccount.ts:56-64`).

**Abuse:** anyone can type someone else's email. That is true of `/demo-pilot` today (F4). The route takes the Exchange limits. The email goes only to the typed address, and nothing joins the account until that person signs in (step 4).

### D2. Sign-in links work once (SC8.3a, M5 Q4 A)

**Mechanism.** `verifyMagicLink` replaces the comment at `participantService.ts:175-176` with a conditional UPDATE:

```sql
UPDATE enrollments
SET portal_token = NULL, portal_token_expires_at = NULL
WHERE id = :id AND portal_token = :token
```

A JWT is issued only when that UPDATE changed exactly one row, so two simultaneous uses produce one session.

**Expiry by link type.** Every link becomes single-use. The 15-minute lifetime is the narrow reading of M5 Q4 A ("Single-use and 15 minutes for card signups"): only card-signup links get it. Every other link keeps today's expiry and today's re-send rule. The PR states this reading so Ali can widen it.

| Link | Expiry | Single-use |
|---|---|---|
| Card signup (D1 step 3) | 15 minutes, always freshly minted | Yes |
| Requested sign-in link | 24 h, re-sent while more than 1 h remains (`portalToken.ts:31-48`), unchanged | Yes |
| Business welcome and team invite | 30 days (`orgService.ts:378, 498`) | Yes |
| Training welcome | Its configured days (`sendPortalWelcome.ts:329`) | Yes |
| Intake-ready email | 7 days (`enterpriseIntakeReadyEmail.ts:61-64`) | Yes |

Because a link is cleared on use, a re-sent link stops working once it has been used. Asking again after that mints a new one.

**Email scanners.** `PortalVerifyPage` stops verifying on load:
- It shows one "Sign in" button. It names no email, so no lookup endpoint is needed.
- The button calls the new `POST /api/portal/verify`. A ref guards the call, so StrictMode's double effect cannot spend the link.
- `POST` and the existing `GET` share one handler body. That keeps the sign-in counting in `handleVerifyMagicLink` (`recordSignInLinkUse` / `recordSignInLinkInvalid`, `participantController.ts:362-375`), and a test asserts each use is counted exactly once.

**A used or expired link** shows "This link has been used or has ended. Send me a new one." with the request form.

**The admin one-click login** (`getPortalLoginUrl`, `acceleratorService.ts:841-859`) stops reading or writing the student's `portal_token`.
- It mints a 1-hour participant session with `signParticipantJwt` and carries it in the URL hash, the way `getReadOnlyViewAsUrl` already does (`acceleratorService.ts:867-879`).
- The student's pending link is untouched, and a test asserts their `portal_token` is unchanged.
- `/portal/view-as` is a read-only landing (`frontend/src/pages/portal/PortalViewAsPage.tsx:6`), so SC8.3a adds a sibling page that stores the full token the same way.

**Rollback.** None of this is behind `ENABLE_SYNAPSE_CONNECT`; it rolls back only by reverting the merge. The Release 5 PR says so.

**Ali's OK.** This changes the security posture of every portal sign-in, so it is listed for his explicit OK in the Release 5 PR.

### D3. Where taps live, and how they join a person (SC8.2)

**The table.** A new add-only table, `connect_events`, created through `ensureSynapseConnectSchema`:

```
id, session_id (FK connect_sessions), seq (client sequence), name, target (varchar 120), correlation_id, created_at
UNIQUE (session_id, seq)
```

Replays add nothing. The key is the server-issued session id the card already holds, so there is no fingerprint (F8) and no third-party script.

**Why not the existing tables:**
- `page_events` needs `visitor_sessions` and `visitors` foreign keys plus a page URL, all NOT NULL (`PageEvent.ts:62-89`).
- `event_ledger` has no typed foreign key (`EventLedger.ts:36-55`).

**Limits:**
- **Names:** a fixed allowlist of names, enforced in zod. Typed text is never accepted: no answer box, name or email.
- **Per batch:** 50 taps at most.
- **Per session:** 2,000 taps at most. Past that the route answers 200 and drops the extra taps, logging `synapse_connect_events_capped` once.

**Joining a person.**
- **The lead:** through `connect_sessions.lead_id`, which is set on Exchange (`cardExchange.ts:71`), on the blueprint email (Release 2) and on signup (D1). It is shown as "not yet confirmed" until the claim (D1 step 4).
- **The account:** through `connect_sessions.enrollment_id`, which is set only by the claim after sign-in (D1 step 4).
- **The lead page:** reads "Explored on the card" by `lead_id`.
- **Activity:** gets one summary row per session when the lead is linked, not one row per tap.

**Release 4 overlap.** SC7.1 (engagement events to Activity and EventLedger) now runs after Release 5. When it starts, it reads `connect_events` instead of defining its own card events. This is recorded on SC7.1.

**The notice.** One line under the tiles: "This card records what you open so Ali can follow up usefully." There is no banner (the 2026-12-26 answer to Q1 was A: a notice).

**The type fix.** `BridgeInput.visitorId` becomes `string | null` to match `leads.visitor_id` (F9). Its only caller passes null.

### D4. The draft intake and the completeness rule (SC9.1)

**Correction to the ticket.** A `draft` status inside `enterprise_intakes` is rejected:
- About 20 schedulers and the admin and board lists read that table without filtering on status (section 1).
- Creating a row there also opens a Basecamp list and links an account immediately (F6c).
- A draft would have to be excluded in every one of those places, and a missed one creates a Basecamp list or a reminder for someone who only typed their name.

**What replaces it.** A new add-only table, `enterprise_intake_drafts`:

```
id, enrollment_id (unique), org_id, lead_id, answers JSONB, source_session_id, promoted_intake_id, created_at, updated_at
```

- **Created at the claim** (D1 step 4), not at signup, so a draft always belongs to a proven email. The prefill takes name, email, company, and from the card session the industry, size, the visitor's own words, the opportunity they opened and its four numbers. Those go into `answers` under `intakeFormSchema`'s own field names. A unique `enrollment_id` keeps it to one draft per account.
- **Completeness:** `intakeFormSchema.safeParse(answers)` (`enterpriseIntakeService.ts:50-97`). The fields still missing are the schema's issues. The schema stays the one source of truth.
- **Promotion claims first.** It creates something that cannot be undone (a Basecamp list), and `createEnterpriseIntake` (`enterpriseIntakeService.ts:185`) takes no transaction, so the order is:
  1. **Claim:** `UPDATE enterprise_intake_drafts SET promoting_at = now(), promote_attempts = promote_attempts + 1 WHERE id = :id AND promoted_intake_id IS NULL AND (promoting_at IS NULL OR promoting_at < now() - interval '10 minutes')`. Continue only if exactly one row changed. A second, simultaneous promotion gets "already in progress".
  2. **Look before creating:** if an intake already exists for the draft's `lead_id` or for its lowercased email (intakes store email lowercased, `enterpriseIntakeService.ts:191`), link that one and create nothing. Organization alone is not enough: `accountSoon` links an intake to its organization asynchronously, after the create (`enterpriseClientAccount.ts:56-67, 78-80`). This recovers the case where an earlier create succeeded but step 4 did not record it.
  3. **Create:** `createEnterpriseIntake(form, meta)`, with a 30-second timeout. It brings today's side effects (F6c).
  4. **Record:** `UPDATE ... SET promoted_intake_id = :intakeId, promoting_at = NULL WHERE id = :id`.
- **On a timeout:** the create may still be running, so the claim is kept. `promoting_at` stays until the 10-minute stale window passes, and the next attempt then goes through step 2 first.
- **If the create fails with an error:**
  - Clear `promoting_at`, and log `synapse_connect_draft_promote_failed` with the error class.
  - The client sees "That did not save. Try again." Each retry is the person's own tap.
  - After 3 failed attempts the draft stops promoting. A log line at error level names it for manual triage. There is no automatic retry loop.
- **Isolation:** no scheduler, list or email ever sees a draft, because none of them reads the new table.
- **Already has an intake:** a person who already submitted `/demo-pilot` (the account's org has an intake, `enterpriseClientPortalDemo.ts:77`) gets no draft, and the client site shows their existing intake.

### D5. How a self-signup reaches the intake (SC9.2, M5 Q2 A)

The client site already has a mode for when the switch is off: `ClientPage` and `GET /api/portal/org/client-overview` (`requireParticipant, requireOrgManager`, `participantRoutes.ts:556`). The intake-only view lives there.

- **New routes:** `GET/PUT /api/portal/org/intake-draft` and `POST .../promote`, with `requireParticipant, requireOrgManager`, plus a check that the draft's `org_id` is the caller's org.
- **The switch stays as it is:** `client_portals.enabled` is not touched. The full client site still needs staff to switch it on (M5 Q2 A).
- **Steps:** the steps and copy come from `frontend/src/pages/publicV2/DemoPilotIntake.tsx`. Each step saves its slice of `answers`.
- **The meter** counts the steps whose fields pass the schema.

### D6. The demo gate (SC9.3, M5 Q3 A)

- **Complete intake:** a real intake row exists only after promotion (D4), so "complete intake" holds by construction, and `demoCanStillStart` keeps its interview and `build` conditions (F7).
- **The guard:** SC9.3 still adds an explicit row-level guard, `intakeRowComplete(row)`. It checks that `full_name`, `email`, `company`, `phone` and `process` are non-empty: the schema's required fields, mapped to the row's column names (`createEnterpriseIntake`, `enterpriseIntakeService.ts:189-200`). Consent is not re-checked, because the schema enforced it at create and the row stores only `call_consent`. A truth-table test covers it, so a future path that creates intakes another way cannot skip the rule.
- **Stage display:** the lead page and the client site read the stages from the session, the draft and the intake: opened the card, signed up, intake n of N, demo started.

### D7. `/demo-pilot` when signed in (SC9.4, M5 Q3 A)

- **Signed out:** nothing changes.
- **Signed in, with a draft:** the page loads the draft through D5's GET and saves into it, and the final submit promotes it. There is never a second intake.
- **Build this with Ali:** on the card it goes to signup or sign-in, then `/portal/client`.

### D7a. Release 4 tickets this replaces

- **SC7.4 and SC7.4a** (the `?ref=` hand-off) are superseded by D1, D4 and D7. They are not built. SC9.6 closes both with a note pointing here.
- **SC7.7** depends on SC7.5 and SC7.7a only.
- **SC7.8's live journey** uses the Release 5 path (Build this with Ali, then sign-in, then the prefilled intake) instead of `/demo-pilot?ref=`.
- **SC7.5's slip deadline** moves from 2027-02-12 to 2027-02-26, with the 10-working-day slide.

### D8. The signature (SC8.4, M5 Q5 A)

- A standing field source, "Email signature", gives `/ali?s=<code>`.
- Ali gets the link and one ready line to paste. No code touches his signature.

---

## 3. What reaches the Release 5 PR for Ali's explicit OK

1. **D2:** every portal sign-in link works once. The 15-minute lifetime applies to card-signup links only, the narrow reading of Q4. The admin one-click login gets its own session. All of this rolls back only by reverting the merge.
2. **The visitor-requested emails:** the blueprint link (SC4.4) and the signup sign-in link (D1). Each is one email, to the typed address, and nothing is enrolled.
3. **New add-only tables and columns:**
   - the tables `connect_events` and `enterprise_intake_drafts`;
   - the columns `connect_sessions.enrollment_id` and `signup_email`;
   - the `registerManager` option `sendWelcome`, and the `requestMagicLink` options `ttlMs` and `fresh`.

   No existing column changes.
4. **The notice line on the card.**
5. **Execution contract criterion 3 is amended:** a card lead still never creates an intake by itself. A signed-in person who completes the intake creates one through the normal submit path (D4).

## 4. Watch items

- **W1. Tap volume.** At most 2,000 taps a session. Retention is not set in Release 5; revisit at 100k rows.
- **W2. Scanners.** A mail scanner that clicks buttons would still use up a link. Revisit if "link used" complaints appear.
- **W3. `req.ip` behind Cloudflare** limits every visitor at one event as one IP. This is carried from Release 2.
- **W4. Unconfirmed taps.** Before the claim, a typed email attaches taps to that lead, the same exposure as Exchange today. The lead page labels them unconfirmed.

## 5. Order

- **SC8.1** (this note) runs now, on `workstream/synapse-connect-r5` from main, because it is paper only.
- **SC8.2 onward** start after SC4.5 ships Release 2. The branch is then rebased on main.
- **Release 3** starts after SC9.6 (M5 Q1 A).
