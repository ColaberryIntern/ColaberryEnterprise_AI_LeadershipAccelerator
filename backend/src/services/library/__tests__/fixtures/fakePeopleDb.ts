import { ROW_CAP, STEPS, type PeopleQuery } from '../../libraryPeople';

/**
 * An in-memory stand-in for the D1 tables, for UNIT tests of libraryPeople.ts (LB2.3, CC-20261201-hn2n). Each query the
 * lookup sends is matched to its STEP by exact SQL text, then answered by a small JavaScript twin of that SQL. The twins
 * follow Postgres's semantics where the lookup depends on them: `x::text` (an id as text), `lower(trim(x))`, NULLs never
 * match, `IN` over the bound list. The real SQL is proved against a real Postgres in libraryPeople.integration.test.ts.
 */
type Val = string | number | null | undefined;
export interface FakeTables {
  enrollments: Array<{ id: string; email: Val; lead_id?: Val; person_id?: Val }>;
  admin_users: Array<{ id: string; email: Val }>;
  leads: Array<{ id: number; email: Val; person_id?: Val; ghl_contact_id?: Val }>;
  org_members: Array<{ id: string; email: Val; enrollment_id?: Val; platform_identity_id?: Val }>;
  platform_identities: Array<{ id: string; primary_email: Val }>;
  platform_identity_links: Array<{ id: string; platform_identity_id: string; link_type: string; linked_entity_id: string }>;
  persons: Array<{ id: string; primary_email: Val }>;
  explorer_journey_profiles: Array<{ enrollment_id: string; lead_id?: Val; email_normalized: Val }>;
  growth_journey_profiles: Array<{ enrollment_id?: Val; lead_id?: Val }>;
  growth_journey_enrollments: Array<{ enrollment_id?: Val; lead_id?: Val }>;
  job_search_inboxes: Array<{ enrollment_id: string; address: Val; mailbox: Val; verified_at: Val }>;
  admissions_ops_identity_links: Array<{ enterprise_ref: string; system: string; system_id: string; status: string; decided_by: Val }>;
}

export const emptyTables = (): FakeTables => ({
  enrollments: [], admin_users: [], leads: [], org_members: [], platform_identities: [], platform_identity_links: [], persons: [],
  explorer_journey_profiles: [], growth_journey_profiles: [], growth_journey_enrollments: [], job_search_inboxes: [], admissions_ops_identity_links: [],
});

const txt = (x: Val): string | null => (x === null || x === undefined ? null : String(x));
const lt = (x: Val): string | null => (x === null || x === undefined ? null : String(x).trim().toLowerCase());
const inV = (x: string | null, v: string[]) => x !== null && v.includes(x);
const decided = (r: FakeTables['admissions_ops_identity_links'][number]) => r.status === 'linked' && !!String(r.decided_by ?? '').trim();

type Twin = (t: FakeTables, v: string[]) => Array<Record<string, unknown>>;
const journey = (table: 'explorer_journey_profiles' | 'growth_journey_profiles' | 'growth_journey_enrollments', col: 'enrollment_id' | 'lead_id'): Twin =>
  (t, v) => (t[table] as Array<Record<string, Val>>).filter((r) => inV(txt(r[col]), v))
    .map((r) => ({ enrollment_id: txt(r.enrollment_id), lead_id: txt(r.lead_id), ...(table === 'explorer_journey_profiles' ? { email_normalized: r.email_normalized } : {}) }));
const pil = (type: string): Twin => (t, v) => t.platform_identity_links.filter((r) => r.link_type === type && inV(lt(r.linked_entity_id), v)).map((r) => ({ id: r.platform_identity_id }));

