# 07. Open decisions

Only Ali can answer these. Each has a recommended default so the build is never blocked: if Ali has not answered by the time a release needs it, Claude Code uses the default, says so in the session log, and keeps the choice easy to reverse.

| # | Decision | Recommended default | Why it matters |
|---|---|---|---|
| 1 | **Return figures in front of prospects.** `directives/run-enterprise-intake.md` says ROI estimates are internal and never appear in client copy. The card puts a return figure at the center. | Allow it on the card only, as "staff time recovered", always with the four inputs visible and adjustable on the same screen. Never in any email. Record this as a stated exception in the new directive and leave the intake rule unchanged. | It is a governance rule already in the repo. An exception should be written down, not assumed. |
| 2 | **Where lead sources live.** Reuse the `LeadSource` and `EntryPoint` registry for events and walks, or add `field_lead_sources`. | Add `field_lead_sources`, linked to one registry row for the card. Decide finally in R0 after reading how Admin leads filters today. | Decides whether sources show up in existing filters without extra work. |
| 3 | **Who can use `/ali/connect`.** | Ali only at first, through an admin section permission that can later be granted to others. | Private notes and scores live there. |
| 4 | **Tracking what a recipient explores.** | On, with the plain-words disclosure and the switch on their card. With the switch off, keep only "opened". | The line between useful follow-up and feeling watched. |
| 5 | **How long a personalized link works.** | 90 days, then it shows the standard card. | Old links to prepared content should not live forever. |
| 6 | **How the follow-up is sent.** From Ali's own mailbox, or from the platform's email service with his signature. | The path the repo already uses for approved emails as Ali. Claude Code reports which that is in R0. | Deliverability, and whether replies land in his inbox. |
| 7 | **Texting a link at the event.** | Not in this build. Email only. | Texting needs its own consent rules and possibly a paid service. |
| 8 | **AI model class and daily cost cap.** | The repo's current default class through the instrumented client, one call per visitor answer, with a daily cap that falls back to the matcher. Numbers proposed in R0. | Cost at a busy event, and a governance boundary in `CLAUDE.md`. |
| 9 | **Reading company websites.** | Only the contact's own company site, a few pages, only after Ali confirms the contact. Nothing else is looked up. | Keeps research to what the person would expect. |
| 10 | **Card photos and voice audio retention.** | Photos 90 days. Audio deleted once the transcript is confirmed. | Personal data held for no longer than it is useful. |
| 11 | **Default hourly labor cost.** | 30 dollars, shown and adjustable. Per-industry defaults later if Ali supplies them. | It drives the first number a visitor sees. |
| 12 | **The industry library's numbers.** Every default (volume, minutes, share of time recovered) in `seed/industry_library.json` is an illustrative starting value written for the demo. | Ali or a delivery lead reviews all thirty before R2's gate. Replace any he would not defend in a meeting. | These are the first figures strangers will see with his name on them. |
| 13 | **Portrait.** | Ali supplies one editorial-quality photo. Until then, initials. | The first three seconds of the card. |
| 14 | **LinkedIn URL and contact card details.** | Ali supplies the profile URL and the phone, email and title to put in the vCard. | Save contact and LinkedIn buttons. |
| 15 | **Stories shown on the card.** | Published, public case studies only, filtered by industry, newest first. Hide the panel's list when none match. | Outside case studies are internal only by an existing decision. |
| 16 | **The word "free".** The spec says "free Open House". The repo's client copy rule bans the word. | Do not use it. "Reserve my seat." | Consistency with existing rules. |
| 17 | **Leads with no email.** | Keep as a contact, not a lead, until an email is added. | `leads` is unique on email. |
| 18 | **Campaign enrollment.** | Never automatic for card leads. A person joins recurring updates only by ticking the box themselves. | Ali's relationship with someone he just met. |
| 19 | **Where "Synapse Connect" appears in Ali's Synapse tabs.** | Web first at `/ali/connect`. A Synapse tab later if wanted. | Scope. |
| 20 | **Second personal brand line.** The card says "Powered by Synapse". The brand engine uses "Split the Work". | Keep both as in the reference: "Split the Work" names the method on the blueprint, "Powered by Synapse" closes the card. | Naming consistency across what Ali publishes. |
