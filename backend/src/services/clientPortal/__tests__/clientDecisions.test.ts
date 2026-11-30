/**
 * EP2.4 Decision log, service level (database mocked): the client screen reads only through the wall and splits waiting
 * from answered (with names); answering updates only a still-unanswered, visible row of the session company, so a
 * second answer is a 409 and the first stands; staff create is keyed (a double click asks once) and an answered
 * decision cannot be hidden.
 */
const mockQuery = jest.fn();
const mockClientRead = jest.fn();
const mockClientFindOne = jest.fn();
const mockStaffRead = jest.fn();
const mockRoster = jest.fn();
const mockUpdate = jest.fn();
const mockFindOne = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({ ClientDecision: { name: 'ClientDecision', update: (...a: unknown[]) => mockUpdate(...a), findOne: (...a: unknown[]) => mockFindOne(...a) } }));
jest.mock('../clientPortalReads', () => ({
  clientRead: (...a: unknown[]) => mockClientRead(...a),
  clientFindOne: (...a: unknown[]) => mockClientFindOne(...a),
  staffRead: (...a: unknown[]) => mockStaffRead(...a),
  companyRoster: (...a: unknown[]) => mockRoster(...a),
}));

/* eslint-disable import/first */
import { clientDecisionScreen } from '../clientDecisions';
import { answerDecision, answerSchema } from '../clientDecisionWrites';
import { createDecision, setDecisionVisibility, listDecisions, createDecisionSchema } from '../staffDecisions';
import { DecisionRefused } from '../decisionShared';
/* eslint-enable import/first */

const ORG = 'org-a';
const row = (v: Record<string, unknown>) => ({ ...v, get: (k: string) => v[k], update: jest.fn() });
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as DecisionRefused; } throw new Error('expected a refusal'); };

beforeEach(() => { jest.clearAllMocks(); mockRoster.mockResolvedValue([{ enrollmentId: 'jordan', name: 'Jordan Lee' }]); });

describe('EP2.4 the client screen', () => {
  it('walled read; waiting vs answered (who and when, newest first); a viewer cannot answer', async () => {
    mockClientRead.mockResolvedValueOnce([
      row({ id: 'd1', question: 'Round retainage to the nearest dollar?', context: 'Pay application math', created_at: new Date('2026-11-24T00:00:00Z'), answer: null, answered_by_enrollment_id: null, answered_at: null }),
      row({ id: 'd2', question: 'Pilot uses the Nov job list?', context: null, created_at: new Date('2026-11-20T00:00:00Z'), answer: 'yes', answered_by_enrollment_id: 'jordan', answered_at: new Date('2026-11-24T10:00:00Z') }),
      row({ id: 'd3', question: 'Repo owned by the client?', context: null, created_at: new Date('2026-11-19T00:00:00Z'), answer: 'no', answered_by_enrollment_id: 'jordan', answered_at: new Date('2026-11-20T10:00:00Z') }),
    ]);
    const out = await clientDecisionScreen(ORG, 'viewer');
    expect(mockClientRead.mock.calls[0].slice(0, 2)).toEqual([expect.objectContaining({ name: 'ClientDecision' }), ORG]);
    expect(out.waiting.map((d) => d.id)).toEqual(['d1']);
    expect(out.log.map((d) => [d.id, d.answer, d.answeredBy])).toEqual([['d2', 'yes', 'Jordan Lee'], ['d3', 'no', 'Jordan Lee']]);
    expect(out.canAnswer).toBe(false);
  });
});

