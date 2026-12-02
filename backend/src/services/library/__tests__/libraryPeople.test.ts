import { createLinkedPeople, MAX_EMAILS, MAX_RECORDS, ROW_CAP, STEPS, type LinkedPeople } from '../libraryPeople';
import { emptyTables, fakePeopleDb, type FakeTables } from './fixtures/fakePeopleDb';

/**
 * UNIT tests for the linked-people lookup (LB2.3, CC-20261201-hn2n; D1). An in-memory twin answers each query
 * (fixtures/fakePeopleDb.ts), so these prove the WALK: both directions, chains, limits, unclear reasons, normalisation.
 * The real SQL against a real Postgres is libraryPeople.integration.test.ts (CI only).
 */

const E1 = '11111111-1111-4111-8111-111111111111';
const E2 = '22222222-2222-4222-8222-222222222222';
const PI = '33333333-3333-4333-8333-333333333333';
const OM = '44444444-4444-4444-8444-444444444444';
const P1 = '55555555-5555-4555-8555-555555555555';
const AD = '66666666-6666-4666-8666-666666666666';

const lookup = (t: Partial<FakeTables>) => {
  const db = fakePeopleDb({ ...emptyTables(), ...t });
  return { db, linkedPeople: createLinkedPeople(db.query) };
};
const emailsOf = (r: LinkedPeople) => (r.clear ? r.emails : ['UNCLEAR:' + r.reason]);

/** Each link alone joins a@x and b@x, from either side. */
const LINKS: Array<[string, Partial<FakeTables>]> = [
  ['1+2 org member names an enrollment', { org_members: [{ id: OM, email: 'a@x', enrollment_id: E2 }], enrollments: [{ id: E2, email: 'b@x' }] }],
  ['2 org member names an identity', { org_members: [{ id: OM, email: 'a@x', platform_identity_id: PI }], platform_identities: [{ id: PI, primary_email: 'b@x' }] }],
  ['3 identity link to an enrollment', { platform_identities: [{ id: PI, primary_email: 'a@x' }], platform_identity_links: [{ id: 'l1', platform_identity_id: PI, link_type: 'enrollment', linked_entity_id: E2 }], enrollments: [{ id: E2, email: 'b@x' }] }],
  ['3 identity link to a lead (integer id)', { platform_identities: [{ id: PI, primary_email: 'a@x' }], platform_identity_links: [{ id: 'l1', platform_identity_id: PI, link_type: 'lead', linked_entity_id: '42' }], leads: [{ id: 42, email: 'b@x' }] }],
  ['3 identity link to an admin login', { platform_identities: [{ id: PI, primary_email: 'a@x' }], platform_identity_links: [{ id: 'l1', platform_identity_id: PI, link_type: 'admin_user', linked_entity_id: AD }], admin_users: [{ id: AD, email: 'b@x' }] }],
  ['4 enrollment lead_id', { enrollments: [{ id: E1, email: 'a@x', lead_id: 7 }], leads: [{ id: 7, email: 'b@x' }] }],
  ['5 explorer journey row', { enrollments: [{ id: E1, email: 'a@x' }], explorer_journey_profiles: [{ enrollment_id: E1, lead_id: 8, email_normalized: 'a@x' }], leads: [{ id: 8, email: 'b@x' }] }],
  ['5 explorer saved email', { enrollments: [{ id: E1, email: 'a@x' }], explorer_journey_profiles: [{ enrollment_id: E1, email_normalized: 'b@x' }] }],
  ['5 growth journey profile row', { enrollments: [{ id: E1, email: 'a@x' }], growth_journey_profiles: [{ enrollment_id: E1, lead_id: 9 }], leads: [{ id: 9, email: 'b@x' }] }],
  ['5 growth journey enrollment row', { enrollments: [{ id: E1, email: 'a@x' }], growth_journey_enrollments: [{ enrollment_id: E1, lead_id: 9 }], leads: [{ id: 9, email: 'b@x' }] }],
  ['6 person primary email and its lead', { persons: [{ id: P1, primary_email: 'a@x' }], leads: [{ id: 3, email: 'b@x', person_id: P1 }] }],
  ['6 person and its enrollment', { persons: [{ id: P1, primary_email: 'a@x' }], enrollments: [{ id: E2, email: 'b@x', person_id: P1 }] }],
  ['7 verified inbox', { enrollments: [{ id: E1, email: 'a@x' }], job_search_inboxes: [{ enrollment_id: E1, address: 'b@x', mailbox: 'b@x', verified_at: '2026-01-01' }] }],
  ['8 confirmed admissions link to an outside record', { enrollments: [{ id: E1, email: 'a@x' }, { id: E2, email: 'b@x' }],
    admissions_ops_identity_links: [{ enterprise_ref: E1, system: 'zendesk', system_id: 'Z1', status: 'linked', decided_by: 'ali' }, { enterprise_ref: E2, system: 'ZENDESK', system_id: ' z1 ', status: 'linked', decided_by: 'ali' }] }],
  ['8 app_colaberry names another enrollment', { enrollments: [{ id: E1, email: 'a@x' }, { id: E2, email: 'b@x' }],
    admissions_ops_identity_links: [{ enterprise_ref: E1, system: 'app_colaberry', system_id: E2, status: 'linked', decided_by: 'ali' }] }],
  ['9 two leads on one GHL id', { leads: [{ id: 1, email: 'a@x', ghl_contact_id: 'G1' }, { id: 2, email: 'b@x', ghl_contact_id: ' g1 ' }] }],
];

