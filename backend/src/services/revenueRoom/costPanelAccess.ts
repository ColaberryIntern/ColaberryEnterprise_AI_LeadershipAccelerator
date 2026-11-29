/**
 * R28 — who may see what the business spends, and who may change it.
 *
 * Ali, 2026-11-29: *"Cost panel can only be seen by Super Admins. Taiwo can see top level costs,
 * but Ram and Ali and super admins can actually drill down and adjust the numbers to get a live
 * update."*
 *
 * ── WHY THIS IS NOT A ROLE CHECK ─────────────────────────────────────────────────────────
 *
 * It would be one line if the roles lined up, and they do not. Measured in production
 * `admin_users` on 2026-11-28: `ali@` is `super_admin`, but **`ram@` and `taiwo@` are both
 * plain `admin`**. The one instruction that distinguishes them — Ram drills down, Taiwo does
 * not — is therefore invisible to the role column, and a role check would hand Taiwo every
 * person's pay.
 *
 * So the full tier is an explicit allowlist. That is a list which will rot, and saying so is
 * part of shipping it: the durable fix is to promote Ram to `super_admin` and delete the
 * allowlist, which is Ali's call and is recorded on the ticket rather than taken here.
 *
 * ── DENY BY DEFAULT, AND NEVER WIDENED BY A SCOPED ROLE ──────────────────────────────────
 *
 * This surface carries individual compensation. Every other admin surface in this codebase
 * answers "is this person an admin"; this one has to answer "is this person one of three
 * people". So the default is `none`, a scoped management role can never reach it however
 * broad its sections are, and the gate is enforced at the API rather than by hiding a panel —
 * a hidden panel is a UI preference, not a permission.
 */

/** What a viewer may do with the cost panel. Ordered, least to most. */
export type CostAccess = 'none' | 'summary' | 'full';

/**
 * Drill down to per-person pay AND change the assumptions.
 *
 * Lowercased on read, because `admin_users.email` is not case-normalized and a capitalized
 * sign-in would otherwise silently drop to `none`.
 */
const FULL_EMAILS: ReadonlySet<string> = new Set([
  'ali@colaberry.com',
  'ram@colaberry.com',
]);

/** Top-level totals only. No per-person figure reaches this tier by any route. */
const SUMMARY_EMAILS: ReadonlySet<string> = new Set([
  'taiwo@colaberry.com',
]);

/** The role that gets full access on its own, per Ali's "only Super Admins". */
const FULL_ROLE = 'super_admin';

/** What this module needs from a verified token. Narrow on purpose. */
export interface CostViewer {
  email?: string | null;
  role?: string | null;
  /** A scoped staff login. Its presence alone is disqualifying; see below. */
  mgmt_role?: string | null;
}

/**
 * Resolve a viewer to a tier.
 *
 * A `mgmt_role` is refused outright, at any email. Those tokens are minted for scoped staff
 * logins and their sections are configured elsewhere; letting one through because its address
 * happens to match the allowlist would mean a section change in a different file could silently
 * grant access to payroll. The two surfaces stay independent.
 */
export function costAccessFor(viewer: CostViewer | null | undefined): CostAccess {
  if (!viewer) return 'none';
  if (viewer.mgmt_role) return 'none';

  const email = typeof viewer.email === 'string' ? viewer.email.trim().toLowerCase() : '';
  const role = typeof viewer.role === 'string' ? viewer.role.trim() : '';

  if (role === FULL_ROLE) return 'full';
  if (email && FULL_EMAILS.has(email)) return 'full';
  if (email && SUMMARY_EMAILS.has(email)) return 'summary';
  return 'none';
}

/** May this viewer change an assumption? Only the full tier, and only ever the full tier. */
export function canEditCost(viewer: CostViewer | null | undefined): boolean {
  return costAccessFor(viewer) === 'full';
}

/** May this viewer see individual compensation? The question the summary tier exists to answer no to. */
export function canSeePerPerson(viewer: CostViewer | null | undefined): boolean {
  return costAccessFor(viewer) === 'full';
}

/**
 * Why a viewer was refused, in words a reader can act on.
 *
 * Returned to the client on a 403 instead of a bare "Forbidden", because the most likely cause
 * is the role mismatch described at the top of this file, and "Admin access required" would
 * send someone looking in exactly the wrong place.
 */
export function refusalReason(viewer: CostViewer | null | undefined): string {
  if (!viewer) return 'No identity on this request.';
  if (viewer.mgmt_role) {
    return 'Scoped staff logins cannot reach the cost panel, whatever sections they hold. '
      + 'It carries individual compensation.';
  }
  return 'The cost panel is limited to super admins plus Ali and Ram. Taiwo sees totals only. '
    + 'Being an admin is not sufficient.';
}
