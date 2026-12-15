/**
 * proposalFactScope - keep ANOTHER bid's answers out of THIS bid's proposal.
 *
 * WHY: the company library is tenant-wide, and every question answered in the Proposal Studio lands in it. Most of
 * those answers are about the bid that asked ("the introductory letter goes to ...", "9 buildings"), not about us.
 * Until now every approved fact reached the drafter and the proof judge on every bid, so one city's contact name
 * could be drafted into another city's proposal AND scored as backed. This narrows both to the same set.
 *
 * A fact is used on a bid when ANY of these is true:
 *   1. it was answered on this bid (whatever its tag)
 *   2. it carries no subject, or 'general' (nobody said it belongs to one kind of work)
 *   3. it describes the company itself: registrations, certifications, socioeconomic status, financials, who signs.
 *      A label that names the buyer, a contact or a holder ("The City's Authorized Representative") never counts.
 *   4. its subject is 'security' or the bid's own subject, and it is not a solicitation fact (a contact, a due date)
 * Pricing is deliberately NOT on the company-wide list: a price belongs to the bid it was quoted on.
 * A reference is used when it is untagged, 'general', or tagged with the bid's own subject. filterReferencesBySubject
 * lets every reference through when the subject is 'general', so a bid with no readable subject is handled here.
 *
 * FAILURE: if the bid's name or its answers cannot be read, the failure is logged with an error_class and the subject
 * rule still applies with subject 'general', which keeps only untagged rows and company facts. That direction is safe: a
 * dropped fact is asked again, a leaked one goes to a buyer.
 * NOT HANDLED: an untagged fact about one bid still passes (rule 2), and answerQuestionToLibrary saves answers untagged;
 * two bids on the same subject share facts; key personnel and tenant-wide source documents are not filtered by bid.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { cleanFactKey } from './proposalFactKey';
import { canonicalizeNeed, deriveSubject, filterReferencesBySubject } from './needGrouping';
import { approvedFactRows, approvedReferences, type ApprovedFactRow } from './govCompanyLibrary';

/** Needs whose answer is about the company, so it is equally true on every bid. */
const COMPANY_WIDE_GROUPS = new Set(['registrations', 'reps_certs', 'socioeconomic', 'financials', 'quality_certs']);
const COMPANY_SIGNER = /authorized (representative|signatory|signer|official)/i;
/** A label about the buyer or a person at the buyer, however much the rest of it sounds like a company fact. */
const ABOUT_THE_BUYER = /\b(city|county|contact|holder|users?)\b/i;

/** What was answered on one bid: the library rows it points at, and "key + value" for answers saved without a pointer. */
export interface AnsweredHere { factIds: Set<string>; keyValues: Set<string> }

const keyValue = (key: string, value: string): string => `${key.trim().toLowerCase()}\u0000${value.trim()}`;

/** PURE: may this fact be used on a bid about `subject`? */
export function factBelongsToBid(fact: ApprovedFactRow, subject: string, answered: AnsweredHere): boolean {
  if (answered.factIds.has(fact.id) || answered.keyValues.has(keyValue(fact.key, fact.value))) return true;
  const tag = (fact.subject ?? '').trim();
  if (!tag || tag === 'general') return true;
  const group = canonicalizeNeed({ ask: fact.key }).groupSlug;
  if (!ABOUT_THE_BUYER.test(fact.key) && (COMPANY_WIDE_GROUPS.has(group) || COMPANY_SIGNER.test(fact.key))) return true;
  return group !== 'solicitation' && (tag === 'security' || tag === subject);
}

function logFailure(event: string, deliveryProjectId: string, err: unknown): void {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'proposal-fact-scope', event, outcome: 'failure',
    error_class: (err as Error)?.name || 'UnknownError', context: { delivery_project_id: deliveryProjectId },
  }));
}

/** The kind of work a bid is about, from its name. 'general' when the name says nothing or cannot be read. */
export async function bidSubject(deliveryProjectId: string): Promise<string> {
  try {
    const rows = await sequelize.query<{ name: string | null }>(
      'SELECT name FROM delivery_projects WHERE id = $1',
      { bind: [deliveryProjectId], type: QueryTypes.SELECT },
    );
    return deriveSubject(rows[0]?.name ?? '');
  } catch (err) {
    logFailure('bid_subject_lookup_failed', deliveryProjectId, err);
    return 'general';
  }
}

/** Answers given on this bid. An answer propagated from a sibling bid was not given here, so it does not count. */
export async function answeredOnBid(deliveryProjectId: string): Promise<AnsweredHere> {
  const out: AnsweredHere = { factIds: new Set(), keyValues: new Set() };
  try {
    const rows = await sequelize.query<{ need_key: string | null; question: string | null; answer: string | null; answer_ref: string | null }>(
      `SELECT need_key, question, answer, answer_ref FROM gov_proposal_document_gaps
        WHERE delivery_project_id = $1 AND resolution = 'answered'
          AND COALESCE(resolution_payload->>'propagated', 'false') <> 'true'`,
      { bind: [deliveryProjectId], type: QueryTypes.SELECT },
    );
    for (const r of rows) {
      if (r.answer_ref) out.factIds.add(r.answer_ref);
      if (r.need_key && r.answer) out.keyValues.add(keyValue(cleanFactKey(r.need_key, r.question ?? undefined), r.answer));
    }
  } catch (err) {
    logFailure('bid_answers_lookup_failed', deliveryProjectId, err);
  }
  return out;
}

/** Approved facts this bid may cite, as the "key: value" strings the drafter and the proof judge read. */
export async function groundingFactsForBid(tenantId: string, deliveryProjectId: string): Promise<string[]> {
  const [facts, subject, answered] = await Promise.all([
    approvedFactRows(tenantId), bidSubject(deliveryProjectId), answeredOnBid(deliveryProjectId),
  ]);
  return facts.filter((f) => factBelongsToBid(f, subject, answered)).map((f) => `${f.key}: ${f.value}`);
}

/** Approved references this bid may cite. */
export async function referencesForBid(tenantId: string, deliveryProjectId: string): Promise<Awaited<ReturnType<typeof approvedReferences>>> {
  const [references, subject] = await Promise.all([approvedReferences(tenantId), bidSubject(deliveryProjectId)]);
  if (subject !== 'general') return filterReferencesBySubject(references, subject);
  return references.filter((r) => { const tag = (r.subject ?? '').trim(); return !tag || tag === 'general'; });
}
