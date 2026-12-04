/**
 * BT1.4 (Ali M0 Q1 A, 2026-12-04): an intake step closes only after its own two PDFs are attached; a failure leaves
 * it open with a marker; retries are capped at 3 with backoff, then one dead-letter comment.
 */
const mockEnv: Record<string, unknown> = { enterpriseIntakeBcProjectId: '49670056', frontendUrl: 'https://e.test' };
const mockListTodos = jest.fn();
const mockGetAll = jest.fn();
const mockPost = jest.fn();
const mockAttach = jest.fn();
const mockClose = jest.fn();
const mockRender = jest.fn();
const mockFindOne = jest.fn();
const mockFindAll = jest.fn();

jest.mock('../../../config/env', () => ({ env: mockEnv }));
jest.mock('../enterpriseIntakeChecklist', () => ({ ...jest.requireActual('../enterpriseIntakeChecklist'), listTodos: (...a: any[]) => mockListTodos(...a) }));
jest.mock('../../ops/basecampClient', () => ({ bcGetAll: (...a: any[]) => mockGetAll(...a), bcPost: (...a: any[]) => mockPost(...a) }));
jest.mock('../../ops/basecampTickets', () => ({ attachPdfs: (...a: any[]) => mockAttach(...a), closeTicket: (...a: any[]) => mockClose(...a) }));
jest.mock('../../ops/ticketPdf', () => ({ renderTicketPdf: (...a: any[]) => mockRender(...a) }));
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findOne: (...a: any[]) => mockFindOne(...a), findAll: (...a: any[]) => mockFindAll(...a) } }));
jest.mock('../../../models/ProjectUnderstandingRecord', () => ({ __esModule: true, default: { findByPk: jest.fn(async () => ({ items: [] })) } }));

import { CHECKLIST, checklistTitle } from '../enterpriseIntakeChecklist';
import { CLOSE_BACKOFF_MS, closeStep, failMark, gaveUpMark, retryDecision, retryFailedStepCloses } from '../enterpriseIntakeStepClose';

const P = '49670056';
const L = '101';
const NOW = new Date('2026-12-04T18:00:00Z');
const title = (k: string) => checklistTitle(CHECKLIST.find((s) => s.key === k)!);
const todo = (k: string, over: Record<string, unknown> = {}) => ({ id: 302, content: title(k), completed: false, comments_count: 0, ...over });
const marker = (k: string, minsAgo: number) => ({ content: `x ${failMark(k)} y`, created_at: new Date(NOW.getTime() - minsAgo * 60000).toISOString() });
const posts = (frag: string) => mockPost.mock.calls.filter(([, b]) => String(b.content).includes(frag));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockFindOne.mockResolvedValue({ id: 'i-1', company: 'Middlesex Glass', full_name: 'Dana', bc_todolist_id: L });
  mockRender.mockResolvedValue(Buffer.from('%PDF'));
  mockAttach.mockResolvedValue({ attached: ['a', 'b'], skipped: [] });
  mockClose.mockResolvedValue({ ok: true, already: false });
  mockGetAll.mockResolvedValue([]);
  mockPost.mockResolvedValue({ id: 1 });
});

