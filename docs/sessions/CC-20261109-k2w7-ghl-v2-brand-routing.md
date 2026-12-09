# CC-20261109-k2w7: GoHighLevel on API v2, and routing on brand instead of lead source

Date: 2026-12-07 / 2026-12-08. Branch `workstream/ghl-v2-brand-routing`. One PR, one deploy.

Answering Ali's decision of 2026-12-07: do the v2 migration and the brand routing rework as
**one build**, before 31 Dec.

Two things are true at once and that is why they are one change:

1. **v1 is gone.** `https://rest.gohighlevel.com/v1` was retired and stopped answering on
   2026-12-06. Every GHL call in this repo was v1.
2. **Routing was on the wrong key.** A lead was routed to a GHL sub-account by its `source`.
   For Colaberry Training that is wrong often enough to matter: two leads sharing a source can
   belong to two different brands, and the default account is the Agent Cory AI dialer.

Doing them separately would have meant porting the transport twice.

---

## 1. What a GHL credential is now

Under v1 a credential was one string: a JWT API key that **carried its own location** in its
payload, so the code could decode it and knew which sub-account it was talking to.

Under v2 a credential is a **Private Integration Token**. A PIT is not a JWT and declares no
location at all, so `locationId` has to be stored alongside it and supplied on every list and
search request.

That is the single design change the whole build turns on, and it is deliberately expressed in
the type system rather than in a comment:

```ts
export interface GhlCredential { token: string; locationId: string; accountKey: string; }
```

Changing the type from `string` to that interface made the compiler find every caller. It found
13 across 6 files. None were found by reading.

**Half provisioned is NOT connected.** A token with no location on file resolves to nothing
rather than to a token with an empty location, because sending anyway would write into whichever
sub-account the API decided to assume. `resolveGhlCredential` returns `no_token` and
`no_location` as separate outcomes so an operator is told which half is missing.

### New settings

| Setting | Holds |
|---|---|
| `ghl_v2_token`, `ghl_v2_location` | the default account's pair |
| `ghl_v2_token_<account>`, `ghl_v2_location_<account>` | one pair per sub-account |
| `ghl_v2_version` | the `Version` header, default `v3` |
| `ghl_brand_routes` | brand slug to account key; empty by default |

**The tokens are withheld from the admin browser.** `getAllSettings` substitutes `__set__` for
any `ghl_v2_token*` value and the ledger records `__redacted__`. The trap that came with it:
`AdminSettingsPage.handleSave` PATCHes the whole settings object back, so the placeholder would
have been written in again and silently un-provisioned the account. `setSetting` returns early
on the placeholder, and a test pins that case by name.

---

## 2. The `Version` header: settled by measurement, not by the docs

GHL's own documentation contradicts itself on what `Version` should be. A deploy that guesses
wrong fails on the first real call, so it was probed from the production box with **no
credential**, 2026-12-07:

| Header sent | Answer |
|---|---|
| `Version: v3` | 401 (auth) |
| `Version: 2021-07-28` | 401 (auth) |
| `Version: bogus-version` | **400 "Invalid API version segment"** |
| no header at all | 401 "version header was not found" |

The `bogus-version` row is the control. It proves the header is validated before auth rather than
ignored, which is what makes the two 401s meaningful: both real candidates are accepted.

Coded against v3's response shapes, sends `Version: v3`, and made it overridable via
`ghl_v2_version` so a shape mismatch found in a smoke test needs a setting change, not a
redeploy.

---

## 3. Brand routing: two layers, brand wins, and it fails closed

```
lead -> lead_tenant_contexts -> brand slug -> ghl_brand_routes -> account   (layer 1, wins)
                                     |
                                 not found
                                     v
     lead.source -> source group -> ghl_account_routes -> account           (layer 2)
                                     |
                                 not found
                                     v
                                   default account
```

**No new column and no migration.** An earlier recommendation of mine said this needed a
`leads.brand_id` column. Reading `leadContextService.ts` showed `lead_tenant_contexts` already is
the brand model, and it supports one lead on several brands, which a scalar column cannot
express. Corrected before any code was written.

**The brand query reads TWO rows, not one**, so a lead on several brands is logged
(`lead_has_multiple_brands`) rather than silently reduced to its first.

**Additive and reversible.** When `ghl_brand_routes` is empty the brand query is skipped
entirely and routing is byte-for-byte what it was. That is pinned by a test, not asserted here.

**Fail closed, with a new reason.** A brand read that FAILS returns `brand_unreadable` and the
write is withheld. It does not fall through to the source map, because for a Training lead that
fallback means the Agent Cory AI dialer.

---

## 4. What the files are now

