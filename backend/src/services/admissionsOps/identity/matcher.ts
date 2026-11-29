/**
 * Identity matching (AO3.3, kit rule: "Do not merge two people on a name match. Match on email, phone or an ID, and
 * queue anything uncertain for a person."). Pure: given the anchor person's keys and one system's candidates, decide.
 *
 *   one candidate matches the email exactly, and its phone (if both have one) agrees  -> link, method email, high
 *   no email match, exactly one candidate matches the phone (last ten digits)          -> link, method phone, medium
 *   more than one email match, or email and phone point at different records,
 *   or an email match whose phone contradicts the anchor's                             -> needs_review (all candidates)
 *   nothing matches                                                                    -> none
 * A display name is never read here, so it cannot influence the outcome. ID links (a stored PaySimple customer id) and
 * same-name possible duplicates are handled in identityService, before and beside this.
 */
import type { SourcePersonRef, SystemId } from '../sources/sourceTypes';

export interface Anchor { email: string | null; phone: string | null }
export type MatchDecision =
  | { kind: 'link'; system: SystemId; system_id: string; method: 'email' | 'phone'; confidence: 'high' | 'medium' }
  | { kind: 'needs_review'; system: SystemId; candidates: string[]; reason: string; method: 'email' | 'phone' }
  | { kind: 'none'; system: SystemId };

const email = (s: string | null) => (s ?? '').trim().toLowerCase();
const phone10 = (s: string | null) => { const d = (s ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };

export function decide(system: SystemId, anchor: Anchor, candidates: SourcePersonRef[]): MatchDecision {
  const ae = email(anchor.email);
  const ap = phone10(anchor.phone);
  const unique = [...new Map(candidates.map((c) => [c.system_id, c])).values()];
  const byEmail = ae ? unique.filter((c) => email(c.email) === ae) : [];
  const byPhone = ap ? unique.filter((c) => phone10(c.phone) === ap) : [];
  const review = (reason: string, list: SourcePersonRef[], method: 'email' | 'phone'): MatchDecision => ({ kind: 'needs_review', system, candidates: list.map((c) => c.system_id).sort(), reason, method });

  if (byEmail.length > 1) return review('more than one record has this email', byEmail, 'email');
  if (byEmail.length === 1) {
    const c = byEmail[0];
    const cp = phone10(c.phone);
    if (ap && cp && cp !== ap) return review('email matches but the phone number differs', [c], 'email');
    const otherByPhone = byPhone.filter((p) => p.system_id !== c.system_id);
    if (otherByPhone.length) return review('email and phone point at different records', [c, ...otherByPhone], 'email');
    return { kind: 'link', system, system_id: c.system_id, method: 'email', confidence: 'high' };
  }
  if (byPhone.length > 1) return review('more than one record has this phone number', byPhone, 'phone');
  if (byPhone.length === 1) return { kind: 'link', system, system_id: byPhone[0].system_id, method: 'phone', confidence: 'medium' };
  return { kind: 'none', system };
}
