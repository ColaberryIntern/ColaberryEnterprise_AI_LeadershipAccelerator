# State ledger - schema and resume behavior

One run = one directory `.loop-architect/runs/<timestamp>-<task-slug>/` containing:

```text
request.md              # the original ask, verbatim
execution-contract.md   # Phase C output (see references/execution-contract.md)
plan.md                 # Phase D output, updated through Phase F
state-ledger.json        # machine-readable mirror of plan.md's status, below
verification-log.md      # every plan-auditor and task-verifier pass, in order
system-audit-<checkpoint>-<release>-<cycle>.md  # loop-system-auditor verdicts (halfway, pre-deploy)
human-contact-log.md     # every question/draft/awareness note (references/human-contact.md)
deployment-log.md        # Phase H record
handoff.md                # Phase J output
```

## `state-ledger.json` schema

```json
{
  "run_id": "20260731-143000-add-onboarding-portal",
  "run_base": "<origin/main SHA when the run started>",
  "rules_sha": "<commit of the loop-architect skill this run follows>",
  "request_hash": "<sha256 of request.md content, for resume matching>",
  "status": "preflight|planning|executing|quality-gate|deploying|verifying-production|complete|blocked",
  "started_at": "2026-07-31T14:30:00Z",
  "updated_at": "2026-07-31T15:12:00Z",
  "current_task_id": "T004",
  "next_task_id": "T005",
  "plan_approval": { "status": "APPROVED", "score": 19, "cycles": 1 },
  "tasks": [
    {
      "id": "T001",
      "status": "pending|in_progress|passed|failed|blocked|skipped|superseded",
      "superseded_by": "",
      "waiting_on": "",
      "attempts": 0,
      "type": "code|deliverable|external|gate|deploy|handoff",
      "verifier_score": null,
      "graded_sha": "",
      "evidence": [],
      "last_error": ""
    }
  ],
  "deployment": { "status": "", "environment": "", "release_id": "", "url": "" },
  "releases": [
    { "id": "R1", "action_plan_hash": "", "prs": [{ "number": 0, "base_sha": "", "head_sha": "", "merge_sha": "" }] }
  ],
  "stop_reason": "",
  "dashboards_emitted": [],
  "system_audits": [
    { "checkpoint": "halfway|pre-deploy", "release": "R1", "audited_shas": [], "cycle": 1, "score": 0, "verdict": "PASS|FAIL|INCOMPLETE", "blockers": [] }
  ],
  "human_contacts": [
    {
      "id": "HC-1",
      "phase": "F",
      "kind": "approval|expertise|awareness",
      "channel": "blocking|parked|awareness",
      "to": "Ali",
      "question": "",
      "recommended": "A",
      "blocks": ["T007"],
      "status": "open|answered|assumed|promoted",
      "resolution": ""
    }
  ]
}
```

`waiting_on` holds the `human_contacts` id a task is parked behind; the cursor skips it
and takes the next task whose dependencies are met. When every remaining task is
waiting, the oldest open contact is promoted to blocking (Blocked dashboard). A
release may merge, deploy or take an irreversible action only when its latest
`pre-deploy` audit is a PASS and `audited_shas` still equals its PR heads (or its
`action_plan_hash` when there is no PR).

`verifier_score` is `null` when no task verifier graded the task, never 0. `graded_sha`
is the commit the verifier graded; for work with no commit, record the saved evidence
file instead. A later change to the task's code, config or tests clears the grade and
needs a fresh one. Docs and session-log edits do not. `releases` lists every PR, so the
auditor never has to guess which commits belong to the run.

`dashboards_emitted` holds milestone slugs already fired (`"kickoff"`, `"halfway"`,
`"shipping"`, `"live"`, `"blocked"` - see `references/milestone-dashboard.md`). Check
this array before writing a new dashboard file: never re-emit one already present, and
never emit more than the fixed set of 5. On resume, a milestone whose condition was
already true before the interruption should NOT re-fire just because the run restarted.

Update this file atomically (write to a temp file in the same directory, then rename)
after every status change - a run that crashes mid-write must never leave a
half-written ledger the resume logic can't parse.

`superseded` means an owner decision made the task moot; `superseded_by` names that
decision (e.g. "H1.5: Ali cut hire.refactored.ai over directly, no preview host"). It
counts as closed for dependency purposes, and its ticket gets the same reason as a
comment.

## Resume behavior

On invocation, before creating a new run (and before anything else, re-run the access
preflight in SKILL.md - the resumed session may be on a different machine):

0. If `.loop-architect/runs/` has no matching run but `docs/sessions/CC-<id>.md` carries
   a resume pointer for this request, the run directory is on another machine. Rebuild
   the ledger from that pointer and the tracker (ticked = passed) rather than starting
   a fresh plan.

1. List `.loop-architect/runs/*/state-ledger.json` where `status` is not `complete`.
2. For each candidate, compare its `request_hash` (or a human-obvious match on
   `request.md`'s content) against the current ask. If it's the same request, resume
   it instead of starting fresh.
3. Confirm repository state still matches what the run's `execution-contract.md`
   recorded as "Repository facts" - if `main` has moved in a way that invalidates a
   `passed` task's evidence (the file it touched changed upstream), mark that task's
   evidence stale and re-verify it before trusting the cursor.
4. Resume from the first task that is not `passed` and whose dependencies are all
   `passed` (i.e. `next_task_id`, re-validated against current dependency state, not
   blindly trusted).
5. Never redo a `passed` task whose evidence is still fresh. Never re-run Phase E
   (plan audit) if `plan_approval.status` is already `APPROVED` and the plan hasn't
   changed since.
6. If the ledger's `status` is `blocked`, resuming means addressing `stop_reason`
   first - report it before touching any task.

## Concurrent-run safety

Two runs must never share a run directory. If two requests could plausibly map to the
same run (near-identical `request_hash`), treat them as the same run rather than
forking silently - ask, don't guess, when the collision is ambiguous.
