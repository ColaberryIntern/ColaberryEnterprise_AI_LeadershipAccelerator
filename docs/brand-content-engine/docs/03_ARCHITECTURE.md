# 03. Architecture: what exists, what is new

**Read this as a map to verify, not as fact.** It comes from a quick read of the repo at commit `fad55294` on 2026-12-10. Confirm each path and behavior in R0. Where the repo differs, the repo wins.

## Stack (from `backend/CLAUDE.md` and the tree)

Node 20, TypeScript strict, Express, Sequelize on Postgres, Zod, Jest. Frontend is CRA, TypeScript, Bootstrap 5. Schema changes are applied through `backend/src/db/ensure*Schema.ts` files. Scheduled work is registered with `cron.schedule` in `backend/src/services/schedulerService.ts` and `aiOpsScheduler.ts`. AI calls go through `getInstrumentedOpenAI`.

## What already exists and must be reused

| Need | Existing piece | Path seen |
|---|---|---|
| Brand record | `Brand` (slug, name, timezone, metadata), plus `BrandGovernanceRule`, `BrandDomain`, `BrandOfferPolicy` | `backend/src/models/Brand.ts` |
| Brand admin | Brands page, setup tabs, readiness panel | `frontend/src/pages/admin/marketing/AdminBrandsPage.tsx`, `BrandSetupTabs.tsx` |
| Brand rules and banned copy | Governance service, banned-copy scanner and rules | `backend/src/services/content/brandGovernance*.ts`, `bannedCopy*.ts` |
| Connected social account | `ChannelAccount` (provider, scopes, status, health, `owner_member_id`) | `backend/src/models/ChannelAccount.ts`, `services/marketing/channelAccountService.ts` |
| LinkedIn member sign-in | OAuth with scopes `openid`, `profile`, `w_member_social` | `backend/src/services/marketing/linkedInOAuth.ts`, `routes/linkedInCallbackRoutes.ts` |
| A post | `ContentItem` with statuses `idea`, `draft`, `ready_for_review`, `changes_requested`, `approved`, `scheduled`, `publishing`, `published` and failure states. Has `brand_id`, `scheduled_for`, `revision`, `ai_model`, `ai_prompt_version`, `human_approved`, `landing_page_id`, `metadata` | `backend/src/models/ContentItem.ts` |
| Per-network copy | `ContentVariant` (provider, channel account, body, hashtags, `tracked_link_id`, validation state) | `backend/src/models/ContentVariant.ts` |
| Media | `MediaAsset` (file or link, tags, duration, `derived_from_id`, rights) and `ContentItemMedia` | `backend/src/models/MediaAsset.ts` |
| Lifecycle rules | Transition table, and the rule that an edit invalidates an approval | `backend/src/services/content/contentWorkflow.ts`, `contentWorkflowService.ts` |
| Approval | `ContentApprovalRequest`, `ContentApprovalEvent`, `decideApproval` (approved, changes requested, rejected), revision pinned | `backend/src/services/content/contentApprovalService.ts` |
| Drafting | Topic to draft with no invented specifics and `[placeholder]` holes, media description | `backend/src/services/content/composerDraftService.ts`, `mediaDescriptionService.ts` |
| Composer actions | Send for approval, schedule, publish now | `backend/src/services/content/composerActionService.ts`, `composerService.ts` |
| Publishing | `PublishingJob` with idempotency key, retries and dead letter; worker; adapter registry; dry-run adapter; handoff adapter | `backend/src/services/publishing/` |
| LinkedIn posting | Member and organization posting. Text, images, multi-image, document (PDF), video (chunked), poll. API version constant with a review date | `backend/src/services/publishing/linkedInAdapter.ts`, `linkedInVideo.ts`, `linkedInImages.ts`, `linkedInText.ts` |
| Tracked links | `TrackedLink` (short code, destination, UTM fields, click count) | `backend/src/services/marketing/trackedLinkService.ts` |
| Landing pages | `LandingPage`, renderer, visitors, traffic, draft service | `backend/src/services/marketing/landingPage*.ts`, `frontend/.../AdminLandingPagesPage.tsx` |
| Attribution | Campaign attribution service and models | `backend/src/services/marketing/campaignAttributionService.ts`, `attributionModels.ts` |
| Content admin | Content queue, publishing queue, marketing calendar, performance pages | `frontend/src/pages/admin/marketing/` |
| Monday session | Weekly live topics, plans, deck, marked moments, recap, the four-Short mix, post copy limits per platform | `backend/src/services/weeklyLive/` |
| Signed email links | Scoped JWT pattern for a personal recap link | `backend/src/services/weeklyLive/recap/recapToken.ts` |
| Synapse | Board services and routes, role tabs, gated work tabs | `backend/src/services/board/roleTabs.ts`, `govWorkTabs.ts`, `backend/src/routes/boardRoutes.ts`, `routes/board/` |
| Weekly Shorts plan | The four-Short weekly mix, including an AI news slot written for Ali's avatar, buzz checks, per-platform copy limits including YouTube | `backend/src/services/weeklyLive/shorts/`, `weeklyLive/postCopy.ts` |
| YouTube (read side) | A YouTube client used by the composer for video curation. No YouTube publishing adapter was found. | `backend/src/services/composer/youtubeClient.ts` |
| Handoff publishing | An adapter for networks posted by a person | `backend/src/services/publishing/handoffAdapter.ts` |
| Metrics hook | `fetchOrganicMetrics` on the adapter interface. Appears to be a stub for LinkedIn | `backend/src/services/publishing/socialProviderAdapter.ts` |

