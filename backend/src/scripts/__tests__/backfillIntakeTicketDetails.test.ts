/**
 * BT1.6: the backfill that brings the Enterprise Intake lists up to the ticket standard (Ali M0 Q2 A, 2026-12-04).
 * Planner is pure; the runner and undo run against a fake Basecamp (a fake client list), never the real one.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

const mockEnv: Record<string, unknown> = { enterpriseIntakeBcProjectId: '49670056', frontendUrl: 'https://enterprise.colaberry.ai' };
const mockGet = jest.fn();
const mockPut = jest.fn();
const mockListTodos = jest.fn();
const mockPdfsOnTodo = jest.fn();
const mockAttach = jest.fn();
const mockFindAll = jest.fn();

jest.mock('../../config/env', () => ({ env: mockEnv }));
jest.mock('../../config/database', () => ({ sequelize: { close: jest.fn(async () => undefined) } }));
jest.mock('../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findAll: (...a: any[]) => mockFindAll(...a), findOne: (...a: any[]) => mockFindOne(...a) } }));
jest.mock('../../services/ops/basecampClient', () => ({ bcGet: (...a: any[]) => mockGet(...a), bcPut: (...a: any[]) => mockPut(...a) }));
const mockAttachPdfs = jest.fn();
const mockCloseTicket = jest.fn();
const mockRender = jest.fn();
jest.mock('../../services/ops/basecampTickets', () => ({ ...jest.requireActual('../../services/ops/basecampTickets'), pdfsOnTodo: (...a: any[]) => mockPdfsOnTodo(...a), attachPdfs: (...a: any[]) => mockAttachPdfs(...a), closeTicket: (...a: any[]) => mockCloseTicket(...a) }));
jest.mock('../../services/ops/ticketPdf', () => ({ renderTicketPdf: (...a: any[]) => mockRender(...a) }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeChecklist', () => ({ ...jest.requireActual('../../services/enterpriseIntake/enterpriseIntakeChecklist'), listTodos: (...a: any[]) => mockListTodos(...a) }));
const mockCloseStep = jest.fn();
const mockFindOne = jest.fn();
jest.mock('../../services/enterpriseIntake/enterpriseIntakeStepClose', () => ({ attachStepArtifacts: (...a: any[]) => mockAttach(...a), closeStep: (...a: any[]) => mockCloseStep(...a) }));

import { CHECKLIST, checklistTitle } from '../../services/enterpriseIntake/enterpriseIntakeChecklist';
import { ALI, planForList, readableText, run, undo } from '../backfillIntakeTicketDetails';
import { closeOneStep, closeOneTodo } from '../closeIntakeTodo';

const intake = { id: 'i-nw', company: 'Northwind Millwork Test', full_name: 'Test Person', email: 'ali+nw@colaberry.com', lead_id: 9, bc_todolist_id: '500' };
const T = (k: string) => checklistTitle(CHECKLIST.find((s) => s.key === k)!);

/** A fake client list: 2 bare checklist steps, 1 bare Next, 1 described, 2 closed AI steps (0 and 2 PDFs), 1 closed Next. */
function fakeList() {
  return [
    { id: 1, content: T('options'), completed: false, description: '' },
    { id: 2, content: T('meeting'), completed: false, description: '  ' },
    { id: 3, content: 'Next: Send the case study', completed: false, description: '', created_at: '2026-12-01T16:30:00Z' },
    { id: 4, content: T('proposal'), completed: false, description: '<div>already detailed</div>' },
    { id: 5, content: T('form'), completed: true, description: '' },
    { id: 6, content: T('interview'), completed: true, description: '' },
    { id: 7, content: 'Next: Old thing', completed: true, description: '' },
  ];
}

let store: Map<number, { content: string; description: string; assignees: { id: number }[]; due_on: string | null }>;
let ledger: string;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockEnv.enterpriseIntakeBcProjectId = '49670056';
  store = new Map(fakeList().map((t) => [t.id, { content: t.content, description: t.description, assignees: [{ id: ALI }], due_on: '2026-12-09' }]));
  mockGet.mockImplementation(async (u: string) => {
    if (u.endsWith('/my/profile.json')) return { id: ALI };
    const id = Number((u.match(/todos\/(\d+)\.json$/) || [])[1]);
    return { id, ...store.get(id) };
  });
  mockPut.mockImplementation(async (u: string, b: any) => {
    const id = Number((u.match(/todos\/(\d+)\.json$/) || [])[1]);
    if (id && b) store.set(id, { ...store.get(id)!, description: b.description, content: b.content, assignees: b.assignee_ids.map((x: number) => ({ id: x })), due_on: b.due_on });
    return null;
  });
  mockListTodos.mockImplementation(async () => fakeList().map((t) => ({ ...t, description: store.get(t.id)!.description })));
  mockPdfsOnTodo.mockImplementation(async (_p: string, id: number) => ({ pdfs: id === 6 ? [{}, {}] : [] }));
  mockAttach.mockResolvedValue({ attached: ['a.pdf', 'b.pdf'], commentId: 9001 });
  mockFindAll.mockResolvedValue([intake]);
  ledger = path.join(os.tmpdir(), `bt-ledger-${process.pid}-${Date.now()}.jsonl`);
});
afterEach(() => { try { fs.unlinkSync(ledger); } catch { /* no ledger written in this test */ } });

