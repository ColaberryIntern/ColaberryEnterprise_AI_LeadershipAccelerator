import { Op } from 'sequelize';
import { adminAllowedSections } from '../../middlewares/authMiddleware';
import { ALL_SECTIONS, isMgmtRole, normalizeExtraSections } from '../access/mgmtRoles';
import { configuredApprovers } from '../agentDomain/approverConfiguration';
import { govDeciders, govLeadEmail, isGovTeam } from './govTeam';
import type { SchoolStudent } from './schoolAccess';

/**
 * Who a Tab Board sign-in is, matched BY EMAIL to the platform (Ali, 2026-11-30: "We need to match their account by the
 * email they are using. That's how you know what to show once they install").
 *
 * Read on every board call, never baked into the token, so a section granted or removed in Enterprise shows on the board
 * at once. The sections are the platform's own (mgmtRoles via adminAllowedSections): the board never invents access.
 *
 * Sources, in order:
 *   approvers      the platform's ONE approver list, configuredApprovers() (TOOL_GRANT_APPROVERS, default Ali). There is no
 *                  board-only list (decision C: no second approval system). Ali, 2026-11-30: approvals come through
 *                  "me and Kes", so Kes is added by CONFIG; holding the mgmt "owner" role alone never makes anyone one.
 *   staff          community_members.role='staff' with a mgmt_role, on any enrollment with this email: role + extras.
 *   admin login    admin_users (legacy password logins): adminAllowedSections for that role.
 *   gov member     an ACTIVE delivery_project_members row for this email's platform identity: the person builds a gov
 *                  contract (the interns), so the board shows them THEIR contracts through the membership-scoped list.
 *   agent builder  the agent domains this email manages or builds, by the SAME definition My Domain uses
 *                  (resolveOwnerIdentityIds + loadMyDomains), so the board's story list can never disagree with Enterprise.
 * An email none of these know is `known: false`: the board shows nothing and says so.
 */

export interface BoardIdentity {
  email: string;
  name: string;
  known: boolean;
  isApprover: boolean;
  /** Platform management sections this person may read (mgmtRoles keys). */
  sections: string[];
  /** True when the person is an active member of at least one gov delivery project. */
  govMember: boolean;
  /** Active gov delivery project ids this person is a member of (the scope for every gov board call). */
  govProjects: string[];
  /** Agent domain keys this person manages or builds (the scope for every builder board call). */
  agentDomains: string[];
  /** RND-43: the agent domains this person BUILDS (intended_builder), a subset of agentDomains. The manager step subtracts only these. */
  builtDomains?: string[];
  /** v1.40.0: on the gov team (govTeam.ts: approvers + Ram + the gov lead): every gov contract and vetted bid, and their Briefs. */
  govTeam?: boolean;
  /** GP1: a gov DECIDER (GOV_DECIDERS, default Ali; not the approver list, so not Kes): the board draws "Not bidding" only for them. */
  isGovDecider?: boolean;
  /** GP5: the gov lead (BOARD_GOV_LEAD_EMAIL, default Sharath): the board draws "Needs summary" for them and approvers. */
  isGovLead?: boolean;
  /**
   * CC-20261201-4x3a (Ali 2026-12-04: staff "should have the same tab as me"): a Colaberry EMPLOYEE, by the same rule as the
   * staff onboarding roster (community_members.role='staff' with a mgmt_role, on an @colaberry.com email). It unlocks the
   * staff Inbox and Basecamp pages on the board. Interns are never staff here: gov membership, agent domains or management
   * sections alone do not count.
   */
  staff?: boolean;
  /** AB1.1 (CC-20261205-sch1): the management role this person holds (community_members.mgmt_role), when they hold one. */
  mgmtRole?: string | null;
  /**
   * SE1.1 (CC-20261205-sch1): an ENTITLED student of the accelerator (paid, comped or staff, by hasFullCurriculumAccess on
   * the enrollment the portal signs into; services/board/schoolAccess.ts). Present only for such a student; every
   * /api/board/school route acts only as this enrollment. Independent of `known`, which a student alone never sets.
   */
  student?: { enrollmentId: string; cohortId: string | null; activeProjectId: string | null };
}

