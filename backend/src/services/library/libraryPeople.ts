import type { Transaction } from 'sequelize';

/**
 * Who else is this person? (LB2.3, CC-20261201-hn2n; execution contract D1, C14, C15.)
 *
 * `createLinkedPeople(query)` returns `linkedPeople(email, transaction?)`: every email and stored record linked to one
 * email, or UNCLEAR. It follows stored records, not only emails, both ways and through chains, until nothing new is found.
 * The links (D1, decided from production's own table and column list, evidence/D1/review.md):
 *   1  an email and every enrollment, admin login, lead and org member whose `email` it is, and every platform identity
 *      whose `primary_email` it is
 *   2  an `org_members` row and its `enrollment_id` and `platform_identity_id`, in any organization
 *   3  a `platform_identity_links` row: its identity and the enrollment, admin login or lead its `link_type` and
 *      `linked_entity_id` name (every `link_source`)
 *   4  an enrollment and the lead in its `lead_id`
 *   5  an enrollment and a lead named in one row of `explorer_journey_profiles`, `growth_journey_profiles` or
 *      `growth_journey_enrollments`; in `explorer_journey_profiles` also its saved `email_normalized`
 *   6  a `persons` row, its `primary_email`, and every lead and enrollment whose `person_id` points to it
 *   7  an enrollment and the `address` and `mailbox` of its `job_search_inboxes` row, only when `verified_at` is set
 *   8  an `admissions_ops_identity_links` row with `status` = 'linked' that a person confirmed (`decided_by` set): its
 *      enrollment (`enterprise_ref`) and the outside record (`system`, `system_id`); `app_colaberry` names another enrollment
 *   9  leads with the same trimmed, non-blank `ghl_contact_id` share the outside record `ghl:<id>` (the one link 8 uses)
 * Never by name. Emails are trimmed and lower-cased; blank values are ignored; ids and outside ids are compared as
 * lower-cased text (`id::text`), so a malformed id cannot cause a query error: it is a missing record instead.
 *
 * UNCLEAR when a query fails, any link points to a missing record (outside records cannot be checked and never count as
 * missing; a deleted lead counts), a `link_type` is unknown, or the group goes over 50 emails or 500 records. The result
 * names the reason, the link and an internal id, never an email.
 *
 * This file imports nothing at run time (libraryImportRule.test.ts enforces it): the production check runs it as is, with
 * its own query function. The caller passes the query function once, and an optional transaction per call.
 * Failure: nothing is thrown for a database problem; it is the `query_failed` reason. Nothing is written, ever.
 */

/** Runs one parameterized SELECT and returns its rows. `transaction` is passed through untouched. */
export type PeopleQuery = <T extends object = Record<string, unknown>>(
  sql: string, replacements: Record<string, unknown>, transaction?: Transaction | null) => Promise<T[]>;

export const RECORD_KINDS = ['enrollment', 'admin', 'lead', 'identity', 'member', 'person', 'outside'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
type NodeKind = 'email' | RecordKind;

export const MAX_EMAILS = 50;
export const MAX_RECORDS = 500;
/** One query returning this many rows means the group is over the record limit (a query never sees more). */
export const ROW_CAP = 5000;

export type UnclearReason = 'bad_email' | 'query_failed' | 'missing_record' | 'unknown_link_type' | 'too_many_emails' | 'too_many_records';
export interface UnclearDetail {
  /** The query or table that failed or pointed to the missing record, e.g. 'leads.by_id' or 'platform_identity_links'. */
  link?: string;
  recordKind?: RecordKind;
  /** An internal id (never an email). */
  recordId?: string;
  /** The SQL error code of a failed query (never its message, which can hold values). */
  sqlCode?: string;
}
export type LinkedPeople =
  | { clear: true; emails: string[]; records: Record<RecordKind, string[]> }
  | { clear: false; reason: UnclearReason; detail: UnclearDetail };

export const normalizeValue = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim().toLowerCase());

type Row = Record<string, unknown>;
type Add = (kind: NodeKind, value: unknown) => void;
interface Step {
  from: NodeKind;
  link: string;
  sql: string;
  /** For a read of the records themselves: every requested id must come back, or that record is missing. */
  fetches?: RecordKind;
  /** Turns the frontier's values into this query's values (e.g. 'ghl:x' into 'x'); empty skips the query. */
  values?: (vals: string[]) => string[];
  row: (r: Row, add: Add) => void | UnclearDetail;
}

