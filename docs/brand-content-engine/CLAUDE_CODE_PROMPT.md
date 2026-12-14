# Claude Code prompt: build the Brand Content Engine

Paste everything below this line into Claude Code, in the `ColaberryEnterprise_AI_LeadershipAccelerator` repo.

---

You are adding a feature called the **Brand Content Engine** to this repo. The full specification is in `docs/brand-content-engine/`. Read it before doing anything else.

## What you are building, in one paragraph

A system inside Colaberry Enterprise that runs a personal brand for Ali alongside the Colaberry brands. It plans 14 LinkedIn posts a week (two per day), drafts each one in Ali's voice from real source material (the Monday build session, the video library, an ideas inbox, shipped work), sends Ali the next day's posts for approval by email and in a Synapse tab, publishes approved posts through the existing publishing queue, and reports which posts and videos produced leads. It also runs his YouTube channel alongside LinkedIn: it writes weekly production briefs for his video producer (real-Ali builds and AI-avatar series), packages each finished video for YouTube, and posts the same file natively to LinkedIn. Nothing is ever published without Ali's explicit approval.

## Read these first, in this order

1. The repo's root `CLAUDE.md`, then `backend/CLAUDE.md` and any `CLAUDE.md` in folders you touch. Those rules govern you. Follow the session start protocol exactly (mint a Session ID, create your session log, make no code changes during orientation).
2. `docs/brand-content-engine/docs/01_PLAN.md`
3. `docs/brand-content-engine/docs/02_REQUIREMENTS.md`
4. `docs/brand-content-engine/docs/03_ARCHITECTURE.md`
5. `docs/brand-content-engine/docs/04_BUILD_PHASES.md`
6. `docs/brand-content-engine/docs/05_CONTENT_SYSTEM.md`
7. `docs/brand-content-engine/docs/06_TRACKING_AND_LANDING_PAGE.md`
8. `docs/brand-content-engine/docs/07_OPEN_DECISIONS.md`
9. `docs/brand-content-engine/docs/08_YOUTUBE_AND_AVATAR.md`

## Ground rules for this build

1. **Reuse before you build.** This repo already has `Brand`, `ChannelAccount`, `ContentItem`, `ContentVariant`, `MediaAsset`, `ContentApprovalRequest`, `PublishingJob`, `TrackedLink`, `LandingPage`, the composer services in `backend/src/services/content/`, the publishing worker and LinkedIn adapter in `backend/src/services/publishing/`, the marketing admin pages in `frontend/src/pages/admin/marketing/`, and the Monday session tooling in `backend/src/services/weeklyLive/`. Extend these. If you find yourself writing a second approval state machine, a second publishing path or a second LinkedIn client, stop: you have gone wrong.
2. **The repo wins.** `03_ARCHITECTURE.md` was written from a quick read at commit `fad55294`. Verify every file path, type and behavior it names. Where the repo and the package disagree, follow the repo and note the difference in your R0 design note.
3. **Approval is not optional.** A post reaches LinkedIn only through the existing path: approval decision, then schedule, then `PublishingJob`, then the publishing worker. Do not add any path that publishes an item whose approval is missing, stale or invalidated. The existing rule that an edit invalidates an approval stays in force.
4. **Official API only.** Publish to LinkedIn through the existing member adapter (`w_member_social`). Never use the openclaw browser agents or any browser automation to post, comment or react as Ali.
5. **No invented facts.** Drafts must not contain numbers, names, dates, client names or results that are not in the source material. Use a visible `[placeholder]` instead, the same way `composerDraftService` already does, and run the existing invented-specifics check.
6. **Respect the governance boundaries in root `CLAUDE.md`.** In particular, these need Ali's decision before you act, and are listed in `07_OPEN_DECISIONS.md`: adding a paid or external service (transcription, video clipping), changing the AI model class, requesting new LinkedIn scopes, and any schema redesign of existing tables. New additive tables that follow the repo's `ensure*Schema` pattern are fine.
7. **Ship behind a flag.** Everything is off by default behind one feature flag, following the repo's existing flag pattern. Use the existing dry-run adapter until Ali has connected his account and approved a live test post.
8. **Idempotent jobs.** Every scheduled job (planner, drafter, digest email, metrics pull) must be safe to run twice. Use natural unique keys such as `(brand_id, local_date, slot_key)`.
9. **Copy rules for anything a person reads.** No em-dashes. No emojis. Never use the word "free". Never claim a placement or employment rate. Never imply a partnership or endorsement that is not on file. Times shown to people are Central with the zone written out. Check `brandGovernanceSeed` and the banned-copy scanner first and add these as brand rules if they are not already enforced for the new brand.

10. **Describe the two products correctly.** Colaberry Training is B2C: individuals learn to build with AI. Colaberry Enterprise is B2B: Colaberry builds custom AI and redesigns workflows with a company, and the company's own people run the result, with Colaberry showing them how. Never present Training as talent or staffing for Enterprise clients. The table in `01_PLAN.md` is the source of truth; seed it as brand rules.

11. **Video rules.** Never put a YouTube link in a LinkedIn post body: upload the same file natively. Every AI-avatar video is disclosed as altered or synthetic on YouTube and says it is an avatar on every network. No avatar script goes to production without Ali's approval. YouTube publishing starts as a handoff, because API uploads from an unaudited project are locked private. Reuse the existing weekly Shorts plan in `backend/src/services/weeklyLive/shorts/` for the AI news series. Details in `08_YOUTUBE_AND_AVATAR.md`.

## How to work

- **Release 0 first, and stop.** R0 is read-only. Produce the design note and the HTML mock described in `04_BUILD_PHASES.md`, list every place the repo differs from the package, list the answers you still need from `07_OPEN_DECISIONS.md`, then stop and wait for Ali.
- After Ali approves R0, build one release at a time in the order given. Each release ends at a gate where Ali checks something he can see. Do not start the next release until the gate passes.
- Small PRs: one story per PR where practical. Each story lists its tests in `04_BUILD_PHASES.md`. Follow the repo's test pyramid and its Build, Break, Harden loop.
- Log every change in your own session log under `docs/sessions/` as root `CLAUDE.md` requires. Commit only the files you changed.
- If a requirement cannot be met as written because of something in the repo, say so plainly, propose the smallest alternative, and continue with the parts that are not blocked.

## Definition of done for the whole feature

Ali opens his Synapse tab at any time and sees today's two posts and the week ahead. Each evening he gets one email with tomorrow's two posts and can approve, edit or skip each one. Approved posts go out at their slot time on LinkedIn from his profile, with text, images, a document carousel or a video as planned. Each Monday session produces six business-facing posts for the following week without Ali writing them. His video producer gets briefs every Friday, uploads finished videos against them, and each video reaches YouTube and LinkedIn with the right packaging and disclosure. Every YouTube description and every offer post carries its own tracked link to his landing page, and a weekly scorecard shows posts and videos published, engagement where available, link clicks, and leads and booked calls by post and by video.

Begin with the session start protocol, then R0.
