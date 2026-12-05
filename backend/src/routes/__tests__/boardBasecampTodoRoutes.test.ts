/**
 * CC-20261205-3e81: GET /api/board/basecamp/todo/:bucket/:id. Staff only; only the person's own open to-dos (the same rule as
 * /mine); someone else's to-do is a 404 that never says whether it exists; malformed ids are a 400 before any read; Basecamp
 * down is a 503 with nothing partial. Plus htmlToText, which is what Claude actually reads.
 */
const mockPeople = jest.fn();
const mockAssigned = jest.fn();
const mockTodo = jest.fn();
const mockComments = jest.fn();
jest.mock('../../services/board/boardBasecampTodo', () => {
  const real = jest.requireActual('../../services/board/boardBasecampTodo');
  const deps = {
    mine: { people: (...a: any[]) => mockPeople(...a), todosFor: async () => [], olderCount: async () => 0, now: () => Date.now() },
    isAssigned: (...a: any[]) => mockAssigned(...a), todo: (...a: any[]) => mockTodo(...a), comments: (...a: any[]) => mockComments(...a),
  };
  return { ...real, myTodoDetail: (e: string, b: string, i: string) => real.myTodoDetail(e, b, i, deps) };
});

import express from 'express';
import request from 'supertest';
import routes from '../board/boardBasecampMineRoutes';
import { resetCacheForTests } from '../../services/board/boardBasecampMine';
import { htmlToText, MAX_COMMENTS } from '../../services/board/boardBasecampTodo';

const STAFF = new Set(['farhat@colaberry.com', 'kes@colaberry.com', 'ghost@colaberry.com']);
const app = express();
app.use((req, res, next) => {
  const email = req.header('x-board-email');
  if (!email) { res.status(401).json({ error: 'Sign in' }); return; }
  (req as any).board = { email, staff: STAFF.has(email), isApprover: false, sections: ['dashboard'], govTeam: false, agentDomains: [], sessionId: 's' };
  next();
});
app.use(routes);

const PEOPLE = [{ id: 101, email_address: 'Farhat@Colaberry.com' }, { id: 202, email_address: 'kes@colaberry.com' }];
// Farhat (101) owns to-do 1 in bucket 49670056; nobody else owns anything.
const OWNED = new Set(['101:49670056:1']);
const TODO = { title: 'Call Acme', description: '<div>Ring <strong>Acme</strong> &amp; book it.</div>', due_on: '2026-12-08',
  parent: { title: 'Acme list' }, bucket: { name: 'Enterprise Intake' } };
const get = (path: string, email?: string) => { const r = request(app).get(path); return email ? r.set('x-board-email', email) : r; };

beforeEach(() => {
  jest.clearAllMocks();
  resetCacheForTests();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockPeople.mockResolvedValue(PEOPLE);
  mockAssigned.mockImplementation(async (p: string, b: string, i: string) => OWNED.has(`${p}:${b}:${i}`));
  mockTodo.mockResolvedValue(TODO);
  mockComments.mockResolvedValue([{ content: '<p>Called, no answer.</p>', created_at: '2026-12-04T15:00:00Z', creator: { name: 'Farhat Beig' } }]);
});
afterEach(() => jest.restoreAllMocks());

describe('who may read it', () => {
  it('401 with no sign-in, 403 NotStaff for an intern or outsider, and Basecamp is never read', async () => {
    expect((await get('/api/board/basecamp/todo/49670056/1')).status).toBe(401);
    for (const email of ['intern@gmail.com', 'obi@colaberry.com']) {
      const res = await get('/api/board/basecamp/todo/49670056/1', email);
      expect(res.status).toBe(403);
      expect(res.body.error_class).toBe('NotStaff');
    }
    expect(mockPeople).not.toHaveBeenCalled();
    expect(mockTodo).not.toHaveBeenCalled();
  });

  it('the owner gets the to-do as plain text, with its comments', async () => {
    const res = await get('/api/board/basecamp/todo/49670056/1', 'farhat@colaberry.com');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      id: '1', bucket: '49670056', project: 'Enterprise Intake', list: 'Acme list', title: 'Call Acme', due: '2026-12-08',
      url: 'https://app.basecamp.com/3945211/buckets/49670056/todos/1', description: 'Ring Acme & book it.',
      comments: [{ who: 'Farhat Beig', at: '2026-12-04T15:00:00Z', text: 'Called, no answer.' }], more: 0,
    });
    expect(mockAssigned).toHaveBeenCalledWith('101', '49670056', '1');
  });

  it("someone else's to-do is a 404 NotYourTodo and Basecamp is never read for it", async () => {
    const res = await get('/api/board/basecamp/todo/49670056/1', 'kes@colaberry.com');
    expect(res.status).toBe(404);
    expect(res.body.error_class).toBe('NotYourTodo');
    expect(mockTodo).not.toHaveBeenCalled();
    expect(mockComments).not.toHaveBeenCalled();
  });

  it('a to-do that does not exist answers exactly like one that is not yours', async () => {
    const mine = await get('/api/board/basecamp/todo/49670056/1', 'kes@colaberry.com');
    const none = await get('/api/board/basecamp/todo/1/999', 'kes@colaberry.com');
    expect(none.status).toBe(mine.status);
    expect(none.body).toEqual(mine.body);
  });

  it('a staff email that is not a Basecamp person is a 404 NoBasecampPerson', async () => {
    const res = await get('/api/board/basecamp/todo/49670056/1', 'ghost@colaberry.com');
    expect(res.status).toBe(404);
    expect(res.body.error_class).toBe('NoBasecampPerson');
  });
});

