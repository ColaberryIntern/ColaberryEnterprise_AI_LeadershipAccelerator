/**
 * INTEGRATION TEST (LB2.3, CC-20261201-hn2n): D1's linked-people lookup on a REAL Postgres, with the schema built by the
 * shared D8 setup (db/__tests__/helpers/libraryPlatformSchema.ts). Requires DATABASE_URL; the CI integration tier
 * (scripts/ci/runIntegrationSuites.js) gives this file its own empty database. Never point it at a real database.
 *
 * What it proves (each with its own emails, so cases never link to each other):
 *   - each of links 1 to 9, one at a time with no other link between the two emails, joins them from EITHER side, including
 *     each link-5 table, both the lead and the enrollment part of link 6, an enrollment whose email later changed, two
 *     enrollments on one person, a verified inbox, link 8 with app_colaberry and two enrollments on one outside record, and
 *     link 9 with two leads on one GHL id and a lead joined to an enrollment through a GHL id a person confirmed in link 8;
 *   - what must NOT link: an unverified inbox, every admissions status with and without decided_by, blank GHL ids, a name;
 *   - for each of links 2 to 9: A has an internship application (and management sections) and B has management sections,
 *     and either one who signs in is an intern, while B alone is an employee (the decision half of D1 is LB2.5's);
 *   - a lead deleted after a clear result, on A's side (A's record points to it), in link 3, on enrollments and in both growth
 *     tables, makes the result unclear and the person an intern; the explorer foreign key keeps its lead from going missing;
 *   - a missing record and a bad id (no SQL error), an unknown link_type, two records on one identity, a chain through every
 *     link table, capitals and spaces, exactly 50 and 51 emails, 500 and 501 records, a real failed query, an admin login
 *     only, an identity only, and that running it twice changes nothing.
 * Every test fails if any SQL error was recorded that it did not cause on purpose (D8).
 */
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../../db/__tests__/helpers/libraryPlatformSchema';
import type { LinkedPeople } from '../libraryPeople';
import type { Seed } from './fixtures/peopleSeed';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryPeople.integration] SKIPPED: no DATABASE_URL. These prove D1 against a real Postgres; without one they are not evidence.');
}

type Case = [string, (s: Seed, a: string, b: string) => Promise<void>];
const DECIDER = 'kes';

/** Each link alone joins email a and email b. The number is D1's link number. */
const LINKS: Case[] = [
  ['2 an org member and its enrollment', async (s, a, b) => s.member(await s.org('org'), a, { enrollment_id: await s.enrollment(b) }).then(() => undefined)],
  ['2 an org member and its identity', async (s, a, b) => s.member(await s.org('org'), a, { platform_identity_id: await s.identity(b) }).then(() => undefined)],
  ['2 an org member in another organization', async (s, a, b) => { await s.org('first'); await s.member(await s.org('second'), a, { enrollment_id: await s.enrollment(b) }); }],
  ['3 an identity link to an enrollment (link_source backfill)', async (s, a, b) => s.identityLink(await s.identity(a), 'enrollment', await s.enrollment(b), 'backfill')],
  ['3 an identity link to a lead with an integer id (no link_source)', async (s, a, b) => s.identityLink(await s.identity(a), 'lead', String(await s.lead(b)), null)],
  ['3 an identity link to an admin login', async (s, a, b) => s.identityLink(await s.identity(a), 'admin_user', await s.admin(b), 'manual')],
  ['4 an enrollment and its lead_id', async (s, a, b) => { await s.enrollment(a, { lead_id: await s.lead(b) }); }],
  ['5 an explorer_journey_profiles row (enrollment and lead)', async (s, a, b) => s.explorer(await s.enrollment(a), await s.lead(b), a)],
  ['5 an explorer_journey_profiles saved email that is out of date', async (s, a, b) => s.explorer(await s.enrollment(a), null, b)],
  ['5 a growth_journey_profiles row', async (s, a, b) => s.growth('growth_journey_profiles', await s.enrollment(a), await s.lead(b))],
  ['5 a growth_journey_enrollments row', async (s, a, b) => s.growth('growth_journey_enrollments', await s.enrollment(a), await s.lead(b))],
  ['6 a person and its lead', async (s, a, b) => s.setPerson('leads', await s.lead(b), await s.person(a))],
  ['6 a person and its enrollment (the enrollment email changed later)', async (s, a, b) => s.setPerson('enrollments', await s.enrollment(b), await s.person(a))],
  ['6 two enrollments on one person, with different emails', async (s, a, b) => {
    const p = await s.person(`third.${a}`);
    await s.setPerson('enrollments', await s.enrollment(a), p);
    await s.setPerson('enrollments', await s.enrollment(b), p);
  }],
  ['7 a verified job-search inbox', async (s, a, b) => s.inbox(await s.enrollment(a), b, true)],
  ['8 two enrollments on one confirmed outside record', async (s, a, b) => {
    const id = `z-${a.split('@')[0]}`;
    await s.admissions(await s.enrollment(a), 'zendesk', id, 'linked', DECIDER);
    await s.admissions(await s.enrollment(b), 'ZenDesk', ` ${id.toUpperCase()} `, 'linked', DECIDER);
  }],
  ['8 app_colaberry names another enrollment', async (s, a, b) => s.admissions(await s.enrollment(a), 'app_colaberry', await s.enrollment(b), 'linked', DECIDER)],
  ['9 two leads on one GHL id', async (s, a, b) => {
    const g = `ghl-${a.split('@')[0]}`;
    await s.lead(a, { ghl_contact_id: g });
    await s.lead(b, { ghl_contact_id: ` ${g.toUpperCase()} ` });
  }],
  ['9 a lead joined to an enrollment through a GHL id confirmed in link 8', async (s, a, b) => {
    const g = `ghl-${a.split('@')[0]}`;
    await s.lead(a, { ghl_contact_id: g });
    await s.admissions(await s.enrollment(b), 'ghl', g, 'linked', DECIDER);
  }],
];