describe('planForList (pure)', () => {
  it('describes every open bare to-do and attaches to closed checklist steps under two PDFs; skips the rest', () => {
    const plan = planForList(intake, fakeList(), new Map([[5, 0], [6, 2]]));
    expect(plan.map((p) => [p.kind, p.todoId])).toEqual([['describe', 1], ['describe', 2], ['describe', 3], ['attach', 5]]);
    const next = plan.find((p) => p.todoId === 3)!;
    expect(next.kind === 'describe' && next.body.what).toBe('Send the case study');
    const step = plan.find((p) => p.todoId === 1)!;
    expect(step.kind === 'describe' && step.body.what).toMatch(/pilot options/);
  });

  it('an empty list plans nothing', () => {
    expect(planForList(intake, [], new Map())).toEqual([]);
  });
});

describe('run', () => {
  it('--dry counts and writes nothing', async () => {
    expect(await run({ dry: true, ledger: null, intakeId: null })).toEqual({ describe: 3, attach: 1, written: 0, failed: 0 });
    expect(mockPut).not.toHaveBeenCalled();
    expect(mockAttach).not.toHaveBeenCalled();
  });

  it('refuses before reading anything when the identity is not Ali, or the project is not Enterprise Intake', async () => {
    mockGet.mockResolvedValueOnce({ id: 123 });
    await expect(run({ dry: true, ledger: null, intakeId: null })).rejects.toThrow('not Ali');
    mockEnv.enterpriseIntakeBcProjectId = '7463955';
    await expect(run({ dry: true, ledger: null, intakeId: null })).rejects.toThrow('expected 49670056');
    expect(mockFindAll).not.toHaveBeenCalled();
  });

  it('a real run needs a ledger', async () => {
    await expect(run({ dry: false, ledger: null, intakeId: null })).rejects.toThrow('--ledger');
  });

  it('writes each change, keeps every other field, records it in the ledger; a second run writes 0', async () => {
    expect(await run({ dry: false, ledger, intakeId: null })).toEqual({ describe: 3, attach: 1, written: 4, failed: 0 });
    expect(store.get(1)!.description).toContain('What');
    expect(store.get(1)!.assignees).toEqual([{ id: ALI }]);
    expect(store.get(1)!.due_on).toBe('2026-12-09');
    expect(store.get(4)!.description).toBe('<div>already detailed</div>');
    const lines = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.kind, l.todo_id])).toEqual([['describe', 1], ['describe', 2], ['describe', 3], ['attach', 5]]);
    expect(lines[3].comment_id).toBe(9001);

    mockPdfsOnTodo.mockImplementation(async () => ({ pdfs: [{}, {}] }));
    mockPut.mockClear();
    mockAttach.mockClear();
    expect(await run({ dry: false, ledger, intakeId: null })).toEqual({ describe: 0, attach: 0, written: 0, failed: 0 });
    expect(mockPut).not.toHaveBeenCalled();
    expect(mockAttach).not.toHaveBeenCalled();
  });

  it('one to-do failing does not stop the rest, and the run reports it', async () => {
    mockAttach.mockRejectedValueOnce(Object.assign(new Error('render timed out'), { error_class: 'TimeoutError' }));
    const r = await run({ dry: false, ledger, intakeId: null });
    expect(r).toEqual({ describe: 3, attach: 1, written: 3, failed: 1 });
  });
});

