/**
 * EP2.1 Discovery questions, service level (database mocked):
 *  - the edit rule (viewer never; unassigned anyone else; assigned only the assignee or an admin);
 *  - the client screen reads only through the wall and marks what the caller may edit (closed = read only);
 *  - saving answers: 404 unknown/unpublished, 409 closed, 403 someone else's, 400 unknown question, and an
 *    idempotent upsert on (section_id, question_id) in one transaction;
 *  - hand-off stays inside the company; staff create is idempotent on client_key and publishing flips the sections.
 */
const mockQuery = jest.fn();
const mockTx = jest.fn();
const mockQFindOne = jest.fn();
const mockSectionUpdate = jest.fn();
const mockClientRead = jest.fn();
const mockClientFindOne = jest.fn();
const mockStaffRead = jest.fn();
const mockRoster = jest.fn();
jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => mockQuery(...a), transaction: (fn: (t: unknown) => unknown) => { mockTx(); return fn('tx'); } },
}));
jest.mock('../../../models', () => ({
  ClientQuestionnaire: { name: 'ClientQuestionnaire', findOne: (...a: unknown[]) => mockQFindOne(...a) },
  ClientQuestionSection: { name: 'ClientQuestionSection', update: (...a: unknown[]) => mockSectionUpdate(...a) },
  ClientAnswer: { name: 'ClientAnswer' },
}));
jest.mock('../clientPortalReads', () => ({
  clientRead: (...a: unknown[]) => mockClientRead(...a),
  clientFindOne: (...a: unknown[]) => mockClientFindOne(...a),
  staffRead: (...a: unknown[]) => mockStaffRead(...a),
  companyRoster: (...a: unknown[]) => mockRoster(...a),
}));

/* eslint-disable import/first */
import { canEditSection, questionsOf, sectionView, DiscoveryRefused } from '../discoveryShared';
import { DISCOVERY_TEMPLATES, templateSections } from '../discoveryTemplates';
import { clientDiscoveryScreen } from '../clientDiscovery';
import { saveAnswers, handSection, saveAnswersSchema } from '../clientDiscoveryWrites';
import { createQuestionnaire, updateQuestionnaire, assignSectionByStaff, listQuestionnaires, discoveryOverview, createQuestionnaireSchema } from '../staffDiscovery';
/* eslint-enable import/first */

const ORG = 'org-a';
const row = (v: Record<string, unknown>) => ({ ...v, get: (k: string) => v[k], update: jest.fn() });
const QS = [{ id: 'q1', text: 'Which process?' }, { id: 'q2', text: 'Who does it?' }];
const section = (over: Record<string, unknown> = {}) => row({ id: 's1', questionnaire_id: 'qn1', title: 'Business process', questions: QS, assignee_enrollment_id: null, ...over });
const questionnaire = (status = 'open') => row({ id: 'qn1', title: 'Discovery questions', status, client_visible: true });
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as DiscoveryRefused; } throw new Error('expected a refusal'); };

beforeEach(() => {
  jest.clearAllMocks();
  mockRoster.mockResolvedValue([{ enrollmentId: 'owner', name: 'Jordan Lee' }, { enrollmentId: 'sam', name: 'Sam Okafor' }]);
  mockQuery.mockResolvedValue([[], 0]);
});

describe('EP2.1 the edit rule and the section view', () => {
  it('viewer never; unassigned: anyone else; assigned: the assignee or an admin', () => {
    expect(canEditSection('viewer', null, 'me')).toBe(false);
    expect(canEditSection('viewer', 'me', 'me')).toBe(false);
    expect(canEditSection('contributor', null, 'me')).toBe(true);
    expect(canEditSection('contributor', 'me', 'me')).toBe(true);
    expect(canEditSection('contributor', 'sam', 'me')).toBe(false);
    expect(canEditSection('admin', 'sam', 'me')).toBe(true);
  });

  it('bad stored questions are dropped, not crashed on; answers fill in and count only when not blank', () => {
    expect(questionsOf(null)).toEqual([]);
    expect(questionsOf([{ id: 'q1', text: 'ok' }, { id: 2 }, 'x', null])).toEqual([{ id: 'q1', text: 'ok' }]);
    const v = sectionView({ id: 's1', title: 'T', questions: QS, assigneeId: 'sam' },
      [{ questionId: 'q1', answer: 'Dispatch', updatedAt: '2026-11-30T10:00:00.000Z' }, { questionId: 'q2', answer: '   ', updatedAt: null }], new Map([['sam', 'Sam Okafor']]));
    expect(v.assignee).toEqual({ enrollmentId: 'sam', name: 'Sam Okafor' });
    expect([v.answered, v.total]).toEqual([1, 2]);
    expect(v.questions[0]).toMatchObject({ id: 'q1', answer: 'Dispatch' });
  });

  it('templates: unique question ids per section, and callers get a copy, never the shared template', () => {
    for (const s of DISCOVERY_TEMPLATES.standard.sections) expect(new Set(s.questions.map((q) => q.id)).size).toBe(s.questions.length);
    const copy = templateSections('standard');
    copy[0].questions[0].text = 'changed';
    expect(DISCOVERY_TEMPLATES.standard.sections[0].questions[0].text).not.toBe('changed');
    expect(() => templateSections('nope')).toThrow();
  });
});

