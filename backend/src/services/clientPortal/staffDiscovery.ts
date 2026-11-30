/**
 * Staff side of Discovery questions (EP2.1): /api/admin/enterprise-clients/:id/portal/questionnaires.
 * Staff start a questionnaire from a template (idempotent on client_key), publish it to the client (the
 * questionnaire and every section flip together), close it, hand a section to one of the client's people,
 * and read every answer. Every query is scoped to one company; another company's id is a 404.
 *
 * Failure: create runs in one transaction, so a failure leaves no half-made questionnaire; nothing here
 * calls an external service, so there is nothing to retry. Errors other than DiscoveryRefused are 500s.
 */
import { z } from 'zod';
import { QueryTypes, type Model, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientQuestionnaire, ClientQuestionSection, ClientAnswer } from '../../models';
import { QUESTIONNAIRE_STATUSES } from '../../db/clientPortalTableSpecs';
import { staffRead, companyRoster } from './clientPortalReads';
import { TEMPLATE_KEYS, DISCOVERY_TEMPLATES, templateSections } from './discoveryTemplates';
import { DiscoveryRefused, sectionView, type SectionView, type AnswerRow } from './discoveryShared';

export const createQuestionnaireSchema = z.object({
  template: z.enum(TEMPLATE_KEYS).default('standard'),
  title: z.string().trim().min(1).max(200).optional(),
  clientVisible: z.boolean().optional(),
  clientKey: z.string().trim().min(1).max(64).optional(),
}).strict();
export const updateQuestionnaireSchema = z.object({ clientVisible: z.boolean().optional(), status: z.enum(QUESTIONNAIRE_STATUSES).optional() })
  .strict().refine((p) => Object.keys(p).length > 0, 'Nothing to change');
export const assigneeBody = z.object({ enrollmentId: z.string().uuid().nullable() }).strict();

export interface StaffQuestionnaire { id: string; title: string; status: string; clientVisible: boolean; sections: SectionView[] }

const v = (m: Model, k: string) => m.get(k) as never;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

export async function listQuestionnaires(orgId: string): Promise<StaffQuestionnaire[]> {
  const qs = await staffRead(ClientQuestionnaire, orgId, {}, { order: [['created_at', 'ASC']] });
  if (!qs.length) return [];
  const sections = await staffRead(ClientQuestionSection, orgId, { questionnaire_id: qs.map((q) => v(q, 'id')) }, { order: [['position', 'ASC']] });
  const answers = sections.length ? await staffRead(ClientAnswer, orgId, { section_id: sections.map((s) => v(s, 'id')) }) : [];
  const names = new Map((await companyRoster(orgId)).map((p) => [p.enrollmentId, p.name]));
  const bySection = new Map<string, AnswerRow[]>();
  for (const a of answers) {
    const list = bySection.get(v(a, 'section_id')) || [];
    list.push({ questionId: v(a, 'question_id'), answer: v(a, 'answer'), updatedAt: iso(a.get('updated_at')) });
    bySection.set(v(a, 'section_id'), list);
  }
  return qs.map((q) => ({
    id: v(q, 'id'), title: v(q, 'title'), status: v(q, 'status'), clientVisible: v(q, 'client_visible'),
    sections: sections.filter((s) => v(s, 'questionnaire_id') === v(q, 'id')).map((s) => sectionView(
      { id: v(s, 'id'), title: v(s, 'title'), questions: s.get('questions'), assigneeId: v(s, 'assignee_enrollment_id') }, bySection.get(v(s, 'id')) || [], names)),
  }));
}

/** The staff panel: every questionnaire with its answers, and the client's own people to hand sections to. */
export async function discoveryOverview(orgId: string): Promise<{ questionnaires: StaffQuestionnaire[]; people: Array<{ enrollmentId: string; name: string }> }> {
  const [questionnaires, roster] = await Promise.all([listQuestionnaires(orgId), companyRoster(orgId)]);
  return { questionnaires, people: roster.map((p) => ({ enrollmentId: p.enrollmentId, name: p.name })) };
}