const DECIDED = "status = 'linked' AND NULLIF(trim(decided_by), '') IS NOT NULL";
const JOURNEYS = ['explorer_journey_profiles', 'growth_journey_profiles', 'growth_journey_enrollments'] as const;
const LINK_TYPES: Record<string, RecordKind> = { enrollment: 'enrollment', admin_user: 'admin', lead: 'lead' };

/** One admissions link (8): its enrollment, and the outside record or (app_colaberry) the other enrollment. */
function admissionsRow(r: Row, add: Add): void {
  add('enrollment', r.enterprise_ref);
  const system = normalizeValue(r.system);
  const id = normalizeValue(r.system_id);
  if (!system || !id) return;
  if (system === 'app_colaberry') add('enrollment', id);
  else add('outside', `${system}:${id}`);
}

function journeySteps(from: 'enrollment' | 'lead'): Step[] {
  return JOURNEYS.map((table) => ({
    from, link: `${table}.by_${from}`,
    sql: `SELECT enrollment_id::text AS enrollment_id, lead_id::text AS lead_id${table === 'explorer_journey_profiles' ? ', email_normalized' : ''}
            FROM ${table} WHERE ${from}_id::text IN (:v)`,
    row: (r, add) => { add('enrollment', r.enrollment_id); add('lead', r.lead_id); if ('email_normalized' in r) add('email', r.email_normalized); },
  }));
}

const identityLinksTo = (type: string): Step => ({
  from: LINK_TYPES[type], link: `platform_identity_links.by_${type}`,
  sql: `SELECT platform_identity_id::text AS id FROM platform_identity_links WHERE link_type = '${type}' AND lower(trim(linked_entity_id)) IN (:v)`,
  row: (r, add) => add('identity', r.id),
});

