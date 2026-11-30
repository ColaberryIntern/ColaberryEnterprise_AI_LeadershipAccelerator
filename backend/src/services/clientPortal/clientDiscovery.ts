/**
 * The client's Discovery questions screen (EP2.1). Reads only through the wall: a questionnaire staff have
 * not published, its sections, and anything of another company never come back. Each section says who has
 * it and whether the signed-in person may edit it; `people` is the company's own roster for "hand to".
 */
import type { Model } from 'sequelize';
import { ClientQuestionnaire, ClientQuestionSection, ClientAnswer } from '../../models';
import { clientRead, companyRoster } from './clientPortalReads';
import type { PortalRole } from './clientPortalAccess';
import { canEditSection, sectionView, type SectionView, type AnswerRow } from './discoveryShared';

export interface ClientSection extends SectionView { canEdit: boolean }
export interface ClientQuestionnaireView { id: string; title: string; status: string; sections: ClientSection[] }
export interface ClientDiscovery { questionnaires: ClientQuestionnaireView[]; people: Array<{ enrollmentId: string; name: string }> }

const v = (m: Model, k: string) => m.get(k) as never;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

function answersBySection(rows: Model[]): Map<string, AnswerRow[]> {
  const out = new Map<string, AnswerRow[]>();
  for (const a of rows) {
    const list = out.get(v(a, 'section_id')) || [];
    list.push({ questionId: v(a, 'question_id'), answer: v(a, 'answer'), updatedAt: iso(a.get('updated_at')) });
    out.set(v(a, 'section_id'), list);
  }
  return out;
}

export async function clientDiscoveryScreen(orgId: string, me: string, role: PortalRole): Promise<ClientDiscovery> {
  const [qs, roster] = await Promise.all([clientRead(ClientQuestionnaire, orgId, {}, { order: [['created_at', 'ASC']] }), companyRoster(orgId)]);
  const people = roster.map((p) => ({ enrollmentId: p.enrollmentId, name: p.name }));
  if (!qs.length) return { questionnaires: [], people };
  const open = new Map(qs.map((q) => [v(q, 'id') as string, v(q, 'status') === 'open']));
  const sections = await clientRead(ClientQuestionSection, orgId, { questionnaire_id: qs.map((q) => v(q, 'id')) }, { order: [['position', 'ASC']] });
  const answers = sections.length ? answersBySection(await clientRead(ClientAnswer, orgId, { section_id: sections.map((s) => v(s, 'id')) })) : new Map();
  const names = new Map(people.map((p) => [p.enrollmentId, p.name]));
  return {
    people,
    questionnaires: qs.map((q) => ({
      id: v(q, 'id'), title: v(q, 'title'), status: v(q, 'status'),
      sections: sections.filter((s) => v(s, 'questionnaire_id') === v(q, 'id')).map((s) => {
        const assigneeId = v(s, 'assignee_enrollment_id') as string | null;
        const view = sectionView({ id: v(s, 'id'), title: v(s, 'title'), questions: s.get('questions'), assigneeId }, answers.get(v(s, 'id')) || [], names);
        return { ...view, canEdit: Boolean(open.get(v(q, 'id'))) && canEditSection(role, assigneeId, me) };
      }),
    })),
  };
}