// One schema and one set of helpers for every block below (the D8 setup runs once per database, so once per file).
jest.setTimeout(240_000);
let ps: PlatformSchema;
let seed: Seed;
let fresh: (label: string) => string;
let linkedPeople: (email: string) => Promise<LinkedPeople>;
let signIn: (email: string) => Promise<{ role: string; unclear: string | null; sections: number }>;

const pair = (label: string) => { const p = fresh(label); return { a: `${p}-a@lib.test`, b: `${p}-b@lib.test` }; };
const group = async (email: string) => { const r = await linkedPeople(email); if (!r.clear) throw new Error(`unclear: ${r.reason} ${JSON.stringify(r.detail)}`); return r; };

if (HAS_DB) {
  beforeAll(async () => {
    const { setupLibraryPlatformSchema } = await import('../../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    const fixtures = await import('./fixtures/peopleSeed');
    fresh = fixtures.fresh;
    seed = await fixtures.makeSeed(ps.sequelize);
    const { createLinkedPeople } = await import('../libraryPeople');
    const { sequelizePeopleQuery, libraryAccessFor } = await import('../libraryAccessService');
    const { resolveBoardIdentity } = await import('../../board/boardIdentity');
    linkedPeople = createLinkedPeople(sequelizePeopleQuery(ps.sequelize));
    signIn = async (email) => {
      const who = await resolveBoardIdentity(email);
      const out = await libraryAccessFor(who, { db: ps.sequelize, env: { BOARD_LIBRARY_AUDIENCE: 'everyone' }, log: () => undefined });
      return { role: out.role, unclear: out.unclear, sections: who.sections.length };
    };
    ps.assertNoSqlErrors();
  });
  // Safe when the setup failed: no schema means no recorder to check, and close works whether or not setup finished.
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => { await closeLibraryPlatformSchema(); });
}

