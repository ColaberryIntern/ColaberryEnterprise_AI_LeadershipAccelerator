# CC-20261109-k2w7 — Build-prompt factory: the remote dependency a credential word never names

Ticket: https://app.basecamp.com/3945211/buckets/7463955/todos/10575998114
Follows: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4698

## Why

The credential rule that shipped in PR 4698 catches a prompt that *says* it needs a
credential: "api key", "oauth", "service account" and their neighbours. Two of the six
prompts that failed a hand test-build used none of those words, so the rule never fired.

## A claim of mine that the data corrected

I had recorded, in the PR body and on the ticket, that both of those prompts "name a hosted
service and leave the credential implied". That is true of exactly one of them.

Measured against the real draft text rather than from memory:

| Prompt | What it actually does |
|---|---|
| Build Your Own AI Ad Manager | Names Google Ads, Meta Ads, Tag Manager, Search Console. A name list catches it. |
| Build Your Own GPU Management CLI | Names **no service at all**: "available GPU resources from different cloud providers", "various cloud providers' APIs". A name list can never catch it. |

So the second one needed its own rule, and the first version of this change — a deny-list
alone, which looked right against invented examples — missed it completely. That is why the
rule was measured against all ten real drafts before it was wired in.

## What changed

New module `backend/src/services/mayaBrain/hostedServiceLexicon.ts`:

- `findHostedServiceDependency` — 43 services with no anonymous access.
- `findUnnamedRemoteDependency` — the generic phrasings: "various cloud providers", "third
  party API", "the provider's API".
- Both return null the moment the text offers a fixture (`FIXTURE_RE`) or a local substitute
  (`LOCAL_ALTERNATIVE_RE`). **That escape is the rule, not an exception to it.** This is not
  a ban on naming a SaaS; it is a requirement that naming one comes with a way to run
  without it.

Wired into `structuralCheck`, with two different messages because the fixes differ: a named
service needs a fixture, an unnamed one needs to be named first.

One instruction paragraph tells the model both halves up front, so the gate is a backstop
rather than the first line of defence.

## False positives deliberately avoided, each one pinned by a test

- Plain `git`, `GitPython`, a local clone: **not** flagged. Only `github api` / `octokit`.
  The Code Review Agent Evaluator passed its hand build by scoring a local repository, and a
  rule that rejected it would be rejecting something that demonstrably works.
- Hugging Face: absent on purpose. A public model download needs no account, so flagging it
  would punish the local-first path this rule exists to encourage.
- Plain `MongoDB` and `Postgres`: absent. Only `MongoDB Atlas`.

## Verification

Measured against all ten real drafts before wiring in, which is the check that matters:

```
Of the 4 that PASSED a hand build: 4 still accepted, 0 now rejected.
must reject "GPU Management CLI": YES  (an unnamed remote service: "different cloud providers")
must reject "AI Ad Manager":      YES  (Google Ads: "Google Ads")
```

Newly caught: AI Ad Manager, AI YouTube Video Review Tool, Unified Support Inbox, GPU
Management CLI — four of the six failures. The remaining two (Pixel-Level Object Detector,
AI Tutorial Video Creator) are the library-misassignment kind, which is not decidable from
the prompt text and stays instruction-only.

- `npx jest --config jest.ci.config.ts --ci src/services/mayaBrain/__tests__/` → **4 suites
  passed, 88 tests passed**
- `bannedWordOutboundCopy` → 17 passed
- Test cases use the **verbatim sentences** from the drafts that failed, not invented text
- Controls that must NOT be rejected: the code review evaluator's real sentence, plain git,
  a local MongoDB, the suite's own strong fixture, and a fixture-bearing version of a
  rejected prompt

## Known limits

- A prompt can still name a service that is not in the lexicon. The list is maintained, not
  derived, and that is a real ceiling on this approach.
- The generic rule keys on phrasing, so a novel way of saying "some remote thing" slips past.
- Neither rule touches the library-misassignment failure mode.
