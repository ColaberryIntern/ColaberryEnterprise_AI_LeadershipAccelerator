# CC-20261109-k2w7: the factory drafted ten prompts and six failed for two reasons

Date: 2026-12-04
Branch: `workstream/factory-proof-and-stack-rules` off `b5b3af282`
Ticket: RND-12, https://app.basecamp.com/3945211/buckets/7463955/todos/10569627973

## What prompted this

Ten build prompts have now been through a human test-build. Four passed, six failed, and
every failure was one of exactly two kinds:

| Cause | Prompts |
|---|---|
| Needs a credential the learner cannot obtain | Unified Support Inbox, GPU Management CLI, AI Ad Manager, YouTube Review Tool |
| Names a library that cannot do the job assigned to it | Pixel-Level Object Detector, AI Tutorial Video Creator |

Neither is visible to the structural check, because both produce prose with all four
sections, a named stack and a runnable command. A third problem showed up in the prompts
that *passed*: three of the four had a proof step that would pass on a build whose
feature did nothing, so the controls that actually tested the feature had to be written
by the reviewer rather than by the prompt.

## What changed

`backend/src/services/mayaBrain/buildPromptFactory.ts`

Instruction (`factorySystemPrompt`), three additions:

1. **THE PROOF MUST EXERCISE THE FEATURE, NOT JUST START THE PROGRAM.** Names the three
   formulations that do not count ("the server should start", "the page should load",
   "it should show the interface"), gives the shape to aim for ("do X, then check Y,
   which should be Z"), and carries a worked good and bad example.
2. **EVERY LIBRARY YOU NAME MUST ITSELF DO THE JOB YOU GIVE IT.** Tells the model to name
   the library's actual entry point for the step before naming the library, and cites the
   three real misassignments: OpenCV writes video but cannot capture a screen, PyDub edits
   audio but cannot record it, a detector is not a segmenter.
3. **THE LEARNER MUST BE ABLE TO RUN IT WITH NO ACCOUNT ANYWHERE.** Replaces the old
   "never require a paid service or an API key the learner would have to buy", which
   banned only *paid* access and so allowed every credential that costs nothing and still
   gates the learner: an OAuth client, a service account, a reviewed developer token.
   Offers the fixture-plus-swap-in-later pattern for ideas that only make sense against
   a service.

Checker (`structuralCheck`), two new rules, both lexically decidable:

- `LIVENESS_RE && !RESULT_RE` rejects a proof whose only expectation is that the program
  is up. Gated on both halves deliberately: a positive word list can never be complete,
  and the first version of `RESULT_RE` alone wrongly rejected the suite's own strong
  fixture, whose proof is "the download should be an animated GIF under 10 MB".
- `CREDENTIAL_RE` rejects an explicit API key, OAuth client, service account, developer
  token or app-approval requirement anywhere in the prompt or acceptance test.

Rule 2 is instruction-only. Whether a library has an entry point for a step is not
decidable from the prompt text, so the human test-build stays the backstop for it.

## Verification

- `npx jest --config jest.ci.config.ts --ci src/services/mayaBrain/__tests__/buildPromptFactory.test.ts`
  → **Test Suites: 1 passed, Tests: 23 passed** (7 new).
- New cases use the **real text the live factory produced**, not invented examples: the
  Trust Layer and Control Room liveness-only proofs, and the YouTube draft's
  "Set up Google API credentials".
- Controls included: three genuine proofs that must NOT be rejected (including the
  suite's own fixture), and a local-only prompt that must not trip the credential rule.
- Mutation-checked: see below.
- `tsc --noEmit` clean with `NODE_OPTIONS=--max-old-space-size=8192`.
- Live trial against the real model before merge, judged by the new stricter gate.

## A test that was itself wrong

The previous fix added a case asserting this acceptance test *passed*:

> Run `python main.py`: the server should start on port 8000 and the page should load.

That is liveness-only. The old example encoded the exact weak standard this change
forbids, and the new rule correctly failed it, which is how it was found. It has been
corrected to a proof that breaks when the feature breaks, and the old wording is now
pinned as a case that must be REJECTED.

## Known limits, stated rather than hidden

- `CREDENTIAL_RE` catches a prompt that *says* it needs a credential. It does not catch
  one that merely names a hosted service and leaves the credential implied, which is how
  the GPU Management CLI and the AI Ad Manager got through: neither used a credential
  word. Catching those needs a deny-list of hosted-service names (Google Ads, Meta,
  Slack, Search Console, Tag Manager and so on). That is a larger design change and is
  **not** in this PR; it is the recommended next step.
- The library-entry-point rule is advice to the model, not an enforced gate.
- Both new rules will reject some prompts that would have survived a test-build, because
  they raise the bar on the *proof* rather than on the idea. The Trust Layer and Control
  Room prompts, both of which passed, would now be sent back for a real proof step.

## What the outbound-copy scan actually reads, checked rather than assumed

The first push of this branch failed `bannedWordOutboundCopy.test.ts`, because the
instruction text used a four-letter word for "costs nothing" that 40 TAC 807.172(d)
forbids us to advertise. Rewording it fixed the build.

The commit that fixed it claimed the scan reads comments as well as strings. That was
wrong and had not been checked. Three controls were then run on this file:

| Where the banned word was planted | Suite result |
|---|---|
| Inside a string literal in the instruction | 1 failed, 16 passed |
| Inside a `//` line comment | 17 passed |
| Inside a `/* */` block comment | 17 passed |

So the scan reads **string literals only**. The real cause was the instruction text, not
the comment above it. The code comment now states the verified behavior, and the wording
is kept consistent in the comment as well, so nobody copies the banned word out of a
comment and into a string.
