# design_token_drift_scan: acceptance against Mihret's L1 audit at 48fb4906

**Verdict: PASS. Every difference is explained (11 differences, 0 unexplained).**
Session CC-20261218-cd73, 2026-12-18. Request a3d013b3, approved by Ali on 2026-12-17.
Basecamp: https://app.basecamp.com/3945211/buckets/24865175/todos/10610777448

## What was compared

The tool scanned commit `48fb4906af0a737bcaa9101ce4d411645f5adaa7` from a local checkout (no
platform Run button, no sandbox, nothing written anywhere but a local report). That result was then
compared with Mihret's committed evidence:
`MihretColaberry1/ColaberryInternship docs/evidence/design-token-drift-audit/L1-inventory-48fb4906.csv`
at commit `510f026698ecf668c90ea9c8fe57b942bbe5c31b`, plus `decisions/spacing-reading-01.md`.

- **Colour:** every one of her 3,874 rows, matched by file, line and value. Each match also has to agree on scope tag, line kind and outcome. This covers the 2,154 occurrences in the request totals, the 1,358 unresolved ones, and the 362 Ali asked to add (condition 1).
- **Spacing:** all 3,342 occurrences, matched by count and by shared count for each of the 72 values.
- **Files:** 1,423 in scope, 1,423 scanned, 264 shared, 0 unreadable.

## Totals

| Line | Mihret (L1) | Tool | Same? |
|---|---:|---:|---|
| Confirmed drift, exact | 21 | 21 | yes |
| Confirmed drift, exact-ambiguous | 513 | 513 | yes |
| Near, for review | 211 | 211 | yes |
| Gaps | 1,407 | 1,405 | explained (2 computed values, below) |
| Unclassified | 2 | 4 | explained (the same 2) |
| Unresolved, under exception IDs | 1,358 | 1,358 | yes, and each ID's count matches |
| Preview strings (D6) | 215 | 215 | yes |
| Allow-listed (A3) | 70 | 70 | yes |
| Chart colours (A1) | 52 | 52 | yes |
| Dark-only | 18 | 18 | yes |
| Open bridge literals | 7 | 7 | yes |
| Spacing occurrences / values | 3,342 / 72 | 3,342 / 72 | yes, every value |
| Legacy references (D9): reads / files | 1,129 / 104 | 1,129 / 104 | yes |
| Legacy-only names declared / read | 93 / 61 | 93 / 61 | yes (the report's "93" is declared names; 61 of them are read) |
| Fallbacks: occurrences / pairs / equal / stale / not in contract | 262 / 102 / 40 / 142 / 80 | same | yes |

A full scan takes about 1.7 seconds after the checkout is in place.

## The 11 differences, all explained

1. **Nine values Mihret removed in L1 step 32 (decision J12).** These are MetricTile enum values, not colours: `AnalyticsTab.tsx` lines 202, 211, 219 and 227, and `HealthDashboardTab.tsx` lines 186, 195, 260, 261 and 262. The tool still finds them and reports them as "not colours", so they are counted nowhere.
2. **Two computed values.** These are `CoryOverlay.tsx:118` `rgba(255,255,255,${...})` (C0938) and `TimelineCard.tsx:35` `hsl(${h % 360} 48% 42%)` (C0933). A template has no fixed colour, so R0 §3.2 and Mihret's condition of 2026-12-12 ("computed hsl() unclassified") make each one unclassified. The L1 record lists them as gaps. **For Mihret and Aleem to confirm which reading stands.** Either way, confirmed drift does not change.

## Two rules the comparison pinned down

- **The role family is matched by name prefix, in any layer.** Her run log, step 7, says: "the DS semantic group is by name prefix". At 48fb4906 this matters for one value. `#F1F1F0` matches both `--surface-sunken` (DS) and `--status-unmapped-bg` (declared in `tokens.css`), so it is exact-ambiguous, as she recorded it. Restricting the family to the DS layer would wrongly make it exact.
- **The same line can appear twice in one file, decided differently.** In `IntelligenceAnalyticsGrid.tsx`, `critical: '#E53E3E',` appears twice: once as a chart colour, once as a colour. A recorded decision is therefore keyed by the line's text *and* its position among identical lines in that file. Without this, one decision overwrote the other. A unit test now holds this, and a mutation test confirmed the test fails when the fix is removed.

## How to rerun it

From `backend/`, with a checkout of the commit at `<checkout>` and Mihret's evidence folder at `<evidence>`:

```
npx ts-node src/scripts/designTokenDriftAcceptance.ts <checkout> <evidence>/L1-inventory-48fb4906.csv <evidence>/decisions/spacing-reading-01.md <out-dir>
```

It writes `<out-dir>/acceptance-48fb4906.json` and exits 1 if any difference is unexplained.
`src/scripts/buildDesignTokenDriftLedger.ts` rebuilds the shipped decision ledger from the same CSV. It refuses if any of her rows does not match an occurrence in the checkout.

## What this does not show

- It does not show that a run on the platform works. That needs the deploy, then the grant from the review console. "Done" means `/api/admin/tools` reports `usable: true`.
- It does not check commits other than 48fb4906. On a new commit, a line nobody has decided is reported as "no recorded decision", never guessed.