describe('closeIntakeTodo --step (a checklist step)', () => {
  const ID = '0b6c2f0e-1d2a-4c3b-9e8f-123456789abc';
  it('runs the service closeStep on that intake\'s list, after the guards', async () => {
    mockFindOne.mockResolvedValue(intake);
    mockCloseStep.mockResolvedValue('closed');
    expect(await closeOneStep(`${ID}:options`)).toBe('closed');
    expect(mockCloseStep).toHaveBeenCalledWith('49670056', '500', 'options');
  });
  it('refuses a malformed spec, an unknown step, an intake with no list, and the wrong identity', async () => {
    await expect(closeOneStep('nope')).rejects.toThrow('--step');
    await expect(closeOneStep(`${ID}:bogus`)).rejects.toThrow('--step');
    mockFindOne.mockResolvedValue({ ...intake, bc_todolist_id: null });
    await expect(closeOneStep(`${ID}:follow`)).rejects.toThrow('no Basecamp list');
    mockGet.mockResolvedValueOnce({ id: 123 });
    await expect(closeOneStep(`${ID}:follow`)).rejects.toThrow('not Ali');
    expect(mockCloseStep).not.toHaveBeenCalled();
  });
});

describe('closeIntakeTodo --todo (a Next: or hand-added to-do)', () => {
  const page = (n: string) => { const f = path.join(os.tmpdir(), `bt-${process.pid}-${n}.html`); fs.writeFileSync(f, `<!DOCTYPE html><p>${n}</p>`); return f; };
  it('renders a one-page visual and a document, attaches both, then closes through the gate', async () => {
    mockRender.mockResolvedValue(Buffer.from('%PDF'));
    mockAttachPdfs.mockResolvedValue({ attached: ['a', 'b'], skipped: [] });
    mockCloseTicket.mockResolvedValue({ ok: true, already: false });
    expect(await closeOneTodo('3', page('v'), page('d'))).toEqual({ ok: true, already: false });
    expect(mockRender.mock.calls[0][1]).toEqual({ maxPages: 1 });
    expect(mockAttachPdfs.mock.calls[0][2].map((f: any) => f.name)).toEqual(['todo-3-visual.pdf', 'todo-3-document.pdf']);
    expect(mockAttachPdfs.mock.invocationCallOrder[0]).toBeLessThan(mockCloseTicket.mock.invocationCallOrder[0]);
  });
  it('refuses a bad id, a missing or repeated page, and the wrong identity, before rendering anything', async () => {
    await expect(closeOneTodo('x', page('v'), page('d'))).rejects.toThrow('--todo');
    await expect(closeOneTodo('3', page('v'), 'notes.md')).rejects.toThrow('two different .html');
    await expect(closeOneTodo('3', page('v'), page('v'))).rejects.toThrow('two different .html');
    mockGet.mockResolvedValueOnce({ id: 123 });
    await expect(closeOneTodo('3', page('v'), page('d'))).rejects.toThrow('not Ali');
    expect(mockRender).not.toHaveBeenCalled();
    expect(mockCloseTicket).not.toHaveBeenCalled();
  });
});

describe('undo (on the fake client)', () => {
  it('still clears a description Basecamp has rewritten (dir="auto" on every div), as found in production', async () => {
    await run({ dry: false, ledger, intakeId: null });
    for (const id of [1, 3]) store.set(id, { ...store.get(id)!, description: String(store.get(id)!.description).replace(/<div>/g, '<div dir="auto">') });
    const r = await undo(ledger);
    expect(r.cleared).toBe(3);
    expect(store.get(1)!.description).toBe('');
    expect(store.get(3)!.description).toBe('');
  });

  it('readableText ignores markup but not words', () => {
    expect(readableText('<div><strong>What</strong></div><div>Do it &amp; ship</div>')).toBe(readableText('<div dir="auto"><strong>What</strong></div>\n<div dir="auto">Do it &amp; ship</div>'));
    expect(readableText('<div>What</div><div>Do it</div>')).not.toBe(readableText('<div>What</div><div>Do it now</div>'));
    expect(readableText('')).toBe('');
  });

  it('clears what it wrote, leaves an edited description alone, trashes its attachment comment; twice is safe', async () => {
    await run({ dry: false, ledger, intakeId: null });
    store.set(2, { ...store.get(2)!, description: '<div>edited by a person</div>' });
    mockPut.mockClear();
    expect(await undo(ledger)).toEqual({ cleared: 2, trashed: 1, skipped: 1, failed: 0 });
    expect(store.get(1)!.description).toBe('');
    expect(store.get(3)!.description).toBe('');
    expect(store.get(2)!.description).toBe('<div>edited by a person</div>');
    expect(store.get(1)!.assignees).toEqual([{ id: ALI }]);
    expect(mockPut).toHaveBeenCalledWith('/buckets/49670056/recordings/9001/status/trashed.json');
    const second = await undo(ledger);
    expect(second.cleared).toBe(0);
  });
});