describeIfDb('D1: link 1, and links 2 to 9 from either side (requires DATABASE_URL)', () => {
  test('1 an email finds each kind of record whose email it is, with capitals and spaces in the stored value', async () => {
    const { a } = pair('link1');
    const stored = `  ${a.toUpperCase()} `;
    const enr = await seed.enrollment(stored);
    const lead = await seed.lead(stored);
    const admin = await seed.admin(stored);
    const member = await seed.member(await seed.org('org'), a, {});
    const identity = await seed.identity(a);
    const r = await group(` ${a.toUpperCase()}`);
    expect(r.emails).toEqual([a]);
    expect(r.records).toMatchObject({ enrollment: [enr], lead: [String(lead)], admin: [admin], member: [member], identity: [identity] });
  });

  describe.each(LINKS)('link %s', (_name, build) => {
    test('joins the two emails from either side', async () => {
      const { a, b } = pair(_name);
      await build(seed, a, b);
      const fromA = await group(a);
      const fromB = await group(b);
      expect(fromA.emails).toEqual(expect.arrayContaining([a, b]));
      expect(fromB).toEqual(fromA);
    });
  });

  describe.each(LINKS)('link %s, with an internship application on one side', (_name, build) => {
    test('A (intern with management sections) and B (management sections) both sign in as interns', async () => {
      const { a, b } = pair(`intern ${_name}`);
      await build(seed, a, b);
      await seed.application(await seed.staff(a), 'active');
      await seed.staff(b);
      const [sa, sb] = [await signIn(a), await signIn(b)];
      expect(sa).toEqual({ role: 'intern', unclear: null, sections: expect.any(Number) });
      expect(sb).toEqual({ role: 'intern', unclear: null, sections: expect.any(Number) });
      expect(sa.sections).toBeGreaterThan(0);
      expect(sb.sections).toBeGreaterThan(0);
    });
  });

  test('control: B with management sections and no link to an intern is an employee', async () => {
    const { b } = pair('control');
    await seed.staff(b);
    expect(await signIn(b)).toMatchObject({ role: 'employee', unclear: null });
  });

});

describeIfDb('D1: what must not link', () => {
  const alone = async (a: string) => (await group(a)).emails;
  test('an unverified inbox', async () => {
    const { a, b } = pair('unverified');
    await seed.inbox(await seed.enrollment(a), b, false);
    expect(await alone(a)).toEqual([a]);
  });
  test.each([['linked', null], ['needs_review', DECIDER], ['needs_review', null], ['rejected', DECIDER], ['rejected', null]])(
    'an admissions link with status %s and decided_by %p', async (status, by) => {
      const { a, b } = pair(`adm ${status}`);
      await seed.admissions(await seed.enrollment(a), 'app_colaberry', await seed.enrollment(b), status as string, by as string | null);
      expect(await alone(a)).toEqual([a]);
      expect(await alone(b)).toEqual([b]);
    });
  test('blank GHL ids', async () => {
    const { a, b } = pair('blankghl');
    await seed.lead(a, { ghl_contact_id: '   ' });
    await seed.lead(b, { ghl_contact_id: '' });
    expect(await alone(a)).toEqual([a]);
  });
  test('the same name (every test enrollment has the same full name)', async () => {
    const { a, b } = pair('samename');
    await seed.enrollment(a); await seed.enrollment(b);
    expect(await alone(a)).toEqual([a]);
  });

});

describeIfDb('D1: a lead deleted after a clear result, on A\'s side', () => {
  const cases: Case[] = [
    ['link 3', async (s, a, b) => s.identityLink(await s.identity(a), 'lead', String(await s.lead(b)), null)],
    ['enrollments.lead_id', async (s, a, b) => { await s.enrollment(a, { lead_id: await s.lead(b) }); }],
    ['growth_journey_profiles', async (s, a, b) => s.growth('growth_journey_profiles', await s.enrollment(a), await s.lead(b))],
    ['growth_journey_enrollments', async (s, a, b) => s.growth('growth_journey_enrollments', await s.enrollment(a), await s.lead(b))],
  ];
  test.each(cases)('%s: unclear, and A signs in as an intern', async (_n, build) => {
    const { a, b } = pair(`deleted ${_n}`);
    await build(seed, a, b);
    await seed.staff(a);
    expect(await signIn(a)).toMatchObject({ role: 'employee' });
    const leadId = Number((await group(a)).records.lead[0]);
    await seed.deleteLead(leadId);
    expect(await linkedPeople(a)).toEqual({ clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: String(leadId) } });
    expect(await signIn(a)).toEqual({ role: 'intern', unclear: 'linked_people', sections: expect.any(Number) });
  });

  test('the explorer_journey_profiles foreign key keeps its lead from going missing', async () => {
    const { a, b } = pair('explorerfk');
    const lead = await seed.lead(b);
    await seed.explorer(await seed.enrollment(a), lead, a);
    await seed.deleteLead(lead).catch(() => undefined);
    const errors = ps.takeSqlErrors();
    expect(errors.every((e) => e.code === '23503')).toBe(true);
    const [rows] = await ps.sequelize.query(`SELECT count(*)::int AS n FROM explorer_journey_profiles j LEFT JOIN leads l ON l.id = j.lead_id
                                             WHERE j.lead_id IS NOT NULL AND l.id IS NULL`);
    expect((rows as Array<{ n: number }>)[0].n).toBe(0);
    expect((await linkedPeople(a)).clear).toBe(true);
  });

});