describe('EP2.1 the client screen', () => {
  it('reads through the wall only, and marks editable sections; a closed questionnaire is read only', async () => {
    mockClientRead
      .mockResolvedValueOnce([questionnaire('open'), row({ id: 'qn2', title: 'Old', status: 'closed' })])
      .mockResolvedValueOnce([section(), section({ id: 's2', assignee_enrollment_id: 'sam' }), section({ id: 's3', questionnaire_id: 'qn2' })])
      .mockResolvedValueOnce([row({ section_id: 's1', question_id: 'q1', answer: 'Dispatch', updated_at: new Date('2026-11-30T10:00:00Z') })]);
    const out = await clientDiscoveryScreen(ORG, 'me', 'contributor');
    expect(mockClientRead.mock.calls.map((c) => [c[0].name, c[1]])).toEqual([['ClientQuestionnaire', ORG], ['ClientQuestionSection', ORG], ['ClientAnswer', ORG]]);
    expect(mockClientRead.mock.calls[2][2]).toEqual({ section_id: ['s1', 's2', 's3'] });
    const [open, closed] = out.questionnaires;
    expect(open.sections.map((s) => [s.id, s.canEdit, s.answered])).toEqual([['s1', true, 1], ['s2', false, 0]]);
    expect(closed.sections.map((s) => s.canEdit)).toEqual([false]);
    expect(out.people.map((p) => p.name)).toEqual(['Jordan Lee', 'Sam Okafor']);
  });

  it('nothing published: no section or answer read at all', async () => {
    mockClientRead.mockResolvedValueOnce([]);
    expect((await clientDiscoveryScreen(ORG, 'me', 'admin')).questionnaires).toEqual([]);
    expect(mockClientRead).toHaveBeenCalledTimes(1);
  });
});

