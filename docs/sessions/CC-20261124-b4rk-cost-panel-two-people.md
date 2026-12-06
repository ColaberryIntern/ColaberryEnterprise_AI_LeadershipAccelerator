# CC-20261124-b4rk — Cost panel: Ali and Ram only

Basecamp: R28 — https://app.basecamp.com/3945211/buckets/7463955/todos/10555179011

Ali, 2026-12-06: *"make sure me and Ram are the only ones that can see"*.

## It was not already true, and measuring is what showed why

Production `admin_users`, read the same day:

| Account | Role | Saw |
|---|---|---|
| `ali@colaberry.com` | super_admin | Full, per-person pay |
| `ram@colaberry.com` | super_admin | Full, per-person pay |
| **`admin@colaberry.com`** | **super_admin** | **Full, per-person pay** |
| `taiwo@colaberry.com` | admin | Totals only |

Three accounts reached individual compensation and one of them belongs to nobody in particular.
48 other admin logins were already refused.

The previous rule granted the full tier on `role === 'super_admin'` alone. That cannot express
"these two people": the role is held by a generic shared login, and any future promotion would
have handed over the payroll with no deploy and no sign.

## What changed

**The full tier is two named addresses AND the role.** The address is what the instruction says;
the role is kept as a second condition so that demoting one of these accounts removes cost
access as a side effect rather than leaving it behind. It fails closed — the mistake this rule
can make is locking Ali out of his own panel, never showing someone else the pay.

**The summary tier is removed, not emptied.** "Only me and Ram" leaves nobody on totals-only, and
an unreachable tier is worse than none: the next reader sees a summary path and believes somebody
is on it, with the code to wire it back up sitting there inviting it. So `summaryView`,
`SummaryCostView`, the controller branch and the frontend branch are gone, and `CostAccess` is
`'none' | 'full'` so the compiler proves no totals-only path survives.

## The `cost:summary` grant was asked for, and should not be built

This change started as that grant — the durable replacement for Taiwo's hardcoded address, which
this file had been flagging as the part that would rot. Two findings killed it:

1. **Production has no management-role table at all.** The only `*_grants` tables serve agent
   tools, gov proposal sharing and the library. The grant would have meant inventing a second
   permission system from scratch.
2. **It would have been for exactly one person, who is no longer on the list.**

Recorded in `costPanelAccess.ts`, along with the commit (`509ccc218`) to recover `summaryView`
from if totals-only access is ever wanted again. It is about thirty lines.

## The leak-proof property moved rather than being deleted

The old suite asserted that the totals-only payload carried no name, by stringifying it and
searching for every person in the roster. With no summary payload, the stronger statement is
available and is what is now asserted at the controller: **a refused caller receives no payload at
all** — no name, no totals, no break-even. So the four `summaryView` projection tests could go,
while the control that proves the full view really does carry pay stays, because that control is
what makes every access test meaningful rather than a guard on an empty object.

## Verification

| Gate | Result |
|---|---|
| Cost tests | **71 passed** — access 21, model 23, controller 18, render 9 |
| Backend revenue suites | 42 suites, **845 passed** |
| Backend + frontend `tsc` | Clean of cost files |
| Mutation check | **5 of 5 caught**, baseline verified intact after each revert |

Mutants, all killed: back to role-only (admin@ wins again); name without role; `admin@` added to
the named list; scoped `mgmt_role` no longer refused; exact match loosened to a domain suffix.

## Not changed

`admin@colaberry.com` keeps `super_admin` everywhere else. This was a cost-panel decision, and
demoting a shared login across every admin surface is a separate call with a much wider blast
radius — worth making, but not inside this ticket.