export interface IdentityDeps {
  approvers(): string[];
  staffGrant(email: string): Promise<{ role: string; extras: string[]; name: string | null } | null>;
  adminLogin(email: string): Promise<{ role: string; name: string | null } | null>;
  govMemberProjects(email: string): Promise<string[]>;
  agentDomains(email: string): Promise<string[]>;
  /** RND-43: the domains this person builds. Optional so fakes keep working; absent means the manager step uses agentDomains. */
  builtDomains?(email: string): Promise<string[]>;
  enrolledName(email: string): Promise<string | null>;
  /** Optional so existing callers and fakes keep working; absent means "no school lookup" (never a student). */
  schoolStudent?(email: string): Promise<SchoolStudent | null>;
}

export const normalize = (email: unknown): string => String(email ?? '').trim().toLowerCase();
const COMPANY = /^[^@\s]+@colaberry\.com$/;
/** An ILIKE pattern that matches exactly this text, case-insensitively (backslash, % and _ escaped). */
export const likeExact = (text: string): string => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The staff lookup fails CLOSED: if the roster read errors, the person is treated as not staff (no staff Inbox or Basecamp
 * pages, no staff sections) and a warn line names the failure, rather than the whole sign-in failing.
 */
async function staffGrantOrNull(deps: IdentityDeps, email: string) {
  try {
    return await deps.staffGrant(email);
  } catch (e) {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'board_identity_staff_lookup_failed',
      outcome: 'failure', error_class: (e as Error)?.name || 'UnknownError', context: { message: String((e as Error)?.message || e).slice(0, 200) } }));
    return null;
  }
}

/**
 * RND-43: the domains this person builds, or null when unknown. A failed lookup returns null, never an empty list: null makes the
 * manager step fall back to the stricter agentDomains reading, while [] would hand a builder the manager step on their own domain.
 */
async function builtDomainsOrNull(deps: IdentityDeps, email: string): Promise<string[] | null> {
  if (!deps.builtDomains) return null;
  try {
    return await deps.builtDomains(email);
  } catch (e) {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'board_identity_built_domains_lookup_failed',
      outcome: 'failure', error_class: (e as Error)?.name || 'UnknownError', context: { message: String((e as Error)?.message || e).slice(0, 200) } }));
    return null;
  }
}

/** True when this sign-in is a Colaberry employee (see BoardIdentity.staff). Used by the staff-only board routes. */
export async function isStaff(rawEmail: string, deps: IdentityDeps = sqlIdentityDeps): Promise<boolean> {
  const email = normalize(rawEmail);
  if (!COMPANY.test(email)) return false;
  return !!(await staffGrantOrNull(deps, email));
}

export async function resolveBoardIdentity(rawEmail: string, deps: IdentityDeps = sqlIdentityDeps): Promise<BoardIdentity> {
  const email = normalize(rawEmail);
  const fallbackName = email.split('@')[0] || email;
  if (!email || !email.includes('@')) {
    return { email, name: fallbackName, known: false, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], staff: false };
  }
  const isApprover = deps.approvers().map(normalize).includes(email);
  const govTeam = isGovTeam(email, isApprover);
  const [staff, admin, gov, domains, school, built] = await Promise.all([
    staffGrantOrNull(deps, email), deps.adminLogin(email), deps.govMemberProjects(email), deps.agentDomains(email),
    deps.schoolStudent ? deps.schoolStudent(email) : Promise.resolve(null),
    builtDomainsOrNull(deps, email),
  ]);
  const sections = new Set<string>();
  if (isApprover) ALL_SECTIONS.forEach((s) => sections.add(s));
  if (govTeam) sections.add('gov_contracts'); // sees every gov contract on the board, not only those they are a member of
  if (staff) adminAllowedSections({ role: 'admin', mgmt_role: staff.role, mgmt_extra_sections: staff.extras as never }).forEach((s) => sections.add(s));
  if (admin) adminAllowedSections({ role: admin.role } as never).forEach((s) => sections.add(s));
  const govMember = gov.length > 0;
  const agentDomains = [...new Set(domains)].sort();
  const govProjects = [...new Set(gov)].sort();
  // `known` keeps meaning "on Enterprise". A student is NOT known (SE1.1 correction, CC-20261205-sch1): known gates the
  // intern Library audiences, staff presence names and the 6-digit staff sign-in, none of which a student may reach. The
  // school routes read `student` instead.
  const known = isApprover || govTeam || !!staff || !!admin || govMember || agentDomains.length > 0;
  const name = (staff && staff.name) || (admin && admin.name) || (school && school.name) || (await deps.enrolledName(email)) || fallbackName;
  const isStaff = !!staff && COMPANY.test(email);
  const out: BoardIdentity = { email, name: String(name).slice(0, 200), known, isApprover, sections: [...sections].sort(), govMember, govProjects, agentDomains, ...(built ? { builtDomains: [...new Set(built)].sort() } : {}), govTeam, isGovDecider: govDeciders().includes(email), isGovLead: govLeadEmail() === email, staff: isStaff, ...(staff ? { mgmtRole: staff.role } : {}) };
  if (school) out.student = { enrollmentId: school.enrollmentId, cohortId: school.cohortId, activeProjectId: school.activeProjectId };
  return out;
}