describe('EP2.1 saving answers', () => {
  const body = { answers: [{ questionId: 'q1', answer: 'Dispatch scheduling' }] };
  const published = (s = section(), q = questionnaire()) => { mockClientFindOne.mockResolvedValueOnce(s).mockResolvedValueOnce(q); };

  it('upserts each answer on (section, question) in one transaction, for the session company and person', async () => {
    published();
    const out = await saveAnswers(ORG, 'me', 'contributor', 's1', { answers: [...body.answers, { questionId: 'q2', answer: '' }] });
    expect(out.saved).toBe(2);
    expect(mockClientFindOne.mock.calls[0].slice(1, 3)).toEqual([ORG, { id: 's1' }]);
    expect(mockTx).toHaveBeenCalledTimes(1);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ON CONFLICT \(section_id, question_id\) DO UPDATE/);
    expect(sql).toMatch(/VALUES \(:orgId, true,/);
    expect(opts).toMatchObject({ transaction: 'tx', replacements: { orgId: ORG, sectionId: 's1', questionId: 'q1', answer: 'Dispatch scheduling', me: 'me' } });
  });

  it('refuses: unpublished or unknown 404, closed 409, someone else\'s 403, unknown question 400; nothing written', async () => {
    mockClientFindOne.mockResolvedValueOnce(null);
    expect((await refusal(saveAnswers(ORG, 'me', 'admin', 's1', body))).status).toBe(404);
    published(section(), null as never);
    expect((await refusal(saveAnswers(ORG, 'me', 'admin', 's1', body))).status).toBe(404);
    published(section(), questionnaire('closed'));
    expect((await refusal(saveAnswers(ORG, 'me', 'admin', 's1', body))).status).toBe(409);
    published(section({ assignee_enrollment_id: 'sam' }));
    expect((await refusal(saveAnswers(ORG, 'me', 'contributor', 's1', body))).status).toBe(403);
    published();
    expect((await refusal(saveAnswers(ORG, 'me', 'contributor', 's1', { answers: [{ questionId: 'zz', answer: 'x' }] }))).status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('the admin answers a section that is with someone else; the body is bounded', async () => {
    published(section({ assignee_enrollment_id: 'sam' }));
    expect((await saveAnswers(ORG, 'me', 'admin', 's1', body)).saved).toBe(1);
    expect(saveAnswersSchema.safeParse({ answers: [] }).success).toBe(false);
    expect(saveAnswersSchema.safeParse({ answers: [{ questionId: 'q1', answer: 'x'.repeat(10_001) }] }).success).toBe(false);
    expect(saveAnswersSchema.safeParse({ ...body, org_id: 'other' }).success).toBe(false);
  });
});

describe('EP2.1 handing a section on', () => {
  const published = (s = section()) => { mockClientFindOne.mockResolvedValueOnce(s).mockResolvedValueOnce(questionnaire()); };

  it('to a colleague in the same company only; the write is company- and wall-scoped', async () => {
    published();
    await handSection(ORG, 'me', 'contributor', 's1', 'sam');
    expect(mockSectionUpdate.mock.calls[0][0]).toMatchObject({ assignee_enrollment_id: 'sam' });
    expect(mockSectionUpdate.mock.calls[0][1]).toEqual({ where: { id: 's1', org_id: ORG, client_visible: true } });
    published();
    expect((await refusal(handSection(ORG, 'me', 'contributor', 's1', 'outsider'))).status).toBe(400);
  });

  it('only the assignee or an admin hands on an assigned section', async () => {
    published(section({ assignee_enrollment_id: 'sam' }));
    expect((await refusal(handSection(ORG, 'me', 'contributor', 's1', 'owner'))).status).toBe(403);
    published(section({ assignee_enrollment_id: 'sam' }));
    await handSection(ORG, 'sam', 'contributor', 's1', null);
    expect(mockSectionUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('EP2.1 staff side', () => {
  const listed = () => {
    mockStaffRead.mockResolvedValueOnce([questionnaire()]).mockResolvedValueOnce([section()]).mockResolvedValueOnce([]);
  };

  it('create inserts the questionnaire and every template section in one transaction, internal by default', async () => {
    mockQuery.mockResolvedValueOnce([{ id: 'qn1' }]);
    mockQFindOne.mockResolvedValue(questionnaire());
    listed();
    const out = await createQuestionnaire(ORG, createQuestionnaireSchema.parse({ clientKey: 'k1' }));
    expect(out.created).toBe(true);
    expect(mockTx).toHaveBeenCalledTimes(1);
    const sectionInserts = mockQuery.mock.calls.filter((c) => /INSERT INTO client_question_sections/.test(c[0]));
    expect(sectionInserts).toHaveLength(DISCOVERY_TEMPLATES.standard.sections.length);
    expect(sectionInserts.every((c) => c[1].replacements.visible === false && c[1].replacements.orgId === ORG && c[1].transaction === 'tx')).toBe(true);
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
  });

  it('the same clientKey twice makes no new sections and returns the first questionnaire', async () => {
    mockQuery.mockResolvedValueOnce([]);
    mockQFindOne.mockResolvedValue(questionnaire());
    listed();
    const out = await createQuestionnaire(ORG, createQuestionnaireSchema.parse({ clientKey: 'k1' }));
    expect(out.created).toBe(false);
    expect(mockQFindOne.mock.calls[0][0]).toEqual({ where: { client_key: 'k1', org_id: ORG } });
    expect(mockQuery.mock.calls.filter((c) => /client_question_sections/.test(c[0]))).toHaveLength(0);
  });

  it('publishing flips the questionnaire and its sections together; another company\'s id is 404', async () => {
    const q = questionnaire();
    mockQFindOne.mockResolvedValueOnce(q);
    listed();
    await updateQuestionnaire(ORG, 'qn1', { clientVisible: true });
    expect(q.update).toHaveBeenCalledWith(expect.objectContaining({ client_visible: true }), { transaction: 'tx' });
    expect(mockSectionUpdate.mock.calls[0][1]).toEqual({ where: { questionnaire_id: 'qn1', org_id: ORG }, transaction: 'tx' });
    mockQFindOne.mockResolvedValueOnce(null);
    expect((await refusal(updateQuestionnaire(ORG, 'other', { status: 'closed' }))).status).toBe(404);
    expect(mockQFindOne.mock.calls[1][0]).toEqual({ where: { id: 'other', org_id: ORG } });
  });

  it('staff assign only the client\'s own people; an unknown section is 404; reads are company-scoped', async () => {
    expect((await refusal(assignSectionByStaff(ORG, 's1', 'outsider'))).status).toBe(400);
    mockSectionUpdate.mockResolvedValueOnce([0]);
    expect((await refusal(assignSectionByStaff(ORG, 'nope', 'sam'))).status).toBe(404);
    mockSectionUpdate.mockResolvedValueOnce([1]);
    expect(await assignSectionByStaff(ORG, 's1', null)).toEqual({ sectionId: 's1', assigneeEnrollmentId: null });
    listed();
    await listQuestionnaires(ORG);
    expect(mockStaffRead.mock.calls.every((c) => c[1] === ORG)).toBe(true);
    listed();
    expect((await discoveryOverview(ORG)).people).toEqual([{ enrollmentId: 'owner', name: 'Jordan Lee' }, { enrollmentId: 'sam', name: 'Sam Okafor' }]);
  });
});
