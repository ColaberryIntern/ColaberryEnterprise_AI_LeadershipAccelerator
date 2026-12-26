# 03. Architecture: reuse first, then the thin new layer

Written from a quick read of the repo at commit `367ca7a7` (2026-12-24). **Verify every path below in R0.** Where the repo differs, the repo wins.

## Stack reminders

- Backend: Node 20, Express, TypeScript, Sequelize over Postgres. Routes in `backend/src/routes/`, services in `backend/src/services/`, models in `backend/src/models/`, boot-time schema in `backend/src/db/ensure*Schema.ts`.
- Frontend: React 18, CRA, TypeScript, Bootstrap 5, react-router v6, RemixIcon. Public routes in `frontend/src/routes/publicRoutes.tsx`, admin routes in `frontend/src/routes/adminRoutes.tsx`. Brand tokens in `frontend/src/colaberry/tokens/` (Cherry Red `#FB2832`, Leaf Green `#77BB4A`, Berry Blue `#367895`, Roboto, Roboto Mono, Quicksand for the logotype only).
- The frontend build is baked into the nginx image. A frontend change means rebuilding nginx.

## What already exists (reuse)

| Need | Existing piece | Where (verify) |
|---|---|---|
| Lead record | `Lead` model, `createLead`, `leadSchema`, lead scoring | `backend/src/models/Lead.ts`, `backend/src/services/leadService.ts` |
| Source and entry registry | `LeadSource`, `EntryPoint`, `FormDefinition`, `RoutingRule`, `RawLeadPayload`; leads carry `source_id` and `entry_point_id` | `backend/src/models/`, `directives/lead-ingestion.md` |
| Source grouping in Admin leads | lead source groups and priority tiers | referenced from `leadService.ts` (`sourcePriorityPairs`, `getLeadSourceGroups`) |
| Public lead endpoints and limiters | `POST /api/leads`, `POST /api/leads/ingest`, `leadRateLimiter` | `backend/src/routes/leadRoutes.ts` |
| Anonymous visitor identity | `Visitor`, `VisitorSession`, the tracking SDK | `backend/src/models/`, `packages/tracking-sdk`, `frontend/src/utils/tracker` |
| Per-lead history | `Activity` with `metadata.subtype`, `EventLedger` | `backend/src/models/` |
| Tracked links | `TrackedLink` | `backend/src/models/TrackedLink.ts` |
| Offerings Ali can deliver | `ServiceOffering`, the evidence catalog | `directives/our-services-evidence-catalog.md` |
| Proof | `CaseStudy` models, public Stories pages | `frontend/src/pages/publicV2/Stories*.tsx` |
| Intake (do not modify behavior) | enterprise intake services, `EnterpriseIntake` with `lead_id` | `backend/src/services/enterpriseIntake/`, `frontend/src/pages/publicV2/DemoPilotIntake.tsx` |
| Company research | company dossier used by intake | `backend/src/services/enterpriseIntake/companyDossier.ts` |
| Model calls | instrumented OpenAI client, untrusted-text fence | `backend/src/services/openaiInstrumented.ts` |
| Reading an image | visual scan service | `backend/src/services/visualScanService.ts` |
| Speech to text | transcription used by the brand content engine | `backend/src/services/brandContent/` |
| File uploads | per-feature upload configs, content checks | `backend/src/config/*Upload.ts`, `backend/src/config/upload.ts` |
| QR codes | `qrcode` dependency | `backend/package.json` |
| Feature flags | `FLAGS` | `backend/src/config/featureFlags.ts` |
| Admin auth | `requireAdmin`, `requireSection` | `backend/src/middlewares/authMiddleware.ts` |
| Admin lead screens | leads list, lead detail, pipeline | `frontend/src/pages/admin/AdminLeadsPage.tsx`, `AdminLeadDetailPage.tsx`, `AdminPipelinePage.tsx` |
| Email as Ali | Ali's signature config and the runtime email service | `backend/src/config/aliSignature.ts`, `backend/src/services/emailService.ts` |
| Open House, Monday build | sign-up pages and services | `frontend/src/pages/OpenHouseSignupPage.tsx`, `MondayBuildPage.tsx` |
| Prioritization voice | Cory services and persona | `backend/src/services/cory/`, `docs/CORY_PERSONA_SPEC.md` |
| Personal brand | the Split the Work brand | `docs/brand-content-engine/` |
| Earlier public tools | ROI calculator and workforce designer pages | `frontend/src/pages/ExecutiveROICalculatorPage.tsx`, `AIWorkforceDesignerPage.tsx` |

Read the last row before writing the blueprint screen. If those pages already hold a return model or workforce copy that Ali approved, align with it or say why not in the R0 note.

