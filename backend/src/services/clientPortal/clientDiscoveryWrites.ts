/**
 * Discovery questions, the client's writes (EP2.1): save answers as they type, and hand a section to a
 * colleague. Both act only on the session company's published section (read through the wall first).
 *
 * Idempotent: an answer is an upsert on (section_id, question_id), so the autosave firing twice, or a retry
 * after a timeout, leaves one answer holding the latest text. Saves for one request run in one transaction.
 * Refusals: unknown or unpublished section 404; closed questionnaire 409; not yours to edit 403; a question
 * the section does not have, or a person outside the company, 400.
 */
import { z } from 'zod';
import type { Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientQuestionnaire, ClientQuestionSection } from '../../models';
import { clientFindOne, companyRoster } from './clientPortalReads';
import type { PortalRole } from './clientPortalAccess';
import { DiscoveryRefused, canEditSection, canHandSection, questionsOf } from './discoveryShared';

export const saveAnswersSchema = z.object({
  answers: z.array(z.object({ questionId: z.string().trim().min(1).max(40), answer: z.string().max(10_000) }).strict()).min(1).max(30),
}).strict();
export const handSectionSchema = z.object({ enrollmentId: z.string().uuid().nullable() }).strict();

const v = (m: Model, k: string) => m.get(k) as never;

/** The company's published section, and whether its questionnaire is still open. */
async function publishedSection(orgId: string, sectionId: string): Promise<{ section: Model; open: boolean }> {
  const section = await clientFindOne(ClientQuestionSection, orgId, { id: sectionId });
  if (!section) throw new DiscoveryRefused('Section not found', 404);
  const q = await clientFindOne(ClientQuestionnaire, orgId, { id: v(section, 'questionnaire_id') });
  if (!q) throw new DiscoveryRefused('Section not found', 404);
  return { section, open: v(q, 'status') === 'open' };
}

export async function saveAnswers(orgId: string, me: string, role: PortalRole, sectionId: string, input: z.infer<typeof saveAnswersSchema>): Promise<{ saved: number; savedAt: string }> {
  const { section, open } = await publishedSection(orgId, sectionId);
  if (!open) throw new DiscoveryRefused('These questions are closed', 409);
  if (!canEditSection(role, v(section, 'assignee_enrollment_id'), me)) throw new DiscoveryRefused('This section is with someone else', 403);
  const known = new Set(questionsOf(section.get('questions')).map((q) => q.id));
  if (input.answers.some((a) => !known.has(a.questionId))) throw new DiscoveryRefused('Unknown question', 400);
  await sequelize.transaction(async (t) => {
    for (const a of input.answers) {
      await sequelize.query(
        `INSERT INTO client_answers (org_id, client_visible, section_id, question_id, answer, answered_by_enrollment_id)
         VALUES (:orgId, true, :sectionId, :questionId, :answer, :me)
         ON CONFLICT (section_id, question_id) DO UPDATE
           SET answer = EXCLUDED.answer, answered_by_enrollment_id = EXCLUDED.answered_by_enrollment_id, updated_at = NOW()`,
        { replacements: { orgId, sectionId, questionId: a.questionId, answer: a.answer, me }, transaction: t },
      );
    }
  });
  return { saved: input.answers.length, savedAt: new Date().toISOString() };
}

export async function handSection(orgId: string, me: string, role: PortalRole, sectionId: string, to: string | null): Promise<{ sectionId: string; assigneeEnrollmentId: string | null }> {
  const { section, open } = await publishedSection(orgId, sectionId);
  if (!open) throw new DiscoveryRefused('These questions are closed', 409);
  if (!canHandSection(role, v(section, 'assignee_enrollment_id'), me)) throw new DiscoveryRefused('This section is with someone else', 403);
  if (to && !(await companyRoster(orgId)).some((p) => p.enrollmentId === to)) throw new DiscoveryRefused('That person is not on your team', 400);
  await ClientQuestionSection.update({ assignee_enrollment_id: to, updated_at: new Date() }, { where: { id: sectionId, org_id: orgId, client_visible: true } });
  return { sectionId, assigneeEnrollmentId: to };
}
