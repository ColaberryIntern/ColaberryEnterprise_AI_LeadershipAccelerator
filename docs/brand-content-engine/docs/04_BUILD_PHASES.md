# 04. Build phases

One release at a time. Each ends at a gate Ali can check with his own eyes. Do not start the next release until the gate passes. Story IDs are for commits, PR titles and the session log.

## R0. Orient and design (no code)

| Story | Work | Output |
|---|---|---|
| R0.1 | Session start protocol. Read the package and the existing systems named in `03_ARCHITECTURE.md`. | Session log started |
| R0.2 | Verify the existing-system map. Find the six unknowns listed there (Synapse tab mechanics, transcription or video tooling, where recordings live, lead creation from landing pages, flag helper, mail wrapper). | `docs/brand-content-engine/R0_DESIGN_NOTE.md`: confirmed map, differences from the package, proposed final schema and routes |
| R0.3 | A clickable HTML mock of the Synapse tab (Today, This week, Ideas, Videos, Results) and of the evening email, using sample content marked as sample. | `docs/brand-content-engine/R0_MOCK.html` |
| R0.4 | List what is still needed from `07_OPEN_DECISIONS.md` and anything that crosses a governance boundary. | Section in the design note |

**Gate 0:** Ali reads the design note, clicks through the mock, answers the open decisions. Stop here until he does.

## R1. Brand and manual pipeline

Goal: Ali can see his brand, connect LinkedIn, and take one post from draft to published through the tab.

| Story | Work | Tests |
|---|---|---|
| R1.1 | Feature flag. `ensureBrandContentSchema` with `brand_content_programs` and `content_plan_slots`. | Schema ensure is idempotent. Flag off means no routes, no jobs. |
| R1.2 | Seed the brand, its governance rules and its content profile from `seed/`. Seed is rerunnable. | Seed twice gives one brand. Each rule rejects a matching draft. |
| R1.3 | `slotGrid` and `mixGuard` pure modules. | Every slot for a sample week. DST weeks. Caps enforced. |
| R1.4 | Admin: content program section on the brand (view and edit profile). | Zod validation. Edit history recorded. |
| R1.5 | Connect Ali's LinkedIn member account to the brand through the existing flow. Reconnect warning. | Account resolves for the brand. Warning fires at 7 days. |
| R1.6 | Synapse tab, Today and This week views, on top of existing content items for the brand. Approve, edit, reschedule, skip, wired to the existing approval and schedule services. | Approve records Ali. Edit after approve invalidates. Skip frees the slot. |
| R1.7 | Dry-run publish of each format, then one live post chosen by Ali. | Dry-run receipts for text, multi-image, document, video, poll. |

**Gate 1:** Ali writes or pastes one post in the composer, approves it in the Synapse tab, and sees it live on his LinkedIn profile at the scheduled time.

## R2. Planner, drafter, approve by email

Goal: the system fills the week and Ali approves from his phone each evening.

| Story | Work | Tests |
|---|---|---|
| R2.1 | Ideas inbox on `ContentItem` status `idea`. Quick capture (typed) in the tab. | Capture, dismiss, no resurfacing of dismissed ideas. |
| R2.2 | Idea sources: Monday session (topic, plan, moments, recap) and shipped work marked by Ali. | Session with missing inputs produces a clear note, not a guess. Nothing is created from unmarked internal work. |
| R2.3 | `planner`: weekly and daily runs. | Run twice, same plan. Open slots flagged. Mix guard report. |
| R2.4 | `drafter`: brand voice, slot format, no invented facts, placeholders block approval. Daily AI cap. | Draft with a number not in the source is caught. Cap stops generation and notifies. |
| R2.5 | `carouselRender`: Split diagram carousel PDF from structured steps. | PDF passes the adapter's document validation. |
| R2.6 | `actionTokens` and the public confirm page. | GET changes nothing. Revision mismatch refused. Reuse refused. Expiry enforced. Rate limit. |
| R2.7 | `approvalDigest`: evening email with both posts and three actions each. | One email per day. Correct content when slots are approved, open or missing. Tone rules. |
| R2.8 | Unapproved reminder at 30 minutes, then miss. | No publish without approval under any timing. |

**Gate 2:** For five days in a row Ali receives the evening email, approves from his phone, and both posts go out the next day. At least one day he edits and one day he skips, and both behave correctly.

## R3. Video

Goal: each Monday session becomes six business-facing posts, and the backlog fills gaps.

