# Brand Content Engine: repo facts (BE0.1)

Verified on origin/main 3ff4ee0c9 on 2026-12-11, session CC-20261210-86k5. Every path and symbol cited by
the Build Contract was checked with `git cat-file -e origin/main:<path>` and `git grep <symbol> origin/main`:
**44 of 44 OK**. Status key: OK = as the kit says; MOVED = exists elsewhere; WRONG = differs from the kit.

## Statuses

| Fact | Status | Source |
|---|---|---|
| Brand, BrandGovernanceRule (append-only, versioned), BrandDomain, BrandOfferPolicy | OK | backend/src/models/Brand.ts, BrandGovernanceRule.ts |
| Governance checker and service | OK | services/content/brandGovernance.ts `checkContent`; brandGovernanceService.ts `publishRules`, `checkContentForBrand` |
| Governance seed runs in production | WRONG | brandGovernanceSeed.ts `publishRuleSetIfChanged` is called only from tests |
| Em-dash and "free" enforced for brand content | OK, once the rule set is published | brandGovernanceSeed.ts EM_DASH_RULE, FREE_CLAIM_RULE |
| Emoji, placement rate, hashtag cap enforced | WRONG | EMOJI_RULE is a frontend lint only; no placement rule exists; LinkedIn maxHashtags is null in providerCapabilities.ts |
| Single enforcement point | OK | composerService.ts `validateItem` |
| ChannelAccount `scopes`, `health` | WRONG (named differently) | marketing_channel_accounts: granted_scopes, missing_scopes, last_health_check_at, last_health_ok, last_health_error_class |
| LinkedIn member scopes openid, profile, w_member_social | OK | services/marketing/linkedInOAuth.ts |
| Expiry warning | WRONG (14 days, UI only, no email, no refresh) | services/marketing/overviewHealth.ts EXPIRY_WARNING_DAYS |
| ContentItem statuses and fields | OK | models/ContentItem.ts (adds validation_failed, publish_failed, partially_published, cancelled, expired, removed_by_provider, archived) |
| ContentVariant tracked_link_id | OK | models/ContentVariant.ts |
| MediaAsset `duration`, `rights` | WRONG (named differently) | duration_ms, rights_holder, rights_expires_at |
| Edit invalidates approval | OK | contentWorkflow.ts INVALIDATING_FIELDS; contentWorkflowService.ts `recordEdit` |
| decideApproval, revision pinned | OK | contentApprovalService.ts |
| Placeholder drafting and invented-specifics check | OK (the check is a second reader, not a blocker) | composerDraftService.ts `findInventedSpecifics` |
| PublishingJob idempotency, retries, dead letter; worker | OK | models/PublishingJob.ts; publishingWorker.ts `runDueJobs` |
| Live LinkedIn posting | OK, gated by env | providerCapabilities.ts LIVE_CONNECTORS; anything not listed goes to handoff |
| LinkedIn comments, organic metrics | WRONG (not supported) | linkedInAdapter.ts throws AdapterUnsupportedError for metrics; no comment call |
| Tracked links | OK | trackedLinkService.ts `allocateShortCode` |
| Landing page with a form | WRONG | landingPageCtaPolicy.ts: no form; buttons go to /open-house, /portal/signup, /enroll, /ai-pilot/* |
| Weekly live moments, Shorts mix, post copy, recap token | OK | weeklyLive/moments/moments.ts, shorts/shortMix.ts, postCopy.ts, recap/recapToken.ts |
| weekly_live_content_pieces is unused | WRONG | It is in use: services/weeklyLive/content/contentStore.ts and routes/weeklyLivePlanRoutes.ts (WL6.1, the four Shorts for Piyush and Sohail), keyed (session_id, piece_key). Not a fit for per-brand, per-day slots: content_plan_slots stays separate, and BE6.1 reads the Shorts plan through contentStore rather than copying it |
| SYNAPSE client location | MOVED | VS Code extension outside the repo. Live source = the folder named by `path` in ~/.synapse/full-release.json (C:/dev/tb-1730, v1.74.1 on 2026-12-11); ~/.claude/tab-board/extension is a stale 1.70.4 copy. Board routes under requireBoard. Build Contract corrected to match |
| Transcription and video cutting | OK, already present | hire/hireVideoTranscribe.ts (whisper-1); zoom/zoomTranscripts.ts; ffmpeg in backend/Dockerfile |
| PDF rendering | OK | ops/ticketPdf.ts `renderTicketPdf`, board/boardBriefPdf.ts `renderBriefPdf` |
| Cron pattern | OK | scheduling/*Crons.ts (America/Chicago), pinned by services/__tests__/cronRegistryReconciliation.test.ts |
| AI client | OK | openaiInstrumented.ts `getInstrumentedOpenAI` |
| YouTube read client; no publish adapter | OK | composer/youtubeClient.ts |

## Production reads (not run)

A read-only count of `brand_governance_rules` rows and the value of `LIVE_CONNECTORS` was refused by the
session's permission classifier. Neither blocks the build:
- BE1.2 publishes the brand's rule set with an idempotent seed, so it works whether or not rows exist.
- LIVE_CONNECTORS is read at M2 (turning the engine on), which needs Ali's yes anyway.
