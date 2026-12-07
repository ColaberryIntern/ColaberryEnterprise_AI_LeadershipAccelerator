/**
 * R28 — who may see what the business spends, and who may change it.
 *
 * Ali, 2026-12-06: *"make sure me and Ram are the only ones that can see"*. That is the whole
 * rule now, and it replaced a wider one of his own from a week earlier.
 *
 * ── THE THIRD ADDRESS IS ALI, AND HE SAID SO ─────────────────────────────────────────────
 *
 * The list holds three addresses for two people. `admin@colaberry.com` reads like a shared
 * login and was cut off on that assumption, which locked Ali out of his own panel within the
 * hour: his browser is signed in on it, and the 403 in the nginx log is how we found out. Asked
 * directly, 2026-12-06: *"admin@ is mine alone, add it back"*.
 *
 * So the entry is not an exception to "only me and Ram" — it is one of the two people, under a
 * name that does not look like him. **It rests on a premise rather than on anything this code
 * can check: that nobody else holds that password.** If it is ever shared, handed to a
 * contractor, or reused by an automation, cost access travels with it silently and this rule
 * will not notice. Revisit the entry when the credential changes hands, not on a schedule.
 *
 * ── WHAT THAT CHANGED, AND WHY IT WAS NOT ALREADY TRUE ───────────────────────────────────
 *
 * On 2026-11-29 the instruction was *"Cost panel can only be seen by Super Admins. Taiwo can
 * see top level costs"*, so this module had two tiers: `full` for `role === 'super_admin'`, and
 * a totals-only `summary` for one named address. Measured in production `admin_users` on
 * 2026-12-06, that rule did not deliver what the new instruction asks for:
 *
 *   ali@colaberry.com     super_admin   full, per-person pay
 *   ram@colaberry.com     super_admin   full, per-person pay
 *   admin@colaberry.com   super_admin   full, per-person pay   <- a SHARED login, not a person
 *   taiwo@colaberry.com   admin         totals only
 *
 * Three accounts reached individual compensation, and one of them belongs to nobody in
 * particular. A role check cannot express "these two people": `super_admin` is held by a
 * generic account and any future promotion would silently hand over payroll. So the full tier
 * is a NAMED LIST again — not because the earlier reasoning was wrong, but because the thing
 * being protected is two named people's judgement about everyone's pay, and that is not a role.
 *
 * ── BOTH CONDITIONS, AND IT FAILS CLOSED ─────────────────────────────────────────────────
 *
 * A viewer needs the named address AND `super_admin`. The address is what the instruction
 * actually says; the role is kept as a second condition so that demoting one of these accounts
 * removes cost access as a side effect rather than leaving it behind. The failure direction is
 * deliberate: if either is missing the answer is `none`, so the mistake this makes is locking
 * Ali out of his own panel, not showing someone else the payroll.
 *
 * ── THE SUMMARY TIER IS GONE, NOT DISABLED ───────────────────────────────────────────────
 *
 * "Only me and Ram" leaves nobody on totals-only, so the tier was removed rather than emptied.
 * An unreachable tier is worse than no tier: the next reader sees a summary path and believes
 * someone is on it, and the code to wire one back up sits there inviting it.
 *
 * This also settles a question that was open in this file for a week. The durable version of
 * Taiwo's access was to be a `cost:summary` grant on the management-role table. It was not
 * built, and now should not be: production has no management-role table at all (the only
 * `*_grants` tables serve agent tools, gov proposal sharing and the library), so it would have
 * meant inventing a second permission system for exactly one person who is no longer on the
 * list. If totals-only access is ever wanted again, `summaryView` is in this file's history at
 * commit 509ccc218 and is about thirty lines.
 *
 * ── DENY BY DEFAULT, AND NEVER WIDENED BY A SCOPED ROLE ──────────────────────────────────
 *
 * This surface carries individual compensation, so the default is `none`, a scoped management
 * role can never reach it however broad its sections are, and the gate is enforced at the API
 * rather than by hiding a panel. A hidden panel is a UI preference, not a permission.
 */

/** What a viewer may do with the cost panel. Two states, because there are two tiers. */
export type CostAccess = 'none' | 'full';

/**
 * The only addresses that may see the cost panel: three entries, two people. See "the third
 * address is Ali" above for why `admin@` is here and what it assumes.
 *
 * Lowercased on read, because `admin_users.email` is not case-normalized and a capitalized
 * sign-in would otherwise silently drop to `none`.
 *
 * `ram+sales@` is deliberately absent: it is a separate sales login, and a plus-addressed
 * alias is not matched by this set because the comparison is exact.
 */
const COST_EMAILS: ReadonlySet<string> = new Set([
  'ali@colaberry.com',
  'admin@colaberry.com',
  'ram@colaberry.com',
]);

/** Required alongside the named address. See "both conditions" above. */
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
 * happens to be on the list would mean a section change in a different file could silently
 * grant access to payroll. The two surfaces stay independent.
 */
export function costAccessFor(viewer: CostViewer | null | undefined): CostAccess {
  if (!viewer) return 'none';
  if (viewer.mgmt_role) return 'none';

  const email = typeof viewer.email === 'string' ? viewer.email.trim().toLowerCase() : '';
  const role = typeof viewer.role === 'string' ? viewer.role.trim() : '';

  if (email && COST_EMAILS.has(email) && role === FULL_ROLE) return 'full';
  return 'none';
}

/** May this viewer change an assumption? Only the full tier, and only ever the full tier. */
export function canEditCost(viewer: CostViewer | null | undefined): boolean {
  return costAccessFor(viewer) === 'full';
}

/** May this viewer see individual compensation? The same two people, by construction. */
export function canSeePerPerson(viewer: CostViewer | null | undefined): boolean {
  return costAccessFor(viewer) === 'full';
}

/**
 * Why a viewer was refused, in words a reader can act on.
 *
 * Returned to the client on a 403 instead of a bare "Forbidden". It names the rule rather than
 * the role, because the most likely reader is a super admin who expected access and would
 * otherwise go looking at their role, which is not the thing that decides this.
 *
 * ── IT NAMES THE ADDRESS YOU ARE SIGNED IN AS, AND THAT IS THE POINT ─────────────────────
 *
 * This decides on an address, so a refusal that does not say which address was read is
 * unactionable: the reader checks the only thing they can see, their role, finds it correct,
 * and concludes the panel is broken. That is not hypothetical. On 2026-12-06 Ali was refused
 * on a second admin login of his own, and the message said "limited to Ali and Ram by name" to
 * a man named Ali — true, useless, and it cost an evening to resolve from nginx logs.
 *
 * The allowed addresses are NOT listed back. Telling a refused caller which accounts hold
 * payroll hands them the list worth attacking; telling them their own address costs nothing
 * they did not already know and is the whole of what they need to act.
 */
export function refusalReason(viewer: CostViewer | null | undefined): string {
  if (!viewer) return 'No identity on this request.';
  if (viewer.mgmt_role) {
    return 'Scoped staff logins cannot reach the cost panel, whatever sections they hold. '
      + 'It carries individual compensation.';
  }
  const email = typeof viewer.email === 'string' ? viewer.email.trim() : '';
  const who = email
    ? `You are signed in as ${email}.`
    : 'This login carries no email address.';
  return `${who} The cost panel is limited to named accounts, and this is not one of them. `
    + 'It carries individual compensation, so being a super admin is not sufficient. '
    + 'If you hold another admin login, sign in on that one.';
}
