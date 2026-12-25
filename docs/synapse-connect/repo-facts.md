# Synapse Connect: repo facts (SC0.1)

Checked 2026-12-25 against `origin/main` at `ddb954ab4`. The kit was written from a quick read at `367ca7a7`; where they differ, the repo wins (kit ground rule 2). Status: **OK** (as the kit says), **MOVED** (exists, different place or name), **WRONG** (the kit's claim does not hold; see the consequence).

## Corrections that change the build

| # | Kit claim | Status | Repo fact | Consequence |
|---|---|---|---|---|
| 1 | Card photos are read by `visualScanService.ts` | WRONG | `backend/src/services/visualScanService.ts:27` takes `screenshot_data_url` + `page_route` and critiques portal pages for UI suggestions. It does not extract text from a photo. | `cardExtractor` (SC5.2) makes its own vision call through `getInstrumentedOpenAI` (`openaiInstrumented.ts:30`) with an `image_url` part, following `services/agents/tools/readAttachmentsTool.ts:128`. |
| 2 | The untrusted-text fence lives in `openaiInstrumented.ts` | WRONG | `openaiInstrumented.ts` has no fence. Fences exist in `services/factory/govUntrustedText.ts:8` `untrustedBlock(body, nonce)` and `services/inboxCase/promptSafety.ts:102` `wrapAsUntrustedEvidence(label, text)`. | SC0.2 picks one (recommend `untrustedBlock`: nonce-delimited, returns the rule and the block) and SC3.4, SC5.2, SC5.3, SC6.1 use it. |
| 3 | Speech to text is "the transcription used by the brand content engine" (`mediaTranscripts.ts`) | MOVED | `mediaTranscripts.ts` is the video-recording job. Short voice notes go through `services/brandContent/ideasInbox.ts:41`, which calls `transcribe` from `services/hire/hireVideoTranscribe.ts` (whisper-1, 25 MB cap, `brandContentIdeasRouter.ts:30`). | `noteTranscriber` (SC5.3) wraps `hireVideoTranscribe.transcribe` the same way `ideasInbox` does. |
| 4 | Public routes in `frontend/src/routes/publicRoutes.tsx` | MOVED | `/demo-pilot` is declared in `frontend/src/App.tsx:166` (`<Route path="demo-pilot" element={<DemoPilotV2 />} />`); `publicRoutes.tsx` exists but does not hold it. | SC0.2 decides where `/ali` routes mount after reading both files; SC2.1 follows. |
| 5 | Auto-enroll skip "by source" | OK, with detail | `leadService.ts:58` `EXTERNAL_SOURCES = ['colaberry', 'trustbeforeintelligence']`, matched by substring (`leadSource.includes(s)`, line 65); `tryEnrollInWarmCampaign` (line 60) also returns early when the lead has no phone (line 61). | SC2.2 adds `'synapse_connect'`. Note the substring rule: the value must not be a substring of other sources' names. |
| 6 | `submitLead` in the lead service | MOVED | `backend/src/controllers/leadController.ts:7`. | Not to be changed (ground rule 3); location noted. |
| 7 | `frontend/src/utils/tracker` | MOVED | `frontend/src/utils/tracker.ts` (`trackEvent` line 342, `getVisitorFingerprint` 337). | Use the file. |
| 8 | `brand_events` (the join, SC7.5) | not on main | No `brand_events` / `BRAND_EVENTS` anywhere in `backend/src`. | Arrives with Brand Events Machine Release 1 (EM1.1). SC7.5 stays after it. |

## Confirmed as the kit says

| Item | Where |
|---|---|
| `createLead(data: LeadInput)` | `backend/src/services/leadService.ts:193` (also `createLeadAdmin` at 652) |
| `leadSchema` (phone optional, `z.string().max(50).optional().default('')`) | `leadService.ts:93`, phone at 98 |
| `publicLeadSchema = leadSchema.extend({ phone: requiredPhone })` | `leadService.ts:149` |
| `getLeadSourceGroups` | `leadService.ts:344` |
| `sourcePriorityPairs` | `backend/src/services/leads/leadSourceGroups.ts:246` (imported by leadService line 13) |
| Lead fields the bridge sets: `interest_area`, `form_type`, `consent_contact`, `lead_source_type`, `visitor_id`, `recommended_offer`, `secondary_offers`, `estimated_roi`, `source_id`, `entry_point_id` | `backend/src/models/Lead.ts:30-81` |
| `requireAdmin` | `backend/src/middlewares/authMiddleware.ts:75` |
| `requireSection(section: SectionKey)` | `authMiddleware.ts:174`; `SectionKey` at `services/access/mgmtRoles.ts:131` (`SECTION_KEYS`) |
| `FLAGS` | `backend/src/config/featureFlags.ts:6` |
| `getInstrumentedOpenAI` | `backend/src/services/openaiInstrumented.ts:30` |
| Company dossier (`DOSSIER_MODEL`, `dossierEnabled`, `dossierDailyMax`) | `services/enterpriseIntake/companyDossier.ts:32-42` (read the approach; never import to create) |
| `mintTrackedLink(input, store)` | `services/brandContent/trackedLinks.ts:80` |
| `ALI_IDENTITY`, `ALI_TAGLINE_LINES` | `backend/src/config/aliSignature.ts:40, 54` |
| Email senders (`sendPreRenderedEmail` and others) | `backend/src/services/emailService.ts:395`; the exact approved-as-Ali path is chosen in SC0.2 |
| `leadRateLimiter` on `POST /api/leads` | `backend/src/routes/leadRoutes.ts:29`, route at 107 |
| `POST /api/leads/ingest` | OK, with detail: uses `ingestRateLimiter` (`leadRoutes.ts:40`), not `leadRateLimiter`; route at 113. The public `/api/ali/*` routes pick the limiter that fits in SC0.2 |
| Lead scoring | `calculateLeadScore(lead: LeadInput)` at `leadService.ts:154`; also `services/leadScoringEngine.ts` |
| Upload configs | `backend/src/config/upload.ts` plus `caseStudyExternalUpload.ts`, `clientPortalUpload.ts`, `enterpriseIntakeUpload.ts`, `hireVideoUpload.ts`, `prepAttemptUpload.ts` (the pattern for `connectUpload.ts`, SC5.1) |
| Public Stories pages | `frontend/src/pages/publicV2/StoriesV2.tsx` with `storiesV2Model.ts`, `storiesFilterModel.ts` and the `Stories*` parts |
| Tracking SDK | `packages/tracking-sdk` (present) |
| Cory | `backend/src/services/cory/` and `docs/CORY_PERSONA_SPEC.md` (present) |
| Split the Work brand | `docs/brand-content-engine/` (present) |
| Admin routes, brand tokens | `frontend/src/routes/adminRoutes.tsx`, `frontend/src/colaberry/tokens/` (present) |
| Stack | react ^18.3.1, react-router-dom ^6.28.1, bootstrap ^5.3.3 (`frontend/package.json`) |
| `EnterpriseIntake.lead_id` | `backend/src/models/EnterpriseIntake.ts:29` |
| `Activity.metadata` | `backend/src/models/Activity.ts:11` |
| `CaseStudy.visibility` (`public` / `anonymized` / `private`, default `private`) and `status` | `backend/src/models/CaseStudy.ts:44, 101`; outside documents are `CaseStudyExternalImport` (`models/CaseStudyExternalImport.ts`), a separate table |
| `LeadSource` columns: slug, name, domain, api_key_hash, hmac_secret(_prev), rate_limit, tenant_id, brand_id, source_type, is_active | `backend/src/models/LeadSource.ts:24-37` (domain and signing fields: supports the kit's proposal of a separate `field_lead_sources`) |
| Admin leads source filter reads `form_type` | `frontend/src/pages/admin/AdminLeadsPage.tsx:57` comment |
| `qrcode ^1.5.4` | `backend/package.json:71` |
| Boot-time schema pattern | `backend/src/db/ensure*Schema.ts` (e.g. `ensureBrandContentSchema.ts`) with tests in `db/__tests__/` |
| Models present: `Visitor`, `VisitorSession`, `ServiceOffering`, `EntryPoint`, `FormDefinition`, `RoutingRule`, `RawLeadPayload`, `EventLedger`, `TrackedLink` | `backend/src/models/` |
| Pages present: `AdminLeadsPage`, `AdminLeadDetailPage`, `AdminPipelinePage`, `publicV2/DemoPilotIntake`, `OpenHouseSignupPage`, `MondayBuildPage`, `ExecutiveROICalculatorPage`, `AIWorkforceDesignerPage` | `frontend/src/pages/` |
| Directives present: `lead-ingestion.md`, `run-enterprise-intake.md` (line 42: "ROI estimates are internal: never in client copy"), `our-services-evidence-catalog.md` | `directives/` |
| No collisions: `field_lead_sources`, `connect_sessions`, `connect_contacts`, `connect_cards`, `/ali`, `/api/ali` | none on main |

## Left for SC0.2 (design, not facts)

The exact approved-email-as-Ali send path; where the Open House date comes from; which fence; where `/ali` mounts; the model class and cost per visitor.

## Ali's M0 answers (2026-12-25)

"Use all the defaults": C1 A (an event Ali says go to gets its own Connect lead source), C2 A (return figure on the card only, as staff time recovered, never in email, written as an exception), C3 A (flag on in production from the Release 1 gate), C4 A (alternate with the Events Machine), C5 A (phone capture plus the SYNAPSE Brand tab event card), C6 A (repo default model, 10 dollar daily cap, then the matcher), C7 A (recipient engagement recorded with disclosure and a switch).
