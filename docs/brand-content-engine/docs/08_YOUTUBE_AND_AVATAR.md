# 08. YouTube and the AI avatar

Added 2026-12-10. This extends the plan to a YouTube channel for Ali and to avatar-led video series made with his video producer.

## The idea in one line

LinkedIn is where the buyer meets Ali. YouTube is the library that proves he can do it. The landing page is where the conversation starts. One piece of video feeds all three.

## How the pieces work together

```
Monday live build (real Ali, real screen)
      |
      +--> Long-form cut on YouTube (Wednesday)  ---- description links ---+
      |                                                                    |
      +--> 3 Shorts on YouTube  ------------------------------------------ +--> Landing page --> Monday class
      |        same files, uploaded natively                               |                 --> 15 minute Split
      +--> 3 native video posts on LinkedIn (afternoon slots)              |
                                                                           |
Avatar series (This Week in AI, The Split, Still doing it by hand?)        |
      +--> Short on YouTube + native on LinkedIn  -------------------------+
```

Rules that make it a system and not just more posting:

1. **One master file, uploaded natively to each place.** Never post a YouTube link on LinkedIn. LinkedIn holds back posts that send people off the platform, and several 2026 analyses report native video is watched longer and shown more than the same video shared as a YouTube link.
2. **YouTube carries the links.** Every YouTube description and pinned comment has tracked links to the landing page and the Monday session. This is the cleanest tracking in the whole plan, because links cost nothing on YouTube.
3. **Every video ends on one next step.** Learner videos end on the Monday build. Business videos end on the 15 minute Split. End screens point to the latest full build.
4. **Shorts find new people, the long build keeps them.** Shorts are the discovery format on YouTube. The weekly long-form build is what a serious buyer watches before they contact anyone.

## Why YouTube, and what to expect

- Metricool's 2026 study of 799,718 videos found Shorts views up 127% year over year and long-form up 76%, and calls Shorts the growth engine, with small channels gaining most.
- vidIQ's 2026 study of new channels found a first Short averaged about 1,362 views against about 180 for a first long-form video.
- AIR's data from 18,000 channels found channels combining Shorts and long-form generally had more subscribers than long-form only.
- Growth is slow. In Metricool's data only 11% of accounts under 10,000 subscribers moved up a tier in the year. Plan for twelve months, not twelve weeks.

Subscribers are not the goal. Booked conversations are. A small channel that a buyer binge-watches before a call is doing its job.

## The channel

- **A channel in Ali's name**, separate from Colaberry's channel. Working name follows the brand decision.
- **Promise, stated in the banner and the about section:** "Real business workflows rebuilt with AI agents. A new build every week."
- **Playlists:** The Monday Build, This Week in AI, The Split, Still Doing It By Hand?, On the Road.
- **Channel trailer:** 60 seconds, real Ali, the one-line promise, one build shown working.

## Series lineup

Two hosts. Use each for what it is good at.

| Host | Use for | Never use for |
|---|---|---|
| **Real Ali** | Builds, proof, client and student stories, anything where trust is the point, event footage | |
| **Ali's AI avatar** | News, commentary, sketches, explainers, anything scripted and repeatable | Faking a live event, a testimonial, a client meeting, or advice on health, legal or personal finance topics |

| Series | Host | Format | Cadence | What it is | Ends on |
|---|---|---|---|---|---|
| **The Monday Build** | Real Ali | Long-form, 8 to 15 min, with chapters | Weekly, Wednesday | The edited cut of Monday's live session: the business problem, the split, the build, the result | Business: 15 minute Split |
| **Build clips** | Real Ali | Shorts, 30 to 90 sec | 3 a week | The hook, the human-in-control moment, the result | Learner or business, by clip |
| **This Week in AI** | Avatar | Short, about 60 to 90 sec | Weekly (already in production) | Four stories, then the turn: all this is happening and you are still using ChatGPT to update Excel files. Invite to the Monday build. | Learner: Monday build |
| **The Split** | Avatar or real | Short, 60 sec | Every other week | One common workflow, tasks colored amber for people and blue for agents | Business: 15 minute Split |
| **Still Doing It By Hand?** | Avatar | Short, 30 to 60 sec | Every other week | The sarcastic line from the news show as its own series: one task teams still do by hand, then the agent version | Learner or business |
| **On the Road** | Real Ali | Short or 3 to 5 min | Around events | What leaders said at the show | Business |