describe('closeStep', () => {
  it('renders a one-page visual and a document, attaches both, then closes through the gate', async () => {
    mockListTodos.mockResolvedValue([todo('research')]);
    expect(await closeStep(P, L, 'research', NOW)).toBe('closed');
    expect(mockRender).toHaveBeenCalledTimes(2);
    expect(mockRender.mock.calls[0][1]).toEqual({ maxPages: 1 });
    const [, id, files] = mockAttach.mock.calls[0];
    expect(id).toBe(302);
    expect(files.map((f: any) => f.name)).toEqual(['middlesex-glass-research-visual.pdf', 'middlesex-glass-research-document.pdf']);
    expect(mockAttach.mock.invocationCallOrder[0]).toBeLessThan(mockClose.mock.invocationCallOrder[0]);
  });

  it('idempotent: a step already closed does nothing; a step not on the list yet says so', async () => {
    mockListTodos.mockResolvedValue([todo('research', { completed: true })]);
    expect(await closeStep(P, L, 'research', NOW)).toBe('closed');
    mockListTodos.mockResolvedValue([]);
    expect(await closeStep(P, L, 'research', NOW)).toBe('not_on_list');
    expect(mockRender).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
  });

  it('a render failure leaves the step open and posts ONE marker with the reason; nothing closes', async () => {
    mockListTodos.mockResolvedValue([todo('form')]);
    mockRender.mockRejectedValue(Object.assign(new Error('The ticket PDF took too long to render.'), { error_class: 'TimeoutError' }));
    expect(await closeStep(P, L, 'form', NOW)).toBe('failed');
    expect(mockClose).not.toHaveBeenCalled();
    expect(posts(failMark('form'))).toHaveLength(1);
    expect(posts('attempt 1')).toHaveLength(1);
  });

  it('a gate refusal counts as a failure too (the step stays open)', async () => {
    mockListTodos.mockResolvedValue([todo('form')]);
    mockClose.mockResolvedValue({ ok: false, rule: 1, reason: 'one PDF' });
    expect(await closeStep(P, L, 'form', NOW)).toBe('failed');
    expect(posts('close refused (rule 1)')).toHaveLength(1);
  });

  it('within the backoff it waits without trying; after it, it tries as attempt n+1', async () => {
    mockListTodos.mockResolvedValue([todo('research', { comments_count: 1 })]);
    mockGetAll.mockResolvedValue([marker('research', 10)]); // 10 min ago, backoff 15
    expect(await closeStep(P, L, 'research', NOW)).toBe('waiting');
    expect(mockRender).not.toHaveBeenCalled();
    mockGetAll.mockResolvedValue([marker('research', 16)]);
    mockRender.mockRejectedValueOnce(new Error('boom'));
    expect(await closeStep(P, L, 'research', NOW)).toBe('failed');
    expect(posts('attempt 2')).toHaveLength(1);
  });

  it('after 3 failures it posts one dead-letter comment and never tries again', async () => {
    mockListTodos.mockResolvedValue([todo('research', { comments_count: 3 })]);
    mockGetAll.mockResolvedValue([marker('research', 300), marker('research', 200), marker('research', 100)]);
    expect(await closeStep(P, L, 'research', NOW)).toBe('gave_up');
    expect(posts(gaveUpMark('research'))).toHaveLength(1);
    mockGetAll.mockResolvedValue([marker('research', 300), marker('research', 200), marker('research', 100), { content: gaveUpMark('research'), created_at: NOW.toISOString() }]);
    mockPost.mockClear();
    expect(await closeStep(P, L, 'research', NOW)).toBe('gave_up');
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('two ticks of the same step at once: the second is busy', async () => {
    mockListTodos.mockResolvedValue([todo('research')]);
    const [a, b] = await Promise.all([closeStep(P, L, 'research', NOW), closeStep(P, L, 'research', NOW)]);
    expect([a, b].sort()).toEqual(['busy', 'closed']);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });
});

describe('retryDecision', () => {
  it('backs off 15, 30 minutes, then gives up at 3', () => {
    const ago = (m: number) => new Date(NOW.getTime() - m * 60000);
    expect(retryDecision([], false, NOW)).toBe('retry');
    expect(retryDecision([ago(14)], false, NOW)).toBe('wait');
    expect(retryDecision([ago(15)], false, NOW)).toBe('retry');
    expect(retryDecision([ago(60), ago(29)], false, NOW)).toBe('wait');
    expect(retryDecision([ago(60), ago(30)], false, NOW)).toBe('retry');
    expect(retryDecision([ago(9), ago(8), ago(7)], false, NOW)).toBe('give_up');
    expect(retryDecision([ago(9)], true, NOW)).toBe('done');
    expect(CLOSE_BACKOFF_MS).toBe(15 * 60 * 1000);
  });
});

describe('retryFailedStepCloses (the sweep pass)', () => {
  it('re-drives a marked step and an open form step, never an unmarked step whose work is not done', async () => {
    mockFindAll.mockResolvedValue([{ id: 'i-1', bc_todolist_id: L }]);
    const marked = { ...todo('research', { comments_count: 1 }), id: 303 };
    const form = { ...todo('form'), id: 301 };
    const meeting = { ...todo('meeting', { comments_count: 1 }), id: 305 }; // a comment, but no marker
    mockListTodos.mockResolvedValue([form, marked, meeting]);
    mockGetAll.mockImplementation(async (u: string) => (u.includes('/303/') ? [marker('research', 20)] : [{ content: 'meeting notes' }]));
    const r = await retryFailedStepCloses(20, NOW);
    expect(r).toEqual({ retried: 2, closed: 2, gaveUp: 0 });
    expect(mockAttach.mock.calls.map(([, id]) => id).sort()).toEqual([301, 303]);
  });

  it('one client failing does not stop the next', async () => {
    mockFindAll.mockResolvedValue([{ id: 'bad', bc_todolist_id: '1' }, { id: 'ok', bc_todolist_id: L }]);
    mockListTodos.mockRejectedValueOnce(new Error('BC GET -> 500')).mockResolvedValue([todo('form')]);
    expect((await retryFailedStepCloses(20, NOW)).closed).toBe(1);
  });

  it('does nothing without the project', async () => {
    mockEnv.enterpriseIntakeBcProjectId = '';
    expect(await retryFailedStepCloses(20, NOW)).toEqual({ retried: 0, closed: 0, gaveUp: 0 });
    expect(mockFindAll).not.toHaveBeenCalled();
    mockEnv.enterpriseIntakeBcProjectId = P;
  });
});
