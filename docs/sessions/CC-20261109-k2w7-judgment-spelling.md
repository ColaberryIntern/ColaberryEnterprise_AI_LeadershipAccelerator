# CC-20261109-k2w7 — the refusal message broke the repo's own spelling rule

Date: 2026-12-03
PR: (see below)

## What was wrong

The brand voice guard that shipped on PR #4658 refuses an Explorer subject that uses a
colon-separated label. Its refusal message read:

> Which side of the colon to keep is a **judgement** about meaning, so this is refused
> rather than rewritten.

`judgement` is the British spelling. This repo requires American spelling, and it ships a
checker that already knows this exact word: `scripts/artifacts/britishSpellings.js:176`
maps `judgement` to `judgment`. So the guard that enforces brand voice was itself breaking
a brand rule, in copy that reaches a human reading the decision modal.

This was found by writing it into a ticket artifact, noticing it there, and tracing it back
to the shipped source rather than correcting the quote. The artifact deliberately kept the
British spelling verbatim, with a comment saying why, because correcting a quotation would
have misreported what production says.

## What changed

Eight occurrences of `judgement` to `judgment` across the Explorer drafts module:

| File | Occurrences | Kind |
|---|---|---|
| `drafts/draftCopyGuards.ts` | 3 | **1 emitted string** (line 245), 2 docblock comments |
| `drafts/renderDecisionDraft.ts` | 2 | comments |
| `drafts/draftContracts.ts` | 1 | comment |
| `drafts/__tests__/draftCopyGuards.test.ts` | 1 | `describe()` label |
| `drafts/__tests__/renderDecisionDraft.test.ts` | 1 | comment |

Exactly one of the eight is copy a person sees. The other seven are comments and a test
label in the same module, changed so the module does not read inconsistently with the
string it emits.

## Verification

- `jest --config jest.ci.config.ts --ci src/services/explorerGrowth/drafts/__tests__`:
  **Test Suites: 8 passed, 1 skipped, 8 of 9.** Tests: 231 passed, 4 skipped. The skip is
  `scheduledEmailDraftInsert.integration.test.ts`, gated on `HAS_DB` and skipped before this
  change too.
- **Control planted.** A green run proves nothing unless a break would turn it red, so the
  refusal string was deliberately broken (`colon-separated label` to
  `CONTROL-BROKEN-LABEL`) and the suite was re-run: **Test Suites: 1 failed**, Tests: 1
  failed / 61 passed. The string is genuinely covered. The control was then reverted and the
  suite re-run clean.
- No test asserts the word `judgement` itself, so the change could not have been masked by a
  test that was merely tolerant of it.

## What is NOT done, and is Ali's call

**`judgement` appears 17 times across 9 files in `backend/src/data/certBlueprints/`, and some
of those are learner-facing exam answer options**, not comments. For example
`ccarFoundationsItems.ts:128` ships the option text `'A judgement call between defensible
positions.'` and line 130 `'Relevance is a judgement about meaning.'`

That is a materially different change from this one and was deliberately left alone:

1. It is certification content a learner reads and may have already answered.
2. Changing stored item text risks anything that keys on that text.
3. It is a content decision, not a spelling cleanup, and the Autonomy Model puts it outside
   a reversible, local-blast-radius change.

A further ~312 files contain `judgement` in comments and internal strings. Those cost
nothing and matter to nobody; they are not worth a PR of their own.