| File | Lines | Job |
|---|---|---|
| `ghl/ghlV2Transport.ts` | ~205 | the only place a GHL host or version header appears |
| `ghl/ghlContactsApi.ts` | 306 | every v2 path, parameter name and response envelope |
| `ghl/ghlCredentials.ts` | 131 | the token-and-location pair |
| `ghl/brandForLead.ts` | 115 | which brand a lead belongs to |
| `ghl/ghlSyncOrchestrator.ts` | 388 | the lead sync decision tree |
| `leads/ghlAccountRouting.ts` | 285 | which sub-account a lead may be written into |
| `ghlService.ts` | 165 | facade; was 642 lines, over the 500 ceiling before this touched it |

`ghlService.ts` keeps every wrapper's signature with `credential?` last, so roughly 40 callers
that pass no credential are unchanged.

### Defects found and fixed on the way

- **The transport called `response.json()` unconditionally.** A non-JSON body from an edge proxy
  threw instead of classifying. It now reads `text()` and then parses.
- **`runJourneySummarySync` memoised routing per lead SOURCE.** Correct under v1, wrong the
  moment two leads sharing a source can be two brands. The cache is gone and routing resolves per
  lead (~905 resolutions on a daily pass). A cache keyed on something that is no longer the
  routing key is not a saving, it is a bug.
- **`ghlPipelines.readOpportunityStage` was N+1 by email.** v2 filters by `contactId`, so it is
  now ONE request for all pipelines.
- **A guard whose premise died.** `ghlPipelines` carried a page-cutoff ContractViolation guard
  because v1 filtered client-side. v2 filters server-side, so the guard can no longer fire. It is
  removed and FLAGGED in the PR body rather than deleted quietly.

---

## 5. One test premise changed, and it is an improvement

Under v1, opportunities were searched by the contact's **email**, so a contact with no email in
GHL could never have its stage read and the fact said so. v2 searches by `contactId`, so that
group now reads like anyone else.

The test now pins the new behaviour, plus the part that still matters and did not change: when a
stage genuinely cannot be read it is **named as unread and never guessed**.

---

## 6. Verification

| Gate | Result |
|---|---|
| backend `tsc --noEmit` | 0 errors, control-verified |
| test-file typecheck ratchet | baseline matched exactly, both directions |
| full backend suite | 3,853 suites passed, 62,889 tests passed |
| frontend `tsc --noEmit` | 0 errors in `src` |
| GHL suites individually | routing 19, brand 10, credentials 15, contact link 14, pipelines 23, withheld 5, journey sync 15, owner-is-config 14, mirror + dry run 47, secrets 8 |
| gitleaks | no leaks found, both commits |

**Mutation tests run, not assumed.** The new v1-host tripwire was proved by planting
`https://rest.gohighlevel.com/v1` in a source file and watching it fail. The PII redaction guard
was proved by removing one `redactForLogs` call and watching it fail. The typecheck was proved by
planting `const __control: number = "not a number"`, which revealed that plain `tsc` EXCLUDES
test files, so `tsconfig.test.json` is the gate that actually covers them.

**Five suites still fail in this Windows worktree and none of them are this change.** Four are a
`core.autocrlf=true` artifact: the git blob is LF, the checkout is CRLF, and the diff is exactly
those 112 line endings. `releaseDocumentCurrency` names a SHA that is not an ancestor of
`origin/main` either. Two more (`careerPrepAttemptRoutes`, `watcherRetirement`) fail only under
full-suite concurrency and pass in isolation.

---

## 7. What is NOT done, and why

**Not verified against the live API.** Nothing in this branch has made a real v2 request, because
that needs a Private Integration Token and Claude must not mint production secrets. Ali creates
two (BC 10584007787, due 2026-12-09) with scopes `contacts.readonly`, `contacts.write`,
`locations/customFields.readonly`, `opportunities.readonly`.

**One thing a smoke test still has to confirm:** whether v2's `key` field wants the bare field
key (`cory_sms_composed`) or the prefixed form (`contact.cory_sms_composed`). The bare key is
used, because that is what v1 accepted and what the settings store. It is documented as unverified
in `ghlContactsApi.ts`.

**Pre-existing secret exposure, reported rather than changed.** `getAllSettings` ships
`ghl_api_key`, `smtp_pass`, `synthflow_api_key` and `sms_api_key` to the admin browser, and
`setSetting` writes their values into the ledger in plaintext. The admin page renders some of
them, so quietly changing a screen Ali uses is not this build's call. Only the new v2 token keys,
which no UI reads, are withheld.

**Frontend CRM deep links still hardcode one location id.** Seven files carry
`JFWwp8q7l6T12NWTIOKG`. Pre-existing, not worsened by v2, and a real fix needs a batched
per-account location resolver plus a serialization layer the lead endpoints do not have (they
return raw Sequelize models, and `getSetting` has no in-process cache, so naive per-row
resolution means a DB read per row). Filed separately.

---

## 8. Commits

| SHA | What |
|---|---|
| `4b23b09ff` | port to API v2 and route on brand, not lead source |
| `61405dc61` | withhold the new tokens from the admin browser, bring the fixtures with the migration |
