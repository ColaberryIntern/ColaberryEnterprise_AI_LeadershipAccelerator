# 02. Requirements

Each requirement has an ID, a statement, and acceptance criteria (AC). "Brand" means the new personal brand unless stated. All behavior is off unless the feature flag is on for the brand.

## A. Brand and accounts

**BCE-01 New brand.** A new `Brand` exists in the tenant for Ali's personal brand, with slug, name, timezone `America/Chicago`, and support email.
- AC: The brand appears in the admin Brands page and in brand scope pickers. Existing brands are unchanged.

**BCE-02 Brand content profile.** The brand has a content profile: voice, pillars, weekly slot grid, posting times, approver, calls to action, autonomy level, link placement choice. Seeded from `seed/brand_profile.json` and `seed/weekly_slots.json`, editable in the admin.
- AC: Editing the profile changes the next planning run. Each edit is recorded with who and when.

**BCE-03 Brand rules.** The brand has governance rules enforced at validation: no em-dashes, no emojis, the word "free" is banned, no placement or employment rate claims, no implied partnership or endorsement, a hashtag cap. Reuse the existing brand governance and banned-copy mechanism.
- AC: A draft that breaks a rule fails validation with the rule named. It cannot be sent for approval until fixed.

**BCE-04 LinkedIn member account.** Ali connects his personal LinkedIn through the existing OAuth flow, and the resulting `ChannelAccount` is tied to the brand and owned by him.
- AC: Connection status, granted scopes and health show in the existing channel accounts panel. When the token nears expiry or the account needs reconnecting, Ali is told at least 7 days ahead by email and in the tab.

## B. Sources and ideas

**BCE-05 Ideas inbox.** One inbox per brand. An idea has a source, source reference, raw text, optional media, suggested pillar and a state (new, planned, used, dismissed). Use `ContentItem` in status `idea` with metadata unless R0 finds a reason not to.
- AC: Ideas from every source below land in the same list. Dismissing an idea keeps it from being suggested again.

**BCE-06 Quick capture.** In the Synapse tab Ali can add an idea by typing or by uploading a voice note. A voice note is transcribed (see BCE-13 on the dependency).
- AC: A typed idea is in the inbox within seconds. A capture works from a phone browser.

**BCE-07 Monday session source.** After each Monday build session, the system creates ideas from that session's topic, plan, marked moments and recap, using the existing weekly live data.
- AC: By Tuesday 6:00 AM Central after a session, the inbox holds at least the six session-derived ideas defined in `05_CONTENT_SYSTEM.md`, or a clear note saying which inputs were missing.

**BCE-08 Shipped-work source.** Ali can mark a piece of shipped work as shareable with a one-line description. Nothing from the repo, tickets or session logs becomes an idea unless Ali marks it.
- AC: No idea is ever created automatically from internal logs or client work.

**BCE-09 Event source.** Events on the brand's event list create ideas on the show timeline: 14 days before, 7 days before, each show day, and after.
- AC: Adding an event with dates produces the timeline ideas. Removing it removes unused ones.

## C. Video

**BCE-10 Video library.** Existing videos (Monday promos and others) can be added to the brand's media library by upload or link, with tags for business problem, audience and session. Reuse `MediaAsset`.
- AC: A video in the library shows duration, source and tags. Bulk add works for a list of links or files.

**BCE-11 Transcripts.** Each library video and each session recording gets a transcript with timestamps.
- AC: Transcript is stored once per asset and reused. A failed transcription is visible and can be retried.

**BCE-12 Clip suggestions.** From a transcript and any marked moments, the system suggests clips of 30 to 90 seconds, each with start and end, a hook line, and the business problem it shows.
- AC: Each suggestion can be previewed, adjusted, accepted or dismissed. Accepted clips become media assets derived from the source.

**BCE-13 Clip production.** An accepted clip is cut to a file LinkedIn accepts (MP4, vertical or square where the source allows), with burned-in captions.
- AC: The clip plays in the tab and passes the LinkedIn adapter's validation. If the cutting or transcription dependency is not approved, the system falls back to "clip spec only": timestamps, caption text and script for a person to cut, and the post waits in a "needs media" state.

**BCE-14 Business framing.** Every video post draft includes: the business problem, who has it, what the agent does and what the person keeps, and exactly one call to action.
- AC: A video draft missing any of the four fails validation with the missing part named.

## D. Planning and drafting

**BCE-15 Weekly plan.** Every Friday at 3:00 PM Central the planner fills the next Monday to Sunday: 14 slots, two per day, following the slot grid. It also runs daily to fill newly opened slots.
- AC: Running the planner twice produces the same plan (no duplicates). A slot with no suitable idea is marked "open" and listed for Ali. No filler is generated.

**BCE-16 Draft generation.** Each planned slot gets a draft `ContentItem` with a LinkedIn variant in the slot's format, written from the idea's source material using the brand profile.
- AC: Drafts contain no fact that is not in the source. Missing facts appear as `[placeholder]`. A draft with placeholders cannot be approved until they are resolved. Each draft records model, prompt version and source idea.

**BCE-17 Formats.** Supported formats: text, single image, multi-image, document carousel (PDF), video, poll. Carousel PDFs are generated from the brand's Split diagram template.
- AC: Each format publishes successfully in dry run and then live.

**BCE-18 Mix guard.** Across a week no more than 3 of 14 posts name a Colaberry offer, and no pillar exceeds its cap in the profile.
- AC: The planner reports the mix. A plan outside the caps is flagged.

## E. Approval

