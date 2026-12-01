# Human contact - the facilitator rules

The producer (delegator) plans and builds; the graders check. This file is the third
role: **deciding when a person comes into the run, which person, through which channel,
and what they get to see.** It is a rule table rather than a separate agent because the
routing in this repo is already well known; promote it to an agent only if runs keep
routing contact wrong.

Without these rules the loop had two settings: one question set at preflight, or a full
stop. A twilight factory needs a middle setting - agents keep working and bring people
in along the way, for an approval, for expertise they lack, or because someone ought to
know. The failure modes this file exists to prevent:

- going back to **whoever started the run** when a different person owns the answer;
- **stopping the whole run** for a question that blocks one task;
- **interrupting senior people for minor problems**, or asking a question every few turns;
- **showing unfinished work** on a shared surface before it has passed its grader.

## Step 1 - should anyone be contacted at all? (run this before every contact)

```
Is the answer discoverable in the repo, git history, memory, CLAUDE.md, the tracker?
  yes -> find it. No contact.
Is it a local, reversible implementation choice with no governance impact?
  yes -> ASSUME. Log it (counts toward the 5-assumption budget). No contact.
Does it cross a CLAUDE.md governance boundary (Strategic Decisions list,
prod infra, schema redesign, new paid dependency, security/compliance, staff contact)?
  yes -> BLOCKING contact (Step 2), routed per Step 3.
Otherwise (a real product/domain choice the repo can't settle)
  -> PARKED contact (Step 2), routed per Step 3.
```

## Step 2 - the three channels

| Channel | When | What happens to the run |
|---|---|---|
| **Blocking** | Governance boundary; or a parked question whose blocked tasks are now the only work left | Hard stop. Blocked dashboard + chat report (existing behavior). |
| **Parked** | A real question that blocks **some** tasks | Write it to `human-contact-log.md` and the ledger's `human_contacts`, mark the tasks it blocks, **keep executing every task that doesn't depend on it**. It appears on the next milestone dashboard's "Waiting on you" card. |
| **Awareness** | Someone should know, no answer needed (a ticket passed, a deploy landed, a limitation found) | Milestone dashboard and the task's tracker comment only. Never a separate message. |

A parked question is **promoted to blocking** the moment its blocked tasks are the only
unfinished work. It is **resolved as an assumption** (status `assumed`, logged) if the
recommended default is safe and the owner's earlier decisions already point to it.

## Step 3 - who gets it

| Kind of contact | Goes to | Never to |
|---|---|---|
| Approval: merge a PR, prod infra/compose/nginx, schema redesign, new paid dependency, spend, any Strategic Decision | **Ali** (the run's operator and DRI). Claude cannot merge its own PR; that is always an Ali contact. | An intern or staff member, even if they assigned the ticket |
| Expertise: how a domain works, what a student/client expects, which of two existing patterns a feature owner intended | The **owner of that area** as recorded on the tracker ticket or in memory - but routed **through Ali as a draft** (see below) | Whoever happens to be most senior |
| Contacting staff, interns, students, clients, vendors | **Draft only.** Ali approves before anything is sent to his staff, and an ask is re-checked as still unmet before it goes. The loop never sends these itself. | - |
| Awareness | The tracker ticket (comment) and the dashboard | Email, chat, or a direct message |

## Step 4 - how to ask

- **Budget: at most one question per phase**, consolidated. A second question in the
  same phase waits for the next boundary or becomes an assumption.
- **Ask at phase boundaries / milestones, never mid-task.**
- **Multiple choice, recommendation first.** Lettered options, the recommended one
  marked, so the answer can be one letter.
- **A tradeoff the loop can settle is reported as a decision already made**, with the
  reason, not asked as a question.
- **A change of direction from the agreed plan is always a question**, never a silent
  pivot.
- Every question states **what it blocks** and **what the loop is doing meanwhile**.

## Step 5 - what people get to see (visibility rule)

- Nothing goes to a shared surface (PR comment, ticket comment, channel, email) until the
  item has **passed its grader**. Unverified drafts stay in the run directory.
- **Single exception:** the run's one PR may be opened early as a **draft titled "do not
  merge"** so CI runs the Postgres integration tier. That is CI plumbing, not a
  status report.
- A dashboard may show work in progress because it is private to the operator; a ticket
  comment may not.
- Never post a failure, a retry, or an internal disagreement between graders to a shared
  surface. Those live in the run directory and on the Blocked dashboard.

- **When the task IS a post** (a ticket comment, a vault upload): grade the local draft
  first, post it, then verify the live copy. Do not post in order to be graded.
- **Work outside the repo** (host config, production data or credentials, minted tokens)
  needs an approval that names that action. "Deploy now" covers the documented deploy
  and nothing else.

## Records

`human-contact-log.md` in the run directory, one entry per contact:

```markdown
## HC-<n> - <phase> - <blocking|parked|awareness> - <open|answered|assumed|promoted>
- Kind: approval | expertise | awareness
- To: <person> (via <channel>)
- Question: <one sentence>
- Options: A) <recommended> B) ... C) ...
- Blocks: <task ids, or "none">
- Meanwhile: <what the loop kept doing>
- Resolution: <answer / assumption + reason / promoted to blocking at T0xx>
```

Mirrored in `state-ledger.json` under `human_contacts` (see `state-ledger-schema.md`).
The system auditor's S6 check reads this log to confirm nothing went public early.