describeIfDb('D1: unclear, and the records it follows', () => {
  test('a link to a missing record, and to a bad id, is unclear and causes no SQL error', async () => {
    const { a } = pair('missing');
    const id = await seed.identity(a);
    await seed.identityLink(id, 'enrollment', '99999999-9999-4999-8999-999999999999', null);
    expect(await linkedPeople(a)).toMatchObject({ clear: false, reason: 'missing_record', detail: { recordKind: 'enrollment', recordId: '99999999-9999-4999-8999-999999999999' } });
    const { a: a2 } = pair('badid');
    await seed.identityLink(await seed.identity(a2), 'lead', 'not-a-number', null);
    expect(await linkedPeople(a2)).toMatchObject({ clear: false, reason: 'missing_record', detail: { recordKind: 'lead', recordId: 'not-a-number' } });
  });
  test('an unknown link_type', async () => {
    const { a } = pair('linktype');
    await seed.identityLink(await seed.identity(a), 'visitor', '1', null);
    expect(await linkedPeople(a)).toMatchObject({ clear: false, reason: 'unknown_link_type', detail: { link: 'platform_identity_links' } });
  });
  test('two records on one identity', async () => {
    const { a, b } = pair('tworecords');
    const c = `c.${b}`;
    const id = await seed.identity(a);
    await seed.identityLink(id, 'enrollment', await seed.enrollment(b), null);
    await seed.identityLink(id, 'lead', String(await seed.lead(c)), null);
    expect((await group(a)).emails).toEqual([a, b, c].sort());
  });
  test('a chain through every link table, the same from both ends', async () => {
    const p = fresh('chain');
    const e = (k: string) => `${p}-${k}@lib.test`;
    const org = await seed.org('chain');
    const e1 = await seed.enrollment(e('b'));
    await seed.member(org, e('a'), { enrollment_id: e1 });                                            // 2
    const l1 = await seed.lead(e('c'), { ghl_contact_id: `${p}-g` });
    await ps.sequelize.query('UPDATE enrollments SET lead_id = :l WHERE id = :e', { replacements: { l: l1, e: e1 } }); // 4
    const l2 = await seed.lead(e('d'), { ghl_contact_id: `${p}-G` });                                 // 9
    const person = await seed.person(e('e'));
    await seed.setPerson('leads', l2, person);                                                          // 6
    const e2 = await seed.enrollment(e('f'));
    await seed.setPerson('enrollments', e2, person);                                                    // 6
    const l3 = await seed.lead(e('g'));
    await seed.explorer(e2, l3, e('f'));                                                                // 5
    const ident = await seed.identity(e('h'));
    await seed.identityLink(ident, 'lead', String(l3), 'backfill');                                    // 3
    const e3 = await seed.enrollment(e('i'));
    await seed.admissions(e2, 'app_colaberry', e3, 'linked', DECIDER);                                  // 8
    await seed.inbox(e3, e('j'), true);                                                                 // 7
    const l4 = await seed.lead(e('k'));
    await seed.growth('growth_journey_profiles', e3, l4);                                               // 5
    const e4 = await seed.enrollment(e('l'));
    await seed.growth('growth_journey_enrollments', e4, l4);                                            // 5
    const all = 'abcdefghijkl'.split('').map(e).sort();
    expect((await group(e('a'))).emails).toEqual(all);
    expect(await group(e('l'))).toEqual(await group(e('a')));
  });
  test.each([[50, true], [51, false]])('%i emails in one group: clear is %p', async (count, clear) => {
    const p = fresh(`emails${count}`);
    const person = await seed.person(`${p}-0@lib.test`);
    for (let i = 1; i < count; i++) await seed.setPerson('leads', await seed.lead(`${p}-${i}@lib.test`), person);
    const r = await linkedPeople(`${p}-0@lib.test`);
    expect(r.clear).toBe(clear);
    if (r.clear) expect(r.emails).toHaveLength(count); else expect(r.reason).toBe('too_many_emails');
  });
  test.each([[500, true], [501, false]])('%i records in one group: clear is %p', async (count, clear) => {
    const email = `${fresh(`records${count}`)}@lib.test`;
    const m = await import('../../../models');
    await m.Enrollment.bulkCreate(Array.from({ length: count }, () => ({ full_name: 'Library Test', email, company: 'Test' })) as never, { hooks: false });
    const r = await linkedPeople(email);
    expect(r.clear).toBe(clear);
    if (r.clear) expect(r.records.enrollment).toHaveLength(count); else expect(r.reason).toBe('too_many_records');
  });
  test('a real failed query is unclear, names the query and its SQL code, and is recorded', async () => {
    const { a } = pair('failed');
    await seed.enrollment(a);
    await ps.sequelize.query('ALTER TABLE persons RENAME TO persons_lb23_off');
    try {
      expect(await linkedPeople(a)).toEqual({ clear: false, reason: 'query_failed', detail: { link: 'persons.by_email', sqlCode: '42P01' } });
    } finally {
      await ps.sequelize.query('ALTER TABLE persons_lb23_off RENAME TO persons');
    }
    expect(ps.takeSqlErrors()).toEqual([{ code: '42P01', object: 'persons' }]);
  });
  test('an admin login only is a group of one, and an employee', async () => {
    const { a } = pair('adminonly');
    const admin = await seed.admin(a);
    expect(await group(a)).toEqual({ clear: true, emails: [a], records: { enrollment: [], admin: [admin], lead: [], identity: [], member: [], person: [], outside: [] } });
    expect(await signIn(a)).toMatchObject({ role: 'employee', unclear: null });
  });
  test('a person known only through a platform identity (as a government member is) is a group of one', async () => {
    const { a } = pair('identityonly');
    const id = await seed.identity(a);
    expect(await group(a)).toMatchObject({ emails: [a], records: { identity: [id], enrollment: [] } });
  });

});

