/**
 * See the client's screen (EI2.1, Ali 2026-12-04): "a button to be able to see the potential client's screen
 * similar to how I see student's screen. That way it's easier for me to troubleshoot both sides from one place."
 *
 * Reuses the student "View as" token exactly (acceleratorService.getReadOnlyViewAsUrl): a read_only participant
 * JWT the server refuses on every write, carried in the URL hash, attributed to the admin who asked. The person
 * viewed is the company's OWNER enrollment, because that is how the client site maps a sign-in to its company
 * (orgAuth: organizations.owner_enrollment_id). It lands on /portal/client, which forwards to /ai-project.
 *
 * Failure modes: no business account yet, or an account with no owner, is an answer with a reason (never a
 * throw); a database error is thrown to the route's error handler. Nothing is written and nothing is sent.
 */
import type EnterpriseIntake from '../../models/EnterpriseIntake';

export type ViewAsRefusal = 'no_account' | 'no_owner';
export type ClientViewAs = { ok: true; url: string } | { ok: false; reason: ViewAsRefusal; message: string };

const WORDS: Record<ViewAsRefusal, string> = {
  no_account: 'This client has no business account yet, so there is no screen to see. One is made when the form arrives.',
  no_owner: 'This client\'s business account has no owner login, so there is no screen to see.',
};
const refuse = (reason: ViewAsRefusal): ClientViewAs => ({ ok: false, reason, message: WORDS[reason] });

/** Where the view lands: the client's own Enterprise site (the view-as page accepts only /portal/ paths). */
export const CLIENT_LANDING = '/portal/client';

export async function clientViewAsUrl(i: Pick<EnterpriseIntake, 'org_id'>, viewedBy: string): Promise<ClientViewAs> {
  if (!i.org_id) return refuse('no_account');
  const { default: Organization } = await import('../../models/Organization');
  const org = await Organization.findByPk(i.org_id);
  const owner = org ? (org.get('owner_enrollment_id') as string | null | undefined) : null;
  if (!owner) return refuse(org ? 'no_owner' : 'no_account');
  const { getReadOnlyViewAsUrl } = await import('../acceleratorService');
  const url = await getReadOnlyViewAsUrl(String(owner), viewedBy);
  if (!url) return refuse('no_owner');
  return { ok: true, url: `${url}&next=${encodeURIComponent(CLIENT_LANDING)}` };
}