## What is new

### Services (`backend/src/services/synapseConnect/`, one module per step)

| Module | Responsibility |
|---|---|
| `leadSourceService` | Create, list, activate lead sources. Short codes. QR generation. |
| `expressLibrary` | Loads the industry library. Pure lookups. |
| `expressMatcher` | The deterministic matcher: industry by keywords, problems by keywords, ranking. No model. Always available. |
| `expressAnalyzer` | One model call that returns structured choices validated by zod. Races the matcher against a time budget. |
| `returnModel` | Pure functions for the return figures. The frontend uses the same formulas. Shared tests pin both. |
| `connectSessionService` | The anonymous visitor's session: answer, profile, opportunities, selection, inputs. |
| `cardExtractor` | Card photo to structured contact with per-field confidence. |
| `noteTranscriber` | Audio to text through the existing transcription path. |
| `contactService` | Confirm, edit, duplicate check, attach to lead. |
| `contactResearch` | Light research with provenance. Reuses the dossier approach at a much smaller scope. |
| `offeringFit` | Rules that rate each offering for a contact. |
| `personalizedCardService` | Builds, tokens, expiry, preview. |
| `followUpDrafter` | Subject and body in Ali's voice. |
| `followUpSender` | Approval check, atomic claim, send. |
| `connectLeadBridge` | The only caller of `createLead` in this feature. Sets every source field. |
| `sourceResults` | Counts and the ranked follow-up list. |
| `intakeHandoff` | Issues and resolves the reference used by "Build this with Ali". |

Keep modules within the size targets in root `CLAUDE.md`.

### Tables (additive, via `ensureSynapseConnectSchema.ts`, with a matching migration under `backend/src/seeds/migrations/`)

Names are proposals. Check for collisions in R0.

**`field_lead_sources`**

| Column | Notes |
|---|---|
| `id` UUID | |
| `slug` unique, `code` unique short code | `code` goes in the QR |
| `name`, `kind` | `event`, `walk`, `meeting`, `standing` |
| `city`, `area`, `starts_on`, `ends_on` | optional |
| `audience`, `primary_objective`, `secondary_objective`, `follow_up_preference` | optional |
| `lead_source_id`, `entry_point_id` | registry rows this source reports under |
| `is_default`, `is_active`, `created_by` | one default |

**`connect_sessions`** (a visitor on the public card)

| Column | Notes |
|---|---|
| `id` UUID, `field_lead_source_id`, `visitor_id` | |
| `answer_text` | the visitor's own words |
| `profile` JSON | industry id, size, place, problems raised |
| `opportunities` JSON | ranked keys with provenance |
| `selected_key`, `inputs` JSON | the four calculator inputs |
| `analyzer` | `model` or `matcher` |
| `lead_id` nullable | set when they become a lead |
| `blueprint_token` nullable unique | for the saved blueprint link |

**`connect_contacts`** (a person Ali captured)

| Column | Notes |
|---|---|
| `id` UUID, `capture_id` unique | client-generated, makes capture idempotent |
| `field_lead_source_id`, `capture_method` | `card_photo`, `voice`, `manual`, `exchange`, later methods |
| `name`, `title`, `company`, `email`, `phone`, `website`, `linkedin_url`, `industry_id`, `city` | |
| `extraction` JSON | raw fields with confidence |
| `private_note` | Ali's note. Never leaves admin routes. |
| `status` | `captured`, `confirmed`, `preparing`, `ready`, `sent`, `opened` |
| `lead_id` nullable, `duplicate_of` nullable | |
| `interests` JSON, `fit` JSON, `priority_score`, `priority_reasons` JSON | |
| `photo_path` | uploads volume |

**`connect_cards`** (a personalized card)

| Column | Notes |
|---|---|
| `id` UUID, `contact_id`, `token` unique | token is at least 128 bits of randomness |
| `greeting`, `met_at`, `opportunities` JSON, `more_ways` JSON | only recipient-safe content |
| `research` JSON | provenance-tagged statements, admin only |
| `followup_subject`, `followup_body`, `revision` | |
| `approved_revision`, `approved_at`, `sent_at`, `send_claim` | send only when `approved_revision = revision` |
| `expires_at`, `share_engagement` boolean | |
| `first_opened_at`, `last_opened_at` | |

No new events table. Engagement goes to `Activity` and `EventLedger` as `directives/lead-ingestion.md` requires.

### Routes

Public, added beside the existing lead routes with the existing limiters:

