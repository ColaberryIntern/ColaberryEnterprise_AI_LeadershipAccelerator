# Synapse Connect: R0 design note

Read-only design pass for Release 0 (`docs/04_BUILD_PHASES.md`, R0). Checked against `origin/main` at `ddb954ab4` in the worktree `C:/dev/wt-sc`. Every claim carries `path:line`; backend paths are relative to `backend/src/` unless they start with `frontend/`, `nginx/` or `directives/`. Where the repo and the kit disagree, the repo wins (kit ground rule 2).

Ali's decisions C1 to C7 (2026-12-25, recorded in `docs/synapse-connect/repo-facts.md:62-64`) are applied throughout. Every other open decision takes the kit default in `docs/07_OPEN_DECISIONS.md`.

---

## 1. Corrections

`repo-facts.md` verifies every path the kit cites. The corrections that change the design:

| # | Kit assumption | Repo fact | Design consequence |
|---|---|---|---|
| 1 | `visualScanService` reads card photos | It critiques portal screenshots (`services/visualScanService.ts:27`) | `cardExtractor` makes its own vision call: an `image_url` part, as `services/agents/tools/readAttachmentsTool.ts:128` builds it, through `getInstrumentedOpenAI` (`services/openaiInstrumented.ts:30`) |
| 2 | The fence is in `openaiInstrumented.ts` | Fences are `untrustedBlock` (`services/factory/govUntrustedText.ts:8`) and `wrapAsUntrustedEvidence` (`services/inboxCase/promptSafety.ts:102`) | Use `untrustedBlock` (nonce-delimited, returns the rule and the block) everywhere text from a card, site or transcript reaches a model |
| 3 | Transcription is `mediaTranscripts.ts` | Voice notes go through `transcribe` in `services/hire/hireVideoTranscribe.ts:105`, called as `services/brandContent/ideasInbox.ts:41` does | `noteTranscriber` wraps the same function |
| 4 | Public routes in `publicRoutes.tsx` | `/demo-pilot` is in `frontend/src/App.tsx:166` | `/ali` mounts in `App.tsx` (section 6) |
| 5 | Auto-enroll skip "by source" | Substring match over `EXTERNAL_SOURCES` (`services/leadService.ts:58`, `:65`); also exits when there is no phone (`:61`) | Source value chosen in section 2 |
| 8 | `brand_events` exists | Not on main | `brand_event_id` is a plain nullable column until EM1.1 lands (section 11) |

New findings from this pass, not in `repo-facts.md`, that also change the design:

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| N1 | `createLead` writes a fixed field list. `lead_source_type`, `visitor_id`, `source_id`, `entry_point_id`, `industry`, `employee_count`, `recommended_offer` are not in it | `services/leadService.ts:250-271` | The bridge stamps those after a NEW lead is created, exactly as ingest does (`services/leadIngestionService.ts:170-173`). It never edits a duplicate it did not create |
| N2 | On a duplicate, `createLead` runs `tryEnrollInWarmCampaign` on the EXISTING lead, whose `source` is not ours | `services/leadService.ts:209`, `:233`, `:242` | A card exchange from someone already in `leads` (with a phone, from a non-external source) could enroll that lead in the warm campaign. The bridge must look the person up first (section 2) |
| N3 | `recommended_offer` / `secondary_offers` are the offer router's vocabulary (`accelerator`, `advisory`, `custom_build`, `enterprise_deal`) and drive campaign routing | `services/offerRouterService.ts:7-12`, `:28-45` | Do not mirror card interests there (section 2) |
| N4 | Public Stories do not read `CaseStudy.visibility`; they read Case Study OS publications | `routes/publicCaseStudyRoutes.ts:285-286`, `services/caseStudy/caseStudyFilterService.ts:202-211` | `/api/ali/stories` reuses the public store and projection (section 10) |
| N5 | `LeadSource.domain` is NOT NULL | `models/LeadSource.ts:56-58` | Supports `field_lead_sources` (section 3) |
| N6 | A legacy `admin`/`super_admin` token (no `mgmt_role`) receives every section | `middlewares/authMiddleware.ts:46` | A section key alone cannot make `/ali/connect` Ali-only (section 7) |
| N7 | nginx drops `X-Robots-Tag` on SPA fallback routes; `/api/` keeps the 1 MB body default | `nginx/nginx.conf:1027-1053`, `:1057-1061`, `:378` | nginx changes are needed for `/ali/p/`, `/ali/b/` and the capture upload (section 6) |
| N8 | `createLead` matches email exactly; the unique index is on `LOWER(email)` | `services/leadService.ts:229`, `models/Lead.ts:480-483` | The bridge lowercases and trims email before calling |
| N9 | Lead limiter is 5 per 15 minutes per IP | `routes/leadRoutes.ts:29-35` | Conference Wi-Fi puts many visitors behind one IP; the limiter key must include the session (section 12) |

