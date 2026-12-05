/**
 * CC-20261201-4x3a R2: GET /api/board/basecamp/mine. Staff only (interns and outsiders 403), the person matched by
 * email (cached an hour), only their own rows, Basecamp down is a 503 with no rows, unknown person 404.
 */
const mockPeople = jest.fn();
const mockTodos = jest.fn();
const mockOlder = jest.fn();
jest.mock('../../services/board/boardBasecampMine', () => {
  const real = jest.requireActual('../../services/board/boardBasecampMine');
  const deps = { people: (...a: any[]) => mockPeople(...a), todosFor: (...a: any[]) => mockTodos(...a), olderCount: (...a: any[]) => mockOlder(...a), now: () => Date.now() };
  return { ...real, myOpenTodos: (email: string) => real.myOpenTodos(email, deps) };
});

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import routes from '../board/boardBasecampMineRoutes';
import { CACHE_MS, personIdFor, resetCacheForTests } from '../../services/board/boardBasecampMine';

const STAFF = new Set(['farhat@colaberry.com', 'kes@colaberry.com', 'ghost@colaberry.com']);
const app = express();
// Stand-in for requireBoard: the identity, with staff as R0 computes it (asserted against the real router below).
app.use((req, res, next) => {
  const email = req.header('x-board-email');
  if (!email) { res.status(401).json({ error: 'Sign in' }); return; }
  (req as any).board = { email, staff: STAFF.has(email), isApprover: false, sections: ['dashboard'], govTeam: false, agentDomains: [], sessionId: 's' };
  next();
});
app.use(routes);

const PEOPLE = [{ id: 101, email_address: 'Farhat@Colaberry.com' }, { id: 202, email_address: 'kes@colaberry.com' }];
const ROWS: Record<string, any[]> = {
  '101': [{ id: '1', bucket: '49670056', project: 'Enterprise Intake', list: 'Acme', title: 'Call Acme', due: '2026-12-05', url: 'https://3.basecamp.com/3945211/buckets/49670056/todos/1', touched: '2026-12-01T10:00:00.000Z' }],
  '202': [{ id: '2', bucket: '7463955', project: 'Other', list: null, title: 'Kes only', due: null, url: null, touched: null }],
};
const get = (email?: string) => { const r = request(app).get('/api/board/basecamp/mine'); return email ? r.set('x-board-email', email) : r; };

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  resetCacheForTests();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockPeople.mockResolvedValue(PEOPLE);
  mockTodos.mockImplementation(async (id: string) => ROWS[id] ?? []);
  mockOlder.mockResolvedValue(0);
});
afterEach(() => jest.restoreAllMocks());

describe('who may call it', () => {
  it('401 with no sign-in', async () => { expect((await get()).status).toBe(401); });
  it('403 NotStaff for an intern (even one with management sections) and for an outside email; no Basecamp read', async () => {
    for (const email of ['intern@gmail.com', 'obi@colaberry.com']) {
      const res = await get(email);
      expect(res.status).toBe(403);
      expect(res.body.error_class).toBe('NotStaff');
    }
    expect(mockPeople).not.toHaveBeenCalled();
    expect(mockTodos).not.toHaveBeenCalled();
  });
  it('the real board router mounts it after its sign-in guard', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'boardRoutes.ts'), 'utf8');
    const guard = src.indexOf("router.use('/api/board', whenReady, requireBoard)");
    const mount = src.indexOf('router.use(basecampMineRoutes)');
    expect(guard).toBeGreaterThan(0);
    expect(mount).toBeGreaterThan(guard);
  });
});

describe('the rows', () => {
  it('a staff member gets only their own open to-dos, uncached, matched by email case-insensitively', async () => {
    const res = await get('farhat@colaberry.com');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ todos: ROWS['101'], days: 30, older: 0 });
    expect(mockTodos).toHaveBeenCalledWith('101', 500, 30);
    expect(mockOlder).toHaveBeenCalledWith('101', 30);
    expect(JSON.stringify(res.body)).not.toContain('Kes only');
  });
  it('empty: a staff member with nothing assigned gets an empty list', async () => {
    mockTodos.mockResolvedValue([]);
    mockOlder.mockResolvedValue(812);
    expect((await get('farhat@colaberry.com')).body).toEqual({ todos: [], days: 30, older: 812 }); // all older than 30 days: none shown, the count says why
  });
  it('404 NoBasecampPerson when the staff email is not a Basecamp person', async () => {
    const res = await get('ghost@colaberry.com');
    expect(res.status).toBe(404);
    expect(res.body.error_class).toBe('NoBasecampPerson');
    expect(mockTodos).not.toHaveBeenCalled();
  });
  it('Basecamp down: 503 UpstreamUnavailable, logged, no rows, and the failure is not cached', async () => {
    mockPeople.mockRejectedValueOnce(Object.assign(new Error('timed out'), { error_class: 'TimeoutError' }));
    const res = await get('farhat@colaberry.com');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: expect.any(String), error_class: 'UpstreamUnavailable' });
    expect(mockTodos).not.toHaveBeenCalled();
    expect(errSpy.mock.calls.map((c) => String(c[0])).join(' ')).toContain('board_basecamp_mine_upstream');
    expect((await get('farhat@colaberry.com')).status).toBe(200); // next call reads Basecamp again
  });
  it('a mirror error is a logged 500 with one safe sentence', async () => {
    mockTodos.mockRejectedValue(new Error('relation does not exist'));
    const res = await get('farhat@colaberry.com');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('relation');
  });
  it('idempotent: two reads give the same rows and Basecamp people are read once (cache hit)', async () => {
    const a = await get('farhat@colaberry.com'), b = await get('kes@colaberry.com'), c = await get('farhat@colaberry.com');
    expect(a.body).toEqual(c.body);
    expect(b.body).toEqual({ todos: ROWS['202'], days: 30, older: 0 });
    expect(mockPeople).toHaveBeenCalledTimes(1);
  });
});

describe('person cache', () => {
  it('re-reads Basecamp people after an hour', async () => {
    let t = 1_000;
    const deps = { people: jest.fn().mockResolvedValue(PEOPLE), todosFor: jest.fn(), olderCount: jest.fn(), now: () => t };
    expect(await personIdFor('kes@colaberry.com', deps)).toBe('202');
    t += CACHE_MS - 1;
    await personIdFor('kes@colaberry.com', deps);
    expect(deps.people).toHaveBeenCalledTimes(1);
    t += 2;
    await personIdFor('kes@colaberry.com', deps);
    expect(deps.people).toHaveBeenCalledTimes(2);
  });
});
