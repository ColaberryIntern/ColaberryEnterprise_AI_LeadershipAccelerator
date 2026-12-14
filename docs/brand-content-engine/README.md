# Brand Content Engine: build package

Prepared for Ali, 2026-12-10. Target repo: `ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator`.

This package tells a Claude Code session how to add a personal-brand content system to Colaberry Enterprise. The system suggests, drafts and (after Ali approves) publishes two LinkedIn posts a day for a new brand, turns the Monday build session and the existing video backlog into business-facing posts, and tracks which posts produce leads.

## How to use it

1. Unzip. Copy the whole `brand-content-engine/` folder into the repo at `docs/brand-content-engine/`.
2. Open a Claude Code tab on the repo (your Synapse tab is fine).
3. Paste the contents of `CLAUDE_CODE_PROMPT.md` as the first message.
4. Claude Code runs Release 0 (read and design, no code) and stops for your approval before building.

## What is in here

| File | What it is |
|---|---|
| `CLAUDE_CODE_PROMPT.md` | The prompt to paste. Start here. |
| `docs/01_PLAN.md` | The whole plan in plain words: brand, twice-daily cadence, video, approval, tracking. |
| `docs/02_REQUIREMENTS.md` | Numbered requirements with acceptance criteria. |
| `docs/03_ARCHITECTURE.md` | What already exists in the repo to reuse, and what is new. |
| `docs/04_BUILD_PHASES.md` | Releases R0 to R5, stories, order, approval gates. |
| `docs/05_CONTENT_SYSTEM.md` | Voice, pillars, the 14-slot week, video repurposing rules, drafting rules. |
| `docs/06_TRACKING_AND_LANDING_PAGE.md` | How the landing page and tracked links measure leads. |
| `docs/07_OPEN_DECISIONS.md` | Decisions only Ali can make. Answer these before or during R0. |
| `docs/08_YOUTUBE_AND_AVATAR.md` | The YouTube channel, the avatar series, the producer workflow, disclosure rules. |
| `seed/brand_profile.json` | Starting brand profile (voice, pillars, CTAs, rules). |
| `seed/weekly_slots.json` | The 14 weekly slots as data. |
| `reference/brand-playbook.html` | The research and strategy page this system implements. |

## Two things to know before you start

- **Most of the plumbing already exists.** The repo already has brands, a composer, an approval workflow, a publishing queue and a LinkedIn adapter that posts text, images, documents and video as a member. This build adds a planner, a personal brand, video repurposing, approve-by-email and lead tracking on top. It should not rebuild any of that.
- **The existing-system map was made from a quick read** of the repo at commit `fad55294` (2026-12-10). Claude Code is told to verify every path and to trust the repo over this package where they disagree.