/** Every step, by the kind of value it starts from. The order inside a kind does not change the result. */
export const STEPS: readonly Step[] = [
  // link 1, the email side of 5 (saved email), 6 (person's email) and 7 (verified inbox)
  { from: 'email', link: 'enrollments.by_email', sql: 'SELECT id::text AS id FROM enrollments WHERE lower(trim(email)) IN (:v)', row: (r, add) => add('enrollment', r.id) },
  { from: 'email', link: 'admin_users.by_email', sql: 'SELECT id::text AS id FROM admin_users WHERE lower(trim(email)) IN (:v)', row: (r, add) => add('admin', r.id) },
  { from: 'email', link: 'leads.by_email', sql: 'SELECT id::text AS id FROM leads WHERE lower(trim(email)) IN (:v)', row: (r, add) => add('lead', r.id) },
  { from: 'email', link: 'org_members.by_email', sql: 'SELECT id::text AS id FROM org_members WHERE lower(trim(email)) IN (:v)', row: (r, add) => add('member', r.id) },
  { from: 'email', link: 'platform_identities.by_email', sql: 'SELECT id::text AS id FROM platform_identities WHERE lower(trim(primary_email)) IN (:v)', row: (r, add) => add('identity', r.id) },
  { from: 'email', link: 'persons.by_email', sql: 'SELECT id::text AS id FROM persons WHERE lower(trim(primary_email)) IN (:v)', row: (r, add) => add('person', r.id) },
  { from: 'email', link: 'explorer_journey_profiles.by_email', sql: 'SELECT enrollment_id::text AS id FROM explorer_journey_profiles WHERE lower(trim(email_normalized)) IN (:v)', row: (r, add) => add('enrollment', r.id) },
  { from: 'email', link: 'job_search_inboxes.by_email',
    sql: 'SELECT enrollment_id::text AS id FROM job_search_inboxes WHERE verified_at IS NOT NULL AND (lower(trim(address)) IN (:v) OR lower(trim(mailbox)) IN (:v))',
    row: (r, add) => add('enrollment', r.id) },

  // enrollments: the record (1, 4, 6), org members (2), identity links (3), journeys (5), verified inboxes (7), admissions (8)
  { from: 'enrollment', link: 'enrollments.by_id', fetches: 'enrollment',
    sql: 'SELECT id::text AS id, email, lead_id::text AS lead_id, person_id::text AS person_id FROM enrollments WHERE id::text IN (:v)',
    row: (r, add) => { add('email', r.email); add('lead', r.lead_id); add('person', r.person_id); } },
  { from: 'enrollment', link: 'org_members.by_enrollment', sql: 'SELECT id::text AS id FROM org_members WHERE enrollment_id::text IN (:v)', row: (r, add) => add('member', r.id) },
  identityLinksTo('enrollment'),
  ...journeySteps('enrollment'),
  { from: 'enrollment', link: 'job_search_inboxes.by_enrollment',
    sql: 'SELECT address, mailbox FROM job_search_inboxes WHERE verified_at IS NOT NULL AND enrollment_id::text IN (:v)',
    row: (r, add) => { add('email', r.address); add('email', r.mailbox); } },
  { from: 'enrollment', link: 'admissions_ops_identity_links.by_enrollment',
    sql: `SELECT enterprise_ref, system, system_id FROM admissions_ops_identity_links
           WHERE ${DECIDED} AND (lower(trim(enterprise_ref)) IN (:v) OR (lower(trim(system)) = 'app_colaberry' AND lower(trim(system_id)) IN (:v)))`,
    row: admissionsRow },

  // leads: the record (1, 6, 9), enrollments that name it (4), identity links (3), journeys (5)
  { from: 'lead', link: 'leads.by_id', fetches: 'lead',
    sql: 'SELECT id::text AS id, email, person_id::text AS person_id, ghl_contact_id FROM leads WHERE id::text IN (:v)',
    row: (r, add) => { add('email', r.email); add('person', r.person_id); const g = normalizeValue(r.ghl_contact_id); if (g) add('outside', `ghl:${g}`); } },
  { from: 'lead', link: 'enrollments.by_lead', sql: 'SELECT id::text AS id FROM enrollments WHERE lead_id::text IN (:v)', row: (r, add) => add('enrollment', r.id) },
  identityLinksTo('lead'),
  ...journeySteps('lead'),

  // admin logins (1, 3)
  { from: 'admin', link: 'admin_users.by_id', fetches: 'admin', sql: 'SELECT id::text AS id, email FROM admin_users WHERE id::text IN (:v)', row: (r, add) => add('email', r.email) },
  identityLinksTo('admin_user'),

  // platform identities (1, 2, 3)
  { from: 'identity', link: 'platform_identities.by_id', fetches: 'identity',
    sql: 'SELECT id::text AS id, primary_email FROM platform_identities WHERE id::text IN (:v)', row: (r, add) => add('email', r.primary_email) },
  { from: 'identity', link: 'org_members.by_identity', sql: 'SELECT id::text AS id FROM org_members WHERE platform_identity_id::text IN (:v)', row: (r, add) => add('member', r.id) },
  { from: 'identity', link: 'platform_identity_links',
    sql: 'SELECT id::text AS id, link_type, linked_entity_id FROM platform_identity_links WHERE platform_identity_id::text IN (:v)',
    row: (r, add) => {
      const kind = Object.prototype.hasOwnProperty.call(LINK_TYPES, String(r.link_type)) ? LINK_TYPES[String(r.link_type)] : undefined;
      if (!kind) return { link: 'platform_identity_links', recordId: normalizeValue(r.id) };
      add(kind, r.linked_entity_id);
    } },

  // org members (1, 2)
  { from: 'member', link: 'org_members.by_id', fetches: 'member',
    sql: 'SELECT id::text AS id, email, enrollment_id::text AS enrollment_id, platform_identity_id::text AS platform_identity_id FROM org_members WHERE id::text IN (:v)',
    row: (r, add) => { add('email', r.email); add('enrollment', r.enrollment_id); add('identity', r.platform_identity_id); } },

  // persons (6)
  { from: 'person', link: 'persons.by_id', fetches: 'person', sql: 'SELECT id::text AS id, primary_email FROM persons WHERE id::text IN (:v)', row: (r, add) => add('email', r.primary_email) },
  { from: 'person', link: 'leads.by_person', sql: 'SELECT id::text AS id FROM leads WHERE person_id::text IN (:v)', row: (r, add) => add('lead', r.id) },
  { from: 'person', link: 'enrollments.by_person', sql: 'SELECT id::text AS id FROM enrollments WHERE person_id::text IN (:v)', row: (r, add) => add('enrollment', r.id) },

  // outside records (8, 9)
  { from: 'outside', link: 'leads.by_ghl_contact_id',
    values: (vals) => vals.filter((v) => v.startsWith('ghl:')).map((v) => v.slice(4)).filter(Boolean),
    sql: "SELECT id::text AS id FROM leads WHERE NULLIF(trim(ghl_contact_id), '') IS NOT NULL AND lower(trim(ghl_contact_id)) IN (:v)",
    row: (r, add) => add('lead', r.id) },
  { from: 'outside', link: 'admissions_ops_identity_links.by_outside',
    sql: `SELECT enterprise_ref, system, system_id FROM admissions_ops_identity_links
           WHERE ${DECIDED} AND lower(trim(system)) <> 'app_colaberry' AND (lower(trim(system)) || ':' || lower(trim(system_id))) IN (:v)`,
    row: admissionsRow },
];

