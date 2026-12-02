# CC-20261109-k2w7 — Nurture audience: consent_contact, so the funnel reports reality

- [x] Add `leads.consent_contact` to the nurture audience rule
  - Date: 2026-12-02
  - Session: CC-20261109-k2w7
  - What changed: `backend/src/services/maya/nurture/nurtureAudience.ts` gains a `no_contact_consent` exclusion and a `hasContactConsent` field; its test suite gains a named test for the finding; `backend/src/scripts/previewMayaNurture.ts` reads `COALESCE(l.consent_contact, false)` and labels the new row.
  - Verification: **25 tests pass**. **Mutation-tested**: disabling the consent check fails **3** tests, with control and restore both 25/25 and `git status --porcelain` empty. Backend `tsc --noEmit` clean. The paid-literal tripwire suite still passes (12 tests). Corrected funnel confirmed read-only against production: **810 → 221**.
  - Notes: PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4625

## The reporting was wrong by 3.7x, and a guard is what exposed it

The rule checked unsubscribes, paid status and campaign membership. It did **not** check `leads.consent_contact`, which `evaluateSend` enforces at compose time. So the shadow report counted people the system would never compose for.

`consent_contact` is not "has not unsubscribed". It is consent never granted or since withdrawn, and it is a separate column from `unsubscribe_events` — a person can be in one state and not the other.

Measured on production, 2026-12-02:

| | count |
|---|---|
| Explorers with `consent_contact = false` | **973 of 1,308** |
| Audience the rule reported **without** the check | **810** |
| Of those, blocked at compose time | **589 (72.7%)** |
| Audience that would actually compose | **221** |

So the forward-only projection given earlier — 38 emails a day at one month — was overstated about 3.7x. The real figure is nearer **10 a day**.

**Nothing improper would have been sent.** `evaluateSend` refuses before the ledger claim and before the queue row, so a person without consent never reaches the approval screen. The defect was in the **reporting**, which is its own kind of harm: a shadow report that overstates reach by 3.7x is exactly the number somebody quotes in a decision.

## How it was found

Not by reading the code. By trying to use it.

Ali asked for a way to exercise the empty Outbound approvals screen. The safest version was to queue one real message addressed to Ali himself, through the real service, so the only possible recipient was the approver. The service refused:

```
maya_email_blocked  reason=consent_revoked  lead_id=2736
```

Ali's own lead row carries `consent_contact = false`. The guard working is what revealed that the audience rule did not match it. The test was abandoned rather than made to pass: **the flag was not flipped**, because manufacturing consent to make a demo work is the wrong instinct, and it is a compliance field.

## The corrected funnel

Read-only against production after the change:

| verdict | people | share |
|---|---|---|
| `no_contact_consent` | **970** | 74.1% |
| **DUE** | **221** | 16.9% |
| `in_any_campaign` | 92 | 7.0% |
| `paid` | 20 | 1.5% |
| `unsubscribed` | 6 | 0.5% |

The other buckets shrank as well: `in_any_campaign` fell from 491 to 92 and `paid` from 29 to 20. That is first-reason-wins working as documented — consent now catches those people first, so they are reported under the reason that actually stops them.

## Two deliberate details

**Consent sits next to `unsubscribed` in the order,** because both are consent facts, and the order runs from the most absolute to the most temporary. Changing the order would change only which reason a person is reported under, never whether they are excluded, which the suite already asserts.

**The SQL coalesces an absent flag to `false`, not in TypeScript.** An absent consent flag is not consent. Doing it in the query means the rule cannot receive `undefined` and quietly treat it as permission.

## Not done here

- **Ali's own consent flag was not changed.** He may want to receive Maya mail for testing; that is a deliberate change to a compliance field and it is his call.
- The approval screen is therefore still empty, and still cannot be exercised without a real inbound reply.
- Merge is Ali's click. Backend-only, so nothing is live until the backend is redeployed.
