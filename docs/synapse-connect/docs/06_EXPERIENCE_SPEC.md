# 06. Experience spec

The reference page `reference/business-card-experience.html` is the approved target. This file names what must carry over and the rules behind what the reference shows. Where this file and the reference disagree on wording, the reference wins. Where they disagree on behavior, ask.

## Look

| Element | Direction |
|---|---|
| World | One dark theme: a Colaberry blueprint at night. Deep ink derived from Berry Blue, a faint grid. |
| Action color | Cherry Red, used for the one primary action on a screen |
| AI work, finished work, money | Leaf Green |
| Human decisions | Amber, with a dashed square node so shape carries the meaning too |
| AI employees | Berry Blue (lightened for contrast on dark), round nodes |
| Display type | Roboto Serif, large, sentence case |
| Body | Roboto |
| Figures | Roboto Mono, tabular |
| Icons | RemixIcon. No emojis anywhere. |
| Motion | Only in answer to an action, plus the status dot. Reduced motion respected. |

Rules: one dominant idea per screen. No walls of text. No bare spinner where progress can be shown. No more than three recommendations. No registration before value. No audio the visitor did not start. Every figure explainable on the same screen. Every AI employee has a named responsibility. Every human approval is visible.

Ali's side uses the same theme with an amber line under the top bar and the label "Synapse Connect, private", so the two sides are never confused.

## Public card

### Screen 1: Discover Ali

Top bar: Colaberry logo, status "AI systems online".

In order:
1. Portrait, name, "Managing Director and Forward Deployed Engineer".
2. "I build AI systems. I teach people how to build them. I speak about how they are changing the way we work."
3. Three buttons: Save, LinkedIn, Exchange.
4. "How can I help you?" with six tiles in a three-by-two grid, all visible on the first screen at 390 by 760: AI for your business, Become an FDE, Book me to speak, Train your team, See what we've built, Partner with me.
5. The question panel: "What could AI do for your business?", "Tell me what you do. I'll show you what's possible.", a text box with a mic button, a single scrolling row of industry examples ("Or try one:"), and the button "Show my opportunities".
6. "Powered by Synapse".

### Offering panels

| Tile | Panel content | Action |
|---|---|---|
| AI for your business | Moves focus to the question | |
| Become an FDE | "Don't just use AI. Learn to build the systems businesses need." The six-step path: Open House, Live AI build, FDE training, Portfolio projects, Internship experience where eligible, Career preparation. Next Open House from the live schedule. | Reserve my seat. Explore FDE training. Join the Monday build. |
| Book me to speak | "Bring the future of work to your audience." Keynotes, panels, workshops. The six talks below. | Invite Ali to speak |
| Train your team | Six programs below | Design training for my team |
| See what we've built | Published stories as before and after, filterable by industry | Browse all stories |
| Partner with me | Six partnership kinds as chips, contact field | Start the conversation |

Talks: Split the Work: what humans should keep and AI should handle (executives). Get Your Mondays Back (professionals). Your Next Employee Could Be an AI Agent (business owners). The Rise of the Forward Deployed Engineer (technology and careers). From AI Experimentation to Measurable ROI (leadership teams). Trust Before Intelligence (enterprise leaders).

Training: Executive AI strategy. Department-specific AI workshops. Human and AI task design. AI agent development. Forward Deployed Engineer development. Responsible AI implementation.

Partnerships: Technology partnerships. Government contracting. Workforce development. Educational partnerships. Joint ventures. Referrals and implementation.

Each action submits a short inquiry that creates or updates the lead with that interest. None of them starts an automated sequence.

### Exchange panel

"Let's stay connected." Four ways to share: photograph my business card, share my contact details, share my LinkedIn profile, enter my information. Interests as chips: AI for my business, Corporate training, Public speaking, Becoming an FDE, Partnerships, Just staying connected. Button: "Exchange information". Line beneath: "You get Ali's contact either way. Yours is shared only when you tap Exchange."