describe('linkedPeople: each link joins two emails, from either side', () => {
  test.each(LINKS)('%s', async (_name, t) => {
    const { linkedPeople } = lookup(t);
    expect(emailsOf(await linkedPeople('a@x'))).toEqual(['a@x', 'b@x']);
    expect(emailsOf(await linkedPeople('b@x'))).toEqual(['a@x', 'b@x']);
  });

  test('every step is used by at least one of the link cases above (no dead link)', async () => {
    const used = new Set<string>();
    for (const [, t] of LINKS) {
      const { db, linkedPeople } = lookup(t);
      await linkedPeople('a@x'); await linkedPeople('b@x');
      db.calls.forEach((c) => used.add(c));
    }
    expect(STEPS.map((s) => s.link).filter((l) => !used.has(l))).toEqual([]);
  });
});

describe('linkedPeople: what does NOT link', () => {
  const alone = async (t: Partial<FakeTables>) => emailsOf(await lookup(t).linkedPeople('a@x'));
  test('an unverified inbox', async () => {
    expect(await alone({ enrollments: [{ id: E1, email: 'a@x' }], job_search_inboxes: [{ enrollment_id: E1, address: 'b@x', mailbox: 'b@x', verified_at: null }] })).toEqual(['a@x']);
  });
  test.each([['needs_review', 'ali'], ['rejected', 'ali'], ['linked', null], ['linked', '  ']])('an admissions link with status %s and decided_by %p', async (status, by) => {
    expect(await alone({ enrollments: [{ id: E1, email: 'a@x' }, { id: E2, email: 'b@x' }],
      admissions_ops_identity_links: [{ enterprise_ref: E1, system: 'app_colaberry', system_id: E2, status, decided_by: by }] })).toEqual(['a@x']);
  });
  test('blank GHL ids', async () => {
    expect(await alone({ leads: [{ id: 1, email: 'a@x', ghl_contact_id: '  ' }, { id: 2, email: 'b@x', ghl_contact_id: '' }] })).toEqual(['a@x']);
  });
  test('the same name on two records (never matched by name)', async () => {
    expect(await alone({ enrollments: [{ id: E1, email: 'a@x' }, { id: E2, email: 'b@x' }] })).toEqual(['a@x']);
  });
  test('blank emails are ignored, and an admin login alone is a group of one', async () => {
    const r = await lookup({ admin_users: [{ id: AD, email: 'a@x' }], enrollments: [{ id: E1, email: '   ' }] }).linkedPeople('a@x');
    expect(r).toEqual({ clear: true, emails: ['a@x'], records: { enrollment: [], admin: [AD], lead: [], identity: [], member: [], person: [], outside: [] } });
  });
});

describe('linkedPeople: chains, case and repeat runs', () => {
  const chain: Partial<FakeTables> = {
    // a -> lead 1 -> ghl:g -> lead 2 (c) -> person -> enrollment E2 (d) -> app_colaberry E1 (e) -> inbox (f)
    leads: [{ id: 1, email: ' A@X ', ghl_contact_id: 'g' }, { id: 2, email: 'c@x', ghl_contact_id: 'G', person_id: P1 }],
    persons: [{ id: P1, primary_email: 'c@x' }],
    enrollments: [{ id: E2, email: 'd@x', person_id: P1 }, { id: E1, email: 'e@x' }],
    admissions_ops_identity_links: [{ enterprise_ref: E2, system: 'app_colaberry', system_id: E1, status: 'linked', decided_by: 'k' }],
    job_search_inboxes: [{ enrollment_id: E1, address: 'F@X', mailbox: 'f@x', verified_at: 'now' }],
  };
  test('follows a chain through several link tables until nothing new is found', async () => {
    const r = await lookup(chain).linkedPeople('  a@X ');
    expect(emailsOf(r)).toEqual(['a@x', 'c@x', 'd@x', 'e@x', 'f@x']);
    expect(r.clear && r.records.outside).toEqual(['ghl:g']);
  });
  test('the same answer from any email in the group, and twice in a row (reads only)', async () => {
    const { linkedPeople } = lookup(chain);
    const first = await linkedPeople('f@x');
    expect(await linkedPeople('F@X')).toEqual(first);
    expect(await linkedPeople('a@x')).toEqual(first);
  });
});

