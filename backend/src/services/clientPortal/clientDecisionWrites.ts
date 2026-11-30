/**
 * Decision log, the client's one write (EP2.4): answer yes or no. The FIRST answer stands: the update only matches a
 * row whose answer is still empty, so a double click, a retry, or a colleague answering at the same moment gets a
 * 409 and the record keeps the first answer, its person and its time. Only the session company's visible question.
 */
import { z } from 'zod';
import { ClientDecision } from '../../models';
import { clientFindOne } from './clientPortalReads';
import { DECISION_ANSWERS, DecisionRefused } from './decisionShared';

export const answerSchema = z.object({ answer: z.enum(DECISION_ANSWERS) }).strict();

export async function answerDecision(orgId: string, me: string, decisionId: string, input: z.infer<typeof answerSchema>): Promise<{ answer: string; answeredAt: string }> {
  const d = await clientFindOne(ClientDecision, orgId, { id: decisionId });
  if (!d) throw new DecisionRefused('Decision not found', 404);
  const at = new Date();
  const [n] = await ClientDecision.update(
    { answer: input.answer, answered_by_enrollment_id: me, answered_at: at, updated_at: at },
    { where: { id: decisionId, org_id: orgId, client_visible: true, answer: null } },
  );
  if (n === 0) throw new DecisionRefused('This was already answered. The first answer stands.', 409);
  return { answer: input.answer, answeredAt: at.toISOString() };
}