### Screen 2: Your opportunities

1. The visitor's own sentence, quoted, with the understood words highlighted.
2. Small facts appearing one at a time: industry, size, place, each problem raised.
3. "I found 3 opportunities" and the basis line.
4. Three ranked cards: rank, title, tag, one-line description, the range of staff time a year.
5. "I have a different problem".
6. "Illustrative estimates of staff time recovered. Open any one to see and change the assumptions."

**Ranking rule.** Opportunities the person raised come first, in the order they raised them. The remaining library opportunities for the industry follow, ordered by default annual return. Exactly three are shown. A custom problem goes first.

**Range on a card.** `low = 0.65 x annual`, `high = 1.25 x annual`, each rounded to the nearest thousand dollars, where `annual` uses the library defaults. The range signals that the starting inputs are a guess.

### Screen 3: Your AI Blueprint

1. Breadcrumb: industry (or company on a personalized card) and opportunity.
2. The return, very large, in Leaf Green. Beneath it the label and the inputs in one line ("60 estimates a week, 45 minutes each, at $30 an hour"). A four-way switch: Dollars, Hours, Workdays, Per week.
3. Three facts: percent less time on each one, 4 AI employees on the job, 2 decisions stay with you.
4. "Meet your AI workforce" with the button "Watch them work".
5. The process as a vertical line of eight nodes: incoming item, AI employee, AI employee, your decision, AI employee, your decision, AI employee, result.
6. After a run, a result line: "That was one of 60 this week. Today each takes 45 min of staff time. With this team it takes about 18 min, spent on the two decisions that matter."
7. "Split the Work": two columns, "AI employees do" and "Your people keep".
8. "Adjust your numbers": four sliders and a five-row table.
9. Actions: Get my AI Blueprint. Build this with Ali. See the other opportunities.

**Return model** (the only source of figures):

```
hours_all   = per_week x minutes_each / 60 x 52
current     = hours_all x hourly_rate
recovered   = current x recovery
remaining   = current - recovered
hours       = hours_all x recovery
workdays    = hours / 8
per_week    = hours / 52
```

Default hourly rate 30. Slider ranges: volume 1 to 400, minutes 2 to 240, rate 15 to 150, recovery 20 to 80 percent in steps of 5. Check: 60 a week, 45 minutes, 30 an hour, 60 percent gives 1,404 hours and $42,120.

The screen says: "This is staff capacity, not cash savings or new revenue. Those are sized together in a discovery call." Do not show revenue figures. Nothing in the library supports them.

**Watch them work sequence.** About 1.5 seconds per AI step. The item arrives. AI employee 1 works and shows its output. AI employee 2 works and shows its output. The line stops at "Your decision" with an Approve button, and nothing moves until the visitor taps it. AI employee 3. Second decision, second tap. AI employee 4. Result: minutes back on this one. The return figure pulses and recounts. Finished AI nodes turn green, decisions stay amber.

The visitor pressing Approve is the point of the whole card: they feel that the people stay in control.

**Workflow pattern.** Every library opportunity uses the same eight-node shape with its own names, verbs and outputs. This is deliberate: one set of visual components renders all thirty, and new opportunities are data, not code. "Your people keep" is always the two approval points plus "Handle the exceptions" and "Own the relationship".

## Personalized card

1. Portrait, name, title.
2. "Great meeting you, James." Then: "I enjoyed our conversation at the DFW Business Leadership Summit. I put together a few ideas for how AI could help Richardson Construction Group."
3. Save, LinkedIn, Reply.
4. "Prepared for" and the company name, then three ranked opportunities tagged "We talked about this" or "Common in construction". "Pick one to watch how it could work." "I have a different challenge".
5. "More ways we can work together": the other offerings, most relevant first, with a short reason where there is one ("For your business association").
6. The disclosure: "Ali can see which ideas you open, so his follow-up is useful to you." with a switch.
7. "Prepared by Ali Muwwakkil, Colaberry".