const sqlCode = (err: unknown): string => {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; parent?: { code?: unknown }; original?: { code?: unknown } };
  return String(e.parent?.code ?? e.original?.code ?? e.code ?? 'unknown').slice(0, 8);
};

type Unclear = Extract<LinkedPeople, { clear: false }>;
const unclear = (reason: UnclearReason, detail: UnclearDetail = {}): Unclear => ({ clear: false, reason, detail });

/** The walk's state: every value seen, by kind, and the values found in this round that the next round reads from. */
class Walk {
  readonly seen = new Map<NodeKind, Set<string>>();
  next = new Map<NodeKind, Set<string>>();
  constructor(email: string) { this.add('email', email); }
  readonly add: Add = (kind, value) => {
    const v = normalizeValue(value);
    if (!v) return;
    const seen = this.seen.get(kind) ?? new Set<string>();
    if (seen.has(v)) return;
    seen.add(v);
    this.seen.set(kind, seen);
    const n = this.next.get(kind) ?? new Set<string>();
    n.add(v);
    this.next.set(kind, n);
  };
  count(kind: NodeKind): number { return this.seen.get(kind)?.size ?? 0; }
  records(): number { return RECORD_KINDS.reduce((sum, k) => sum + this.count(k), 0); }
  over(): Unclear | null {
    if (this.count('email') > MAX_EMAILS) return unclear('too_many_emails', { link: 'limit' });
    if (this.records() > MAX_RECORDS) return unclear('too_many_records', { link: 'limit' });
    return null;
  }
}

async function runStep(step: Step, frontier: string[], walk: Walk, query: PeopleQuery, t?: Transaction | null): Promise<Unclear | null> {
  const vals = step.values ? step.values(frontier) : frontier;
  if (!vals.length) return null;
  let rows: Row[];
  try {
    rows = await query<Row>(`${step.sql} LIMIT ${ROW_CAP}`, { v: vals }, t);
  } catch (err) {
    return unclear('query_failed', { link: step.link, sqlCode: sqlCode(err) });
  }
  if (rows.length >= ROW_CAP) return unclear('too_many_records', { link: step.link });
  for (const r of rows) {
    const bad = step.row(r, walk.add);
    if (bad) return unclear('unknown_link_type', bad);
  }
  if (step.fetches) {
    const found = new Set(rows.map((r) => normalizeValue(r.id)));
    const missing = vals.find((v) => !found.has(v));
    if (missing !== undefined) return unclear('missing_record', { link: step.link, recordKind: step.fetches, recordId: missing });
  }
  return walk.over();
}

export function createLinkedPeople(query: PeopleQuery): (email: string, transaction?: Transaction | null) => Promise<LinkedPeople> {
  return async function linkedPeople(email: string, transaction?: Transaction | null): Promise<LinkedPeople> {
    const start = normalizeValue(email);
    if (!start || !start.includes('@')) return unclear('bad_email');
    const walk = new Walk(start);
    while (walk.next.size) {
      const frontier = walk.next;
      walk.next = new Map();
      for (const step of STEPS) {
        const vals = frontier.get(step.from);
        if (!vals || !vals.size) continue;
        const stop = await runStep(step, [...vals], walk, query, transaction);
        if (stop) return stop;
      }
    }
    const list = (k: NodeKind) => [...(walk.seen.get(k) ?? [])].sort();
    const records = Object.fromEntries(RECORD_KINDS.map((k) => [k, list(k)])) as Record<RecordKind, string[]>;
    return { clear: true, emails: list('email'), records };
  };
}