async function insertSections(orgId: string, questionnaireId: string, template: string, visible: boolean, t: Transaction): Promise<void> {
  const sections = templateSections(template);
  for (const [position, s] of sections.entries()) {
    await sequelize.query(
      `INSERT INTO client_question_sections (org_id, questionnaire_id, title, position, questions, client_visible)
       VALUES (:orgId, :questionnaireId, :title, :position, CAST(:questions AS JSONB), :visible)`,
      { replacements: { orgId, questionnaireId, title: s.title, position, questions: JSON.stringify(s.questions), visible }, transaction: t },
    );
  }
}

export async function createQuestionnaire(orgId: string, input: z.infer<typeof createQuestionnaireSchema>): Promise<{ created: boolean; questionnaire: StaffQuestionnaire }> {
  const visible = input.clientVisible ?? false;
  const made = await sequelize.transaction(async (t) => {
    const inserted = await sequelize.query<{ id: string }>(
      `INSERT INTO client_questionnaires (org_id, title, template, client_visible, client_key)
       VALUES (:orgId, :title, :template, :visible, :clientKey)
       ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING
       RETURNING id`,
      { type: QueryTypes.SELECT, transaction: t, replacements: { orgId, title: input.title ?? DISCOVERY_TEMPLATES[input.template].title, template: input.template, visible, clientKey: input.clientKey ?? null } },
    );
    if (inserted.length) await insertSections(orgId, inserted[0].id, input.template, visible, t);
    return inserted.length ? { id: inserted[0].id as string | null, created: true } : { id: null, created: false };
  });
  // A repeat with the same clientKey inserts nothing: return the questionnaire the first call made.
  const row = await ClientQuestionnaire.findOne({ where: made.id ? { id: made.id, org_id: orgId } : { client_key: input.clientKey, org_id: orgId } });
  if (!row) throw new DiscoveryRefused('Questionnaire not found', 404);
  const questionnaire = (await listQuestionnaires(orgId)).find((q) => q.id === v(row, 'id'));
  if (!questionnaire) throw new DiscoveryRefused('Questionnaire not found', 404);
  return { created: made.created, questionnaire };
}

/** Publish / unpublish (the questionnaire and all its sections together) and open / close. */
export async function updateQuestionnaire(orgId: string, id: string, patch: z.infer<typeof updateQuestionnaireSchema>): Promise<StaffQuestionnaire> {
  const row = await ClientQuestionnaire.findOne({ where: { id, org_id: orgId } });
  if (!row) throw new DiscoveryRefused('Questionnaire not found', 404);
  await sequelize.transaction(async (t) => {
    const changes: Record<string, unknown> = { updated_at: new Date() };
    if (patch.status) changes.status = patch.status;
    if (patch.clientVisible !== undefined) changes.client_visible = patch.clientVisible;
    await row.update(changes, { transaction: t });
    if (patch.clientVisible !== undefined) {
      await ClientQuestionSection.update({ client_visible: patch.clientVisible, updated_at: new Date() }, { where: { questionnaire_id: id, org_id: orgId }, transaction: t });
    }
  });
  const out = (await listQuestionnaires(orgId)).find((q) => q.id === id);
  if (!out) throw new DiscoveryRefused('Questionnaire not found', 404);
  return out;
}

/** Staff hand a section to one of the client's own people (or clear it). Anyone else is a 400. */
export async function assignSectionByStaff(orgId: string, sectionId: string, enrollmentId: string | null): Promise<{ sectionId: string; assigneeEnrollmentId: string | null }> {
  if (enrollmentId && !(await companyRoster(orgId)).some((p) => p.enrollmentId === enrollmentId)) {
    throw new DiscoveryRefused('That person is not on this client\'s team', 400);
  }
  const [n] = await ClientQuestionSection.update({ assignee_enrollment_id: enrollmentId, updated_at: new Date() }, { where: { id: sectionId, org_id: orgId } });
  if (n === 0) throw new DiscoveryRefused('Section not found', 404);
  return { sectionId, assigneeEnrollmentId: enrollmentId };
}