Selecting an opportunity opens the same blueprint, with the company name in the breadcrumb. The starting inputs come from what the contact said when they gave numbers, otherwise from the library.

## Ali's side

### Capture

"Who did you meet?" The active lead source with "Conference mode on" when it is an event. Six tiles: Scan business card (primary), Record meeting notes, Add contact, Paste LinkedIn URL, Show my QR code, Scan their QR code. Today's counts for the active source: connections, experiences sent, interested. "See today's results".

### Contact identified

The photo, then the extracted fields appearing: name with title and company, industry, place, "Website, email and phone captured", duplicate check result. Confirm and Edit. "What did you discuss?" with a mic and a text box. "Prepare his experience" (or "her", or "their" when unknown). Beneath: "That is all you do. Research, the card and your follow-up are drafted for you."

### Review and send

Five progress lines ticking as the work completes. Then:
- "Ready to connect", name and company.
- What is known, each line tagged: "He told you" (green), "From his card" (blue), "From their website" (blue), "Assumption" (amber).
- "Where you can help": the four offerings rated High, Possible or Low, shown as a bar plus the word.
- "His card includes": six checks.
- "Your follow-up": To, Subject, editable body.
- Preview his card. Approve and send. Save for later.
- "Nothing reaches James until you approve it."

**Fit by role** (starting rules for `offeringFit`, adjusted by stated interests, which always win):

| Person | Lead with | Then |
|---|---|---|
| CEO, owner, president | Enterprise return | Executive AI strategy |
| Operations director | Workflow automation | Team training |
| Sales director | Follow-up and pipeline | Sales AI agents |
| Conference organizer | Speaking | Live AI demonstrations |
| Chamber or association leader | Keynotes and workshops | Member AI assessments |
| HR director | Workforce development | Corporate training |
| College administrator | FDE education partnerships | Guest speaking |
| Technology professional | FDE career path | Open House |
| Consulting firm owner | Implementation partnerships | Joint delivery |
| Government official | Government capabilities | Workforce training |
| Investor | Business model and technology | Strategic partnership |

**Follow-up email pattern:**

```
Subject: James, three ideas for Richardson Construction

James,

Great meeting you today. I kept thinking about our conversation around change orders and estimating.

I put together a short interactive page showing a few ways AI could help your team. You can watch the AI employees work together and adjust the numbers yourself.

[private link]

My contact details are there too. Let's stay connected.

Ali
```

It names only topics the contact raised. It carries no figures. It follows the voice rules for emails as Ali in root `CLAUDE.md`, and the real signature appears exactly once.

### After the event

"Today's networking results" for the source: contacts, enterprise, speaking, training, partners, AI ideas, drafts ready, priority. A briefing card when someone engaged: who, what they explored, one suggested action. "Who to follow up with first": score, name, interest, action. "Review priority contacts". "Review the drafts".

**Priority score** (0 to 100, computed by code, reasons stored and shown on tap):

| Factor | Weight |
|---|---|
| Fit of the lead source's primary objective to this contact | 30 |
| Problems the contact stated that the library covers | 25 |
| Decision-making seniority from title | 20 |
| Engagement with their card, when shared | 15 |
| More than one offering fits | 10 |

## Opportunity selection weights (for the model-assisted path)

When the analyzer has more candidates than three, order by:

| Factor | Weight |
|---|---|
| Directly stated by the person | 35 |
| Potential return at library defaults | 25 |
| Industry relevance | 15 |
| Alignment with an active service offering | 15 |
| Ease of implementation | 10 |

Stated problems still always come first. The weights order the rest.

## The physical card

Front, dark: "Ali Muwwakkil", "Managing Director and Forward Deployed Engineer", "AI systems | Education | Public speaking", Colaberry logo.

Back, light: "What could AI do for your business?", "Find out in 45 seconds.", QR code, "Scan to experience it", "Powered by Synapse".

The printed QR points at the default source. Do not print a source-specific code on cards.