describeIfDb('D1: a missing admin login, and each half of link 7', () => {
  test('an identity link to a missing admin login is unclear, naming admin_users.by_id', async () => {
    const { a } = pair('missingadmin');
    const missing = '88888888-8888-4888-8888-888888888888';
    await seed.identityLink(await seed.identity(a), 'admin_user', missing, null);
    expect(await linkedPeople(a)).toEqual({ clear: false, reason: 'missing_record', detail: { link: 'admin_users.by_id', recordKind: 'admin', recordId: missing } });
  });
  test('link 7, each half on its own: a verified address or mailbox joins, an unverified one does not', async () => {
    const half = async (label: string, verified: boolean, which: 'address' | 'mailbox') => {
      const { a, b } = pair(label);
      const other = `other.${b}`;
      const enr = await seed.enrollment(a);
      await ps.sequelize.query(`INSERT INTO job_search_inboxes (enrollment_id, address, mailbox, verified_at) VALUES (:e, :address, :mailbox, ${verified ? 'NOW()' : 'NULL'})`,
        { replacements: { e: enr, address: which === 'address' ? b : other, mailbox: which === 'mailbox' ? b : other } });
      return { a, b, other };
    };
    for (const which of ['address', 'mailbox'] as const) {
      const v = await half(`inbox ${which}`, true, which);
      expect((await group(v.a)).emails).toEqual([v.a, v.b, v.other].sort());
      expect((await group(v.b)).emails).toEqual([v.a, v.b, v.other].sort());
      const u = await half(`inbox unverified ${which}`, false, which);
      expect((await group(u.a)).emails).toEqual([u.a]);
      expect((await group(u.b)).emails).toEqual([u.b]);
    }
  });
});

describeIfDb('D1: repeat runs', () => {
  test('running the lookup twice gives the same answer and changes no row', async () => {
    const count = async () => JSON.stringify((await ps.sequelize.query(`SELECT
      (SELECT count(*) FROM enrollments) e, (SELECT count(*) FROM leads) l, (SELECT count(*) FROM persons) p, (SELECT count(*) FROM org_members) m,
      (SELECT count(*) FROM platform_identities) i, (SELECT count(*) FROM platform_identity_links) pl, (SELECT count(*) FROM admissions_ops_identity_links) ad,
      (SELECT max(updated_at) FROM platform_identities) iu`))[0]);
    const { a, b } = pair('twice');
    await LINKS[3][1](seed, a, b);
    const before = await count();
    const first = await linkedPeople(a);
    expect(await linkedPeople(a)).toEqual(first);
    expect(await count()).toBe(before);
  });
});
