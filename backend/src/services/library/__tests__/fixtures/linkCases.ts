import type { Seed } from './peopleSeed';

/**
 * D1's links 2 to 9 (LB2.5, CC-20261201-hn2n), each building ONE link between email a and email b with no other link, for
 * the decision half of D1: "A shares, and B cannot approve, send back or reject it". The same cases LB2.3 proves the lookup
 * with (libraryPeople.integration.test.ts), kept here so that graded test file is not changed. Integration tests only.
 */
export type LinkCase = [string, (s: Seed, a: string, b: string) => Promise<void>];
const DECIDER = 'kes';

export const LINK_CASES: LinkCase[] = [
  ['2 an org member and its enrollment', async (s, a, b) => { await s.member(await s.org('org'), a, { enrollment_id: await s.enrollment(b) }); }],
  ['2 an org member and its identity', async (s, a, b) => { await s.member(await s.org('org'), a, { platform_identity_id: await s.identity(b) }); }],
  ['3 an identity link to an enrollment', async (s, a, b) => s.identityLink(await s.identity(a), 'enrollment', await s.enrollment(b), 'backfill')],
  ['3 an identity link to a lead', async (s, a, b) => s.identityLink(await s.identity(a), 'lead', String(await s.lead(b)), null)],
  ['3 an identity link to an admin login', async (s, a, b) => s.identityLink(await s.identity(a), 'admin_user', await s.admin(b), 'manual')],
  ['4 an enrollment and its lead_id', async (s, a, b) => { await s.enrollment(a, { lead_id: await s.lead(b) }); }],
  ['5 explorer_journey_profiles (enrollment and lead)', async (s, a, b) => s.explorer(await s.enrollment(a), await s.lead(b), a)],
  ['5 explorer_journey_profiles saved email', async (s, a, b) => s.explorer(await s.enrollment(a), null, b)],
  ['5 growth_journey_profiles', async (s, a, b) => s.growth('growth_journey_profiles', await s.enrollment(a), await s.lead(b))],
  ['5 growth_journey_enrollments', async (s, a, b) => s.growth('growth_journey_enrollments', await s.enrollment(a), await s.lead(b))],
  ['6 a person and its lead', async (s, a, b) => s.setPerson('leads', await s.lead(b), await s.person(a))],
  ['6 a person and its enrollment', async (s, a, b) => s.setPerson('enrollments', await s.enrollment(b), await s.person(a))],
  ['7 a verified job-search inbox', async (s, a, b) => s.inbox(await s.enrollment(a), b, true)],
  ['8 two enrollments on one confirmed outside record', async (s, a, b) => {
    const id = `z-${a.split('@')[0]}`;
    await s.admissions(await s.enrollment(a), 'zendesk', id, 'linked', DECIDER);
    await s.admissions(await s.enrollment(b), 'zendesk', id, 'linked', DECIDER);
  }],
  ['8 app_colaberry names another enrollment', async (s, a, b) => s.admissions(await s.enrollment(a), 'app_colaberry', await s.enrollment(b), 'linked', DECIDER)],
  ['9 two leads on one GHL id', async (s, a, b) => {
    const g = `ghl-${a.split('@')[0]}`;
    await s.lead(a, { ghl_contact_id: g });
    await s.lead(b, { ghl_contact_id: g });
  }],
];

/** A's record points to a lead whose email is b; deleting that lead leaves A's side unclear (D1, required checks for LB2.5). */
export const DELETED_LEAD_CASES: LinkCase[] = [
  ['link 3', async (s, a, b) => s.identityLink(await s.identity(a), 'lead', String(await s.lead(b)), null)],
  ['enrollments.lead_id', async (s, a, b) => { await s.enrollment(a, { lead_id: await s.lead(b) }); }],
  ['growth_journey_profiles', async (s, a, b) => s.growth('growth_journey_profiles', await s.enrollment(a), await s.lead(b))],
  ['growth_journey_enrollments', async (s, a, b) => s.growth('growth_journey_enrollments', await s.enrollment(a), await s.lead(b))],
];
