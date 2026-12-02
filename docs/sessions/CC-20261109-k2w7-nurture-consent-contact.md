# CC-20261109-k2w7 — Nurture audience: the consent gate is `consent_records`

- [x] Add the real email-consent exclusion to the nurture audience rule
  - Date: 2026-12-02
  - Session: CC-20261109-k2w7
  - What changed: `backend/src/services/maya/nurture/nurtureAudience.ts` gains a `consent_revoked` exclusion on `hasRevokedEmailConsent`; its suite gains a named test carrying the correction; `backend/src/scripts/previewMayaNurture.ts` reads the same `consent_records` predicate the send path uses.
  - Verification: **25 tests pass**. **Mutation-tested**: disabling the exclusion fails **3** tests, control and restore both 25/25 with `git status --porcelain` empty. Backend `tsc --noEmit` clean. Measured read-only against production.
  - Notes: PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4627

## I got this wrong first, and the wrong version is the intuitive one

Ali asked for `consent_contact` to be added so the funnel would report what actually composes. I added it, reported the audience falling from **810 to 221**, and called it a **3.7x correction**.

It was not a correction. It was a new defect, and Ali caught it by not believing the number:

> "221 doesn't sound like enough - we get consent from these people on our website to a very mimiumum email them. They are the ones that gave us their information"

He was right.

### Why `consent_contact` is the wrong column

`v1LeadSchema.ts` documents it explicitly, next to the field that *does* carry marketing consent:

> "Marketing consent captured at signup on training.colaberry.com. **Distinct from `consent_contact`**, which is about this inquiry: buying a course or asking a question is not the same as asking for marketing email, so it is a separate choice and a separate field."

It is also `NOT NULL DEFAULT FALSE` (`ensureMultiTenantSchema.ts:203`) and the public lead route does not write it, so it reads false for almost everyone: **973 of 1,308 Explorers**. Excluding on it does not measure consent, it measures a column nobody fills in.

### What the send path actually enforces

`evaluateSend` → `assertConsentForSend` → `consent_records`. The email policy in `consentService.ts`:

| state | verdict |
|---|---|
| current `revoked` record | **block** |
| `granted` record | allow |
| **no record, US/CA/unknown** | **ALLOW**, on the CAN-SPAM opt-out basis |
| no record, EU/UK | block |

So for email, the absence of consent is **not** a block. That is exactly what Ali said.

### The real numbers

| | count |
|---|---|
| Explorers with a **revoked** email record | **7 of 1,309** |
| Explorers I had excluded via `consent_contact` | 973 |
| Audience under the real gate | **810** |

**810 is the correct audience**, and it is the number that stood before the wrong exclusion was added.

### Why Ali's own test was blocked

Not structural. He carries revoked email records from `unsubscribe:inbox_reply`, captured 2026-07-14 and 2026-07-15 — an inbox reply of his was parsed as an unsubscribe months ago. A one-off about him, which I generalised into a population fact without checking.

Worth noting separately: there are **five** duplicate revoked rows for him from the same source across two days, so the unsubscribe handler appears to write a row per event rather than per state.

## The lesson, stated narrowly

**A field named for consent is not the consent gate.** Find what the SEND PATH reads and mirror that predicate, because an audience rule's only job is to predict what the send path will do. I reasoned from a plausible column name instead of from `assertConsentForSend`, and then reported a 3.7x "correction" built on it.

The guard that blocked the test was real; my inference about *which* guard was not. Finding the right guard took one more hop: `blockedReason: consent_${consent.reason}` → `assertConsentForSend` → `evaluateConsent` → `consent_records`.

## Not done here

- **Ali's revoked records were not touched.** If he wants to receive Maya mail for testing, that is a deliberate change to consent evidence and his call.
- The duplicate-revoked-rows observation is recorded, not fixed; it belongs to whoever owns the unsubscribe handler.
- Merge is Ali's click. Backend-only, so nothing is live until the backend is redeployed.
