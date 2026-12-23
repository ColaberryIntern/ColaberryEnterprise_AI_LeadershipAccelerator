/** BE7.3: Results over HTTP. Counts only, for the approver only; files and typing on the admin side only. */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { WorkflowError } from '../../services/content/contentWorkflowService';
import type { ProgramView } from '../../services/brandContent/programStore';
import { buildResults } from '../../services/brandContent/results';
import { NO_NUMBERS } from '../../services/brandContent/performanceStore';
import { WorkbookError } from '../../services/brandContent/xlsxRead';
import { IMPORT_MAX_BYTES, PICKED_MAX_BYTES, makeResultsRouter } from '../brandContentResultsRouter';

const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const POST = '8f3a2c11-0000-4000-8000-0000000000a1';
const PROGRAM = { id: 'p1', tenant_id: 't1', brand_id: BRAND, updated_at: '', fields: { pillars: [{ key: 'build', label: 'Build' }], slot_grid: { slots: [{ format: 'text' }] } } } as ProgramView;
const subject = { kind: 'post', id: POST } as const;
const RESULTS = buildResults(
  [{ subject, title: 'T', url: 'https://x', external_id: null, published_at: '2026-12-15T18:15:00.000Z', pillar: 'build', format: 'text' }],
  [{ id: 'click-row-1', kind: 'offer_post', ref: POST, at: '2026-12-16T00:00:00.000Z' }],
  [{ lead_id: 4242, signed_up_at: '2026-12-16T00:00:00.000Z', attribution: null, booked: 'meeting:m1' }],
  [{ id: 'snap-1', subject, source: 'manual', captured_on: '2026-12-16', period_days: 0, numbers: { ...NO_NUMBERS, impressions: 9 } }],
);
const IMPORTED = { saved: 1, created: 1, updated: 0, captured_on: '2026-12-14', period_days: 7, unmatched: [], unreadable: [] };