## 2. The `createLead` call per lead type

### Schema

Use `leadSchema` (`services/leadService.ts:93`) through `createLead(data: LeadInput)` (`:193`). Do not use `publicLeadSchema` (`:149`): it requires a phone (`leadSchema.extend({ phone: requiredPhone })`), and the comment at `:139-147` reserves it for `POST /api/leads`; internal callers write through `LeadInput`. The Connect routes validate their own zod body first (phone optional), then build a `LeadInput`.

`leadSchema` requires only `name` (1 to 255) and `email` (valid, max 255) (`:94-95`). `source` max 50 (`:104`), `form_type` max 100 (`:105`), `interest_area` max 100, `message` max 5000.

### Field values

| Field | card_exchange | card_blueprint | card_handoff | captured_card | captured_voice |
|---|---|---|---|---|---|
| `name`, `email` (lowercased, trimmed) | as typed | as typed (name may be "Not given" if the blueprint form asks email only; see note) | not called by Connect | confirmed by Ali | confirmed by Ali |
| `phone` | if given, else `''` | `''` | | from card if confirmed | if spoken and confirmed |
| `company`, `title` | if given | if given | | confirmed | confirmed |
| `company_size` | only if stated | only if stated | | only if stated | only if stated |
| `source` | `synapse_connect` | `synapse_connect` | | `synapse_connect` | `synapse_connect` |
| `form_type` | `card_exchange` | `card_blueprint` | | `captured_card` | `captured_voice` |
| `utm_source` / `utm_medium` / `utm_campaign` | `business_card` / `in_person` / lead source slug | same | | same | same |
| `interest_area` | primary chip, e.g. `enterprise` | the opportunity's offering, `enterprise` | | Ali's primary fit | Ali's primary fit |
| `message` | the visitor's own answer | the visitor's own answer | | `''` (never Ali's note) | `''` |
| `consent_contact` | the updates box | the updates box | | `false` | `false` |
| `page_url` | `/ali` | `/ali` | | `''` | `''` |

`card_handoff` is not a Connect call: the demo pilot's own submit creates or matches the lead (`docs/05` section 5, step 3). Connect only issues the reference.

Note on `card_blueprint`: `name` is required by `leadSchema`. The blueprint form asks for name and email, both required; if Ali wants email only, the smallest safe default is to use the email's local part as the name and say so on the lead's activity.

### After a NEW lead only (`isDuplicate === false`)

`lead.update({ source_id, entry_point_id, visitor_id, industry? })`, the ingest precedent (`services/leadIngestionService.ts:170-173`, `:229`). `industry` only when stated. `lead_source_type` needs no write: the column defaults to `'warm'` (`models/Lead.ts:290-294`). Then one `Activity` with `metadata.subtype = 'synapse_connect'` and the `field_lead_source_id`.

### What `createLead` does with duplicates (`services/leadService.ts:193-274`)

1. Test bypass phones skip steps 2 and 4 (`:195`).
2. Same email created in the last 24 hours: returns it, `isDuplicate: true`, after `tryEnrollInWarmCampaign(recentDuplicate)` (`:199-210`).
3. Any existing email: returns it, `isDuplicate: true`, after `tryEnrollInWarmCampaign(existingByEmail)` (`:228-235`).
4. Same normalized phone: returns it, after `tryEnrollInWarmCampaign(phoneMatch)` (`:238-245`).
5. Otherwise `Lead.create(...)` with `status: 'new'` (`:250-271`), then `tryEnrollInWarmCampaign(lead)` (`:273`).

`Lead.afterCreate` runs `leadEnrollmentBacklinkHook` (`models/Lead.ts:463-470`), which only links enrollments by email; harmless here.

### What `tryEnrollInWarmCampaign` does (`services/leadService.ts:60-91`)

Returns if the lead has no phone (`:61`); returns if `lead.source` lowercased contains any of `EXTERNAL_SOURCES` (`:58`, `:64-65`); otherwise enrolls it in the active `Inbound Warm Lead Nurture` campaign unless already enrolled (`:71-87`).

### The source value: `synapse_connect`

Add `'synapse_connect'` to `EXTERNAL_SOURCES` (`:58`). Substring safety: `synapse_connect` contains neither `colaberry` nor `trustbeforeintelligence`, and a grep of `backend/src` and `frontend/src` finds no existing source containing `synapse_connect` (the only `synapse` value is a test body, `routes/__tests__/boardSchoolPortalBridge.test.ts:67`). Do not use the shorter `synapse`: any future `synapse_*` source would then be silently excluded from auto-enroll.

### Closing gap N2 without changing `createLead`

`connectLeadBridge` first looks for an existing lead by `LOWER(email)` and, when a phone is given, by normalized phone. If one exists, it does not call `createLead`; it records the Connect activity on that lead and links the contact to it. Only a person with no lead goes through `createLead`. This needs `findLeadByNormalizedPhone` (`services/leadService.ts:28`) exported; it is module-private today. Exporting it changes no behavior. Residual race: two lead creations in the same second; the unique index (`models/Lead.ts:480-483`) and `createLead` step 3 still hold, but in that window `createLead` finds the other row as a duplicate and runs its warm-campaign check on it, so an existing lead from another source that has a phone could be enrolled (`services/leadService.ts`, createLead duplicate paths). It needs two creations for the same person in the same instant; it is disclosed and on the watch list (SC2.5 audit). An existing lead is otherwise never enrolled by the card: the bridge attaches it without calling `createLead`.

### Valid values in this repo

| Column | Values | Evidence | Connect uses |
|---|---|---|---|
| `status` | `new`, `contacted`, `qualified`, `enrolled`, `lost` | `controllers/adminLeadController.ts:457`; default `'new'` `models/Lead.ts:258-262` | `new` (set by `createLead`, `:270`) |
| `pipeline_stage` | `new_lead`, `contacted`, `meeting_scheduled`, `proposal_sent`, `negotiation`, `enrolled`, `lost` | `controllers/adminLeadController.ts:319-321`; default `'new_lead'` `models/Lead.ts:275-279` | `new_lead` (column default) |
| `lead_source_type` | `warm`, `cold`, `inbound`, `alumni` in use | default `'warm'` `models/Lead.ts:290-294`; `cold` `services/apolloService.ts:337`; `inbound` `services/mayaToolsService.ts:136`; `alumni` `services/alumniCampaignService.ts:261` | `warm` (default; a person met in person). No new value |

### `recommended_offer` / `secondary_offers` today

Written by the offer router from `scoreLeadForOffers` (`services/offerRouterService.ts:25-33`) and used to pick a campaign type (`:7-19`, `:39`); read as "Router recommendation" in journey scoring (`services/growthJourney/scoring/scoreVector.ts:365-368`) and by `offerRoutingAgent` (`services/agents/offerRoutingAgent.ts:23`, `:57`). Decision: do not write them. The multiple-interest record stays on `connect_contacts` / `connect_sessions`; the lead carries the primary one in `interest_area`. `estimated_roi` is not written (C2: the figure lives on the card only).

## 3. Lead sources mapping

### How Admin leads filters today

| Control | Parameter | Filters | Evidence |
|---|---|---|---|
| "Form" dropdown | `source` | `leads.form_type` | `services/leadService.ts:400`; `frontend/src/pages/admin/AdminLeadsPage.tsx:54-65`, options `:87-96` |
| "Website" picker (grouped by kind) | `website` | `leads.source` through `LEAD_SOURCE_GROUPS` | `services/leadService.ts:407`; `services/leads/leadSourceGroups.ts:53`; `AdminLeadsPage.tsx:199`, `:476-500` |
| Row badge | | `form_type`, else `source` | `AdminLeadsPage.tsx:725` |
| Sort tier | | `source` to tier via `sourcePriorityPairs` | `services/leadService.ts:323-337`; `leadSourceGroups.ts:226-232`, `:246-250` |

`getLeadSourceGroups` (`services/leadService.ts:344-380`) counts by `leads.source` and returns every group plus `other`. Neither filter reads `source_id` or `entry_point_id`.

`LeadSource` requires `slug`, `name` and `domain` (`models/LeadSource.ts:47-58`) and carries API key and HMAC fields (`:28-30`); `EntryPoint` belongs to a source (`models/EntryPoint.ts:21`) with `slug`, `page`, `form_name`, `entry_type` (`:22-27`).

### Recommendation: `field_lead_sources` plus one registry row (kit option, decision 2)

- One registry `LeadSource` row, slug `synapse-connect`, name "Synapse Connect (Ali's card)", domain `enterprise.colaberry.ai`, no API key, `source_type: 'field'`. Five `EntryPoint` rows under it, one per arrival method (`card_exchange`, `card_blueprint`, `captured_card`, `captured_voice`, `card_handoff`). Seeded idempotently by `ensureSynapseConnectSchema`.
- Correction to the kit (SC1.1): `field_lead_sources` carries no `entry_point_id`. The kit's 03_ARCHITECTURE.md lists one, but the entry point is the arrival method, not the place: one event yields leads through all five methods, so the bridge stamps `entry_point_id` on each new lead (above) and the source keeps only `lead_source_id` and its own id.
- `field_lead_sources` holds events, walks, meetings and the standing card (kind, name, city, date, settings, short code, `is_active`, nullable `brand_event_id`). An event is not a website: forcing it into `LeadSource` would need a fake domain (N5) and would show signing fields that mean nothing.
- Leads link to the field source through `connect_contacts.lead_id` / `connect_sessions.lead_id`, plus `utm_campaign = <field source slug>` on the lead itself, so a field source is filterable without a new column on `leads`.

### Exact entries

`LEAD_SOURCE_GROUPS` (`services/leads/leadSourceGroups.ts:53`), placed after `monday_build` (`:122-127`):

```ts
{ key: 'synapse_connect', label: 'Synapse Connect', domain: "Ali's card and events", kind: 'event', audience: 'enterprise', sources: ['synapse_connect'] },
```

`kind: 'event'` gives tier 2 (`ORIGIN_PRIORITY`, `:226-232`), with Open House and Monday build. `audience: 'enterprise'` puts it in the sales default (`:195-211`); people Ali meets are business contacts. `sourcePriorityPairs` and `getLeadSourceGroups` pick it up with no other change.

`SOURCE_OPTIONS` (`AdminLeadsPage.tsx:87-96`) gains four form types: `card_exchange` "Card: exchange", `card_blueprint` "Card: blueprint", `captured_card` "Card: captured by Ali", `captured_voice` "Voice: captured by Ali". For the per-event filter (SC1.6), add an optional `field_source` query parameter to `buildLeadWhere` (`services/leadService.ts:390`) that maps to `utm_campaign = slug AND source = 'synapse_connect'`, shown as a dropdown only when the Synapse Connect group is selected.

## 4. Capabilities: as-is and missing

| Capability | Exists | Can do | Missing |
|---|---|---|---|
| Image reading | Vision part pattern `services/agents/tools/readAttachmentsTool.ts:128`; vision model switch precedent `services/curriculum/daraReplyService.ts:195` (`DARA_VISION_MODEL \|\| 'gpt-4o'`) | Send a data URL image through the instrumented client, which leaves array content intact (`services/openaiInstrumented.ts:41-48`) and records cost (`:69-87`) | A card-specific prompt, zod output with per-field confidence, EXIF strip, and an upload config (pattern: `config/enterpriseIntakeUpload.ts`) |
| Transcription | `transcribe` `services/hire/hireVideoTranscribe.ts:105`; wrapped at `services/brandContent/ideasInbox.ts:41` | ffmpeg extracts mono 16 kHz MP3 (`:80-81`, 60 s timeout `:25`), whisper-1 by default (`:83`), 120 s API timeout and 2 SDK retries (`:26`, `:91`), English only (`:97`). Input: any file ffmpeg reads; the voice router accepts webm, ogg, m4a, aac, mp3, wav, mp4 (`routes/brandContentIdeasRouter.ts:33-34`) up to 25 MB (`:31`). Errors are `TranscribeError` with `error_class` `MediaError`, `RateLimitError`, `AuthError`, `UpstreamUnavailable`, `ContractViolation`, `ConfigError` (`:32-35`, `:69`, `:89`, `:111`, `:118`) | (a) It writes `speech.mp3` next to the input (`:106`), so each capture needs its own directory. (b) It builds a raw `new OpenAI` (`:91`), so no `ai_events` cost row; `noteTranscriber` must emit one itself (section 8). (c) Its prompt is filler-preserving (`:30`); harmless for notes |
| Company research | `buildDossier` `services/enterpriseIntake/companyDossier.ts:197`; safe site reader `fetchCompanyPage` `services/enterpriseIntake/companySiteFetch.ts:187` | Dossier: one Responses API call with web search, up to 12 searches and 6000 output tokens (`companyDossier.ts:34-35`), model `ENTERPRISE_DOSSIER_MODEL \|\| WEEKLY_LIVE_SEARCH_MODEL \|\| 'gpt-6.2-sol'` (`:32`), about 0.10 to 0.40 dollars a call (`:18`), 20 a day (`:42-45`). Site reader: SSRF-safe (`:4-10`, `:25`, `:95`), 8 s per hop, 15 s total, 600 KB, 3 redirects (`:18-22`) | A narrow `contactResearch`: the contact's own site only (decision 9), homepage plus up to two same-host pages, no web search |

Reuse rule for `enterpriseIntake/`: importing pure, side-effect-free readers is allowed (`fetchCompanyPage`, `pageText` `companySiteFetch.ts:175`, `isCompanyDomain` / `siteFor` `services/enterpriseIntake/enterpriseIntakeResearch.ts:58`, `:64`, `searchedUrls` / `keepSourced` `companyDossier.ts:120`, `:136`, `statesRoiFigure` `services/enterpriseIntake/enterpriseIntakeRoi.ts:81`). Importing `buildDossier`, `researchIntake` or anything that writes `enterprise_intakes`, Basecamp or calendar is not. Do not call `buildDossier`: it is the wrong scope (web search across industry and competitors) and would spend the intake's 20-a-day budget (`companyDossierStore.ts:19-22` counts intake rows).

## 5. Existing ROI calculator and workforce designer

| Page | What it holds | Evidence | Align? |
|---|---|---|---|
| `frontend/src/pages/ExecutiveROICalculatorPage.tsx` | A sponsor seat-block versus bad-hire model: `seats * seatPrice` against `baseSalary * badHireMultiplier`, builders surfaced by rate | `:8-12`, `:51-73` | No. Different question (training sponsorship), different inputs, no hours or recovery share |
| `frontend/src/pages/AIWorkforceDesignerPage.tsx` | An agency-owner landing page; copy only, no model. Unsourced dollar claims ("$195K savings", "$1.2M annual savings"), the word "Free" in its description, emoji icons | `:51`, `:67`, `:113-115` | No. It breaks three copy rules (no "free", no emojis, every figure traceable) and is not approved copy |

Both are legacy routes (`frontend/src/routes/publicRoutes.tsx:53`, `:63`). Neither holds an approved return model, so the kit's model stands (`docs/06_EXPERIENCE_SPEC.md:89-98`): `hours_all = per_week x minutes_each / 60 x 52`, `current = hours_all x hourly_rate`, `recovered = current x recovery`, `hours = hours_all x recovery`, default rate 30, check case 60 a week, 45 minutes, 30 dollars, 60 percent gives 1,404 hours and 42,120 dollars. `returnModel` ships as one pure module with a shared case table run by backend and frontend tests (SC2.3).

## 6. Names and mounting

### Collisions

A grep of `backend/src`, `frontend/src` and `nginx/` for `field_lead_sources`, `connect_sessions`, `connect_contacts`, `connect_cards`, `api/ali`, `path="ali`, `path="/ali` and `/api/admin/connect` returns nothing. The only `connect`-like tables are `marketing_connector_credentials` (`db/ensureChannelAccountSchema.ts:74`) and `github_connections` (comment, `db/ensureSbpSchema.ts:291`). No collision. Lead source group key `synapse_connect` and section key `synapse_connect` are also unused.

### Where `/ali` mounts

`App.tsx` has three public trees: standalone top-level routes (`/open-house` `frontend/src/App.tsx:80`, `/monday-build` `:82`, `/open-house/lead` `:86`), the V2 marketing layout (`:105`, which holds `/demo-pilot` at `:166`), and the legacy `PublicLayout` wrapping `publicRoutes` (`:333-335`; the file itself is mostly redirects, `frontend/src/routes/publicRoutes.tsx:27-40`). `/ali`, `/ali/p/:token`, `/ali/b/:token` and `/ali/connect` mount as standalone routes in `App.tsx` beside `/open-house`, with no site chrome (the card is its own phone-first page and must not carry the marketing nav or the Maya chat). Lazy-loaded so the public bundle does not grow. With the flag off, each page renders the not-found view when its first API call answers 404.

### nginx

SPA routes fall through `location /` with `try_files $uri $uri/ /index.html` (`nginx/nginx.conf:1057-1061`), so `/ali` and `/ali/connect` need no change. Two changes are needed:

1. `location ^~ /ali/p/` and `^~ /ali/b/`: `X-Robots-Tag "noindex, nofollow"`, no-store, and `rewrite ^ /index.html break;`, copying the `/p/` block (`nginx/nginx.conf:1027-1053`), because a `try_files` fallback discards the header (`:1036-1047`). Plus `<meta name="robots" content="noindex">` in the page.
2. An exact `location = /api/admin/connect/captures` with `client_max_body_size 26m`, because `/api/` keeps the 1 MB default (`:378`); model it on the voice memo block (`:732-743`) and add it to the contract test named there (`:376-382`).

`Permissions-Policy` already allows `camera=(self), microphone=(self)` (`nginx/security-headers.conf:26`), which `/ali/connect` needs for recording.

## 7. Flag, section, log events

### Flag

`FLAGS` uses a camelCase key and an `ENABLE_*` variable compared to `'true'` (`config/featureFlags.ts:6-12`, every entry `:7-136`). Following that exactly, the kit's `SYNAPSE_CONNECT_ENABLED` becomes:

```ts
  // Synapse Connect (docs/synapse-connect). Ships DARK: with this off, /api/ali/* and
  // /api/admin/connect/* answer 404 and the /ali pages render not-found. On in production
  // from the Release 1 gate (Ali, C3, 2026-12-25).
  synapseConnect: process.env.ENABLE_SYNAPSE_CONNECT === 'true',
```

Schema runs at boot regardless of the flag, as with `lifecycleEnforcement` (`config/featureFlags.ts:17-19`).

### Section

Add `'synapse_connect'` to `SECTION_KEYS` (`services/access/mgmtRoles.ts:15`, after `'lead_queue'` at `:129`) and the row `['/api/admin/connect', 'synapse_connect']` to `middlewares/mgmtSectionPaths.ts` (pattern `:23`). `owner` gets it through `ALL_SECTIONS` (`mgmtRoles.ts:133`, `:155`). Exclude it from `admin` the way Inbox is excluded (`ADMIN_EXCEPT_INBOX`, `:152`). No scoped role gets it; later grants go through extra sections (C82, `middlewares/authMiddleware.ts:44-45`).

Because legacy `admin`/`super_admin` tokens get every section (N6, `authMiddleware.ts:46`), the admin router also checks identity: `requireAdmin`, `requireSection('synapse_connect')`, then an allowlist `SYNAPSE_CONNECT_OPERATORS` defaulting to `ali@colaberry.com`, the same shape as `isCoryAuthorizedIdentity` (`authMiddleware.ts:276-280`) but without the `super_admin` pass, since private notes live here (decision 3).

### Structured log events (`service: 'synapse-connect'`, root `CLAUDE.md` shape)

| Area | Events |
|---|---|
| Card | `synapse_connect_card_served`, `synapse_connect_session_started`, `synapse_connect_open_house_unavailable`, `synapse_connect_stories_failed` |
| Analyzer | `synapse_connect_answer_analyzed` (context `analyzer: model\|matcher`), `synapse_connect_analyzer_fallback` (`error_class`), `synapse_connect_daily_cap_reached` |
| Lead | `synapse_connect_lead_bridged` (`is_duplicate`, `existing_lead`), `synapse_connect_lead_refused` (validation reason) |
| Sources | `synapse_connect_source_created`, `synapse_connect_source_activated` |
| Capture | `synapse_connect_capture_received`, `synapse_connect_card_extracted`, `synapse_connect_note_transcribed`, `synapse_connect_contact_confirmed` |
| Prepare and send | `synapse_connect_research_done`, `synapse_connect_draft_ready`, `synapse_connect_send_claimed`, `synapse_connect_send_sent`, `synapse_connect_send_skipped`, `synapse_connect_send_failed` |
| After | `synapse_connect_personal_card_opened`, `synapse_connect_engagement_recorded`, `synapse_connect_handoff_issued` |

## 8. Model class and cost

### Default model

There is no default inside the instrumented client; the caller passes `model` (`services/openaiInstrumented.ts:50`). The repo default for text is `process.env.AI_MODEL || 'gpt-4o-mini'`, used in 25 places (for example `services/agentManagerConversationService.ts:63`, `services/agents/email/agentReplyDraftService.ts:211`); `backend/.env.example:39` sets `AI_MODEL=gpt-4o`. The production value lives in the prod container env and was not read (no production access in R0). Vision callers switch to `gpt-4o` when an image is attached (`services/curriculum/daraReplyService.ts:195`, `services/reese/reeseReplyService.ts:238`).

Per C6: visitor answers, research and drafts use `AI_MODEL`; card photos use a `SYNAPSE_CONNECT_VISION_MODEL || 'gpt-4o'`, the existing vision precedent. No new model class.

### Prices recorded in the repo

`utils/aiCost.ts:17-22`: `gpt-4o` 2.50 / 10.00 dollars per million input / output tokens, `gpt-4o-mini` 0.15 / 0.60. `services/weeklyLive/modelPrices.ts:5-7` adds `gpt-6.2-sol` 2 / 10 (not used here). whisper-1 is in neither table.

### Estimates per call

| Call | Input tokens | Output tokens | gpt-4o | gpt-4o-mini |
|---|---|---|---|---|
| (a) One visitor answer: instructions about 600, compact library index about 1,200 (30 opportunities, ids and keywords only), fenced answer about 200 | about 2,000 | about 250 | 0.0075 | 0.0005 |
| (b) One card photo (resized to 1024 px on the long side, about 765 image tokens, plus about 500 of prompt) | about 1,300 | about 200 | 0.0053 | use gpt-4o |
| (c) One research and draft pass: up to 3 site pages capped at 1,500 tokens each, contact, confirmed note, offerings | about 5,500 | about 1,200 | 0.026 | 0.0015 |
| Voice note, 30 s, whisper-1 | | | about 0.003 at OpenAI's published 0.006 per minute (not recorded in the repo; verify) | |

Per visitor: one call per answer, at most 3 per session (NF-3): about 0.0075 dollars typical and 0.023 worst case at `gpt-4o`; about 0.0005 at `gpt-4o-mini`. Per captured contact (photo, voice note, research and draft): about 0.035 dollars at `gpt-4o`, about 0.010 with `gpt-4o-mini` text. At `gpt-4o` the 10 dollar cap covers about 1,300 visitor answers a day.

### How the 10 dollar cap is counted

Every Connect call runs through `getInstrumentedOpenAI` with `workflow_id` `synapse_connect_answer`, `synapse_connect_card`, `synapse_connect_research` or `synapse_connect_draft`, so each writes an `ai_events` row with `cost_usd` (`services/openaiInstrumented.ts:72-87`; columns `models/AiEvent.ts:63`, `:72`, `:78`). Before each call: `SUM(cost_usd) FROM ai_events WHERE workflow_id LIKE 'synapse_connect%' AND created_at >= start of today in Central`. A row with null cost (unpriced model, `utils/aiCost.ts:42-48`) counts at `reserveFor(model, maxIn, maxOut)` (`services/weeklyLive/modelPrices.ts:18`). `noteTranscriber` emits its own `ai_event` (`workflow_id: synapse_connect_voice`) with cost from duration, since the transcriber bypasses the instrumented client (section 4). Cap from `SYNAPSE_CONNECT_DAILY_USD`, default 10. At the cap: the visitor path uses the keyword matcher (C6); Ali's capture falls back to the manual entry form and drafting waits, with the reason shown.

## 9. The approved-email-as-Ali send path

Use `sendFirstContactAsAli` (`services/email/sendReplyAsAli.ts:130`). It is the path the Enterprise intake uses for emails Ali approves (`services/enterpriseIntake/enterpriseIntakeActions.ts:11`, `:102-108`). What it guarantees (`sendReplyAsAli.ts:134-200`):

- kill switch `readAutomatedSendStop('reply_as_ali')` before the claim (`:139`); refuses in dev (`:146`);
- plain-text body normalized with the signature appended (`normalizeAliEmailText`), the HTML part a mechanical render of that text (`:155-157`, `textToHtml` `:101`);
- style lint, hard fails throw `StyleViolationError` (`:165-168`);
- From and BCC Ali through the campaign transport (`services/email/campaignTransport.ts:42`, `:44`), which fails the send if the BCC is not accepted (`sendReplyAsAli.ts:197-199`).

Idempotency: `computeIdempotencyKey(recipient, subject, businessEventId)` = sha256 of the trimmed, lowercased recipient, the subject as-is and the event id (`services/email/idempotencyKey.ts:24-30`), claimed in `email_send_ledger` with `INSERT ... ON CONFLICT (idempotency_key)` (`services/email/idempotentSend.ts:54`, `:113-127`) through `sendOnce` (`:254`). Connect passes `businessEventId = synapse-connect-followup-<contact_id>-r<approved_revision>` and keeps its own atomic claim column on `connect_cards` (kit ground rule 12), so a double tap sends once and an edit (new revision) needs a new approval.

`sendPreRenderedEmail` (`services/emailService.ts:395`) is not the path: it sends from `env.emailFrom` with Maya's name as default (`:406-409`) and no BCC. Before send, also run `statesRoiFigure` (`services/enterpriseIntake/enterpriseIntakeRoi.ts:81`) on subject and body and refuse a match, as the intake does (`enterpriseIntakeActions.ts:97-98`); this enforces C2 (no return figure in any email).

## 10. Open House date and Stories

### Next Open House

`getCurrentOpenHouseEvent()` (`services/openHouseEventService.ts:134`) reads CCPP `vw_EventBrite_Events_w_Cnt` for the next live Open House (`:140-148`) with a 5 minute cache (`:24-25`), returning `OpenHouseEventInfo` (`:5-22`). It is public today as `GET /api/v1/open-house/event` (`routes/v1Routes.ts:52`, handler `controllers/openHouseController.ts:134-145`, which answers `{ announced: false }` on failure). `GET /api/ali/card` calls the service and passes `date_label`, `time_label`, `timezone` and `rsvp_url` only. It drops `is_free` and `price_label` (`:15`, `:17`) so the word "free" cannot reach the card (decision 16). When `announced` is false the panel shows "Next date coming soon".

### Stories

The public pages call `GET /api/public/case-studies` (`frontend/src/services/caseStudyApi.ts:43-44`, `:364-373`; route `routes/publicCaseStudyRoutes.ts:368`). That route loads publications for a surface (`:285`, `services/caseStudy/caseStudyPublicStore.ts:202`) and keeps only those passing `isCandidatePubliclyVisible`: right surface, publication `published`, an approved snapshot, not archived, case study `approved` or `published` (`services/caseStudy/caseStudyFilterService.ts:202-211`), then projects through an allow-list (`routes/publicCaseStudyRoutes.ts:15-17`). Outside documents are a separate table (`models/CaseStudyExternalImport.ts`) and never enter publications.

`/api/ali/stories?industry=` reuses exactly that: surface `enterprise` (the route default, `:142-145`), the `industry` facet (`frontend/src/services/caseStudyApi.ts:127`, `:167`), newest first, at most 3, returning the public summary shape. Assumption logged: "public" means what the public Proof page already shows, which includes consent-resolved anonymized records; `CaseStudy.visibility` (`models/CaseStudy.ts:44`) is not queried directly. Empty result hides the list (decision 15).

## 11. Join with the Brand Events Machine

- `field_lead_sources.brand_event_id UUID NULL`, no foreign key until `brand_events` exists. `brand_events` is not on main (`repo-facts.md:16`); its planned shape is `brand_id, name, starts_on, ends_on, city, role` (`docs/brand-content-engine/docs/03_ARCHITECTURE.md:62`), arriving with EM1.1.
- C1: when Ali says "go" on an event in the Events Machine, that build calls `leadSourceService.ensureForBrandEvent(brandEvent)`, which creates (or returns) one `field_lead_sources` row of kind `event` keyed on `brand_event_id` (unique where not null), copying name, city and date. Idempotent: a second "go" returns the same row. No second events table.
- C5: each event card on the SYNAPSE Brand tab shows that source's Connect counts through a board route beside the brand engine's (`/api/board/brand-engine/...`, `requireBoard` `routes/boardRoutes.ts:92`), read-only, built after EM1.1 (SC7.5 in the kit numbering).
- Until then, sources are created by hand at `/ali/connect` with `brand_event_id` null, and the add-FK migration runs once `brand_events` exists.

## 12. Rate limiting for public `/api/ali` routes

The lead limiters are module-local in `routes/leadRoutes.ts`: `leadRateLimiter` 5 per 15 minutes per IP (`:29-35`, on `POST /api/leads` `:107`), `ingestRateLimiter` 60 per minute (`:40-46`, on ingest `:113`), `previewRateLimiter` 120 per minute for polling (`:54-60`). The app trusts one proxy hop (`server.ts:279`), so `req.ip` is the client.

Recommendation, in a new `routes/aliPublicRoutes.ts` mounted with the public block before `adminRoutes` (`server.ts:320` versus `:439`), each limiter path-scoped, never a bare `router.use` (warning at `routes/publicCaseStudyRoutes.ts:108-111`):

| Routes | Limiter | Why |
|---|---|---|
| `GET /api/ali/card`, `/stories`, `/p/:token`, `POST /p/:token/event` | 120 per minute per IP (the `previewRateLimiter` shape) | Reads; a hall of phones on one IP |
| `POST /session/:id/answer`, `/select`, `/handoff` | 60 per minute per IP (the `ingestRateLimiter` shape) plus at most 3 model calls per session | Bounds cost; the daily cap bounds the rest |
| `POST /session/:id/exchange`, `/blueprint` | 5 per 15 minutes keyed on IP plus session id (the `leadRateLimiter` shape) | Same strictness as `/api/leads` per person without blocking a whole conference network (N9) |

## 13. Answers still needed

None. C1 to C7 are answered and every other open decision takes the kit default. Assumptions made in this note, each reversible and listed for Ali's review at the R0 gate:

1. Flag variable `ENABLE_SYNAPSE_CONNECT` (repo pattern) rather than the kit's `SYNAPSE_CONNECT_ENABLED` (section 7).
2. `/ali/connect` limited to an allowlist defaulting to `ali@colaberry.com`, on top of the section key (section 7).
3. Card interests are not written to `recommended_offer` / `secondary_offers` (section 2).
4. `findLeadByNormalizedPhone` is exported so the bridge can avoid enrolling an existing lead (section 2).
5. Stories follow the existing public Proof surface, anonymized records included (section 10).

Items for Ali before the R2 gate, unchanged from the kit: review of the thirty library defaults (decision 12), portrait (13), LinkedIn URL and vCard details (14).