Things to find in R0 that the quick read did not locate:
- Where the Synapse client UI lives and how a new tab is added and permissioned.
- Whether any transcription or video processing already exists (search for whisper, transcribe, ffmpeg, mux, caption).
- Where Monday session recordings and the existing promo videos are stored.
- How leads are created from a landing page form and where visitor to lead linking happens.
- The existing feature flag helper to copy.
- The mail service wrapper and its template conventions.

## What is new

Keep additions small and additive. Proposed shape, to confirm in R0:

### Tables (via a new `ensureBrandContentSchema.ts`)

| Table | Purpose | Key columns |
|---|---|---|
| `brand_content_programs` | The content profile for a brand | `brand_id` unique, `voice` jsonb, `pillars` jsonb, `slot_grid` jsonb, `approver_admin_id`, `channel_account_id`, `landing_page_id`, `link_placement`, `autonomy_level`, `digest_time_local`, `daily_ai_cap`, `enabled` |
| `content_plan_slots` | One row per planned slot | unique `(brand_id, local_date, slot_key)`, `pillar`, `format`, `idea_item_id`, `content_item_id`, `state` (open, planned, drafted, approved, scheduled, published, skipped, missed), `reason` |
| `media_transcripts` | Transcript per media asset | `media_asset_id` unique, `text`, `segments` jsonb, `provider`, `status` |
| `content_approval_digests` | One row per evening email | unique `(brand_id, digest_date)`, `sent_at`, `message_ref`, `item_ids` |
| `content_action_tokens` | Single-use email actions | `token_hash` unique, `content_item_id`, `revision`, `action`, `expires_at`, `used_at` |
| `content_performance_snapshots` | Metrics over time | `content_item_id`, `provider`, `captured_at`, `impressions`, `reactions`, `comments`, `shares`, `clicks`, `source` (api, import, manual) |
| `video_briefs` | One production brief per planned video | unique `(brand_id, local_date, slot_key)`, `series_key`, `host` (real, avatar), `script`, `script_approved_revision`, `status` (draft, waiting_on_ali, released, delivered, packaged), `master_asset_id`, `due_at` |
| `brand_events` | Shows and events | `brand_id`, `name`, `starts_on`, `ends_on`, `city`, `role` (attend, speak, host) |

Ideas are `ContentItem` rows in status `idea` with `metadata.source`, `metadata.source_ref` and `metadata.pillar`. Clips are `MediaAsset` rows with `derived_from_id` set and `metadata.start_ms` and `metadata.end_ms`. No existing table is altered unless R0 shows it is unavoidable, in which case it is an escalation.

### Services (new folder `backend/src/services/brandContent/`)