"Still doing it by hand?" is the catchphrase. It is the sarcastic turn Ali already uses. Make it the recurring line across the avatar series, the channel banner and merchandise at shows.

The repo already has a weekly four-Short plan in `backend/src/services/weeklyLive/shorts/` with an AI news slot written for Ali's avatar. This series is that slot. Do not create a second plan for it. See the open decision on which channel is home for each Short.

## Weekly YouTube schedule

| Day | YouTube | Same file on LinkedIn |
|---|---|---|
| Mon | Short: tonight's build, the business problem | Mon afternoon |
| Tue | Short: build clip 1, the hook | Tue afternoon |
| Wed | Long-form: The Monday Build | Wed afternoon clip 2, cut from it |
| Thu | Short: This Week in AI | Thu afternoon |
| Fri | Short: build clip 3, the result | Fri afternoon |
| Sat | Short: The Split or Still Doing It By Hand? (alternating) | Sat afternoon |
| Sun | Short: next Monday's build teaser (optional) | Sun afternoon |

That is one long-form video and five or six Shorts a week. Metricool's 2026 study puts the best long-form cadence for views at two to four a week, so one is a floor set by the producer's time. Add a second long-form (a deep dive on one Split) when the pipeline is running.

## Disclosure and policy rules (the engine enforces these)

1. **Disclose the avatar on YouTube.** YouTube requires creators to disclose realistic altered or synthetic content, which includes a realistic AI likeness of a real person. YouTube states that disclosing does not limit a video's audience or its eligibility to earn. Mark every avatar video as altered or synthetic at upload. YouTube may also apply the label itself.
2. **Say it is an avatar.** On-screen or in the caption, on YouTube and LinkedIn: "Presented by my AI avatar." It fits the brand: the agent reads the news so the person can build. Check LinkedIn's current rule on labeling AI-generated video in R0 and follow it.
3. **Do not let the avatar series become a template farm.** YouTube's inauthentic content policy withholds monetization from mass-produced or repetitive videos that look templated with little variation, and its 2026 clarification added AI personas discussing sensitive topics such as health, finance and legal matters. Every episode needs its own stories, its own point of view and real commentary. Keep the avatar off those sensitive topics.
4. **Keep real Ali in the mix.** At least one video a week (the long build) is the real person on a real screen. Target no more than half of weekly videos led by the avatar.
5. **No invented facts in scripts.** News scripts cite the source of each story in the description. The same no-invented-specifics check applies to scripts as to posts.
6. **Ali approves every script and every finished video** before it publishes anywhere, the same as posts.

## The mechanism: brief, produce, approve, publish everywhere

This is the part that makes the existing pieces visible.

1. **Brief.** Each Friday the engine writes next week's production briefs for the video producer: one per planned video. A brief has the series, host (real or avatar), script or outline, the hook line, on-screen text, length, aspect ratio, the one next step, source links, and the due date.
2. **Script approval.** Ali approves or edits each avatar script before production starts. Nothing is recorded in his likeness from an unapproved script.
3. **Produce.** The producer makes the video with his own tools and uploads the finished master file to the brand's video library against the brief. The engine does not generate avatar video itself in this build.
4. **Package.** The engine writes the YouTube title, description with tracked links and chapters, tags, playlist, thumbnail brief, the disclosure flag, and the LinkedIn caption with business framing.
5. **Approve.** The finished video and its packaging go to Ali in the evening email and the Synapse tab, like any post.
6. **Publish.** LinkedIn publishes natively through the existing adapter. YouTube starts as a handoff: the producer or Ali uploads in YouTube Studio from the package and pastes the video URL back, and the engine records it. Direct upload comes later (see below).
7. **Track and learn.** Views, watch time and subscribers come back per video. Link clicks and leads tie to the video through its tracked links.

