# 01. The plan in plain words

## The problem

Ali meets people at events and going business to business. A paper card gives them a name and a number. It does not show what he can do for their business, and it gives Ali nothing back. The earlier idea of running each new contact through the full Synapse build (interview, workflow analysis, employee builder, generated demo, Command Center) asked too much of someone he just met and was too heavy to run for every handshake.

## The answer

One light experience with two ways in.

| Direction | Who starts it | What they do | What Ali knows on arrival |
|---|---|---|---|
| They scan his card | The contact | Scan the QR code, answer one question | Nothing yet |
| He scans their card | Ali | Photograph their card, add a voice note | Name, company, title, what they said |

Both end at the same place: **Your AI Blueprint**, a short interactive view of one business problem handled by AI employees with people approving, and the return.

## The names

| Component | Name |
|---|---|
| Personal brand | Ali Muwwakkil |
| Methodology | Split the Work |
| Technology line | Powered by Synapse |
| Ali's private capture side | Synapse Connect |
| The light analysis engine | Synapse Express |
| Personalized result | Your AI Blueprint |
| Enterprise delivery | Colaberry Enterprise |
| Education | Colaberry Training |
| Public URL | `enterprise.colaberry.ai/ali` |

## Sales and intake are different things

| | Synapse Connect (this build) | Demo pilot (already built) |
|---|---|---|
| Purpose | Sales | Intake |
| Starts with | A scan, a photo or a voice note | Booking a demo pilot |
| Time asked of the person | Under a minute | An interview and a meeting |
| Record created | **Lead** | **Enterprise client** (intake row, Basecamp list, meeting) |
| AI work | One light analysis, reusable visuals | Research, interview, drafted pilot options |
| Full Synapse build, Command Center, project | Never | As the engagement requires |

A lead crosses from the left column to the right only by choosing "Build this with Ali".

## Lead sources

Ali sets up a **lead source** before he starts meeting people. It is either an event (a conference, a chamber meeting, a class) or a walk (a street, an office park, going door to door). There is also an always-on source for the QR code printed on the card.

Each source has its own QR code. Whoever scans it, and every card Ali photographs while that source is active, is attributed to it. Afterward he can see, per source: how many people, how many became leads, what they were interested in, and who to follow up with first.

## Design targets

| Target | Value |
|---|---|
| Time to understand who Ali is | 5 seconds |
| Time to see everything he offers | 10 seconds |
| Questions before value | 1 |
| Taps to see results | 2 |
| Time to the blueprint | 30 to 45 seconds |
| Contact details required to see it | None |
| Full Synapse builds started automatically | Zero |
| Ali's work per captured contact | One photo, one short voice note, one approval |
| Screen | Phone first, 390 px wide |

These are targets to check on real phones on conference Wi-Fi, not promises.

## What Ali offers on the card

Six things, all visible on the first screen, each opening its own short panel without leaving the card:

1. AI for your business (the discovery flow)
2. Become a Forward Deployed Engineer (Open House, Monday build, FDE training)
3. Book me to speak (keynotes, panels, workshops)
4. Train your team (corporate AI training)
5. See what we've built (published stories)
6. Partner with me

One relationship can hold more than one of these. The same person can be an enterprise lead, a speaking lead and a training lead, and the system records all of them while leading with the most relevant.

## What it is not

- Not a CRM. Leads live in the existing `leads` table and Admin leads pages.
- Not a campaign. Nothing is sent that Ali did not approve for that person.
- Not the full Synapse build. No project, repository, Command Center or generated demo.
- Not a contact scraper. It reads what a person hands Ali and what their own company publishes.
