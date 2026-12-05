# CC-20261109-k2w7: the colon rule, and Maya's role per brand

Date: 2026-12-05. Branch `workstream/colon-label-repair`. One PR, one deploy.

Answering Ali, 2026-12-05: *"fix the colon-separated subject rule next - also where are the
automated controls I asked for. Also can you make sure this is in Colaberry training brand and I
need to be able to control her role becuase for Colaberry Enterprise, Maya will be a Business
Development Manager. In Hire.refactored.ai brand, she will be a recruiter so I need her to be
dynamic across all brands."*

Four asks. Two are code and are in this change. One was already built and is answered below
rather than rebuilt. One is blocked on a fact about the data, stated plainly.

---

## 1. The colon-separated subject rule: repaired, not refused

### What it was doing

`draftCopyGuards.voiceStyleIssues` refused any subject containing a colon, on two grounds
written into the file: that a refusal "costs almost nothing" at 4%, and that "which side of the
colon to keep is a judgment about meaning".

### Re-measured, both grounds failed

Production, 2026-12-05, read-only:

| Measurement | Value |
|---|---|
| Drafts rendered that day | 1,005 |
| Refused for a colon | **108 (10.7%)** |
| Accepted drafts containing a colon | **0 of 797** |
| Recoverable by a closed-label strip | **81** |
| Still refused after the strip | **27** |

10.7% is not "almost nothing". It was the single largest refusal reason in the pipeline. The
file's own doctrine is *"repair or refuse, decided by measurement rather than taste"*, and its
measurement (3 of 72 drafts, 2026-12-03) was stale by two days and an order of magnitude of
volume.

The second ground also failed on inspection. Grouping all 108, the left side is always a
category or progress label and the right side names the thing itself, which is what the brand
voice asks for:

- `Upcoming live event: My Boss Can't See That` wants to be `My Boss Can't See That`
- `Your first step: Welcome to Your AI Preview` wants to be `Welcome to Your AI Preview`

Top labels by count: Next step (16), Your next step (15), Your first step (14), Upcoming live
event (23 across two casings), Cohort activity, In the Community, Next lesson (4).

### What shipped

`repairSubjectLabel()` in `draftCopyGuards.ts`, applied in `renderDecisionDraft.ts`, under three
limits:

1. **A closed list.** Only `SUBJECT_LABELS`, ten entries, read off production and reviewable in
   one screen. An unknown label is still refused, so the next one appears as a refusal somebody
   reads rather than as silent surgery.
2. **The remainder must stand alone.** At least `MIN_SUBJECT_WORDS` (3) words, or the strip
   leaves a fragment that satisfies the colon rule and fails the voice anyway.
3. **The repaired subject re-enters every screen.** The repair runs *before* `validateSubject`,
   so the fact guard added on 2026-12-05, the banned-copy screen, the repetition check and the
   colon rule itself all read the repaired text. A strip that happens to produce a false
   progress claim or a banned word is refused on that ground. **A repair cannot launder a
   subject past a guard**, and that ordering is asserted against the renderer's source, because
   no unit call can observe it.

`voiceStyleIssues` is unchanged and is now the backstop: an unknown label, a second colon, or a
too-short remainder is refused exactly as before.

The original subject is recorded in `metadata.quality_gate.auto_fixed` as
`stripped a subject label: "<before>" -> "<after>"`, so a reviewer can tell a strip from a model
that simply complied.

---

## 2. "Where are the automated controls I asked for"

They are built and they are at:

**`https://enterprise.colaberry.ai/admin/agents/3d6fcebc-9366-495e-b0e9-ec996e222d47?tab=outbound`**

What is real code today:

| Control | Where | State |
|---|---|---|
| Capability dial (`off` / `shadow` / `review` / `live`) | Tools & access tab, `AgentGovernedCapabilities` | `sendEmail` = **review**. Raising needs Ali by identity; a note is mandatory |
| Per-message approval queue | Outbound tab, and the new sidebar link | 727 waiting |
| Pacing refusals | `outboundPacing.ts` | 5-minute gap, one person per 3 days, 25/day, 08:00-19:00 Central. **Enforced** (429 on refusal) |
| Copy auto-reject | `renderDecisionDraft` quality gate | Hard boolean. A failing draft never enters the queue |
| Confidence score | `outboundConfidence.ts` | Read-only by design. Gates nothing |
| Decision history | `mayaOutboundHistoryRoutes` | GET only, asserted by test |

**What is not built, and this is the honest part.** Ali asked for a score slider, the spacing
between sends, and the queue velocity, all settable. None of those are settable:

- The auto-approve threshold slider is rendered `disabled` and pinned at 100. **Nothing reads a
  threshold.** That is PR 2 of the three-step sequencing Ali himself chose ("Earn it: evidence,
  then shadow, then live"). PR 1, the evidence panel, shipped. PR 2, the shadow record that
  would show whether the confidence score predicts Ali's own decisions, **does not exist in the
  repo**: no module, no table, no migration.
- The four pacing numbers are hardcoded and each reports `settable: false`.
- `human_approval` is declared not-a-setting. Moving off per-message approval means retiring
  that invariant deliberately, not flipping a switch.

So the answer to "where are they" is: the dial, the queue, the pacing and the copy gate are
live and his to use. The three numbers he specifically asked to set are still prose, by the
sequencing he picked. Nothing in this change alters that, and nothing can send without a click.

---

## 3 and 4. Colaberry Training brand, and Maya's role per brand

### The per-brand role already existed and was already Ali's

`growthJourney/brandRoleService` has stored a per-brand role since 2026-11-22, with a GET/PUT
route (`/api/admin/growth-journey/brand-role`) and the `BrandRolePanel` screen. Defaults are
keyed by journey kind:

| Kind | Default title |
|---|---|
| `learner` | Enrollment Specialist |
| `business` | Business Development Specialist |
| `consulting` | Engagement Specialist |

**Measured on production 2026-12-05: no brand has ever had a role written.** Every brand is
showing its kind default.

So this was never a missing control. The control existed and **the email ignored it.**

### What the email was actually doing

Four lines under Maya's name, from two hardcoded places with no brand between them:

| Line | Source | Brand-scoped? |
|---|---|---|
| `Maya at Colaberry` | `explorerApproval.MAYA_SENDER.name`, frozen constant | No |
| `Director of Admissions` | `campaignEmailWrapper`, a ternary on the **from address** | No |
| `Colaberry Inc.` | literal in the wrapper | No (correct: one legal entity) |
| `enterprise.colaberry.ai` | literal in the wrapper | **No, and wrong** |

Explorer's population is Colaberry Training, whose site is `training.colaberry.com`. Every
Explorer email signed a Training learner over to the Enterprise site and gave Maya a title
chosen by which mailbox sent it. Neither could be changed without a deploy.

### What shipped

- `explorerIdentity.ExplorerBrandContext` gained `publicUrl`, from `brands.default_public_url`,
  riding the same lookup and cache as `brandName` so the two cannot drift. Only an absolute
  http(s) URL is carried; anything else is null.
- New `explorerGrowth/drafts/explorerSenderIdentity.ts` joins that URL to the brand's role
  title, cached for 60 seconds so Ali's edit appears within a minute and a 1,000-draft batch
  pays for one lookup.
- `campaignEmailWrapper` takes an optional `identity` and **escapes the title**, because it is
  now an operator-typed value becoming HTML.
- `explorerApproval.explorerEmailHtml` resolves and passes it.
- The renderer's last-resort subject fallback now names this brand instead of
  `'Colaberry Enterprise AI'`.

**A caller that passes no identity gets byte-identical output.** Asserted directly, not
inferred: the scheduler calls this at send time for every campaign email in the product with no
brand in hand, so a change here had to do nothing until asked.

### The line this deliberately does not cross

`brandRoleNoPromptLeak.test.ts` asserts that nothing on the Maya or agent surface, and nothing
that builds a prompt, imports `brandRoleService`. Its reason is sound: an operator-typed string
that reaches a prompt can rewrite an agent's persona. **That test stays green and unedited.**

A signature is not a prompt. The persona already instructs the model *"Do NOT add a sign-off
name or signature: Maya's signature is added automatically"*, so the block this feeds is
system-rendered chrome appended after the model is done. That is the "display and copy only" the
role service was built for.

It does widen where an operator-typed string appears, from an admin table to a real person's
inbox, so it is guarded at both ends: `stripRoleText` removes markup before storage and bounds
the title to 80 characters, and the wrapper escapes what it prints. The new test extends the
no-prompt-leak protection to the new module by name, closing for this hop the re-export-shim
hole the original test documents as left open.

### What is NOT fixed, and why

**Maya cannot be a Recruiter on Hire.refactored.ai today.** Two separate reasons, both facts
about the data rather than the code:

1. `refactored` (Refactored.ai) has **no journey programme**, so `getBrandRole` returns
   `no_programme` and there is nowhere to store a role for it. Three other brands are in the
   same state.
2. `ROLE_DEFAULTS` is keyed by journey kind, and the kinds are `learner`, `business` and
   `consulting`. There is no recruiting kind. A stored title overrides any default, so this
   only matters for what a brand starts as, not what it can be set to.

Creating a journey programme for Refactored.ai is a data decision about a brand that may be a
different product in a different repo, so it is not guessed here. **Ali's call.**

Likewise `Business Development Manager`: the Colaberry Enterprise default is "Business
Development **Specialist**". With this change, changing it is editing a field on the role panel.
It is not changed here because it is his wording to set, and the store is empty for every brand.

---

## Verification

| Gate | Result |
|---|---|
| `subjectLabelRepair.test.ts` | 23 passed (new) |
| `brandSignature.test.ts` | 15 passed (new) |
| `explorerSenderIdentity.test.ts` | 13 passed (new) |
| Backend `tsc --noEmit` | see PR body |
| Affected suites (explorerGrowth, email, growthJourney, shared screen, maya footer) | see PR body |
| Mutation check on both new guards | see PR body |
| Production | read-only SELECTs only; no write made by this session |

Nothing in this change can send. `explorer_growth_send_enabled` is on, `system_kill_switch` is
false, and no capability promotion record exists, so `sendEmail` sits at its compiled default of
`review`: every message queued, every message clicked.
