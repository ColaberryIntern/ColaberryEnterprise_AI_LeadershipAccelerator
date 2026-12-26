# 02. Requirements

Each requirement has an ID, a statement and acceptance criteria. "Visitor" is a person on the public card. "Contact" is a person Ali captured. "Recipient" is a contact opening their personalized card.

## A. Lead sources

**LS-1. Create a lead source.** Ali can create a lead source from `/ali/connect` on his phone with a name and a kind (event, walk, meeting). Optional: city or area, dates, audience, primary and secondary objective, follow-up preference.
- Creating a source with only a name and kind takes one screen and succeeds.
- A "Start a walk" shortcut creates a walk source named from the area and today's date in Central time.
- Slugs are unique. Creating the same name on the same date twice returns the existing source.

**LS-2. Active source.** Exactly one source is active for Ali at a time. Every capture he makes is attributed to it.
- The active source shows at the top of the capture screen and can be switched in two taps.
- When no source is active, captures use the always-on default and the screen says so.

**LS-3. QR per source.** Each source has its own QR code that opens `/ali` attributed to that source.
- Ali can show it full screen from his phone.
- The code carries only a short source code. It carries no personal data.
- An inactive or unknown code still opens `/ali`, attributed to the default source.

**LS-4. Source on every record.** Every session, contact, personalized card and lead created by this feature stores its lead source.
- A lead's source is visible on its Admin lead detail page and filterable in Admin leads.

**LS-5. Source results.** For a source, Ali sees: people who opened the card, blueprints viewed, contacts captured, leads created, interests by offering, drafts waiting, and the ranked follow-up list.

## B. Public card (they scan his card)

**PC-1. First screen.** `/ali` shows Ali's portrait, name, title, a one-line statement, Save contact, LinkedIn, Exchange, the six offerings and the business question, at 390 px wide, with the six offerings visible without scrolling.

**PC-2. Offerings.** Each of the six offerings opens a panel over the card. Closing it returns to the same scroll position. No panel requires contact details to read.
- The FDE panel shows the next Open House from the live schedule, or hides the date line when none is scheduled.
- The stories panel lists only published, public case studies. It never shows outside (internal only) case studies.

**PC-3. One question.** The visitor describes their business by typing or speaking. Speaking uses the phone's own dictation or a record button. No audio plays unless the visitor starts it.

**PC-4. Three opportunities.** Within the response-time budget the visitor sees what was understood (industry, size, place, problems raised) and three ranked opportunities.
- Opportunities the visitor raised come first, in the order they raised them, tagged "You mentioned this".
- The rest are tagged "Common in your industry".
- "I have a different problem" adds the visitor's own as the first card, tagged "You added this".
- If the industry is not recognized, the general business library is used and nothing claims an industry.

**PC-5. Response-time budget.** Three opportunities render within 4 seconds at the 95th percentile. If the model has not answered in 2.5 seconds, the deterministic matcher's result is shown. The screen shows what is being read while it waits. No bare spinner.

**PC-6. Blueprint.** Selecting an opportunity shows: the return as the largest element, switchable between dollars, hours, workdays and hours per week; three facts (time reduction, number of AI employees, number of human decisions); the workforce; Split the Work; the calculator; and the three actions.

**PC-7. Watch them work.** One tap plays the process: each AI employee lights up, does its step and shows its output. At each human decision the process stops until the visitor taps Approve. It ends with the time returned on that one item.
- It runs in about 15 seconds excluding the visitor's taps.
- With reduced motion set on the phone, steps change state without animation and the sequence still completes.

**PC-8. Calculator.** Four inputs: volume per week, minutes each today, hourly labor cost, share of time AI takes off. Every figure on the screen updates as an input moves.
- The figure is labeled as staff time recovered. The screen states that it is capacity, not cash savings or new revenue.
- Every figure can be traced to the four inputs on the same screen.

**PC-9. Exchange.** "Exchange" lets the visitor share details by photographing their own card, entering them, or giving a LinkedIn URL, and choose what they are interested in.
- They receive Ali's contact either way. Theirs is stored only when they tap Exchange.
- A separate, unchecked box asks whether they want occasional updates. Follow-up about their own request does not depend on it.

**PC-10. Get my AI Blueprint.** The visitor can save the blueprint to a private link and optionally have it emailed. Email is optional for the link and required for the email.

**PC-11. Build this with Ali.** Opens the demo pilot with a reference to this blueprint. See HO-1.

**PC-12. No account, no wall.** Nothing in PC-1 to PC-8 asks for a name, email or phone.

## C. Capture (he scans their card)

**CA-1. Private.** `/ali/connect` requires an authenticated admin with the right section permission. It can be added to the phone's home screen.

**CA-2. Photograph a card.** Ali takes or picks a photo. The system extracts name, title, company, email, phone, website and address, and infers industry and location.
- Extracted fields are shown for review with Confirm and Edit before anything is saved as a contact.
- Low-confidence fields are marked. Nothing is guessed silently.
- The photo is validated by content, size-capped, and stored on the uploads volume.

