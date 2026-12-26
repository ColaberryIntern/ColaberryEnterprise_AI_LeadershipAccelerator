# Synapse Connect: build package

Prepared for Ali, 2026-12-24. Target repo: `ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator`.

This package tells a Claude Code session how to add Ali's two-way business card to Colaberry Enterprise. It is the sales process. A person scans Ali's card (or Ali scans theirs), sees three AI opportunities for their business, watches an AI workforce do the work with a person approving, and sees the return. Everyone who completes it becomes a **Lead**, tagged with the **lead source** Ali set up for that event or that walk. The demo pilot stays the intake process: a lead becomes an Enterprise client only when they book through it.

## How to use it

1. Unzip. Copy the whole `synapse-connect/` folder into the repo at `docs/synapse-connect/`.
2. Open a Claude Code tab on the repo (your Synapse tab is fine).
3. Paste the contents of `CLAUDE_CODE_PROMPT.md` as the first message. If your Claude Prompt tab takes a zip, load this zip there and use `CLAUDE_CODE_PROMPT.md` as the prompt.
4. Claude Code runs Release 0 (read and design, no code) and stops for your approval before building.

## What is in here

| File | What it is |
|---|---|
| `CLAUDE_CODE_PROMPT.md` | The prompt to paste. Start here. |
| `docs/01_PLAN.md` | The whole plan in plain words: two directions, sales versus intake, lead sources. |
| `docs/02_REQUIREMENTS.md` | Numbered requirements with acceptance criteria. |
| `docs/03_ARCHITECTURE.md` | What already exists in the repo to reuse, what is new, tables, routes. |
| `docs/04_BUILD_PHASES.md` | Releases R0 to R6, stories, order, approval gates. |
| `docs/05_LEAD_SOURCES_AND_LEAD_FLOW.md` | How a lead source is set up, how a person becomes a Lead, and the hand-off to the demo pilot. |
| `docs/06_EXPERIENCE_SPEC.md` | Every screen, the copy, the opportunity ranking, the return calculation, the animation. |
| `docs/07_OPEN_DECISIONS.md` | Decisions only Ali can make. Answer these before or during R0. |
| `seed/industry_library.json` | Ten industries, three opportunities each, with the AI roles, human approval points and starting numbers the demo uses. |
| `seed/lead_source_examples.json` | The lead source kinds and three example sources (preview data only). |
| `reference/business-card-experience.html` | The approved interactive demo. Open it in a browser. It is the visual and behavioral target. |

## Three things to know before you start

- **This is sales, not intake.** The card flow creates a row in `leads` and nothing else downstream. It never creates an `enterprise_intakes` row, a Basecamp list, a project, a Command Center or a Spine build. Those start only when the lead books through the existing demo pilot.
- **Most of the plumbing already exists.** The repo already has `leads` with `createLead`, a lead source and entry point registry, visitor sessions, activity logging, tracked links, the service catalog, the case study library, the demo pilot intake, an instrumented OpenAI client, image reading and transcription services, and a QR code dependency. This build adds a thin layer on top. It should not rebuild any of that.
- **The existing-system map was made from a quick read** of the repo at commit `367ca7a7` (2026-12-24). Claude Code is told to verify every path and to trust the repo over this package where they disagree.

## What the demo fakes

The reference page runs with no server. The business analysis is a keyword match against `seed/industry_library.json`, the card scan and voice notes are canned samples, James Richardson and every count and score are invented, and nothing is sent. The build replaces each of those with the real thing described in `docs/`.
