/**
 * EI4b (CC-20261205-sch1): POST /api/board/e-intake/:id/activity. A customer's work tab reports a transition; the server
 * stores it once per minute with the ask scrubbed (no amounts, emails or links) and posts nothing itself.
 * The real intakeTabActivity (its scrub and its SQL) runs on a fake query that keeps rows by the table's primary key, so the "twice in a minute is one row"
 * rule is the real INSERT ... ON CONFLICT path, and the stored ask is exactly what reached the query.
 */
const mockFindByPk = jest.fn();
type Row = { intake_id: string; kind: string; state: string; ask: string | null; at_minute: string };
const rows = new Map<string, Row>();
const mockQuery = jest.fn(async (sql: string, r: Record<string, any>): Promise<any[]> => {
  if (/^CREATE TABLE/.test(sql.trim())) return [];
  if (/INSERT INTO intake_tab_activity/.test(sql)) {
    expect(sql).toMatch(/date_trunc\('minute', NOW\(\)\)/);
    expect(sql).toMatch(/ON CONFLICT \(intake_id, kind, state, at_minute\) DO NOTHING/);
    const key = [r.intakeId, r.kind, r.state, '2026-12-09T15:04:00.000Z'].join('|');
    if (rows.has(key)) return [];
    rows.set(key, { intake_id: r.intakeId, kind: r.kind, state: r.state, ask: r.ask, at_minute: '2026-12-09T15:04:00.000Z' });
    return [{ kind: r.kind }];
  }
  throw new Error('unexpected SQL ' + sql);
});
jest.mock('../../services/enterpriseIntake/intakeTabActivity', () => {
  const actual = jest.requireActual('../../services/enterpriseIntake/intakeTabActivity');
  return { ...actual, intakeTabActivity: () => actual.intakeTabActivity((sql: string, r: Record<string, any>) => mockQuery(sql, r)) };
});
jest.mock('../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findAll: jest.fn(), findByPk: (...a: any[]) => mockFindByPk(...a) } }));
jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ frontendUrl: 'https://enterprise.colaberry.ai', enterpriseIntakeBcProjectId: '49670056' }));
const mockBcPost = jest.fn();
jest.mock('../../services/ops/basecampClient', () => ({ bcPost: (...a: any[]) => mockBcPost(...a), bcGetAll: jest.fn() }));

import express from 'express';
import request from 'supertest';
import routes from '../board/boardEIntakeRoutes';
import { resetIntakeTabActivitySchema } from '../../services/enterpriseIntake/intakeTabActivity';

const ID = '11111111-2222-4333-8444-555555555555';
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const email = req.header('x-board-email');
  if (!email) { res.status(401).json({ error: 'Sign in' }); return; }
  (req as any).board = { email, isApprover: true, govTeam: false, agentDomains: [], sessionId: 's' };
  next();
});
app.use(routes);

const report = (body: unknown, email: string | null = 'ali@colaberry.com', id = ID) => {
  const r = request(app).post(`/api/board/e-intake/${id}/activity`).send(body as object);
  return email ? r.set('x-board-email', email) : r;
};

beforeEach(() => {
  jest.clearAllMocks();
  rows.clear();
  resetIntakeTabActivitySchema();
  delete process.env.E_INTAKE_VIEWERS;
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockFindByPk.mockResolvedValue({ id: ID, bc_todolist_id: '9001' });
});

describe('POST /api/board/e-intake/:id/activity', () => {
  it('Ali only: no sign-in 401, an approver who is not Ali 403; nothing stored', async () => {
    expect((await report({ kind: 'tab_opened' }, null)).status).toBe(401);
    const r = await report({ kind: 'tab_opened' }, 'kes@colaberry.com');
    expect(r.status).toBe(403);
    expect(r.body.error_class).toBe('NotAnEIntakeViewer');
    expect(rows.size).toBe(0);
  });

  it('stores a transition and answers recorded:true; nothing is posted to Basecamp by the route', async () => {
    const r = await report({ kind: 'tab_state', state: 'needs', ask: 'Which pilot should we lead with?', at: '2026-12-09T15:04:10Z' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ recorded: true });
    expect([...rows.values()]).toEqual([{ intake_id: ID, kind: 'tab_state', state: 'needs', ask: 'Which pilot should we lead with?', at_minute: '2026-12-09T15:04:00.000Z' }]);
    expect(mockBcPost).not.toHaveBeenCalled();
  });

  it('the same report twice in one minute is one row (the second answers recorded:false)', async () => {
    expect((await report({ kind: 'brief_opened' })).body).toEqual({ recorded: true });
    expect((await report({ kind: 'brief_opened' })).body).toEqual({ recorded: false });
    expect(rows.size).toBe(1);
    expect((await report({ kind: 'tab_state', state: 'working' })).body).toEqual({ recorded: true }); // another state: its own row
    expect(rows.size).toBe(2);
  });

  it('the ask is stored scrubbed: no amount, email or link survives', async () => {
    await report({ kind: 'tab_state', state: 'stopped', ask: 'Quoted $48,000 (or 48000) to jamie@middlesexglass.com, see https://middlesexglass.com/x?id=9' });
    const stored = [...rows.values()][0].ask as string;
    expect(stored).toBe('Quoted [amount] (or [amount]) to [email], see [link]');
    expect(stored).not.toMatch(/48|@|https?:|middlesex/);
  });

  it('an ask is kept only for a tab_state; tab_opened and brief_opened carry none', async () => {
    const r = await report({ kind: 'tab_opened', ask: 'should not be kept' });
    expect(r.status).toBe(200);
    expect([...rows.values()][0]).toMatchObject({ kind: 'tab_opened', state: '', ask: null });
  });

  it.each([
    ['an unknown kind', { kind: 'tab_closed' }],
    ['a tab_state with no state', { kind: 'tab_state' }],
    ['a state on tab_opened', { kind: 'tab_opened', state: 'needs' }],
    ['an unknown state', { kind: 'tab_state', state: 'sleeping' }],
    ['an ask over 200 characters', { kind: 'tab_state', state: 'needs', ask: 'x'.repeat(201) }],
    ['an extra key (HTML)', { kind: 'tab_opened', html: '<b>x</b>' }],
    ['no body', undefined],
  ])('rejects %s with 400 and stores nothing', async (_n, body) => {
    const r = await report(body);
    expect(r.status).toBe(400);
    expect(r.body.error_class).toBe('ValidationError');
    expect(rows.size).toBe(0);
  });

  it('an ask of exactly 200 characters is accepted, and stored at most 160', async () => {
    const r = await report({ kind: 'tab_state', state: 'needs', ask: 'a'.repeat(200) });
    expect(r.status).toBe(200);
    expect(([...rows.values()][0].ask as string).length).toBeLessThanOrEqual(160);
  });

  it('404 for a malformed or unknown id; 500 with a class when the database fails', async () => {
    expect((await report({ kind: 'tab_opened' }, 'ali@colaberry.com', '../x')).status).toBe(404);
    mockFindByPk.mockResolvedValueOnce(null);
    expect((await report({ kind: 'tab_opened' })).status).toBe(404);
    mockQuery.mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await report({ kind: 'tab_opened' });
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('db down');
    expect(rows.size).toBe(0);
  });
});
