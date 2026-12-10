import type { CostAssumptions, LineCost, PersonCost, RevenueLine } from './costModel';
import { loadPeopleRoster } from './costPeopleRoster';
import type { RosterSource } from './costPeopleRoster';

/**
 * R28 — the starting numbers, and where each one came from.
 *
 * This is the seed, not the truth. Anything an authorized viewer edits is stored in
 * `cost_panel_assumptions` / `cost_panel_people` and overrides what is here, so this file is
 * what the panel shows on a database that has never been edited.
 *
 * ── THE CONFIDENCE FIELD IS THE POINT OF THIS FILE ───────────────────────────────────────
 *
 * `measured` came out of a real record and is cited. `estimate` is a market band for the role
 * and is almost certainly wrong for the individual. A panel that showed both in the same
 * typeface would be read as though every figure were equally solid, and 79% of this cost base
 * is `estimate`.
 *
 * Salaries are estimates because they do not exist anywhere readable: 722 tables in production
 * carry no payroll, and a full audit of Ali's mailbox over roughly twenty query families
 * returned no compensation figure for any of the fourteen salaried staff. Paychex holds them.
 */

/**
 * Scope: Colaberry Training, the people who report to Ali. Boston sales is excluded.
 *
 * The roster itself is NOT in this file, and must never be put back. It is twenty-three real
 * people by name, each beside a monthly pay figure, two of them annotated with the date they
 * were laid off - and this repository is public. It is supplied at runtime instead. See
 * `costPeopleRoster.ts` for the three places it is read from, and why an access check on the
 * endpoint never addressed this.
 *
 * On a checkout that was never given a roster this is an empty array and
 * `PEOPLE_ROSTER_SOURCE` reads `not-configured`. Those two have to be read together: an empty
 * roster means nobody told this deployment who works here, which is a different claim from
 * nobody costing anything, and the panel must not render the first as the second.
 */
const ROSTER = loadPeopleRoster();

export const SEED_PEOPLE: PersonCost[] = ROSTER.people;

/** Which of the three sources the roster in memory came from, or `not-configured`. */
export const PEOPLE_ROSTER_SOURCE: RosterSource = ROSTER.source;

export const SEED_LINES: LineCost[] = [
  { key: 'meta', label: 'Meta advertising', monthly: 2710, sharePct: 100, confidence: 'measured', evidence: 'marketing_spend_facts: $2,709.53 Nov, $2,260.43 Oct.' },
  { key: 'contractors_admin', label: '1099 contractors, admin', monthly: 3400, sharePct: 100, confidence: 'measured', evidence: 'Reconciled across 44 monthly commission workbooks, 2023-01 to 2026-09.' },
  { key: 'insurance', label: 'Health, dental, life, disability', monthly: 1519, sharePct: 100, confidence: 'measured', evidence: 'School P&L. The tell: you cannot insure people who do not exist, so W2 wages are real and coded to another class.' },
  { key: 'microsoft', label: 'Microsoft 365', monthly: 451, sharePct: 50, confidence: 'measured', evidence: '~$451/mo company-wide across 3 receipts.' },
  { key: 'anthropic', label: 'Anthropic', monthly: 213, sharePct: 100, confidence: 'measured', evidence: '$213.20 every month, 3 identical receipts.' },
  { key: 'referralrock', label: 'ReferralRock', monthly: 200, sharePct: 100, confidence: 'measured', evidence: '2 charges of $200.' },
  { key: 'hetzner', label: 'Hetzner (production VPS)', monthly: 90, sharePct: 100, confidence: 'measured', evidence: '$71.62 then $86.89 then $109.81. Up 53% in three months and nothing is watching it.' },
  { key: 'hubspot', label: 'HubSpot', monthly: 28, sharePct: 50, confidence: 'measured', evidence: '$27.89/mo.' },
  { key: 'agent_llm', label: 'AI agent LLM spend', monthly: 14, sharePct: 100, confidence: 'measured', evidence: '$12.27 assistant + $2.05 certprep + $0.0207 Reese over 30 days. A floor: the repo scores its own cost observability 30/100.' },
  { key: 'cloudflare', label: 'Cloudflare', monthly: 5, sharePct: 100, confidence: 'measured', evidence: '$5.33/mo.' },

  { key: 'rent', label: 'Rent / office', monthly: 0, sharePct: 50, confidence: 'unknown', evidence: 'Rent invoices forwarded to accounting in Oct and Nov. Amount not readable from email.' },
  { key: 'aws', label: 'Amazon Web Services', monthly: 0, sharePct: 50, confidence: 'unknown', evidence: 'Invoice 2 Nov, account 903195713680.' },
  { key: 'zoom', label: 'Zoom', monthly: 0, sharePct: 100, confidence: 'unknown', evidence: 'Daily recording notifications, so it is live.' },
  { key: 'vimeo', label: 'Vimeo', monthly: 0, sharePct: 100, confidence: 'unknown', evidence: 'Went dark for non-payment on 3 Nov. Course video hosting.' },
  { key: 'zendesk', label: 'Zendesk', monthly: 0, sharePct: 100, confidence: 'unknown', evidence: '"Payment successful" 5 Nov.' },
  { key: 'applied', label: 'Applied Innovations (hosting)', monthly: 0, sharePct: 100, confidence: 'unknown', evidence: 'OVERDUE: two overdue notices and two failed card payments in November.' },
  { key: 'twilio', label: 'Twilio / Aircall', monthly: 0, sharePct: 100, confidence: 'unknown', evidence: 'Error alarms daily, so metered and live.' },
  { key: 'credly', label: 'Credly by Pearson', monthly: 0, sharePct: 100, confidence: 'unknown', evidence: 'Invoice thread with Ram, 16 Nov. Student certificates.' },
  { key: 'adobe', label: 'Adobe Creative Cloud', monthly: 0, sharePct: 100, confidence: 'unknown', evidence: 'Pending app approval requests.' },
  { key: 'insurance_legal', label: 'Insurance, legal, state filings', monthly: 0, sharePct: 50, confidence: 'unknown', evidence: 'No evidence either way.' },
];

