# 06. Tracking and the landing page

## Ali's question: do I need a landing page to track personal activity?

Yes, one page. Here is why and how it works.

LinkedIn shows how much attention a post got. It does not show which post led to a business conversation. To know that, each post needs its own link to a page you control. The page records the visit, and the form on it turns the visit into a lead that remembers which post it came from.

```
Offer post on LinkedIn, YouTube description, or profile link
   |  unique tracked link (one per post or video)
   v
Short link service  --> counts the click, adds UTM tags
   v
Ali's landing page  --> records the visit against that link
   v
Booking or intake form --> creates a lead with the post recorded
   v
Results view and weekly scorecard: clicks, leads, booked calls, by post
```

The repo already has the two hard parts: a tracked link service with short codes, UTM fields and click counts, and a landing page builder with visitor tracking. This build connects them to posts.

## The page

One page for the brand, built with the existing landing page builder.

| Section | Content |
|---|---|
| Top | Who Ali is, the one line, a short video |
| The method | Map, Split, Rebuild, Redeploy with the diagram |
| Watch a build | The latest Monday session clip and the next session date |
| Two doors | "Learn to build this" (Monday session) and "Have us build it" (the AI interview at /demo-pilot) |
| Form | Name, work email, company, role, the workflow they want to fix. Or the booking widget already in use. |
| Proof | Only items cleared for public use |

The page follows the brand rules: no em-dashes, no emojis, no "free", no placement claims, no implied partnerships.

Domain is an open decision (`07_OPEN_DECISIONS.md`). A page under an existing Colaberry domain works for tracking on day one.

## Tracked links

One `TrackedLink` per offer post variant, per YouTube video, and one for the profile. UTM scheme:

| Field | Value | Example |
|---|---|---|
| `utm_source` | network | `linkedin`, `youtube` |
| `utm_medium` | placement | `organic_personal`, `video_description`, `pinned_comment`, `profile` |
| `utm_campaign` | brand slug and ISO week | `workflow-architect-2027w03` |
| `utm_content` | slot or series, pillar, format | `tue-pm_build_video`, `this-week-in-ai_ep12` |
| `utm_term` | content item short id | `ci_8f3a2c` |

The destination is the landing page, or the Monday session registration page when the post's call to action is for learners. The variant's `tracked_link_id` ties the link to the post.

## Where the link goes

LinkedIn holds back posts that send people off the platform. Earlier advice was to put the link in the first comment, but some 2026 analyses report that workaround is now held back too. The sources disagree, so the default is conservative:

- **Most LinkedIn posts carry no link.** They end with nothing, a question, or "the full build is on my channel, link on my profile". The profile's featured link is tracked (`utm_content=profile`).
- **Offer posts carry the link** at the end of the post. At most three a week. These accept less reach in exchange for a measurable click.
- **YouTube carries links on every video**: in the description, the pinned comment and the end screen. Links cost nothing there, so this is the main source of tracked clicks.
- **First-comment placement is a test mode**, off by default. Run it for two weeks against end-of-post on offer posts and keep whichever produces more clicks per view. Confirm first that the member scope allows a comment on the member's own post.

Because many visitors will arrive with no tracked link, the form asks one optional question: "What brought you here?" with choices for LinkedIn, YouTube, an event, a referral and other. Self-reported source is stored next to tracked source and never overwrites it.

## Attribution

- A visit that arrives through a tracked link is stored against that link.
- When the visitor submits the form or books, the lead records the brand, the first content item that brought them, and the last one.
- A lead with no tracked visit is shown as "direct or unknown". The system never guesses.
- Booked calls and later deals inherit the lead's first and last content item, so the scorecard can show revenue by post over time.

Use the existing attribution layer and visitor to lead linking. Add content item as a dimension. Do not build a second attribution system.

## Engagement numbers

Impressions, reactions, comments and shares live on LinkedIn.

| Route | Status | Notes |
|---|---|---|
| LinkedIn member post analytics API | Not available today | Needs a scope the app does not request and likely LinkedIn's approval. Open decision. |
| Import LinkedIn's own analytics export | Build in R4 | Ali uploads the file weekly. Rows match to posts by post URN or URL. |
| Manual entry | Build in R4 | Quick form in the Results view for the top posts. |

Every stored number carries its source. Nothing is estimated or filled in.

## The weekly scorecard

Sent Monday 7:00 AM Central.

| Line | Meaning |
|---|---|
| Planned, approved, published, missed | Is the system running and is Ali keeping up |
| Clicks by post and by video | Which posts and videos made people act |
| YouTube views, watch time, subscribers gained | Is the library growing and being watched |
| Leads and booked calls by post | Which posts made business |
| Top pillar and top format | What to do more of |
| Open slots next week | What the system needs from Ali |
| What the planner changed and why | So the learning is visible |

The measure that matters is conversations and booked calls by post. Likes are context.
