# CC-20261124-b4rk — admin@ is Ali's, and a refusal that says which address it read

Basecamp: R28 — https://app.basecamp.com/3945211/buckets/7463955/todos/10555179011

Ali, 2026-12-06, four hours after the panel was narrowed to two named addresses:
*"I don't see it"* — and then, once we knew why: *"admin@ is mine alone, add it back"*.

## The panel was not missing. He had been refused, and nothing said so.

The earlier change replaced a role check with a named-address check, and cut off
`admin@colaberry.com` on the reasoning that a generic address belongs to nobody in
particular. That reasoning was wrong about this one address, and the way we found out is
the interesting part.

Production told the whole story without a single guess:

| Evidence | What it settled |
|---|---|
| `GET /api/admin/commercialization/cost-panel` → **403**, his IP, referrer `/admin/revenue-room`, 00:46:28 UTC | He asked for it; it refused. The 6:46:28 PM on his screenshot is the same second. |
| Response body **170 bytes** | Only one of this module's three refusal messages is that length: the named-address one. So: full admin, no scoped role, address not on the list. |
| `"What it costs to run this"` present in the served JS chunk | The panel was deployed and on the page. Not a build or nginx problem. |
| `admin_users`: `ali@`, `ram@`, `admin@` all real password logins | He had somewhere to switch to, and `admin@` was a plausible session. |

**A 403 whose size identifies the branch is a lucky accident, not observability.** It
worked here because the three messages happen to differ in length. The real fix is below.

## Two changes, one root cause

**1. `admin@colaberry.com` is on the list.** Three addresses, two people. The header
records what this rests on: *a premise the code cannot check — that nobody else holds
that password.* If the credential is ever shared, handed to a contractor or reused by an
automation, cost access travels with it and this rule will not notice. That is written
down so the next reader inherits the assumption rather than the conclusion.

**2. The refusal names the address it read.** The old message —
*"The cost panel is limited to Ali and Ram by name"* — was shown to Ali, on his own
login, while he hunted for the panel. True, and useless: the rule decides on an
**address**, so naming **people** sent him to check his role, which is not what decided.
It now opens `You are signed in as <address>` and suggests his other login.

It deliberately does **not** list the allowed addresses. Telling a refused caller which
accounts hold the payroll hands them the set worth attacking; telling them their own
address costs nothing they did not know and is the whole of what they need.

**And the client was throwing that message away.** `CostPanel` returned `null` on a 403,
leaving a card headed "What it costs to run this" with nothing underneath — which looks
exactly like a panel that failed to load. It now renders the server's sentence, through
an exported `CostPanelRefused`, because `renderToStaticMarkup` never runs the wrapper's
effect and a refusal reached only through a fetch cannot be asserted at all. **The
untestable version is the one that shipped as a blank card.**

## Verification

| Gate | Result |
|---|---|
| Cost tests | **55** — access 24, controller 18, render 13 |
| Backend revenue suites | 18 suites, **380 passed** |
| Backend + frontend `tsc` | Clean of these files; each confirmed with a **planted control error** |
| Mutation check | **5 of 5 caught**, baseline verified intact after every revert |

Mutants, all killed: `admin@` removed again; role requirement dropped; exact match
loosened to a suffix; refusal stops naming the address; refused viewer renders nothing.

Two environment notes for whoever runs these next: backend `tsc` **OOMs at the default
heap** and needs `--max-old-space-size=8192`, and both stacks report missing-module errors
(`@dnd-kit`, `@twilio/voice-sdk`, `@anthropic-ai/sdk`, `maxmind`) in files untouched here —
local gaps, not regressions, and CI holds the full dependency tree.

## Still open

`admin@colaberry.com` keeps `super_admin` on every other admin surface. Whether a login
named "admin" should hold that role at all is a separate call with a much wider blast
radius than this ticket.