| Service | Job | Pure or I/O |
|---|---|---|
| `slotGrid.ts` | Given a profile and a week, return the 14 slots with local times | Pure |
| `mixGuard.ts` | Check a plan against offer and pillar caps | Pure |
| `ideaSources/` | One small module per source (monday session, quick capture, shipped work, events, backlog video, results) that turns source rows into idea inputs | I/O at the edge |
| `planner.ts` | Match ideas to open slots, write `content_plan_slots` | I/O, idempotent |
| `drafter.ts` | For a planned slot, call the existing draft service with the brand voice and the slot format, create the `ContentItem` and variant, run validation | I/O |
| `businessFraming.ts` | Validate the four required parts of a video post | Pure |
| `carouselRender.ts` | Render the Split diagram carousel to PDF from structured steps | I/O |
| `clipSuggest.ts` | From transcript and moments, propose clips | Pure core plus AI call |
| `clipProduce.ts` | Cut and caption a clip, or emit a clip spec when no cutter is approved | I/O behind an interface |
| `approvalDigest.ts` | Build and send the evening email, write the digest row | I/O, idempotent |
| `actionTokens.ts` | Mint and verify single-use action tokens | Pure core plus store |
| `linkPlacement.ts` | End-of-post or first-comment handling after publish | I/O |
| `performance.ts` | Store snapshots from API, import or manual entry | I/O |
| `series.ts` | Series registry and episode cadence | Pure |
| `videoBriefs.ts` | Write weekly briefs and scripts, release after script approval | I/O, idempotent |
| `youtubePackage.ts` | Title, description with tracked links and chapters, tags, playlist, disclosure flag | Pure core plus link minting |
| `youtubeHandoff.ts` | Handoff checklist and URL paste-back, on the existing handoff pattern | I/O |
| `commentDigest.ts` | Daily read-only list of new comments | I/O |
| `scorecard.ts` | Build the weekly scorecard | Pure core plus reads |
| `learning.ts` | Compute pillar and format weights from results | Pure |

### Routes

- Admin: `/api/admin/marketing/brand-content/...` for profile, plan, slots, ideas, videos, results. Zod on every route. Scoped to the brand and to permitted admins.
- Board: a small set under the existing board router for the Synapse tab, reading the same services. No duplicate logic.
- Public: `GET /content-action/:token` renders the confirm page. `POST /content-action/:token` performs the decision. Rate limited.

### Jobs

| Job | When (Central) | Idempotency key |
|---|---|---|
| Plan next week | Friday 3:00 PM | `(brand_id, local_date, slot_key)` |
| Fill open slots and draft | Daily 5:00 AM and 1:00 PM | slot row state |
| Monday session intake | Tuesday 5:00 AM | `(brand_id, session_id, idea_kind)` |
| Evening digest | Daily 6:00 PM | `(brand_id, digest_date)` |
| Unapproved reminder and miss | Every 5 minutes | slot state transition |
| Metrics pull or import reminder | Daily 9:00 PM | `(content_item_id, captured_date, source)` |
| Weekly scorecard | Monday 7:00 AM | `(brand_id, week_start)` |
| Token health check | Daily | account id and date |

### Frontend

- Admin: a "Content program" section on the brand in the marketing area for the profile, plus plan and results views. Reuse the existing calendar, content queue and composer rather than building parallel ones. A plan slot opens the existing composer for that item.
- Synapse: one tab with Today, This week, Ideas, Videos, Results. Phone friendly, because approvals often happen on a phone.

## The flow, as states

```
idea (ContentItem: idea)
  -> planner assigns to slot            slot: planned
  -> drafter writes draft               item: draft, slot: drafted
  -> validation passes, sent for review item: ready_for_review
  -> Ali approves (tab or email)        item: approved, slot: approved
  -> scheduled for slot time            item: scheduled, PublishingJob pending
  -> worker publishes                   item: published, slot: published
  -> link placed, snapshots collected
```

Skips and misses: Skip sets the slot to `skipped` and archives or returns the idea. No approval by 30 minutes before the slot cancels the job and sets the slot to `missed`.

## External boundaries

| Boundary | Use | Notes |
|---|---|---|
| LinkedIn Posts, Images, Documents, Videos APIs | Publish as member | Exists. Watch the API version review date in the adapter. |
| LinkedIn comments | First-comment link | Check that `w_member_social` covers creating a comment on the member's own post in the current API version before building. |
| LinkedIn member post analytics | Impressions and engagement | Needs a scope the app does not request today and likely LinkedIn approval. See `07_OPEN_DECISIONS.md`. Build import and manual entry first. |
| YouTube upload | Publish to Ali's channel | Phase A is handoff by a person. API uploads from an unaudited project are locked private, so no API upload until the audit passes and Ali confirms. |
| YouTube statistics | Views, watch time, subscribers | Manual or import first. API read needs scopes Ali approves. |
| Avatar video generation | Avatar series | Done by the producer in his own tools. The engine does not call an avatar service in this build. |
| Transcription | Voice notes, videos | Use what exists. If nothing exists, escalate before adding a service. |
| Video cutting and captions | Clips | Same rule. Fall back to clip spec only. |
| Mail | Digest, reminders, scorecard | Existing mail wrapper and tone rules. |
| AI drafting | Drafts, clip suggestions | Existing instrumented client and current model class. Do not change the model class without Ali. |
