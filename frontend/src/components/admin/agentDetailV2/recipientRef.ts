import { personPath, type PersonTab } from '../../../adminOs/personLink';

/**
 * Where a queued message's recipient links to on the admin side.
 *
 * Ali's standing rule (2026-09-09, recorded in `adminOs/personLink.ts`): everywhere in
 * the admin app that shows a person's name, clicking it goes to their 360. This is the
 * adapter for the one identifier this screen holds, a `recipient_ref`.
 *
 * ── WHY NOT JUST CALL personPath DIRECTLY ──────────────────────────────────────
 *
 * `personPath` takes a shaped object, not a prefixed string, and `recipient_ref`
 * carries SIX shapes rather than one. The vocabulary that identity/identifierPrecedence
 * emits is `enrollment:`, `lead:`, `org_member:` and `visitor:`; the reply drafter also
 * writes `email:<address>`; and at least one caller passes a literal that is not a ref
 * at all (`owner-ali`, from selfHealingBrief). Parsing that in the component would put
 * a sixth hand-rolled person-link in the codebase, which is the exact drift the helper
 * was written to stop.
 *
 * ── NULL IS A SUPPORTED ANSWER ─────────────────────────────────────────────────
 *
 * `org_member:` and `visitor:` have no 360 page, and neither does a malformed ref.
 * `personPath` is explicit that a caller should then render plain text rather than a
 * link that would 404, and that is what the callers of this do.
 */
export function recipientPersonPath(
  recipientRef: string | null | undefined,
  tab: PersonTab = 'communications',
): string | null {
  const ref = String(recipientRef || '').trim();
  const at = ref.indexOf(':');
  if (at <= 0) return null;

  const kind = ref.slice(0, at).trim().toLowerCase();
  const value = ref.slice(at + 1).trim();
  if (!value) return null;

  // Each branch hands personPath the ONE field it understands, and lets it do the
  // validating. Duplicating its "is this a usable id" rules here is how the two drift.
  if (kind === 'lead') return personPath({ leadId: value }, tab);
  if (kind === 'enrollment') return personPath({ enrollmentId: value }, tab);
  if (kind === 'email') return personPath({ email: value }, tab);

  return null;
}