describe('malformed input and failures', () => {
  it('a non-numeric or oversized id is a 400 before anything is read', async () => {
    for (const p of ['/api/board/basecamp/todo/abc/1', '/api/board/basecamp/todo/1/1%20OR%201=1', '/api/board/basecamp/todo/1/123456789012345']) {
      const res = await get(p, 'farhat@colaberry.com');
      expect(res.status).toBe(400);
      expect(res.body.error_class).toBe('ValidationError');
    }
    expect(mockPeople).not.toHaveBeenCalled();
    expect(mockAssigned).not.toHaveBeenCalled();
  });

  it('Basecamp down for the to-do or its comments is a 503 with nothing partial', async () => {
    mockComments.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    let res = await get('/api/board/basecamp/todo/49670056/1', 'farhat@colaberry.com');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: expect.any(String), error_class: 'UpstreamUnavailable' });
    mockTodo.mockRejectedValueOnce(new Error('500'));
    res = await get('/api/board/basecamp/todo/49670056/1', 'farhat@colaberry.com');
    expect(res.status).toBe(503);
  });

  it('the mirror failing is a 500 with one safe sentence, not the error', async () => {
    mockAssigned.mockRejectedValueOnce(new Error('relation "ops_bc_todos" does not exist'));
    const res = await get('/api/board/basecamp/todo/49670056/1', 'farhat@colaberry.com');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('ops_bc_todos');
  });

  it('keeps only the newest comments and says how many were left off', async () => {
    mockComments.mockResolvedValueOnce(Array.from({ length: MAX_COMMENTS + 5 }, (_, i) => ({ content: `c${i}`, created_at: null, creator: null })));
    const res = await get('/api/board/basecamp/todo/49670056/1', 'farhat@colaberry.com');
    expect(res.body.comments).toHaveLength(MAX_COMMENTS);
    expect(res.body.comments[0]).toEqual({ who: 'Someone', at: null, text: 'c5' });
    expect(res.body.more).toBe(5);
  });

  it('reading the same to-do twice gives the same answer (read only, idempotent)', async () => {
    const a = await get('/api/board/basecamp/todo/49670056/1', 'farhat@colaberry.com');
    const b = await get('/api/board/basecamp/todo/49670056/1', 'farhat@colaberry.com');
    expect(b.body).toEqual(a.body);
  });
});

describe('htmlToText', () => {
  it('keeps mentions as names, files as names, lists as dashes, and drops every other tag', () => {
    const html = '<div><bc-attachment sgid="x" content-type="application/vnd.basecamp.mention"><figure><img src="a"><figcaption>Obi</figcaption></figure></bc-attachment> see this</div>'
      + '<ul><li>one</li><li>two</li></ul><bc-attachment sgid="y" content-type="application/pdf" filename="brief.pdf"><figure></figure></bc-attachment>'
      + '<script>alert(1)</script><p>a&lt;b&gt;c&nbsp;d</p>';
    expect(htmlToText(html)).toBe('@Obi see this\n- one\n- two\n[file: brief.pdf]alert(1)a<b>c d');
  });
  it('empty or missing is an empty string', () => {
    expect(htmlToText(null)).toBe('');
    expect(htmlToText(undefined)).toBe('');
    expect(htmlToText('')).toBe('');
  });
});
