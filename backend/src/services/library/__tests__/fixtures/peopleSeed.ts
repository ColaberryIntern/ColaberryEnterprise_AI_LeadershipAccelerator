import { QueryTypes, type Sequelize } from 'sequelize';

/**
 * Test rows for the D1 tables on a REAL Postgres (LB2.3, CC-20261201-hn2n). Integration tests only, after
 * db/__tests__/helpers/libraryPlatformSchema.ts built the schema. Tables that came from models are written through their
 * models with `hooks: false` (Enrollment's and Lead's hooks would add an email-based lead link of their own, which would
 * be a second link between two test emails); tables that only DDL creates (persons, job_search_inboxes,
 * admissions_ops_identity_links, the growth journey tables) are written with parameterized SQL. Every row a case writes
 * uses that case's own emails and ids, so cases in one database never link to each other.
 */

let n = 0;
/** A fresh, unique prefix for one case's emails and outside ids. */
export const fresh = (label: string) => `${label.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 20)}${++n}x${Date.now() % 100000}`;

export interface Seed {
  sequelize: Sequelize;
  enrollment(email: string, extra?: { lead_id?: number | null }): Promise<string>;
  lead(email: string, extra?: { ghl_contact_id?: string | null }): Promise<number>;
  admin(email: string): Promise<string>;
  identity(email: string): Promise<string>;
  identityLink(identityId: string, linkType: string, entityId: string, source?: string | null): Promise<void>;
  org(name: string): Promise<string>;
  member(orgId: string, email: string, links: { enrollment_id?: string; platform_identity_id?: string }): Promise<string>;
  person(email: string): Promise<string>;
  setPerson(table: 'leads' | 'enrollments', id: string | number, personId: string): Promise<void>;
  explorer(enrollmentId: string, leadId: number | null, emailNormalized: string): Promise<void>;
  growth(table: 'growth_journey_profiles' | 'growth_journey_enrollments', enrollmentId: string | null, leadId: number | null): Promise<void>;
  inbox(enrollmentId: string, address: string, verified: boolean): Promise<void>;
  admissions(enterpriseRef: string, system: string, systemId: string, status: string, decidedBy: string | null): Promise<void>;
  application(enrollmentId: string, state: string): Promise<void>;
  staff(email: string, mgmtRole?: string): Promise<string>;
  deleteLead(id: number): Promise<void>;
}

export async function makeSeed(sequelize: Sequelize): Promise<Seed> {
  const m = await import('../../../../models');
  const { default: Tenant } = await import('../../../../models/Tenant');
  const { default: Brand } = await import('../../../../models/Brand');
  const { default: JourneyProgram } = await import('../../../../models/JourneyProgram');
  const sql = async (text: string, replacements: Record<string, unknown>) => sequelize.query(text, { replacements });
  const one = async <T extends object>(text: string, replacements: Record<string, unknown>) =>
    (await sequelize.query<T>(text, { replacements, type: QueryTypes.SELECT }))[0];

  // The growth tables need a tenant, a brand and a programme: one set for every case.
  const tag = fresh('growth');
  const tenant = await Tenant.create({ slug: `lib-${tag}`, name: 'Library test tenant' } as never) as unknown as { id: string };
  const brand = await Brand.create({ tenant_id: tenant.id, slug: `lib-${tag}`, name: 'Library test brand' } as never) as unknown as { id: string };
  const program = await JourneyProgram.create({ tenant_id: tenant.id, brand_id: brand.id, slug: `lib-${tag}`, name: 'Library test programme', kind: 'explorer' } as never) as unknown as { id: string };

  const enrollment = async (email: string, extra: { lead_id?: number | null } = {}): Promise<string> => {
    const e = await m.Enrollment.create({ full_name: 'Library Test', email, company: 'Test', lead_id: extra.lead_id ?? null } as never, { hooks: false }) as unknown as { id: string };
    return e.id;
  };

  return {
    sequelize,
    enrollment,
    async lead(email, extra = {}) {
      const l = await m.Lead.create({ name: 'Library Test', email, ghl_contact_id: extra.ghl_contact_id ?? null } as never, { hooks: false }) as unknown as { id: number };
      return l.id;
    },
    async admin(email) { return ((await m.AdminUser.create({ email, password_hash: 'not-a-real-hash' } as never)) as unknown as { id: string }).id; },
    async identity(email) { return ((await m.PlatformIdentity.create({ primary_email: email } as never)) as unknown as { id: string }).id; },
    async identityLink(identityId, linkType, entityId, source = null) {
      await m.PlatformIdentityLink.create({ platform_identity_id: identityId, link_type: linkType, linked_entity_id: entityId, link_source: source } as never);
    },
    async org(name) { return ((await m.Organization.create({ name } as never)) as unknown as { id: string }).id; },
    async member(orgId, email, links) { return ((await m.OrgMember.create({ org_id: orgId, email, ...links } as never)) as unknown as { id: string }).id; },
    async person(email) { return (await one<{ id: string }>('INSERT INTO persons (primary_email) VALUES (:email) RETURNING id::text AS id', { email })).id; },
    async setPerson(table, id, personId) { await sql(`UPDATE ${table === 'leads' ? 'leads' : 'enrollments'} SET person_id = :personId WHERE id::text = :id`, { personId, id: String(id) }); },
    async explorer(enrollmentId, leadId, emailNormalized) {
      await m.ExplorerJourneyProfile.create({ enrollment_id: enrollmentId, lead_id: leadId, email_normalized: emailNormalized } as never);
    },
    async growth(table, enrollmentId, leadId) {
      const subject = fresh('subject');
      if (table === 'growth_journey_profiles') {
        await sql(`INSERT INTO growth_journey_profiles (tenant_id, brand_id, program_id, subject_ref, lead_id, enrollment_id, state, source)
                   VALUES (:t, :b, :p, :s, :lead, :enr, 'exploring', 'test')`, { t: tenant.id, b: brand.id, p: program.id, s: subject, lead: leadId, enr: enrollmentId });
      } else {
        await sql(`INSERT INTO growth_journey_enrollments (tenant_id, brand_id, program_id, subject_ref, lead_id, enrollment_id, source)
                   VALUES (:t, :b, :p, :s, :lead, :enr, 'test')`, { t: tenant.id, b: brand.id, p: program.id, s: subject, lead: leadId, enr: enrollmentId });
      }
    },
    async inbox(enrollmentId, address, verified) {
      await sql(`INSERT INTO job_search_inboxes (enrollment_id, address, mailbox, verified_at) VALUES (:e, :a, :a, ${verified ? 'NOW()' : 'NULL'})`, { e: enrollmentId, a: address });
    },
    async admissions(enterpriseRef, system, systemId, status, decidedBy) {
      await sql(`INSERT INTO admissions_ops_identity_links (enterprise_ref, system, system_id, match_method, confidence, status, decided_by)
                 VALUES (:r, :s, :i, 'manual', 'high', :status, :by)`, { r: enterpriseRef, s: system, i: systemId, status, by: decidedBy });
    },
    async application(enrollmentId, state) { await m.InternshipApplication.create({ enrollment_id: enrollmentId, state } as never); },
    /** A staff member with a management role on an enrollment for this email: resolveBoardIdentity gives them sections. */
    async staff(email, mgmtRole = 'marketing') {
      const id = await enrollment(email);
      await m.CommunityMember.create({ enrollment_id: id, display_name: `Staff ${fresh('s')}`, role: 'staff', mgmt_role: mgmtRole } as never);
      return id;
    },
    async deleteLead(id) { await sql('DELETE FROM leads WHERE id = :id', { id }); },
  };
}