/** Postgres-backed lookups. Each one is a single indexed read. */
export const sqlIdentityDeps: IdentityDeps = {
  // Lazy, like the model lookups below: importing schoolAccess loads the models, which identity tests do not.
  async schoolStudent(email) { return (await import('./schoolAccess')).schoolStudentFor(email); },
  approvers: () => configuredApprovers(),
  async staffGrant(email) {
    const { default: Enrollment } = await import('../../models/Enrollment');
    const { default: CommunityMember } = await import('../../models/CommunityMember');
    // iLike with % and _ escaped: the staff flag gates access, so an address must match itself, never a wildcard.
    const enrollments: any[] = await Enrollment.findAll({ where: { email: { [Op.iLike]: likeExact(email) } }, attributes: ['id', 'full_name'] });
    if (!enrollments.length) return null;
    const member: any = await CommunityMember.findOne({
      where: { enrollment_id: enrollments.map((e) => e.id), role: 'staff' }, attributes: ['enrollment_id', 'mgmt_role', 'mgmt_extra_sections'],
    });
    if (!member || !isMgmtRole(member.mgmt_role)) return null;
    const name = enrollments.find((e) => e.id === member.enrollment_id)?.full_name ?? null;
    return { role: member.mgmt_role, extras: normalizeExtraSections(member.mgmt_role, member.mgmt_extra_sections), name };
  },
  async adminLogin(email) {
    const { default: AdminUser } = await import('../../models/AdminUser');
    const a: any = await AdminUser.findOne({ where: { email: { [Op.iLike]: email } } });
    if (!a) return null;
    return { role: String(a.role || ''), name: a.name || null };
  },
  async govMemberProjects(email) {
    const { default: PlatformIdentity } = await import('../../models/PlatformIdentity');
    const { default: DeliveryProjectMember } = await import('../../models/DeliveryProjectMember');
    const identity: any = await PlatformIdentity.findOne({ where: { primary_email: email } });
    if (!identity) return [];
    const rows: any[] = await DeliveryProjectMember.findAll({ where: { platform_identity_id: identity.id, status: 'active' } });
    return [...new Set(rows.map((r) => String(r.delivery_project_id)).filter(Boolean))];
  },
  async agentDomains(email) {
    const { sequelize } = await import('../../config/database');
    const { resolveOwnerIdentityIds, loadMyDomains } = await import('../agentDomain/agentDomainProvisionedReader');
    const ids = await resolveOwnerIdentityIds(sequelize, email);
    return (await loadMyDomains(sequelize, email, ids)).map((r) => String(r.domain_key));
  },
  async builtDomains(email) {
    const { sequelize } = await import('../../config/database');
    const { loadProvisionedDomainsForBuilder } = await import('../agentDomain/agentDomainProvisionedReader');
    return (await loadProvisionedDomainsForBuilder(sequelize, email)).map((r) => String(r.domain_key));
  },
  async enrolledName(email) {
    const { default: Enrollment } = await import('../../models/Enrollment');
    const e: any = await Enrollment.findOne({ where: { email: { [Op.iLike]: email } }, attributes: ['full_name'] });
    return e?.full_name || null;
  },
};