describe('linkedPeople: unclear', () => {
  test('a link to a deleted lead (enrollment lead_id)', async () => {
    const r = await lookup({ enrollments: [{ id: E1, email: 'a@x', lead_id: 99 }] }).linkedPeople('a@x');
    expect(r).toEqual({ clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: '99' } });
  });
  test.each([
    ['identity link to a missing enrollment', { platform_identities: [{ id: PI, primary_email: 'a@x' }], platform_identity_links: [{ id: 'l1', platform_identity_id: PI, link_type: 'enrollment', linked_entity_id: E2 }] }],
    ['identity link with a bad id', { platform_identities: [{ id: PI, primary_email: 'a@x' }], platform_identity_links: [{ id: 'l1', platform_identity_id: PI, link_type: 'lead', linked_entity_id: 'not-a-number' }] }],
    ['org member pointing to a missing enrollment', { org_members: [{ id: OM, email: 'a@x', enrollment_id: E2 }] }],
    ['growth journey row with a deleted lead', { enrollments: [{ id: E1, email: 'a@x' }], growth_journey_enrollments: [{ enrollment_id: E1, lead_id: 404 }] }],
    ['admissions link to a missing enrollment', { enrollments: [{ id: E1, email: 'a@x' }], admissions_ops_identity_links: [{ enterprise_ref: E1, system: 'app_colaberry', system_id: E2, status: 'linked', decided_by: 'k' }] }],
  ] as Array<[string, Partial<FakeTables>]>)('a missing record: %s', async (_n, t) => {
    const r = await lookup(t).linkedPeople('a@x');
    expect(r.clear ? 'clear' : r.reason).toBe('missing_record');
  });
  test('an outside record is never missing', async () => {
    const r = await lookup({ leads: [{ id: 1, email: 'a@x', ghl_contact_id: 'nobody-else' }] }).linkedPeople('a@x');
    expect(r.clear && r.records.outside).toEqual(['ghl:nobody-else']);
  });
  test('an unknown link_type names the link row, never an email', async () => {
    const r = await lookup({ platform_identities: [{ id: PI, primary_email: 'a@x' }], platform_identity_links: [{ id: 'l9', platform_identity_id: PI, link_type: 'visitor', linked_entity_id: '1' }] }).linkedPeople('a@x');
    expect(r).toEqual({ clear: false, reason: 'unknown_link_type', detail: { link: 'platform_identity_links', recordId: 'l9' } });
  });
  test('a failed query gives its SQL code and link, and never throws', async () => {
    const { db, linkedPeople } = lookup({ enrollments: [{ id: E1, email: 'a@x' }] });
    db.failOn.add('persons.by_email');
    expect(await linkedPeople('a@x')).toEqual({ clear: false, reason: 'query_failed', detail: { link: 'persons.by_email', sqlCode: '42P01' } });
  });
  test('a blank or malformed sign-in email', async () => {
    const { linkedPeople } = lookup({});
    expect((await linkedPeople('   ')).clear).toBe(false);
    expect((await linkedPeople('no-at-sign')).clear).toBe(false);
  });
  test.each([[MAX_EMAILS, true], [MAX_EMAILS + 1, false]])('%i emails in one group: clear is %p', async (n, clear) => {
    // One person row and n-1 leads on it, each with its own email: n emails, n records (person + leads).
    const leads = Array.from({ length: n - 1 }, (_, i) => ({ id: i + 1, email: `p${i}@x`, person_id: P1 }));
    const r = await lookup({ persons: [{ id: P1, primary_email: 'a@x' }], leads }).linkedPeople('a@x');
    expect(r.clear).toBe(clear);
    if (r.clear) expect(r.emails).toHaveLength(n); else expect(r.reason).toBe('too_many_emails');
  });
  test.each([[MAX_RECORDS, true], [MAX_RECORDS + 1, false]])('%i records in one group: clear is %p', async (n, clear) => {
    // One email; a person row (1 record) and n-1 leads with the same email.
    const leads = Array.from({ length: n - 1 }, (_, i) => ({ id: i + 1, email: 'a@x', person_id: P1 }));
    const r = await lookup({ persons: [{ id: P1, primary_email: 'a@x' }], leads }).linkedPeople('a@x');
    expect(r.clear).toBe(clear);
    if (!r.clear) expect(r.reason).toBe('too_many_records');
  });
  test('a query that returns the row cap is over the record limit', async () => {
    const leads = Array.from({ length: ROW_CAP }, (_, i) => ({ id: i + 1, email: 'a@x' }));
    const r = await lookup({ leads }).linkedPeople('a@x');
    expect(r).toEqual({ clear: false, reason: 'too_many_records', detail: { link: 'leads.by_email' } });
  });
});