| Method and path | Purpose |
|---|---|
| `GET /api/ali/card?s={code}` | Card content: offerings, next Open House, source name. Starts a session. |
| `POST /api/ali/session/{id}/answer` | Answer in, profile and three opportunities out. |
| `POST /api/ali/session/{id}/select` | Record selection and inputs. |
| `POST /api/ali/session/{id}/exchange` | Details and interests in. Creates the lead. |
| `POST /api/ali/session/{id}/blueprint` | Save, optional email. Creates the lead when an email is given. |
| `POST /api/ali/session/{id}/handoff` | Returns the demo pilot URL with a reference. |
| `GET /api/ali/p/{token}` | Recipient-safe personalized card. |
| `POST /api/ali/p/{token}/event` | Engagement, only when sharing is on. |
| `GET /api/ali/stories?industry=` | Published public stories only. |

Admin, in their own route file so the per-file route-auth lint passes, all behind `requireAdmin` and a `requireSection`:

| Method and path | Purpose |
|---|---|
| `GET/POST /api/admin/connect/sources`, `POST .../sources/{id}/activate`, `GET .../sources/{id}/qr` | Lead sources |
| `POST /api/admin/connect/captures` (multipart) | Card photo or audio in, extracted contact out |
| `POST /api/admin/connect/contacts`, `PATCH .../contacts/{id}`, `POST .../contacts/{id}/confirm` | Review and confirm |
| `POST /api/admin/connect/contacts/{id}/prepare` | Start research and drafting |
| `GET /api/admin/connect/contacts/{id}/card`, `PATCH .../card` | Review, edit |
| `POST /api/admin/connect/contacts/{id}/approve-send` | Approve the current revision and send |
| `GET /api/admin/connect/sources/{id}/results` | Counts and ranked list |

### Frontend

| Route | Component (proposed) | Audience |
|---|---|---|
| `/ali` | `pages/ali/AliCardPage.tsx` | Everyone |
| `/ali/p/:token` | `pages/ali/AliPersonalCardPage.tsx` | One recipient |
| `/ali/b/:token` | `pages/ali/AliBlueprintPage.tsx` | A visitor's saved blueprint |
| `/ali/connect` | `pages/admin/connect/ConnectCapturePage.tsx` | Ali |
| `/ali/connect/source/:id` | `pages/admin/connect/ConnectResultsPage.tsx` | Ali |
| Admin leads | filter and badge for lead source | Staff |

Shared pieces under `frontend/src/components/ali/`: `OfferingTiles`, `OfferingSheet`, `BusinessQuestion`, `OpportunityList`, `BlueprintHero`, `WorkforceRun`, `SplitTheWork`, `ReturnCalculator`, `ExchangeSheet`. The public card and the personalized card share the blueprint components.

The card pages use their own dark theme scoped to a root class so nothing leaks into the rest of the public site. Build the theme from the Colaberry tokens. The reference page's `:root` block shows the derived colors.

### Phone capabilities on the real site

| Need | Approach |
|---|---|
| Take a card photo | `<input type="file" accept="image/*" capture="environment">` |
| Record a voice note | `MediaRecorder` where available, with typed entry always offered |
| Save contact | a vCard download served by the backend |
| Add to home screen | a web app manifest scoped to `/ali/connect` |
| QR on Ali's phone | SVG from the backend `qrcode` package |

The reference page fakes all five because it runs in a sandbox.

## The Synapse Express contract

Input: the visitor's answer (or, for a captured contact, the card fields, the note and the research). Output, validated by zod:

```
{
  industry_id: one of the library ids, or "general",
  size: string | null,            // as the person said it
  place: string | null,
  problems: [                     // only what the person actually raised
    { opportunity_key: library key | null, quote: string }
  ],
  custom_problem: string | null   // when they raised something outside the library
}
```

Then code, not the model: picks three opportunities (raised ones first in the order raised, then library defaults by default return), attaches roles, approval points and starting inputs from the library, and computes figures with `returnModel`.

The matcher produces the same shape from keywords alone. Both paths go through the same code afterward, so the visitor's screen is identical whichever answered.

## Failure and safety at each boundary

| Boundary | Failure | Behavior |
|---|---|---|
| Model call for the answer | slow, error, invalid JSON | matcher result, logged as `analyzer: matcher` |
| Card photo read | unreadable | show the photo with empty fields for Ali to type |
| Transcription | fails | keep the audio, show a text box |
| Website read | blocked or empty | proceed without it and say "nothing read from the website" |
| Email send | fails | card stays `ready`, error shown, safe retry |
| `createLead` | validation fails (for example no phone where required) | contact kept, flagged "cannot be a lead yet" with the reason |
| Demo pilot reference | unknown or expired | demo pilot opens as it does today |

Every external call has a timeout, a bounded retry and a structured log line, as root `CLAUDE.md` requires.