export const SEED_REVENUE: RevenueLine[] = [
  { key: 'legacy_da', label: 'Legacy DA subscription book', monthly: 11025, note: 'Measured at the processor and re-scoped 2026-12-08: $11,025/mo over the three complete months to 30 November. Was $11,507 until the origin rule was fixed; it had been counting $481/mo of cancelled membership as legacy, because our own app nulls a subscription schedule id when it suspends one. Declining: $12,091 on a 12-month average, $11,512 over six months, $10,592 in November alone, so the 12-month figure overstates today by 10%. 138 schedules billed, only 72 collecting anything; 48 dead ones suspended, 42 on 7 Dec and 6 on 8 Dec, which stops $11,900/mo of failed retries and changes this line by nothing. Still about 3x the entire new business.' },
  { key: 'membership', label: 'AI Accelerator membership', monthly: 3581, note: '19 payers. The only engine that earns. New paid enrollments fell 63, 35, 5, 1 across July to October.' },
  { key: 'isa', label: 'Real ISA placement fees', monthly: 2150, note: 'Traceable placement cash is $17,211 over eight months from four students.' },
  { key: 'enterprise', label: 'Enterprise / B2B seats', monthly: 0, note: 'Shipped. Zero companies have ever bought.' },
  { key: 'gov', label: 'Government contracts', monthly: 0, note: 'Zero submissions, zero contracts, zero revenue.' },
  { key: 'live', label: 'Colaberry Live', monthly: 0, note: 'Two broadcasts, both engineering tests. Zero viewer sessions.' },
];

/**
 * Defaults for the adjustable dials.
 *
 * `commissionMonthly` is the agreed wind-down figure for November and December, not October's
 * actual. Ali's decisions on Basecamp 10481297267 cut the mentor base from $350 to $200, ended
 * Tier II, and sunset the whole program on 31 December. October was $5,325; January is about
 * $300 plus placements.
 */
export const SEED_ASSUMPTIONS: CostAssumptions = {
  burdenUsPct: 22,
  burdenIntlPct: 8,
  processingPct: 2.9,
  hoursPerWeek: 40,
  commissionMonthly: 2750,
};

/** Keys an editor is allowed to change. Anything else is refused by the controller. */
export const ASSUMPTION_KEYS = [
  'burdenUsPct', 'burdenIntlPct', 'processingPct', 'hoursPerWeek', 'commissionMonthly',
] as const;
export type AssumptionKey = typeof ASSUMPTION_KEYS[number];
