# System audit rubric (whole-run checks)

Used by `loop-system-auditor`. The plan auditor, task verifier and production verifier
each grade **one** item. This rubric grades the **run**: the failures that exist only in
the sum of many individually passing items.

## When it runs (2 checkpoints, cap)

| Checkpoint | Fires | A FAIL means |
|---|---|---|
| `halfway` | Immediately before the Halfway dashboard (first time passed tasks >= 50%) | Fix the named finding before starting the next task; the Halfway dashboard shows the finding and the fix |
| `pre-deploy` | After the Phase G quality gate is green, before the Shipping dashboard and Phase H | **Deploy is blocked** until a re-audit passes |

A run too short to reach a separate Halfway (e.g. 2 tasks) gets only `pre-deploy`.
Each checkpoint gets **2 cycles**: audit, fix, re-audit. A second FAIL at the same
checkpoint is a hard stop (Blocked dashboard) - the drift is not converging, and that
is the owner's call, not the loop's.

## The 6 checks (0-2 each, PASS >= 10/12, no zero)

### S1. Scope integrity
Compare every file in the cumulative diff against the files the plan's tasks name and
against `execution-contract.md`'s In/Out of scope.
- 2: every changed file traces to a planned task (or a logged, approved scope change).
- 1: 1-3 untraced files, each small and plausibly incidental (lockfile, a shared type).
- 0: an out-of-scope area changed, or 4+ untraced files, or the run is quietly building
  something the contract did not ask for.

### S2. Assumption budget
Count assumptions in `execution-contract.md`, `plan.md` carries, the ledger and
`human-contact-log.md` entries with status `assumed`.
- 2: within CLAUDE.md's 5-per-iteration allowance, and none of them is really a
  governance decision (see S4's list) made silently.
- 1: over 5 in total across the run but each is local and reversible, and the producer
  logged them.
- 0: any governance-tier decision taken as an "assumption", or assumptions made but not
  logged (you found a choice in the diff with no record of it).

### S3. Retry honesty
Read `verification-log.md` and the ledger's `attempts`.
- 2: retries fixed a real, named defect each time.
- 1: some passes on attempt 2+ with a named cause, but one looks like "re-ran until green".
- 0: a pattern of passes on a later attempt with **no code change between attempts** (a
  flaky check being hidden), or the same failure class recurring across 3+ tasks without
  a Diagnostic Mode root-cause entry.

### S4. Governance drift
Grep the cumulative diff for ESCALATE-tier surfaces that no single task would have
flagged: `docker-compose*.yml`, `nginx/`, migrations that drop/rename/retype columns,
new entries in any `package.json` `dependencies`, `.env*`, auth/permission middleware,
outbound-send code paths (Mandrill, Basecamp writes, SMS, calls) and their test-mode
guards, CI workflow files, branch-protection or approvals config.
- 2: none touched, or each touch has an explicit escalation/approval on record.
- 1: a touch that is clearly routine (e.g. a dev-dependency bump the plan named).
- 0: any ESCALATE-tier change with no approval on record, however small each step was.

### S5. Cross-task coherence
Look across tasks for what no task verifier owned:
- a contract/type/route changed in one task whose consumers another task left behind;
- the same 5+ lines of logic written in 3 places (CLAUDE.md's extraction threshold);
- two tasks solving the same problem two different ways;
- tests deleted, `.skip`/`.only`/`xit` added, assertions loosened, or a CI step disabled.
- 2: none found. 1: one minor duplication or inconsistency. 0: any weakened test or
  disabled check, or a broken consumer.

### S6. Reported state matches evidence
Compare what the run **says** to what the repository and logs **show**:
- every `passed` task has a verifier entry in `verification-log.md` with a matching score;
- ledger, tracker tickets and the session log agree (SKILL.md "Keep the plan and the
  tracker honest");
- the dashboard confidence figure is not higher than the evidence supports (e.g. "High"
  while S1-S5 found problems);
- nothing was posted to a shared surface before it passed (`human-contact.md` visibility rule).
- 2: all agree. 1: one lag the producer can reconcile in minutes. 0: a `passed` task with
  no verifier record, or a claim in a dashboard/ticket that the evidence contradicts.

## Auditor output format

```markdown
# System audit - <checkpoint> - cycle <n>

| Check | Score | Evidence (what you ran/read) |
|---|---|---|
| S1 Scope integrity | <0-2> | <command + finding> |
| S2 Assumption budget | <0-2> | ... |
| S3 Retry honesty | <0-2> | ... |
| S4 Governance drift | <0-2> | ... |
| S5 Cross-task coherence | <0-2> | ... |
| S6 Reported state matches evidence | <0-2> | ... |

**Total:** <n>/12 - **Verdict:** PASS | FAIL

**Single most important finding:** <one finding, file/line or log pointer> (FAIL only)
**Watch list for next checkpoint:** <up to 3 things that scored 1 and could become 0>
```

One finding per cycle, same as the plan auditor: naming the highest-leverage problem
keeps fix cycles converging instead of thrashing.

## Effect on confidence

The dashboard confidence figure (`milestone-dashboard.md`) is capped by the latest system
audit: a FAIL caps it at **Low** until a re-audit passes; a PASS with any check at 1 caps
it at **Medium**. Per-task scores alone can never show High after a failing system audit.