describe('EP2.4 answering', () => {
  it('records the answer, the person and the time, only on a still-unanswered visible row of this company', async () => {
    mockClientFindOne.mockResolvedValueOnce(row({ id: 'd1' }));
    mockUpdate.mockResolvedValueOnce([1]);
    const out = await answerDecision(ORG, 'jordan', 'd1', { answer: 'yes' });
    expect(out.answer).toBe('yes');
    const [values, opts] = mockUpdate.mock.calls[0];
    expect(values).toMatchObject({ answer: 'yes', answered_by_enrollment_id: 'jordan' });
    expect(values.answered_at).toBeInstanceOf(Date);
    expect(opts).toEqual({ where: { id: 'd1', org_id: ORG, client_visible: true, answer: null } });
    expect(mockClientFindOne.mock.calls[0].slice(1, 3)).toEqual([ORG, { id: 'd1' }]);
  });

  it('a second answer is a 409 (the first stands); unknown or hidden is 404; only yes or no', async () => {
    mockClientFindOne.mockResolvedValueOnce(row({ id: 'd1' }));
    mockUpdate.mockResolvedValueOnce([0]);
    expect((await refusal(answerDecision(ORG, 'sam', 'd1', { answer: 'no' }))).status).toBe(409);
    mockClientFindOne.mockResolvedValueOnce(null);
    expect((await refusal(answerDecision(ORG, 'sam', 'other', { answer: 'no' }))).status).toBe(404);
    expect(answerSchema.safeParse({ answer: 'maybe' }).success).toBe(false);
    expect(answerSchema.safeParse({ answer: 'yes', by: 'x' }).success).toBe(false);
  });
});

describe('EP2.4 staff side', () => {
  const input = createDecisionSchema.parse({ question: 'Round retainage?', clientVisible: true, clientKey: 'd-1' });

  it('create is keyed: the same key twice asks once and returns the first id', async () => {
    mockQuery.mockResolvedValueOnce([{ id: 'd1' }]);
    expect(await createDecision(ORG, 'karun', input)).toEqual({ id: 'd1', created: true });
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    expect(mockQuery.mock.calls[0][1].replacements).toMatchObject({ orgId: ORG, clientKey: 'd-1', clientVisible: true, adminId: 'karun' });
    mockQuery.mockResolvedValueOnce([]);
    mockFindOne.mockResolvedValueOnce(row({ id: 'd1' }));
    expect(await createDecision(ORG, 'karun', input)).toEqual({ id: 'd1', created: false });
    expect(mockFindOne.mock.calls[0][0]).toEqual({ where: { org_id: ORG, client_key: 'd-1' } });
    expect(createDecisionSchema.safeParse({ question: 'x', clientVisible: true }).success).toBe(false); // no key, no write
  });

  it('an answer that lands between the check and the hide wins: 0 rows hidden is a 409; showing again is unconditional', async () => {
    mockFindOne.mockResolvedValueOnce(row({ id: 'd3', answer: null })); // unanswered when read...
    mockUpdate.mockResolvedValueOnce([0]); // ...answered before the write
    expect((await refusal(setDecisionVisibility(ORG, 'd3', false))).status).toBe(409);
    mockFindOne.mockResolvedValueOnce(row({ id: 'd3', answer: 'yes' }));
    mockUpdate.mockResolvedValueOnce([1]);
    await setDecisionVisibility(ORG, 'd3', true);
    expect(mockUpdate.mock.calls[1][1]).toEqual({ where: { id: 'd3', org_id: ORG } });
  });

  it('an answered decision cannot be hidden; another company\'s id is 404; the list is company-scoped with names', async () => {
    mockFindOne.mockResolvedValueOnce(row({ id: 'd1', answer: 'yes' }));
    expect((await refusal(setDecisionVisibility(ORG, 'd1', false))).status).toBe(409);
    mockFindOne.mockResolvedValueOnce(row({ id: 'd2', answer: null }));
    mockUpdate.mockResolvedValueOnce([1]);
    await setDecisionVisibility(ORG, 'd2', false);
    // Hiding only matches a still-unanswered row of this company.
    expect(mockUpdate.mock.calls[0][0]).toMatchObject({ client_visible: false });
    expect(mockUpdate.mock.calls[0][1]).toEqual({ where: { id: 'd2', org_id: ORG, answer: null } });
    mockFindOne.mockResolvedValueOnce(null);
    expect((await refusal(setDecisionVisibility(ORG, 'x', true))).status).toBe(404);
    expect(mockFindOne.mock.calls[2][0]).toEqual({ where: { id: 'x', org_id: ORG } });
    mockStaffRead.mockResolvedValueOnce([row({ id: 'd1', question: 'Q', context: null, client_visible: true, created_at: new Date(), answer: 'yes', answered_by_enrollment_id: 'jordan', answered_at: new Date() })]);
    const list = await listDecisions(ORG);
    expect(mockStaffRead.mock.calls[0][1]).toBe(ORG);
    expect(list[0]).toMatchObject({ answer: 'yes', answeredBy: 'Jordan Lee' });
  });
});