## YouTube publishing: start with handoff

Videos uploaded through the YouTube Data API by a project that has not passed YouTube's compliance audit are locked to private. So:

- **Phase A (now):** handoff. The engine produces the full package and a checklist. A person uploads and schedules in YouTube Studio and pastes the URL back. Use the existing handoff adapter pattern.
- **Phase B (after Ali decides):** apply for the YouTube API audit. Once it passes, add a YouTube publishing adapter that uploads, sets metadata, playlist and the synthetic media flag, and schedules. Until the audit passes, do not upload real content through the API.

Reading the channel's own statistics through the API is separate from uploading and can come earlier, subject to the scopes Ali approves.

## Requirements added

| ID | Requirement | Acceptance |
|---|---|---|
| BCE-37 | **YouTube channel account.** The brand has a YouTube channel recorded as a channel account. | Channel shows on the brand with its URL and status. |
| BCE-38 | **Series registry.** The content profile lists series with key, name, host, format, cadence, playlist and call to action. | Planner schedules episodes by cadence. Editing a series changes the next plan. |
| BCE-39 | **Production briefs.** Weekly briefs for the video producer, one per planned video, with due dates. | Briefs exist by Friday 3:00 PM Central. Running twice creates no duplicates. A brief with no approved script (avatar) is marked "waiting on Ali". |
| BCE-40 | **Producer role.** The producer can see briefs, upload masters against a brief, and see status. He cannot approve or publish. | Role enforced server side. Upload links the master to the brief. |
| BCE-41 | **Script approval.** Avatar scripts need Ali's approval before the brief is released for production. | No avatar brief is released from an unapproved or edited-after-approval script. |
| BCE-42 | **YouTube package.** For each video: title within the platform limit, description with tracked links and chapters (long-form), tags, playlist, thumbnail brief, disclosure flag, not made for kids. | Package passes the existing post copy check for YouTube. Avatar video without the disclosure flag fails validation. |
| BCE-43 | **Native cross-posting.** The same master is published natively to LinkedIn. A YouTube URL is never placed in a LinkedIn post body by the engine. | Validation rejects a LinkedIn draft whose body contains a YouTube link. |
| BCE-44 | **Avatar disclosure.** Avatar videos carry "Presented by my AI avatar" on screen or in the caption on every network. | Validation names the missing disclosure. |
| BCE-45 | **Handoff publish for YouTube.** Package, checklist and a field to paste the published URL back. | Slot is "published" only after a valid URL on the brand's channel is recorded. |
| BCE-46 | **YouTube metrics.** Views, watch time, average view duration and subscribers gained per video, stored as snapshots with their source. | Manual entry or import works first. API pull only with approved scopes. |
| BCE-47 | **Comment digest.** New YouTube and LinkedIn comments are listed for Ali once a day so he can reply himself. | Read only. The system never replies. |
| BCE-48 | **Mix guard for video.** At least one real-Ali video a week. Avatar-led share at or under the cap in the profile. No avatar video on a blocked topic. | Plan outside the caps is flagged. |
| BCE-49 | **Direct YouTube upload (Phase B).** A YouTube adapter, only after the API project passes the audit. | Not built until Ali confirms the audit passed. |

## What Ali and the producer do, weekly

| When | Ali | Producer | Engine |
|---|---|---|---|
| Fri | Approves avatar scripts for next week | | Writes briefs and scripts |
| Mon night | Runs the live build, taps moments | Records | Captures moments |
| Tue | | Cuts clips, starts the long-form | Suggests clips, drafts packaging |
| Tue to Sat | Approves each evening | Uploads masters, uploads to YouTube from the package | Publishes LinkedIn natively, tracks |
| Mon | Reads the scorecard | Reads the scorecard | Adjusts next week's plan |