| Story | Work | Tests |
|---|---|---|
| R3.1 | Video library on `MediaAsset` for the brand: upload, link, bulk add, tags. | Bulk add of links and files. Duplicate detection by checksum or URL. |
| R3.2 | Transcripts (`media_transcripts`) through the approved provider. Voice-note capture uses the same path. | Stored once. Retry on failure. No provider configured means a clear "needs setup" state. |
| R3.3 | `clipSuggest` from transcript and marked moments. Review UI: preview, adjust, accept, dismiss. | Suggestions stay inside the source duration. Accepted clip is a derived asset. |
| R3.4 | `clipProduce`: cut, caption, export to LinkedIn-valid MP4, or clip spec fallback with a "needs media" slot state. | Output passes adapter validation. Fallback path works with no cutter. |
| R3.5 | `businessFraming` validation and video draft prompts. | Each missing part is named. One call to action only. |
| R3.6 | Monday session six-pack: promo, recap, three clips, teaser, placed into the grid. | By Tuesday 6:00 AM Central the six ideas exist or a note says what is missing. |
| R3.7 | Backlog pass: tag existing videos by business problem and queue evergreen clips for the Saturday slot. | No video is reused within the reuse window in the profile. |

**Gate 3:** After one Monday session, Ali sees six session-derived posts in the week view, approves at least two video posts, and they publish as native LinkedIn video.

## R3Y. YouTube and series

Goal: the producer gets briefs, Ali approves scripts and videos, and each finished video reaches YouTube and LinkedIn correctly packaged. Spec: `08_YOUTUBE_AND_AVATAR.md`.

| Story | Work | Tests |
|---|---|---|
| R3Y.1 | YouTube channel account on the brand. Series registry in the profile, seeded from `seed/brand_profile.json`. | Cadence math for weekly and every-other-week series. |
| R3Y.2 | `video_briefs` and `videoBriefs`: weekly briefs and scripts. Reuse the existing weekly Shorts plan for the AI news slot. | Run twice, no duplicates. Avatar brief waits on script approval. |
| R3Y.3 | Script approval in the tab and the evening email. Edit after approval invalidates. | No avatar brief released from an unapproved script. |
| R3Y.4 | Producer role: see briefs, upload a master against a brief. | Producer cannot approve or publish (server side). |
| R3Y.5 | `youtubePackage`: title, description, chapters, tags, playlist, thumbnail brief, disclosure flag. | Passes the existing YouTube copy check. Avatar without disclosure fails. |
| R3Y.6 | Native cross-post to LinkedIn from the same master. Validation rejects a YouTube link in a LinkedIn body. | Avatar caption disclosure enforced on every network. |
| R3Y.7 | `youtubeHandoff`: checklist, URL paste-back, slot marked published only with a valid URL on the brand's channel. | Wrong-channel or malformed URL refused. |
| R3Y.8 | Video mix guard and `commentDigest` (read only). | At least one real-Ali video a week. Avatar share within cap. |
| R3Y.9 | (Phase B, only after Ali confirms the audit passed) YouTube upload adapter. | Not started before confirmation. |

**Gate 3Y:** For one full week the producer works from the briefs, Ali approves the avatar script and the finished videos, the long-form build and the Shorts are live on Ali's channel with tracked links in the descriptions, and the same videos are on LinkedIn as native uploads.

## R4. Tracking and results

Goal: Ali can see which posts produce clicks, leads and booked calls.

| Story | Work | Tests |
|---|---|---|
| R4.1 | Tracked links per the UTM scheme in `06_TRACKING_AND_LANDING_PAGE.md`: offer posts, YouTube descriptions and pinned comments, profile link. | Unique link per item. Click count increments. |
| R4.2 | Landing page for the brand with the existing builder, with the booking or intake form. | Visit ties to tracked link. Form creates a lead with brand and content item recorded. |
| R4.3 | `linkPlacement`: links on offer posts only by default. First-comment test mode behind a setting. | Non-offer post with a body link fails validation. In test mode: exactly one comment, own post only, failure leaves the post up and alerts. |
| R4.4 | Lead attribution by content item, first and last touch, in the existing attribution layer. | Lead with no tracked visit shows as direct or unknown. |
| R4.5 | `performance`: snapshots from import and manual entry. API pull only if the scope is approved. | Import matches rows to posts by post URN or URL. No estimated numbers. |
| R4.6 | Results view in the tab and admin. Weekly scorecard email. | Every number traces to rows. One scorecard per week. |

**Gate 4:** Ali clicks his own tracked link from a live post, submits the form on the landing page, and sees that lead listed against that post in Results. He receives the Monday scorecard.

## R5. Learning and reach

| Story | Work |
|---|---|
| R5.1 | `learning`: weights from the last four weeks, shown with reasons in the plan. |
| R5.2 | Events: `brand_events`, show timeline ideas, show-day view. |
| R5.3 | Weekly newsletter issue draft from the best post of the week. |
| R5.4 | Company page reshare with separate approval (needs organization scope approval). |
| R5.5 | Other channels through the handoff adapter (TikTok, Instagram). |

**Gate 5:** Ali reviews one plan where the weighting changed and agrees with the stated reason.

## Rules for every story

- Follow the repo's Build, Break, Harden loop and its mandatory test types.
- Zod on every route. No `any` without a written reason. Structured logs.
- Every external call has a timeout, a retry policy and an error class.
- Update your session log after each change. Commit only your files.
- If a story needs something behind a governance boundary, stop that story, log it, raise it with Ali, and continue with stories that are not blocked.