**CA-3. Voice or typed note.** Ali can add a private note by voice or typing. It is transcribed, shown and editable.

**CA-4. Voice-only capture.** Ali can describe a person with no card ("I just met Sarah Johnson, director of operations at..."). The system builds the contact from the transcript and flags missing or ambiguous fields.

**CA-5. Duplicates.** Before saving, the system checks existing leads and contacts by email, then by phone, then by name plus company, and offers to attach to the existing record.

**CA-6. Other capture methods (later).** Conference badge, LinkedIn URL, email signature, contact import. Listed in R6.

## D. Prepare, review, send

**PR-1. Prepare.** One tap starts research and drafting for a confirmed contact. It runs in the background so Ali can capture the next person.

**PR-2. Evidence order.** Inputs are used in this order: what the contact told Ali; verified facts from their card and their own website; existing relationship history; industry patterns; model hypotheses.

**PR-3. Provenance.** Every statement about the contact on Ali's review screen is tagged with its origin: "He told you" or "She told you", "From the card", "From their website" with the page kept, or "Assumption".

**PR-4. Fit.** The review screen rates each of Ali's offerings for this contact (high, possible, low) from job title, stated interests and notes, using the mapping in `06_EXPERIENCE_SPEC.md`.

**PR-5. Draft follow-up.** A subject and body in Ali's voice, editable, referring only to what was actually discussed.

**PR-6. Preview.** Ali can open the exact card the recipient will see before approving.

**PR-7. Approve and send.** One tap sends the follow-up with the private link. Editing after approval clears the approval. A second tap never sends twice.

**PR-8. Save for later.** The draft waits in the source's follow-up list.

## E. Personalized card

**PZ-1. Private link.** `/ali/p/{token}` with an unguessable token, `noindex`, expiring after the period Ali sets (default 90 days). An expired or unknown token shows the standard `/ali` card.

**PZ-2. Content.** Greets the recipient by first name, names where they met, names their company, lists three prepared opportunities, and offers the other ways to work together with the most relevant first.
- The recipient does not have to describe their business.
- Selecting an opportunity opens the same blueprint as PC-6 to PC-8.
- It contains nothing from Ali's private notes beyond the topics the recipient raised, and no ratings or scores.

**PZ-3. Disclosure.** If engagement is recorded, the card says so in plain words and has a switch to turn it off. With it off, only the fact that the link was opened is kept.

## F. Leads

**LD-1. Who becomes a Lead.** See the table in `05_LEAD_SOURCES_AND_LEAD_FLOW.md`. In short: a visitor who exchanges, asks for their blueprint by email, or taps "Build this with Ali"; and a captured contact with an email address once Ali confirms them.

**LD-2. Through `createLead` only.** Every lead is created or matched through the existing service, with the source fields in `05_LEAD_SOURCES_AND_LEAD_FLOW.md`.

**LD-3. One person, one lead.** The same email arriving twice, by any route, attaches to the same lead.

**LD-4. No intake side effects.** Creating a card lead creates no `enterprise_intakes` row, Basecamp list, calendar event, project or campaign enrollment.

**LD-5. History.** Each meaningful step is written to the lead's activity history with the lead source: card opened, opportunities shown, blueprint viewed, exchanged, follow-up sent, personalized card opened.

**LD-6. Multiple interests.** A lead records every offering the person showed interest in, with one marked primary.

## G. After the event

**AE-1. Results.** For the active or any past source, Ali sees the counts in LS-5 and a ranked follow-up list with a recommended action per contact.

**AE-2. Ranking.** The priority score is computed by code from stated rules (fit, stated problems, seniority, engagement) and can be explained per contact.

**AE-3. Engagement briefing.** Where the recipient allowed it, Ali sees which opportunity they explored, whether they ran the workforce, changed the numbers or asked for their blueprint, and a suggested next step.

## H. Hand-off to intake

**HO-1. Build this with Ali.** Opens `/demo-pilot` with an opaque reference. The intake form is prefilled where the lead already gave details, the resulting intake attaches to the same lead, and Ali's intake brief includes the blueprint they viewed.
- Without the reference the demo pilot behaves exactly as it does today.
- No change to the intake's own steps, emails or safety constraints.

## I. Non-functional

**NF-1. Flag.** One feature flag, off by default. Off means the routes do not exist.

**NF-2. Idempotency.** Every write is safe to repeat.

**NF-3. Rate limits.** Public endpoints are rate limited per IP in line with the existing lead endpoints. Model calls per session are capped.

**NF-4. Cost guard.** One model call per visitor answer, one per captured card, one research pass per prepared contact. A daily cap with a clear fallback to the deterministic matcher.

**NF-5. Accessibility.** Keyboard focus is visible, controls have names, color is never the only signal for AI versus human steps, and reduced motion is respected.

**NF-6. Observability.** Structured log lines for each step, named and listed in the directive, with a correlation id per session and per contact.

**NF-7. Retention.** Card photos, voice audio and raw transcripts have a retention period and a delete path, written in the directive.

**NF-8. Copy rules.** The copy rules in the prompt apply to every string, email and seed row.
