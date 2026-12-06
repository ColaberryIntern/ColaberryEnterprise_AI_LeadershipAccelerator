/**
 * SYNAPSE School Edition access (SE1.1, CC-20261205-sch1): who may sign in to the school flavor.
 *
 * The rule is the platform's own full-curriculum rule, `hasFullCurriculumAccess` (paid, comped "Free Access", staff, or a
 * business owner workspace). It is applied to the SAME enrollment the portal's magic link signs into
 * (`pickBestEnrollment` over active, portal-enabled enrollments, as `requestMagicLink` does), so SYNAPSE and the website can
 * never disagree about which account a student is.
 *
 * Fails CLOSED, unlike `resolveContentPageAccess` (which fails open by design for the web page gate): if any lookup errors,
 * the answer is "not entitled", a warn line names the failure, and the caller refuses. A student locked out for a minute
 * is recoverable; an unpaid account let into the paid build is not.
 *
 * Re-checking on every board call would add four reads to each request, so a YES is cached per email for at most 24 hours
 * (spec: "at most once a day per student"). A no and a failed lookup are never cached, so a student who pays gets in at
 * once and an outage does not lock anyone out past it. The cache is in-process and bounded; a restart simply re-reads.
 */
import { Enrollment, Cohort, CommunityMember } from '../../models';
import { pickBestEnrollment } from '../enrollmentPick';
import { hasFullCurriculumAccess } from '../access/contentEntitlement';
import { isStaffEnrollment } from '../access/staffAccess';
import { activeCompEnrollmentIds } from '../subscriptionService';

type EntitlementEnrollment = Parameters<typeof hasFullCurriculumAccess>[0];
type EntitlementCohort = Parameters<typeof hasFullCurriculumAccess>[1];

export interface SchoolStudent {
  enrollmentId: string;
  cohortId: string | null;
  activeProjectId: string | null;
  name: string | null;
}

export interface SchoolAccessDeps {
  /** Active, portal-enabled enrollments for this email, each with its community member's mgmt_role. */
  candidates(email: string): Promise<Array<CandidateRow>>;
  cohort(cohortId: string): Promise<EntitlementCohort>;
  isStaff(enrollmentId: string): Promise<boolean>;
  hasComp(enrollmentId: string): Promise<boolean>;
}

export interface CandidateRow {
  id: string;
  cohort_id: string | null;
  active_project_id: string | null;
  full_name: string | null;
  payment_status: string | null;
  enrollment_type: string | null;
  access_starts_at: Date | string | null;
  created_at: Date | string | null;
  communityMember?: { mgmt_role?: string | null } | null;
}

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 5000;
const cache = new Map<string, { at: number; student: SchoolStudent | null }>();

/** Test hook and the access-ended path: forget one email (or everything). */
export function forgetSchoolAccess(email?: string): void {
  if (email) cache.delete(email.trim().toLowerCase()); else cache.clear();
}

/**
 * The entitled school student for this email, or null when the email has no entitled enrollment OR when the check could
 * not be completed (fail closed). Never throws.
 */
export async function schoolStudentFor(rawEmail: string, deps: SchoolAccessDeps = sqlSchoolAccessDeps, now = Date.now()): Promise<SchoolStudent | null> {
  const email = String(rawEmail ?? '').trim().toLowerCase();
  if (!email || !email.includes('@')) return null;
  const hit = cache.get(email);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.student;
  try {
    const best = pickBestEnrollment(await deps.candidates(email));
    let student: SchoolStudent | null = null;
    if (best) {
      const cohort = best.cohort_id ? await deps.cohort(best.cohort_id) : null;
      const [isStaff, hasActiveComp] = await Promise.all([deps.isStaff(best.id), deps.hasComp(best.id)]);
      const entitled = hasFullCurriculumAccess(best as unknown as EntitlementEnrollment, cohort, { isStaff, hasActiveComp }, new Date(now));
      if (entitled) student = { enrollmentId: best.id, cohortId: best.cohort_id, activeProjectId: best.active_project_id, name: best.full_name };
    }
    // Only a YES is cached: someone refused because they had not paid yet must get in the minute they pay.
    if (student) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(email, { at: now, student });
    } else cache.delete(email);
    return student;
  } catch (err) {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'board_school_access_check_failed',
      outcome: 'failure', error_class: (err as Error)?.name || 'UnknownError', context: { message: String((err as Error)?.message || err).slice(0, 200) } }));
    return null;
  }
}

/** Postgres-backed lookups: the same reads `requestMagicLink` and `resolveContentPageAccess` make. */
export const sqlSchoolAccessDeps: SchoolAccessDeps = {
  async candidates(email) {
    const rows = await Enrollment.findAll({
      where: { email, status: 'active', portal_enabled: true },
      attributes: ['id', 'cohort_id', 'active_project_id', 'full_name', 'payment_status', 'enrollment_type', 'access_starts_at', 'created_at'],
      include: [{ model: CommunityMember, as: 'communityMember', attributes: ['mgmt_role'] }],
    });
    return rows.map((r) => r.get({ plain: true }) as unknown as CandidateRow);
  },
  async cohort(cohortId) {
    return (await Cohort.findByPk(cohortId, { attributes: ['id', 'cohort_type'] })) as unknown as EntitlementCohort;
  },
  isStaff: (id) => isStaffEnrollment(id),
  async hasComp(id) { return (await activeCompEnrollmentIds([id])).has(id); },
};