**BCE-19 Approval queue in Synapse.** A tab in Synapse shows Today (two posts), This week (14 slots), Ideas, Videos, Results. Each pending post can be approved, edited, rescheduled or skipped.
- AC: Approve uses the existing approval decision service and records Ali as the approver. Edit after approval invalidates the approval, as it does today.

**BCE-20 Evening approval email.** Every day at 6:00 PM Central (configurable) Ali gets one email with the next day's two posts: full text, media preview, slot time, and Approve, Edit, Skip for each.
- AC: One email per day per brand, never a duplicate. If both posts are already approved, the email says so in one line. If a slot is open, it says so. The email follows the repo's tone rules for mail to Ali.

**BCE-21 Safe email actions.** Each email action is a signed, single-purpose, expiring link bound to the item and its revision. The link opens a confirmation page. The decision is made only by an explicit button press on that page.
- AC: Opening the link by itself changes nothing (mail scanners prefetch links). A link for revision 3 cannot approve revision 4. A used or expired link shows a clear message and a path to the tab.

**BCE-22 Nothing unapproved goes out.** If a post is not approved 30 minutes before its slot, it is not published. Ali gets one reminder at that point, then the slot is marked missed.
- AC: There is no code path from draft to published that skips an approval decision by a human.

**BCE-23 Autonomy level.** The profile has an autonomy level. Level 1: draft only, Ali posts by hand. Level 2: approve to post (the target). Level 3 is reserved and not built.
- AC: Level is visible in the tab. Changing it is recorded.

## F. Publishing

**BCE-24 Publish through the queue.** Approved posts are scheduled as `PublishingJob` rows and published by the existing worker through the LinkedIn member adapter.
- AC: Retries, dead-lettering and receipts behave as they do for other brands. A failed publish alerts Ali with the reason in plain words.

**BCE-25 Link placement.** Default: only offer posts carry a tracked link, at the end of the post. All other LinkedIn posts carry no link and point to the profile, whose featured link is tracked. First-comment placement is an optional test mode, off by default, because some 2026 analyses report it is now held back as well.
- AC: A non-offer post with a link in the body fails validation unless Ali overrides it. In first-comment test mode the system posts exactly one comment, only on the brand's own post. If the comment fails, the post stays up and Ali is told.

**BCE-26 No engagement automation.** The system never likes, comments on other people's posts, replies to comments, or sends messages as Ali.
- AC: No code path does this.

## G. Tracking and results

**BCE-27 Tracked links.** Every offer post variant and every YouTube video (description and pinned comment) has its own `TrackedLink` with UTM fields identifying brand, network, slot or series, pillar and content item. The profile featured link has its own.
- AC: Click counts are visible per post within minutes.

**BCE-28 Landing page.** The brand has a landing page built with the existing builder: who Ali is, the method, the Monday session, and a booking or intake form for the 15 minute Split.
- AC: A visit from a tracked link is tied to that link. A form submission creates a lead with the brand and the originating content item recorded.

**BCE-29 Lead attribution.** Leads and booked calls are attributed to the first and last content item that brought the visitor.
- AC: The Results view lists leads by post. A lead with no tracked visit shows as "direct or unknown", never guessed.

**BCE-30 Performance snapshots.** For each published post the system stores impressions, reactions, comments and shares over time, with the source of each number (API, import, or entered by hand).
- AC: If LinkedIn's member analytics API is not approved, Ali can paste or upload LinkedIn's own export and the numbers attach to the right posts. Numbers are never estimated.

**BCE-31 Weekly scorecard.** Every Monday at 7:00 AM Central Ali gets a scorecard: posts planned, approved, published, missed; top posts; clicks; leads and booked calls by post; what the planner will change.
- AC: Every number on it can be traced to stored rows.

**BCE-32 Learning loop.** The planner uses the last four weeks of results to weight pillars and formats, within the caps.
- AC: The plan shows why a slot was weighted ("carousels produced 3 of 5 leads"). With fewer than four weeks of data it uses the default grid and says so.

## H. YouTube and avatar series (R3Y)

BCE-37 to BCE-49 are defined in `08_YOUTUBE_AND_AVATAR.md`, with acceptance criteria. They are part of this specification.

## I. Later (R5, not blocking)

**BCE-33** Colaberry company page reshare of selected posts, with separate approval.
**BCE-34** Weekly newsletter issue drafted from the week's best post.
**BCE-35** Other channels (TikTok, Instagram) through the existing handoff adapter. YouTube is no longer "later": see section H.
**BCE-36** Event mode: a show-day view with the day's meetings, post and capture button.

## Non-functional

- **NF-1 Idempotency.** Every job is safe to rerun. Unique keys on `(brand_id, local_date, slot_key)` and `(brand_id, digest_date)`.
- **NF-2 Failure handling.** Every external call has a timeout, a retry policy and an error class, as the repo requires. A failure never produces a published post without approval and never produces a duplicate post.
- **NF-3 Security.** Tokens stay sealed in the existing credential store. Email action tokens are scoped, expiring and revision-bound. All routes validate input with Zod. Only Ali and named brand admins can see or act on this brand.
- **NF-4 Observability.** Structured logs for plan, draft, digest, decision, publish and metrics events with a correlation id per content item.
- **NF-5 Time.** All schedules are defined in Central time and stored as the code requires. Everything shown to a person is Central with the zone written out.
- **NF-6 Cost.** Drafting and transcription usage is logged per brand per day with a daily cap in the profile. Hitting the cap stops generation and tells Ali.