describe('linkedPeople: a missing record of each kind is unclear, naming the step that read it', () => {
  test('a lead whose person_id names a missing person', async () => {
    const r = await lookup({ leads: [{ id: 1, email: 'a@x', person_id: P1 }] }).linkedPeople('a@x');
    expect(r).toEqual({ clear: false, reason: 'missing_record', detail: { link: 'persons.by_id', recordKind: 'person', recordId: P1 } });
  });
  test('an identity link that names a missing admin login', async () => {
    const r = await lookup({ platform_identities: [{ id: PI, primary_email: 'a@x' }],
      platform_identity_links: [{ id: 'l1', platform_identity_id: PI, link_type: 'admin_user', linked_entity_id: AD }] }).linkedPeople('a@x');
    expect(r).toEqual({ clear: false, reason: 'missing_record', detail: { link: 'admin_users.by_id', recordKind: 'admin', recordId: AD } });
  });
  test('an org member whose platform_identity_id names a missing identity', async () => {
    const r = await lookup({ org_members: [{ id: OM, email: 'a@x', platform_identity_id: PI }] }).linkedPeople('a@x');
    expect(r).toEqual({ clear: false, reason: 'missing_record', detail: { link: 'platform_identities.by_id', recordKind: 'identity', recordId: PI } });
  });
  test('an org member found by email that is gone when its row is read', async () => {
    const { db, linkedPeople } = lookup({ org_members: [{ id: OM, email: 'a@x' }] });
    db.vanish.add('org_members.by_id');
    expect(await linkedPeople('a@x')).toEqual({ clear: false, reason: 'missing_record', detail: { link: 'org_members.by_id', recordKind: 'member', recordId: OM } });
  });
  test('the same groups are clear when each record exists', async () => {
    const { linkedPeople } = lookup({
      leads: [{ id: 1, email: 'a@x', person_id: P1 }], persons: [{ id: P1, primary_email: 'a@x' }],
      platform_identities: [{ id: PI, primary_email: 'b@x' }], admin_users: [{ id: AD, email: 'b@x' }],
      platform_identity_links: [{ id: 'l1', platform_identity_id: PI, link_type: 'admin_user', linked_entity_id: AD }],
      org_members: [{ id: OM, email: 'c@x', platform_identity_id: PI }],
    });
    expect(emailsOf(await linkedPeople('a@x'))).toEqual(['a@x']);
    expect(emailsOf(await linkedPeople('c@x'))).toEqual(['b@x', 'c@x']);
  });
});

describe('linkedPeople: link 7, each half of a verified inbox on its own', () => {
  const inbox = (address: string, mailbox: string, verified: boolean): Partial<FakeTables> => ({
    enrollments: [{ id: E1, email: 'a@x' }],
    job_search_inboxes: [{ enrollment_id: E1, address, mailbox, verified_at: verified ? '2026-01-01' : null }],
  });
  test.each([
    ['only the address', 'b@x', 'other@x'],
    ['only the mailbox', 'other@x', 'b@x'],
  ])('%s is the other email: joined from either side', async (_n, address, mailbox) => {
    const { linkedPeople } = lookup(inbox(address, mailbox, true));
    expect(emailsOf(await linkedPeople('a@x'))).toEqual(['a@x', 'b@x', 'other@x']);
    expect(emailsOf(await linkedPeople('b@x'))).toEqual(['a@x', 'b@x', 'other@x']);
  });
  test.each([
    ['only the address', 'b@x', 'other@x'],
    ['only the mailbox', 'other@x', 'b@x'],
  ])('%s is the other email, unverified: not joined from either side', async (_n, address, mailbox) => {
    const { linkedPeople } = lookup(inbox(address, mailbox, false));
    expect(emailsOf(await linkedPeople('a@x'))).toEqual(['a@x']);
    expect(emailsOf(await linkedPeople('b@x'))).toEqual(['b@x']);
  });
});

test('a person known only through an org_members row (as an agent-domain manager is) is a group of one', async () => {
  const r = await lookup({ org_members: [{ id: OM, email: 'a@x' }] }).linkedPeople('A@X ');
  expect(r).toEqual({ clear: true, emails: ['a@x'], records: { enrollment: [], admin: [], lead: [], identity: [], member: [OM], person: [], outside: [] } });
});
