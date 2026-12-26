# 05. Lead sources, and how a person becomes a Lead

## 1. Lead sources

A lead source answers one question about every lead: **where did Ali meet this person?**

| Kind | Example | Typical setup |
|---|---|---|
| `event` | DFW Business Leadership Summit | Name, city, date, audience, objectives |
| `walk` | Legacy West, 2027-01-12 | One tap: "Start a walk", then type the area |
| `meeting` | Coffee with a chamber board member | Name only |
| `standing` | Printed business card | Exists from day one. The default when nothing else is active. |

### Setting one up (on Ali's phone, under 20 seconds)

1. Open `/ali/connect`. The active source is at the top.
2. Tap it, then "New lead source".
3. Pick the kind, type the name. Everything else is optional.
4. Save. It becomes the active source and its QR code is one tap away.

"Start a walk" skips step 3: it asks only for the area and names the source from the area and today's date in Central time.

### Event settings (optional, used by conference mode)

| Setting | Example | What it changes |
|---|---|---|
| Audience | Business owners | Wording of the default card |
| Primary objective | Enterprise clients | Which offering leads on the card and in fit ratings |
| Secondary objective | Speaking engagements | Second emphasis |
| Follow-up preference | Review after event | Whether drafts wait for the evening or are offered at once |

### How attribution travels

| Path | How the source is known |
|---|---|
| Visitor scans a source's QR | The short code in the link |
| Visitor scans the printed card | The default source |
| Ali captures a card or voice note | The active source at capture time |
| Recipient opens a personalized card | The source on the contact |
| Lead goes to the demo pilot | The reference carries the lead, which carries the source |

Changing the active source never moves existing records.

### In Admin

- Admin leads: a lead source filter and a badge on each row.
- Lead detail: source name, kind, date, and how the lead arrived (scanned, exchanged, captured by Ali).
- The relationship to the existing registry (`LeadSource`, `EntryPoint`, lead source groups) is settled in R0. The proposal: one registry `LeadSource` row for the card as a property, one `EntryPoint` per arrival method, and `field_lead_sources` for the events and walks, because an event is not a website and the registry rows carry domain and signing fields that do not apply. If R0 finds that the registry can hold events cleanly and Admin leads already filters on it, use the registry and drop the new table.

## 2. Who becomes a Lead, and when

| Situation | Becomes a Lead? | When | Arrival method |
|---|---|---|---|
| Visitor opens the card and leaves | No | | |
| Visitor views opportunities and a blueprint, gives no details | No. A session is kept without identity. | | |
| Visitor taps Exchange and submits | Yes | On submit | `card_exchange` |
| Visitor asks for their blueprint by email | Yes | On submit | `card_blueprint` |
| Visitor taps "Build this with Ali" and submits the demo pilot form | Yes, and then an Enterprise client through intake | On the intake's own submit | `card_handoff` |
| Ali captures a card with an email and confirms it | Yes | On confirm | `captured_card` |
| Ali captures by voice with an email and confirms it | Yes | On confirm | `captured_voice` |
| Ali captures a contact with no email | Not yet. Kept as a contact, flagged with the reason. | When an email is added | |
| Recipient opens a personalized card | Already a lead | | |

"Completing the process" therefore means: the person gave a way to reach them, or Ali confirmed a contact he met in person.

## 3. The `createLead` call

All leads go through `connectLeadBridge`, the only caller of `createLead` in this feature. Proposed values, to be checked against `leadSchema` in R0:

| Lead field | Value |
|---|---|
| `name`, `email`, `phone`, `company`, `title` | As given or extracted and confirmed |
| `industry`, `employee_count`, `company_size` | When stated. Never inferred into these fields. |
| `source` | `synapse_connect` |
| `form_type` | The arrival method from the table above |
| `lead_source_type` | The repo's value for a person met in person. Check the existing values. |
| `source_id`, `entry_point_id` | The registry rows |
| `utm_source` / `utm_medium` / `utm_campaign` | `business_card` / `in_person` / the lead source slug |
| `interest_area` | The primary offering |
| `message` | The visitor's own answer. Never Ali's private note. |
| `consent_contact` | True only when the person ticked the updates box |
| `visitor_id` | The session's visitor |
| `pipeline_stage`, `status` | The repo's starting values for a new sales lead |

Things to confirm in R0 because the quick read flagged them:

- `publicLeadSchema` requires a phone. Card leads often have only an email. Use the schema that fits, and do not weaken the public form's rule.
- `createLead` auto-enrolls some leads in campaigns and skips others by source. **Card leads must not be auto-enrolled.** Use the existing skip mechanism.
- The Admin leads "source" filter historically filters `form_type`. Make sure the new values read well there.
- Lead source groups and priority tiers need an entry for `synapse_connect` so these leads sort sensibly for sales.
- `leads.estimated_roi` exists. Do not write the visitor-adjusted figure there unless Ali decides to (open decision 1).

The multiple-interest record (enterprise, speaking, training, FDE, partnership) lives on the contact and session and is mirrored to whichever lead fields the repo already uses for offers (`recommended_offer`, `secondary_offers`), if R0 confirms that is their purpose.

## 4. What a card lead does not trigger

- No `enterprise_intakes` row.
- No Basecamp list or to-dos.
- No calendar event.
- No project, repository, Command Center or generated demo.
- No campaign enrollment or automated sequence.
- No email of any kind without Ali's approval for that person.

The R1 gate checks this directly.

## 5. The hand-off to intake

"Build this with Ali" is the one bridge.

1. The card asks the backend for a hand-off. The backend stores a short-lived opaque reference tied to the session or card, and returns `/demo-pilot?ref={reference}`.
2. The demo pilot page, seeing a valid reference, prefills what the lead already gave and shows one line: "Your AI Blueprint comes with you."
3. The intake runs exactly as today. When it calls `createLead`, the same email matches the same lead.
4. The intake row stores the reference. Ali's intake brief gains a short section: the opportunity they explored and the inputs they set.
5. From here the person is an Enterprise client in Admin, Enterprise clients, under the existing intake rules.

Constraints:

- The reference holds no personal data in the URL.
- An invalid or expired reference changes nothing about the demo pilot.
- The intake directive's safety constraints stay in force for everything the intake sends. In particular it keeps return estimates out of client emails. The blueprint section in Ali's brief is internal.

## 6. Consent and courtesy

| Action | Needs |
|---|---|
| Ali sends one personal follow-up to someone he met | Ali's approval for that person |
| Adding the person to any recurring marketing | The person's own opt-in (`consent_contact`) |
| Recording what a recipient explores on their card | The disclosure on the card, and the switch left on |
| Keeping a card photo or voice audio | The retention period in the directive |

A contact can ask to be removed. The directive must describe how: delete the contact, card, photo and audio, and handle the lead under the repo's existing lead deletion practice.