const TWINS: Record<string, Twin> = {
  'enrollments.by_email': (t, v) => t.enrollments.filter((r) => inV(lt(r.email), v)).map((r) => ({ id: r.id })),
  'admin_users.by_email': (t, v) => t.admin_users.filter((r) => inV(lt(r.email), v)).map((r) => ({ id: r.id })),
  'leads.by_email': (t, v) => t.leads.filter((r) => inV(lt(r.email), v)).map((r) => ({ id: String(r.id) })),
  'org_members.by_email': (t, v) => t.org_members.filter((r) => inV(lt(r.email), v)).map((r) => ({ id: r.id })),
  'platform_identities.by_email': (t, v) => t.platform_identities.filter((r) => inV(lt(r.primary_email), v)).map((r) => ({ id: r.id })),
  'persons.by_email': (t, v) => t.persons.filter((r) => inV(lt(r.primary_email), v)).map((r) => ({ id: r.id })),
  'explorer_journey_profiles.by_email': (t, v) => t.explorer_journey_profiles.filter((r) => inV(lt(r.email_normalized), v)).map((r) => ({ id: r.enrollment_id })),
  'job_search_inboxes.by_email': (t, v) => t.job_search_inboxes.filter((r) => r.verified_at != null && (inV(lt(r.address), v) || inV(lt(r.mailbox), v))).map((r) => ({ id: r.enrollment_id })),
  'enrollments.by_id': (t, v) => t.enrollments.filter((r) => inV(txt(r.id), v)).map((r) => ({ id: r.id, email: r.email, lead_id: txt(r.lead_id), person_id: txt(r.person_id) })),
  'org_members.by_enrollment': (t, v) => t.org_members.filter((r) => inV(txt(r.enrollment_id), v)).map((r) => ({ id: r.id })),
  'platform_identity_links.by_enrollment': pil('enrollment'),
  'platform_identity_links.by_lead': pil('lead'),
  'platform_identity_links.by_admin_user': pil('admin_user'),
  'explorer_journey_profiles.by_enrollment': journey('explorer_journey_profiles', 'enrollment_id'),
  'growth_journey_profiles.by_enrollment': journey('growth_journey_profiles', 'enrollment_id'),
  'growth_journey_enrollments.by_enrollment': journey('growth_journey_enrollments', 'enrollment_id'),
  'explorer_journey_profiles.by_lead': journey('explorer_journey_profiles', 'lead_id'),
  'growth_journey_profiles.by_lead': journey('growth_journey_profiles', 'lead_id'),
  'growth_journey_enrollments.by_lead': journey('growth_journey_enrollments', 'lead_id'),
  'job_search_inboxes.by_enrollment': (t, v) => t.job_search_inboxes.filter((r) => r.verified_at != null && inV(txt(r.enrollment_id), v)).map((r) => ({ address: r.address, mailbox: r.mailbox })),
  'admissions_ops_identity_links.by_enrollment': (t, v) => t.admissions_ops_identity_links
    .filter((r) => decided(r) && (inV(lt(r.enterprise_ref), v) || (lt(r.system) === 'app_colaberry' && inV(lt(r.system_id), v)))),
  'leads.by_id': (t, v) => t.leads.filter((r) => inV(String(r.id), v)).map((r) => ({ id: String(r.id), email: r.email, person_id: txt(r.person_id), ghl_contact_id: r.ghl_contact_id })),
  'enrollments.by_lead': (t, v) => t.enrollments.filter((r) => inV(txt(r.lead_id), v)).map((r) => ({ id: r.id })),
  'admin_users.by_id': (t, v) => t.admin_users.filter((r) => inV(r.id, v)).map((r) => ({ id: r.id, email: r.email })),
  'platform_identities.by_id': (t, v) => t.platform_identities.filter((r) => inV(r.id, v)).map((r) => ({ id: r.id, primary_email: r.primary_email })),
  'org_members.by_identity': (t, v) => t.org_members.filter((r) => inV(txt(r.platform_identity_id), v)).map((r) => ({ id: r.id })),
  'platform_identity_links': (t, v) => t.platform_identity_links.filter((r) => inV(r.platform_identity_id, v)).map((r) => ({ id: r.id, link_type: r.link_type, linked_entity_id: r.linked_entity_id })),
  'org_members.by_id': (t, v) => t.org_members.filter((r) => inV(r.id, v)).map((r) => ({ id: r.id, email: r.email, enrollment_id: txt(r.enrollment_id), platform_identity_id: txt(r.platform_identity_id) })),
  'persons.by_id': (t, v) => t.persons.filter((r) => inV(r.id, v)).map((r) => ({ id: r.id, primary_email: r.primary_email })),
  'leads.by_person': (t, v) => t.leads.filter((r) => inV(txt(r.person_id), v)).map((r) => ({ id: String(r.id) })),
  'enrollments.by_person': (t, v) => t.enrollments.filter((r) => inV(txt(r.person_id), v)).map((r) => ({ id: r.id })),
  'leads.by_ghl_contact_id': (t, v) => t.leads.filter((r) => !!String(r.ghl_contact_id ?? '').trim() && inV(lt(r.ghl_contact_id), v)).map((r) => ({ id: String(r.id) })),
  'admissions_ops_identity_links.by_outside': (t, v) => t.admissions_ops_identity_links
    .filter((r) => decided(r) && lt(r.system) !== 'app_colaberry' && v.includes(`${lt(r.system)}:${lt(r.system_id)}`)),
};

export interface FakeDb { query: PeopleQuery; tables: FakeTables; calls: string[]; failOn: Set<string>; vanish: Set<string> }

/**
 * A query function over `tables`. `failOn` holds step links whose query throws like a driver error (code 42P01). `vanish`
 * holds step links that return no rows, as when a record found by one read is deleted before the next read fetches it.
 */
export function fakePeopleDb(tables: FakeTables = emptyTables()): FakeDb {
  const calls: string[] = [];
  const failOn = new Set<string>();
  const vanish = new Set<string>();
  const query = (async (sql: string, replacements: Record<string, unknown>) => {
    const step = STEPS.find((s) => sql === `${s.sql} LIMIT ${ROW_CAP}`);
    if (!step) throw new Error('fakePeopleDb: unknown SQL ' + sql.slice(0, 80));
    const twin = TWINS[step.link];
    if (!twin) throw new Error('fakePeopleDb: no twin for ' + step.link);
    calls.push(step.link);
    if (failOn.has(step.link)) throw Object.assign(new Error('relation does not exist'), { parent: { code: '42P01' } });
    if (vanish.has(step.link)) return [];
    return twin(tables, (replacements.v as string[]) ?? []);
  }) as PeopleQuery;
  return { query, tables, calls, failOn, vanish };
}