const WORKING = {
  available: true, week: '2026-12-14', window_posts: 12, min_posts: 10, too_few: false, brand_median: 6,
  groups: [{ dimension: 'format', value: 'document', label: 'Document posts (format)', verdict: 'beats', median: 12, posts: 5 }],
  pending: [{ id: '9a000000-0000-4000-8000-0000000000b1', slot_key: 'wed.am', field: 'format', from_value: 'text', to_value: 'document', reason: 'R', expired: false }],
};
const deps = { programFor: async (b: string) => (b === BRAND ? PROGRAM : null), read: jest.fn(), importFile: jest.fn(), manual: jest.fn(), tags: jest.fn(), decide: jest.fn(), whatsWorking: jest.fn() };
function call(method: 'get' | 'post' | 'patch', path = '', who: string | null = 'ali', surface: 'admin' | 'board' = 'admin', brandId = BRAND) {
  const a = express();
  a.use(express.json());
  const guard = (req: Request, res: Response, next: NextFunction) => { if (!req.header('x-who')) { res.status(401).end(); return; } next(); };
  const access = { actorFor: async (req: Request) => (req.header('x-who') === 'ali' ? { adminId: 'a1', email: 'a@example.com' } : null) };
  a.use(makeResultsRouter('/results', guard, access, surface, deps));
  const r = request(a)[method](`/results${path}?brandId=${brandId}`);
  return who ? r.set('x-who', who) : r;
}
beforeEach(() => {
  deps.read.mockReset().mockResolvedValue(RESULTS);
  deps.importFile.mockReset().mockResolvedValue(IMPORTED);
  deps.manual.mockReset().mockResolvedValue({ created: true });
  deps.tags.mockReset().mockResolvedValue({ post_kind: 'role_shift', pillar: null, format: null });
  deps.decide.mockReset().mockImplementation(async (_b: string, id: string, action: string) => ({ id, state: action === 'approve' ? 'approved' : 'dismissed', changed: true }));
  deps.whatsWorking.mockReset().mockResolvedValue(WORKING);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

it.each(['admin', 'board'] as const)('%s: the approver reads counts; no lead id or row id leaves the server', async (surface) => {
  const r = await call('get', '', 'ali', surface);
  expect(r.status).toBe(200);
  expect(r.body.rows[0]).toEqual({
    kind: 'post', id: POST, title: 'T', url: 'https://x', published_at: '2026-12-15T18:15:00.000Z', pillar: 'build', format: 'text', post_kind: null, clicks: 1, sign_ups: 0, booked: 0, first_for: 0,
    numbers: { source: 'manual', captured_on: '2026-12-16', period_days: 0, ...NO_NUMBERS, impressions: 9 },
  });
  expect(r.body.totals).toEqual({ clicks: 1, sign_ups: 1, booked: 1 });
  expect(r.body.tag_choices).toMatchObject({ pillars: [{ key: 'build', label: 'Build' }], formats: [{ key: 'text', label: 'Text' }] });
  expect(r.body.tag_choices.post_kinds[0]).toEqual({ key: 'role_shift', label: 'Role Shift' });
  expect(JSON.stringify(r.body)).not.toMatch(/4242|click-row-1|meeting:|snap-1/);
});

it.each([['get', ''], ['post', '/import'], ['post', '/manual']] as const)('%s %s: 401, 403, 404 and 400 before anything is read or written', async (method, path) => {
  const send = (who: string | null, brandId?: string) => {
    const r = call(method, path, who, 'admin', brandId);
    return method === 'post' ? r.send({ kind: 'post', id: POST, numbers: { impressions: 1 } }) : r;
  };
  expect((await send(null)).status).toBe(401);
  expect((await send('someone')).status).toBe(403);
  expect((await send('ali', '00000000-0000-4000-8000-000000000000')).status).toBe(404);
  expect((await send('ali', 'nope')).status).toBe(400);
  for (const d of [deps.read, deps.importFile, deps.manual, deps.tags]) expect(d).not.toHaveBeenCalled();
});

it('the board cannot import or type numbers', async () => {
  expect((await call('post', '/import', 'ali', 'board')).status).toBe(404);
  expect((await call('post', '/manual', 'ali', 'board').send({})).status).toBe(404);
});

describe('import', () => {
  it('hands the file, the picks and who sent it to the importer', async () => {
    const r = await call('post', '/import').field('picked', JSON.stringify({ 'urn:li:activity:1': POST })).attach('file', Buffer.from('Post URL'), 'e.csv');
    expect([r.status, r.body]).toEqual([200, IMPORTED]);
    expect(deps.importFile).toHaveBeenCalledWith({ brandId: BRAND, file: Buffer.from('Post URL'), picked: { 'urn:li:activity:1': POST }, enteredBy: 'a1' });
  });

  it('fits the largest allowed import under nginx\'s 1 MB default, so the route needs no nginx location', () => {
    // nginx refuses anything over 1 MB at the edge with an HTML 413 the page cannot read. Keep 16 KB for the multipart envelope.
    expect(IMPORT_MAX_BYTES + PICKED_MAX_BYTES + 16 * 1024).toBeLessThanOrEqual(1024 * 1024);
  });

  it('says what is wrong: no file, too large, unreadable picks, a file that is not an export', async () => {
    expect((await call('post', '/import').field('picked', '{}')).status).toBe(400);
    expect((await call('post', '/import').attach('file', Buffer.alloc(IMPORT_MAX_BYTES + 1), 'e.xlsx')).status).toBe(413);
    expect((await call('post', '/import').field('picked', 'nope').attach('file', Buffer.from('x'), 'e.csv')).status).toBe(400);
    expect((await call('post', '/import').field('picked', '{"a":"not-a-post"}').attach('file', Buffer.from('x'), 'e.csv')).status).toBe(400);
    expect(deps.importFile).not.toHaveBeenCalled();
    deps.importFile.mockRejectedValue(new WorkbookError('No posts were found in that file.'));
    const r = await call('post', '/import').attach('file', Buffer.from('x'), 'e.csv');
    expect([r.status, r.body]).toEqual([400, { error: 'No posts were found in that file.', error_class: 'WorkbookError' }]);
  });
});

describe('typed numbers', () => {
  const type = (numbers: object) => call('post', '/manual').send({ kind: 'post', id: POST, numbers });

  it('are passed on, and refusals keep their words', async () => {
    expect((await type({ impressions: 10, comments: null })).body).toEqual({ created: true });
    expect(deps.manual).toHaveBeenCalledWith({ brandId: BRAND, subject, numbers: { impressions: 10, comments: null }, enteredBy: 'a1' });
    deps.manual.mockRejectedValue(new WorkflowError('That is not a live post or video of this brand.', 404, 'NotFound'));
    expect((await type({ impressions: 10 })).status).toBe(404);
  });

  it.each([[{ impressions: -1 }], [{ impressions: 1.5 }], [{ impressions: '5' }], [{ made_up: 1 }]])('refuses %j', async (numbers) => {
    expect((await type(numbers)).status).toBe(400);
    expect(deps.manual).not.toHaveBeenCalled();
  });
});

describe('tags (Release 5, W1)', () => {
  const tag = (body: object, who: string | null = 'ali', id = POST, brandId = BRAND, surface: 'admin' | 'board' = 'admin') => call('patch', `/posts/${id}/tags`, who, surface, brandId).send(body);

  it('passes the program, the post, only the sent keys and who tagged it to the store', async () => {
    const r = await tag({ post_kind: 'role_shift' });
    expect([r.status, r.body]).toEqual([200, { post_kind: 'role_shift', pillar: null, format: null }]);
    expect(deps.tags).toHaveBeenCalledWith(PROGRAM, POST, { post_kind: 'role_shift' }, 'a1');
  });

  it('401 without a session, 403 for anyone but the approver, 404 for an unknown brand, before anything is written', async () => {
    expect((await tag({ post_kind: 'other' }, null)).status).toBe(401);
    expect((await tag({ post_kind: 'other' }, 'someone')).status).toBe(403);
    expect((await tag({ post_kind: 'other' }, 'ali', POST, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect(deps.tags).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ post_kind: 'series' }], [{ post_kind: 'other', extra: 1 }], [{ pillar: '' }], [{ pillar: 'x'.repeat(41) }], [{ format: 5 }]])('refuses %j with 400', async (body) => {
    const r = await tag(body);
    expect([r.status, r.body.error_class]).toEqual([400, 'ValidationError']);
    expect(deps.tags).not.toHaveBeenCalled();
  });

  it('a post id that is not a UUID is 400; the store\'s refusals keep their status and words', async () => {
    expect((await tag({ post_kind: 'other' }, 'ali', 'nope')).status).toBe(400);
    deps.tags.mockRejectedValue(new WorkflowError('That post is not one of this brand\'s live LinkedIn posts.', 404, 'NotFound'));
    const r = await tag({ post_kind: 'other' });
    expect([r.status, r.body]).toEqual([404, { error: 'That post is not one of this brand\'s live LinkedIn posts.', error_class: 'NotFound' }]);
  });

  it('the board cannot tag', async () => {
    expect((await tag({ post_kind: 'other' }, 'ali', POST, BRAND, 'board')).status).toBe(404);
    expect(deps.tags).not.toHaveBeenCalled();
  });
});

describe('grid proposals (Release 5, W4)', () => {
  const PROPOSAL = '9a000000-0000-4000-8000-0000000000b1';
  const decide = (action: 'approve' | 'dismiss', who: string | null = 'ali', pid = PROPOSAL, brandId = BRAND, surface: 'admin' | 'board' = 'admin') =>
    call('post', `/proposals/${pid}/${action}`, who, surface, brandId).send({});

  it.each(['approve', 'dismiss'] as const)('%s: the approver decides, with the brand from the program and who decided', async (action) => {
    const r = await decide(action);
    expect([r.status, r.body]).toEqual([200, { id: PROPOSAL, state: action === 'approve' ? 'approved' : 'dismissed', changed: true }]);
    expect(deps.decide).toHaveBeenCalledWith(BRAND, PROPOSAL, action, 'a1');
  });

  it.each(['approve', 'dismiss'] as const)('%s: 401, 403, 404 for an unknown brand, 400 for a bad id, before anything is decided', async (action) => {
    expect((await decide(action, null)).status).toBe(401);
    expect((await decide(action, 'someone')).status).toBe(403);
    expect((await decide(action, 'ali', PROPOSAL, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await decide(action, 'ali', 'nope')).status).toBe(400);
    expect(deps.decide).not.toHaveBeenCalled();
  });

  it.each([[404, 'NotFound', 'That grid change is not one of this brand\'s.'], [409, 'Expired', 'The grid changed since this was proposed.']])(
    'the store\'s %d keeps its words (another brand\'s proposal, a changed grid)', async (status, errorClass, error) => {
      deps.decide.mockRejectedValue(new WorkflowError(error, status, errorClass));
      const r = await decide('approve');
      expect([r.status, r.body]).toEqual([status, { error, error_class: errorClass }]);
    },
  );

  it.each(['approve', 'dismiss'] as const)('board (W6): %s goes to the same store function; 401, 403 and 404 first', async (action) => {
    expect((await decide(action, null, PROPOSAL, BRAND, 'board')).status).toBe(401);
    expect((await decide(action, 'someone', PROPOSAL, BRAND, 'board')).status).toBe(403);
    expect((await decide(action, 'ali', PROPOSAL, '00000000-0000-4000-8000-000000000000', 'board')).status).toBe(404);
    expect(deps.decide).not.toHaveBeenCalled();
    expect((await decide(action, 'ali', PROPOSAL, BRAND, 'board')).status).toBe(200);
    expect(deps.decide).toHaveBeenCalledWith(BRAND, PROPOSAL, action, 'a1');
  });

  it('the board still cannot tag', async () => {
    expect((await call('patch', `/posts/${POST}/tags`, 'ali', 'board').send({ post_kind: 'role_shift' })).status).toBe(404);
  });
});

describe('what\'s working (Release 5, W6)', () => {
  it.each(['admin', 'board'] as const)('%s: the approver reads groups with verdicts and the pending grid changes', async (surface) => {
    const r = await call('get', '/whats-working', 'ali', surface);
    expect([r.status, r.body]).toEqual([200, WORKING]);
    expect(deps.whatsWorking).toHaveBeenCalledWith(expect.objectContaining({ brand_id: BRAND }));
  });

  it.each(['admin', 'board'] as const)('%s: 401, 403, 404 and 400 before anything is read', async (surface) => {
    expect((await call('get', '/whats-working', null, surface)).status).toBe(401);
    expect((await call('get', '/whats-working', 'someone', surface)).status).toBe(403);
    expect((await call('get', '/whats-working', 'ali', surface, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await call('get', '/whats-working', 'ali', surface, 'nope')).status).toBe(400);
    expect(deps.whatsWorking).not.toHaveBeenCalled();
  });

  it('not available this week still answers 200 with the pending list', async () => {
    const down = { available: false, week: '2026-12-14', error_class: 'EvaluationError', pending: [] };
    deps.whatsWorking.mockResolvedValue(down);
    const r = await call('get', '/whats-working', 'ali', 'board');
    expect([r.status, r.body]).toEqual([200, down]);
  });

  it('a failed read is logged and answers 500 without saying why', async () => {
    deps.whatsWorking.mockRejectedValue(new Error('password authentication failed'));
    const r = await call('get', '/whats-working', 'ali', 'board');
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('password');
  });
});

it('a database failure is logged and answers 500 without saying why', async () => {
  deps.read.mockRejectedValue(new Error('password authentication failed for user x'));
  const r = await call('get');
  expect(r.status).toBe(500);
  expect(JSON.stringify(r.body)).not.toContain('password');
  expect(console.error).toHaveBeenCalled();
});
