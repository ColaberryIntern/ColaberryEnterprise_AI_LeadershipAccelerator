# Session CC-20261124-b4rk, R28

A cost panel on the Revenue Room, and a gate narrower than "admin".

Basecamp: R28, todo 10555179011 on list 10470892344 ("Ali Personal", bucket 7463955).

- [x] R28: cost panel, three access tiers, adjustable assumptions
  - Date: 2026-11-29
  - Session: CC-20261124-b4rk
  - What changed: a Cost panel on the Revenue Room board showing what Colaberry Training
    costs a month and what it must earn to cover it. Three tiers enforced at the API: super
    admins plus Ali and Ram drill down to per-person pay and adjust the numbers; Taiwo sees
    totals only; everyone else is refused and the panel does not render. Adjustments persist
    with who made them.
  - Verification: 63 new backend tests and 13 frontend, all confirmed running by name;
    `revenueRoom` suites 10/10 backend (221 tests) and 5/5 frontend (82 tests); both backend
    tsconfigs and the frontend typecheck clean for these files under TypeScript 5.7.3; both
    tree-wide copy ratchets pass (21 suites / 339 tests); American spelling 411 files, 0
    British; 16 mutants run against a clean control, 15 killed and 1 proven equivalent.
  - Notes: the full tier is an email allowlist rather than a role check, for a reason that is
    a finding in itself. See below.

## Why the gate could not be a role check

Ali's instruction was *"Cost panel can only be seen by Super Admins. Taiwo can see top level
costs, but Ram and Ali and super admins can actually drill down and adjust the numbers."*

Measured in production `admin_users` on 2026-11-28:

| Person | Role |
|---|---|
| ali@colaberry.com | `super_admin` |
| **ram@colaberry.com** | **`admin`** |
| **taiwo@colaberry.com** | **`admin`** |

Ram and Taiwo hold the same role, and the whole instruction turns on telling them apart. A
role check would have handed Taiwo every salary. So the full tier is an explicit allowlist.

That list will rot, and saying so is part of shipping it. The durable fix is to promote Ram to
`super_admin` and delete the allowlist, which is Ali's decision and is recorded on the ticket
rather than taken here.

## The summary tier is safe by construction, not by hiding

The tempting implementation is one payload with the names blanked out for Taiwo. That is the
implementation that leaks: the salaries are still in the response, one devtools panel away.

So `summaryView()` is built from the **totals** and never receives the people. It has no field
a name could occupy. The controller resolves the tier before it reads anything and sends a
different shape for each, and the frontend renders what it was given rather than deciding what
to hide. There is no "hide the salaries" branch anywhere in the React component, which is the
test of whether a gate is real: delete the component tomorrow and the rule still holds.

## The mutation check, and the one survivor

Sixteen mutants after a clean control of 63.

| Mutant | Result |
|---|---|
| summary tier upgraded to full | killed (7) |
| any `admin` role gets full | killed (11) |
| `mgmt_role` no longer refused | killed (3) |
| default returns `summary` instead of `none` | killed (7) |
| `canEdit` allows the summary tier | killed (3) |
| email match loosened to a domain suffix | killed (12) |
| **summaryView gains an unused `people` parameter** | **SURVIVED, equivalent** |
| hourly pay uses 4 weeks instead of 52/12 | killed |
| part-time no longer halves a salary | killed |
| US burden applied to every region | killed (5) |
| processing fees charged on cost, not revenue | killed (2) |
| inactive people counted in payroll | killed (3) |
| controller sends the full view to the summary tier | killed |
| controller spreads `people` into the summary payload | killed |
| gate check removed from the read | killed (4) |
| edit gate inverted on the person write | killed |

**The survivor is genuinely equivalent and was proved so rather than assumed.** Adding an
optional parameter nothing passes emits identical JSON, because `JSON.stringify` drops
undefined keys. The property it appeared to threaten, a name reaching the summary payload, is
killed one level up by the two controller mutants: pass the people in at the call site and the
test fails immediately. No test was added for it, because a test for an unreachable branch
would be a test of nothing.

## Decisions worth recording

**Processing fees are charged on revenue, not on cost.** A processor takes its cut of what
comes in. Charging it against payroll would have grown the fee every time a salary was
corrected upward, which is backwards.

**"Other" region is charged the offshore maintain rate.** Other means unconfirmed, and this
cost base is mostly offshore, so the safe direction is the lower rate. Charging it US burden
would have overstated the cost base on the strength of a gap in what we know.

**Part-time halves a salary but not an hourly rate.** An hourly rate already carries its own
hours; halving it too would charge a part-timer a quarter of a full-timer.

**The commission default is the agreed wind-down figure, $2,750, not October's actual $5,325.**
The mentor program sunsets 31 December by Ali's decisions on Basecamp 10481297267.

**The panel is not brand-scoped** like the panels around it. It reports Colaberry Training's
whole cost base, which is the same money whichever brand is selected.

## Files

- `backend/src/services/revenueRoom/costPanelAccess.ts` (new) the three-tier rule
- `backend/src/services/revenueRoom/costModel.ts` (new) the arithmetic and the two views
- `backend/src/services/revenueRoom/costInputsSeed.ts` (new) measured seed with evidence per line
- `backend/src/services/revenueRoom/costPanelService.ts` (new) seed plus stored overrides
- `backend/src/controllers/costPanelController.ts` (new) the gate, enforced here
- `backend/src/db/ensureCostPanelSchema.ts` (new) two additive tables
- `backend/src/routes/admin/commercializationRoutes.ts`, `backend/src/server.ts` (wiring)
- `frontend/src/components/admin/revenueRoom/CostPanel.tsx`, `CostPanelView.tsx` (new)
- `frontend/src/pages/admin/AdminRevenueRoomPage.tsx` (renders the panel)

R28 says never auto-close, so the ticket stays open for Ali.
