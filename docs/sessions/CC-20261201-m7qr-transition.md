# Session CC-20261201-m7qr: active users transition (AL2-A)

PROGRESS.md is sealed; this session's entries for the transition workstream live here.

- [x] Active users transition campaign: source facts + visual plan
  - Date: 2026-12-12
  - Session: CC-20261201-m7qr
  - What changed: Studied the Dec 12 Saturday Session (27-slide deck, recap, poll counts) and wrote
    docs/ACTIVE_USERS_TRANSITION_CAMPAIGN_PLAN.md + .html (three options, timeline, poll signal, email sequence,
    reply routing). Updated the same day: audience = AL2-A (196 active on the old platform in the last 90 days, about
    174 after AL1 / AL2-B exclusions, re-counted read-only); sunset = end of January (Ali); 9 emails Dec 14 to Jan 26;
    Ali chose option 2 = a checkout link on the platform.
  - Verification: HTML opened in the browser; banned-copy scan 0 em dashes; docs only, nothing sent.
  - Notes: Plan files stay uncommitted in the main checkout docs/ (public repo; publishing them is Ali's call).

- [x] $999 transition-offer checkout (option 2), with an automatic email to Taiwo when it is paid
  - Date: 2026-12-12
  - Session: CC-20261201-m7qr
  - What changed: New `billing/transitionOffer.ts` (the list in system_settings `transition_offer_emails`, deadline
    Dec 31 Central, the "please end the old contract" email to Taiwo + Ali) and `billing/checkoutOffers.ts`
    (applyFlashOffer moved out of the 777-line subscriptionService, which does not grow; transition terms; the
    surcharge rule; the paid hook; the portal view). An annual checkout with `offer=transition` from a list member
    grants the 50% alumni credit and adds a one-time $105 (`subscriptions.surcharge_cents`, new column, boot ALTER), so
    PaySimple charges $999; renewal stays $1,788. The $105 is only charged when the alumni credit is actually applied.
    A list member who is not a genuine alumnus owes the $105 on any annual checkout, so abandoning the link cannot buy
    the half-price year alone. First activation of such a row emails Taiwo (cc Ali) to end the old contract; a
    duplicate webhook never re-sends. Reconcile, revenue and the charge-link script count the surcharge. Portal:
    Settings > Subscription shows a $999 offer card to list members (opened by `?offer=transition`), and the plain
    annual card shows "+$105 contract release" when it will be charged.
  - Verification: backend jest 4 suites / 125 tests (new: transitionOffer, checkoutOffers; extended:
    subscriptionService, alumniDiscount); frontend 2 suites / 10 tests (new SubscriptionSection.transitionOffer);
    backend tsc clean for every touched file (only the known local TS2307 install noise); frontend tsc 0 errors;
    scripts/checkPriceAgreement.js agrees; scripts/checkTestTypecheck.js baseline matched.
  - Notes: Not built: the invoice-apply path (Taiwo's button) still accepts only price minus credit, so a $999 paid by
    invoice needs a follow-up. After deploy, nobody qualifies until `transition_offer_emails` is filled with the AL2-A
    list (a prod write, needs Ali's OK). Ending the old PaySimple schedule stays a human step for Taiwo.
