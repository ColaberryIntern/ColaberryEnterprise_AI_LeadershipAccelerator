import { Op } from 'sequelize';
import { adminAllowedSections } from '../../middlewares/authMiddleware';
import { ALL_SECTIONS, isMgmtRole, normalizeExtraSections } from '../access/mgmtRoles';

/**
 * Who a Tab Board sign-in is, matched BY EMAIL to the platform (Ali, 2026-11-30: "We need to match their account by the
 * email they are using. That's how you know what to show once they install").
 *
 * Read on every board call, never baked into the token, so a section granted or removed in Enterprise shows on the board
 * at once. The sections are the platform's own (mgmtRoles via adminAllowedSections): the board never invents access.
 *
 * Sources, in order:
 *   approvers      BOARD_APPROVERS (comma separated), default Ali. They decide requests and read everything. Being a mgmt
 *                  "owner" is NOT enough: Kes holds owner too, and the ruling is that approvals come through Ali.
 *   staff          community_members.role='staff' with a mgmt_role, on any enrollment with this email: role + extras.
 *   admin login    admin_users (legacy password logins): adminAllowedSections for that role.
 *   gov member     an ACTIVE delivery_project_members row for this email's platform identity: the person builds a gov
 *                  contract (the interns), so the board shows them THEIR contracts through the membership-scoped list.
 * An email none of these know is `known: false`: the board shows nothing and says so.
 */
export const DEFAULT_BOARD_APPROVERS = ['ali@colaberry.com'];

/** An empty setting falls back to the default; it never means "anyone" (the approverConfiguration rule). */
export function configuredBoardApprovers(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = String(env.BOARD_APPROVERS ?? '').trim();
  const parsed = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return parsed.length ? parsed : [...DEFAULT_BOARD_APPROVERS];
}

export interface BoardIdentity {
  email: string;
  name: string;
  known: boolean;
  isApprover: boolean;
  /** Platform management sections this person may read (mgmtRoles keys). */
  sections: string[];
  /** True when the person is an active member of at least one gov delivery project. */
  govMember: boolean;
}

export interface IdentityDeps {
  approvers(): string[];
  staffGrant(email: string): Promise<{ role: string; extras: string[]; name: string | null } | null>;
  adminLogin(email: string): Promise<{ role: string; name: string | null } | null>;
  govMemberProjects(email: string): Promise<string[]>;
  enrolledName(email: string): Promise<string | null>;
}

export const normalize = (email: unknown): string => String(email ?? '').trim().toLowerCase();

export async function resolveBoardIdentity(rawEmail: string, deps: IdentityDeps = sqlIdentityDeps): Promise<BoardIdentity> {
  const email = normalize(rawEmail);
  const fallbackName = email.split('@')[0] || email;
  if (!email || !email.includes('@')) return { email, name: fallbackName, known: false, isApprover: false, sections: [], govMember: false };
  const isApprover = deps.approvers().includes(email);
  const [staff, admin, gov] = await Promise.all([deps.staffGrant(email), deps.adminLogin(email), deps.govMemberProjects(email)]);
  const sections = new Set<string>();
  if (isApprover) ALL_SECTIONS.forEach((s) => sections.add(s));
  if (staff) adminAllowedSections({ role: 'admin', mgmt_role: staff.role, mgmt_extra_sections: staff.extras as never }).forEach((s) => sections.add(s));
  if (admin) adminAllowedSections({ role: admin.role } as never).forEach((s) => sections.add(s));
  const govMember = gov.length > 0;
  const known = isApprover || !!staff || !!admin || govMember;
  const name = (staff && staff.name) || (admin && admin.name) || (await deps.enrolledName(email)) || fallbackName;
  return { email, name: String(name).slice(0, 200), known, isApprover, sections: [...sections].sort(), govMember };
}

/** Postgres-backed lookups. Each one is a single indexed read. */
export const sqlIdentityDeps: IdentityDeps = {
  approvers: () => configuredBoardApprovers(),
  async staffGrant(email) {
    const { default: Enrollment } = await import('../../models/Enrollment');
    const { default: CommunityMember } = await import('../../models/CommunityMember');
    const enrollments: any[] = await Enrollment.findAll({ where: { email: { [Op.iLike]: email } }, attributes: ['id', 'full_name'] });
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
  async enrolledName(email) {
    const { default: Enrollment } = await import('../../models/Enrollment');
    const e: any = await Enrollment.findOne({ where: { email: { [Op.iLike]: email } }, attributes: ['full_name'] });
    return e?.full_name || null;
  },
};
