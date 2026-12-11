# 01. The plan

## Goal

Make Ali the recognized person for one idea (redesign the workflow so AI agents do the work and people stay in control) so that buyers who want custom AI built already know him before they start looking. The system does the production. Ali supplies ideas, judgment and replies.

## What changes from the first playbook

| Topic | First playbook | Now |
|---|---|---|
| Cadence | 1 post a day | 2 posts a day, 14 a week |
| Video | 1 slot a week | 6 to 7 slots a week, fed by the Monday build session and the backlog |
| Audience for Monday videos | Students in the program | Students and businesses with a problem to solve |
| Where it runs | By hand | Inside Enterprise, in the marketing and brand system, with a Synapse tab |
| Brand | Ali's profile only | A new brand record with its own voice, rules, accounts and landing page |
| Approval | Ali posts | System sends, Ali approves, system posts |

Why twice a day is reasonable: Buffer's analysis of 2M+ posts found the largest per-post reach lift at 11 or more posts a week, after controlling for account size. Fourteen a week is in that top band. The condition is that every post has a real idea in it, which is why the system drafts only from real source material and Ali approves each one.

## The brand

A new brand in the existing brand system, separate from the Colaberry Training and Colaberry Enterprise brands, owned by Ali.

- Working name: **The Workflow Architect** (final name is Ali's call, see `07_OPEN_DECISIONS.md`).
- One line: "I redesign how work gets done so AI agents do most of it and people stay in control."
- Named method: the **Human / Agent Split**. Map the tasks, Split them into agent and human, Rebuild the process, Redeploy the freed-up hours.
- Relationship to Colaberry: the personal brand earns attention and teaches the method. The two Colaberry products are separate and serve different buyers (see "The two Colaberry products" below). About four posts in five teach or show. About one in five names a Colaberry offer.

## The two Colaberry products

Get this right in every post, page and draft.

| | Colaberry Training | Colaberry Enterprise |
|---|---|---|
| Who buys | Individuals (B2C) | Companies (B2B) |
| What it is | We train people to build with AI | We build custom AI software and redesign workflows with the company |
| Who runs the result | The learner, building their own skills and projects | The company's own people run the redesigned workflow. We show them how to run it. |
| One line | "Learn to build with AI." | "We build it with you, your people run it." |
| Call to action | Join the Monday build session | Book a 15 minute Split |

Colaberry Training is not a talent or staffing supply for Enterprise clients. Never say or imply that Training provides the people who run a client's workflow. The client's existing team runs it.

## The engine, end to end

1. **Collect.** Source material flows into one ideas inbox for the brand:
   - The Monday build session: topic, plan, marked moments, recap, recording.
   - The video library: the existing promo videos and any other recordings.
   - Ali's quick captures: a typed note or voice note from the Synapse tab.
   - Shipped work: what was built this week, where Ali marks it shareable.
   - Events: shows on the calendar, before, during and after.
   - Results: what performed last week.
2. **Plan.** Each week the planner fills 14 slots (two a day) from the inbox according to the slot grid in `05_CONTENT_SYSTEM.md`. Empty slots are flagged, not filled with filler.
3. **Draft.** Each slot becomes a draft content item in Ali's voice, with the right format (text, multi-image, document carousel, video, poll), linted against the brand rules, with `[placeholders]` wherever a fact is missing.
4. **Approve.** Every evening Ali gets one email with tomorrow's two posts. Each has Approve, Edit and Skip. The same queue is in the Synapse tab. Approve schedules the post. Edit opens the composer. Skip frees the slot.
5. **Publish.** At slot time the existing publishing worker posts through the LinkedIn member adapter. Video is uploaded natively. The same file goes to YouTube (see `08_YOUTUBE_AND_AVATAR.md`).
6. **Track.** Offer posts and every YouTube description carry their own tracked link to Ali's landing page. Most other LinkedIn posts carry no link and point to the profile. Clicks, form fills and booked calls are tied back to the post or video.
7. **Learn.** A weekly scorecard shows what worked. The planner weights next week toward the pillars and formats that produced conversations and leads.

## Video in the mix

The Monday session is the main content source because it is real: something gets built every week.

- **One session feeds six posts** for the week: a promo before, a recap after, three clips, and a teaser for the next one.
- **Business framing.** Every video post answers four things: what business problem this solves, who has that problem, what the agent does and what the person keeps, and one next step. Student-only framing ("join the class") becomes "here is a problem your team has, watch it get solved, come build with us or have us build it".
- **Two audiences, one call to action per post.** Learners are pointed to the Monday session. Businesses are pointed to the 15 minute Split booking. Never both in one post.
- **The backlog.** Existing videos are ingested, transcribed, tagged by business problem, and re-cut as evergreen clips to fill the Saturday slot and gaps.

Details and rules are in `05_CONTENT_SYSTEM.md`.

## YouTube and the avatar

Ali gets his own YouTube channel, run by the same engine. LinkedIn is where buyers meet him, YouTube is the library that proves the work, and the landing page is where the conversation starts.

- **Two hosts.** Real Ali for builds and proof. His AI avatar for news, commentary and sketches. Every avatar video is disclosed.
- **Series.** The Monday Build (weekly long-form), build clips, This Week in AI (the existing avatar news show), The Split, and Still Doing It By Hand? (the sarcastic line as its own series).
- **One master file, posted natively to each network.** Never a YouTube link on LinkedIn.
- **The mechanism.** The engine writes briefs for the video producer, Ali approves scripts and finished videos, the engine packages and publishes, and results come back to the scorecard.

Full detail in `08_YOUTUBE_AND_AVATAR.md`.

## Do you need a landing page?

Yes. One page, and it does two jobs.

1. **It gives every post somewhere to send people**: who Ali is, the method, the Monday session, and a way to book a 15 minute Split.
2. **It is how you measure.** LinkedIn can tell you a post got attention. It cannot tell you which post produced a booked call. A unique tracked link on each post, pointing at a page you own, can.

The repo already has a landing page builder with visitor tracking and a tracked-link service with UTM fields and click counts, so this is mostly configuration. How it works is in `06_TRACKING_AND_LANDING_PAGE.md`.

## Rollout

| Release | Ali can do this when it is done |
|---|---|
| R0 Design | Review a design note and a clickable mock. Nothing is built yet. |
| R1 Brand and manual pipeline | See his brand, connect LinkedIn, approve a post in the Synapse tab and watch it publish. |
| R2 Planner and approve-by-email | Get tomorrow's two posts by email every evening and approve them from his phone. |
| R3 Video | See each Monday session turn into six posts, and backlog clips fill gaps. |
| R3Y YouTube and series | See weekly producer briefs, approve avatar scripts, and have each finished video packaged for YouTube and posted natively to LinkedIn. |
| R4 Tracking | See clicks, leads and booked calls by post, and a weekly scorecard. |
| R5 Learning and reach | Planner adapts to results. Event mode. Newsletter and other channels. |

## What stays human

The idea, the edit, the approval, every reply to a comment or message, and every sales conversation. The system never replies as Ali and never publishes without him.
