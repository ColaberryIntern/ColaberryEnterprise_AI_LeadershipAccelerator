/**
 * R28 — who may see what the business spends, and who may change it.
 *
 * Ali, 2026-11-29: *"Cost panel can only be seen by Super Admins. Taiwo can see top level costs,
 * but Ram and Ali and super admins can actually drill down and adjust the numbers to get a live
 * update."* And then, having been shown that the roles did not line up: *"make Ram a super admin
 * and remove the allowlist."*
 *
 * ── THE FULL TIER IS NOW A ROLE CHECK, BECAUSE THE DATA WAS MADE TO MATCH ────────────────
 *
 * It could not be when this first shipped. Measured in production `admin_users` on 2026-11-28,
 * `ali@` was `super_admin` while **`ram@` and `taiwo@` were both plain `admin`** — the same
 * role on the two people the instruction exists to separate. The first version carried an email
 * allowlist and said in this comment that the list would rot.
 *
 * Ali's answer was to fix the data rather than live with the list. `ram@colaberry.com` was
 * promoted to `super_admin` on 2026-11-29 (that one row only; `ram+sales@` is a separate sales
 * login and did not move), and the allowlist is gone. The full tier is `role === 'super_admin'`
 * and nothing else, so adding a person is now an account change rather than a deploy.
 *
 * ── ONE NAMED ADDRESS REMAINS, AND IT IS NOT THE ONE THAT WAS REMOVED ────────────────────
 *
 * Taiwo still has to be named here. She is to see totals and nothing more, and there is no role
 * in this system that means "may read aggregate cost". `admin` cannot mean it, because six other
 * people hold `admin` and must see nothing. So the summary tier stays an address until such a
 * permission exists; the durable version is a `cost:summary` grant on the management-role table,
 * which is a larger change than this ticket and is not smuggled into it.
 *
 * ── DENY BY DEFAULT, AND NEVER WIDENED BY A SCOPED ROLE ──────────────────────────────────
 *
 * This surface carries individual compensation, so the default is `none`, a scoped management
 * role can never reach it however broad its sections are, and the gate is enforced at the API
 * rather than by hiding a panel. A hidden panel is a UI preference, not a permission.
 */

/** What a viewer may do with the cost panel. Ordered, least to most. */
export type CostAccess = 'none' | 'summary' | 'full';

/**
 * Top-level totals only. No per-person figure reaches this tier by any route.
 *
 * Lowercased on read, because `admin_users.email` is not case-normalized and a capitalized
 * sign-in would otherwise silently drop to `none`.
 */
const SUMMARY_EMAILS: ReadonlySet<string> = new Set([
  'taiwo@colaberry.com',
]);

/** The only thing that grants the full tier. */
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
  return 'The cost panel is limited to super admins. Taiwo sees totals only. '
    + 'Being an admin is not sufficient.';
}
