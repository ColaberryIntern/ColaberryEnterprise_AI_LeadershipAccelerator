/**
 * GV3.3 I/O edges: the ledger's SQL (claim / done / busy / stale takeover / release) and the production Basecamp adapter
 * (one attempt, status classification, Retry-After, timeout, identity refusal, the PUT that keeps fields).
 */
jest.mock('../../ops/basecampToken', () => ({
  getBcToken: () => 'tok-secret',
  lastBcIdentityCheck: jest.fn(() => null),
  refreshBcToken: jest.fn(async () => 'tok2'),
}));
import * as token from '../../ops/basecampToken';
import { classifyStatus, GovBcError, httpGovBcClient, parseRetryAfter } from '../govBasecampClient';
import { sqlGovBcEventStore, type Query } from '../govBasecampStore';

describe('sqlGovBcEventStore', () => {
  function fakeQuery(answers: Array<unknown[]>) {
    const seen: string[] = [];
    const q: Query = async <T>(sql: string) => { seen.push(sql.replace(/\s+/g, ' ').trim()); return (answers.shift() ?? []) as T[]; };
    return { q, seen };
  }

  it('claims with INSERT ... ON CONFLICT DO NOTHING', async () => {
    const { q, seen } = fakeQuery([[{ id: '1' }]]);
    expect(await sqlGovBcEventStore(q).claim('p', 'k')).toBe('claimed');
    expect(seen[0]).toContain('ON CONFLICT (project_id, event_key) DO NOTHING');
  });

  it('reports done, busy, and takes over a stale pending row as reclaimed (its earlier write may have landed)', async () => {
    expect(await sqlGovBcEventStore(fakeQuery([[], [], [{ status: 'done' }]]).q).claim('p', 'k')).toBe('done');
    expect(await sqlGovBcEventStore(fakeQuery([[], [], [{ status: 'pending' }]]).q).claim('p', 'k')).toBe('busy');
    const stale = fakeQuery([[], [{ id: '1' }]]);
    expect(await sqlGovBcEventStore(stale.q).claim('p', 'k')).toBe('reclaimed');
    expect(await sqlGovBcEventStore(fakeQuery([[{ id: '1' }]]).q).claim('p', 'k')).toBe('claimed');
    expect(stale.seen[1]).toContain("status = 'pending'");
  });

  it('release deletes only a pending row; bcId reads only a done row', async () => {
    const { q, seen } = fakeQuery([[], [{ bc_id: '42' }]]);
    const s = sqlGovBcEventStore(q);
    await s.release('p', 'k');
    expect(seen[0]).toContain("status = 'pending'");
    expect(await s.bcId('p', 'k')).toBe('42');
    expect(seen[1]).toContain("status = 'done'");
  });
});

describe('httpGovBcClient', () => {
  const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
  beforeEach(() => { (token.lastBcIdentityCheck as jest.Mock).mockReturnValue(null); });

  it('classifies statuses and parses Retry-After', () => {
    expect([429, 401, 403, 404, 422, 500, 503].map(classifyStatus)).toEqual(
      ['RateLimitError', 'AuthError', 'AuthError', 'NotFoundError', 'ValidationError', 'UpstreamUnavailable', 'UpstreamUnavailable']);
    expect(parseRetryAfter('12')).toBe(12);
    expect(parseRetryAfter(null)).toBeNull();
  });

  it('a 429 is one attempt that carries Retry-After', async () => {
    const f = jest.fn(async () => res(429, {}, { 'Retry-After': '9' }));
    const err = await httpGovBcClient('b', f as unknown as typeof fetch).postComment('1', 'x').catch((e) => e);
    expect(err).toBeInstanceOf(GovBcError);
    expect(err).toMatchObject({ status: 429, errorClass: 'RateLimitError', retryAfterSec: 9 });
    expect(f).toHaveBeenCalledTimes(1);
    expect(err.message).not.toContain('tok-secret');
  });

  it('a 401 starts a token refresh and is not retried', async () => {
    const f = jest.fn(async () => res(401));
    const err = await httpGovBcClient('b', f as unknown as typeof fetch).getTodo('1').catch((e) => e);
    expect(err).toMatchObject({ status: 401, errorClass: 'AuthError' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(token.refreshBcToken).toHaveBeenCalled();
  });

  it('a timeout becomes TimeoutError', async () => {
    const f = jest.fn(async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); });
    const err = await httpGovBcClient('b', f as unknown as typeof fetch).postComment('1', 'x').catch((e) => e);
    expect(err).toMatchObject({ status: 0, errorClass: 'TimeoutError' });
  });

  it('refuses every write when the token is not Ali, without calling Basecamp', async () => {
    (token.lastBcIdentityCheck as jest.Mock).mockReturnValue({ outcome: 'mismatch' });
    const f = jest.fn();
    const err = await httpGovBcClient('b', f as unknown as typeof fetch).postComment('1', 'x').catch((e) => e);
    expect(err).toMatchObject({ errorClass: 'BasecampIdentityMismatch' });
    expect(f).not.toHaveBeenCalled();
  });

  it('retitle sends back the description, assignees and due date (Basecamp PUT clears omitted fields)', async () => {
    const f = jest.fn(async (_u: string, init?: RequestInit) => (init?.method === 'GET'
      ? res(200, { id: 5, content: 'old', description: 'd', assignees: [{ id: 7 }], due_on: '2026-12-12' }) : res(200, { id: 5 })));
    await httpGovBcClient('b', f as unknown as typeof fetch).retitleTodo('5', 'new');
    const put = f.mock.calls.find((c) => c[1]?.method === 'PUT')!;
    expect(JSON.parse(String(put[1]!.body))).toEqual({ content: 'new', description: 'd', assignee_ids: [7], due_on: '2026-12-12' });
  });

  it('creates the to-do assigned to the lead, falling back to Ali when the lead is not in the project', async () => {
    const posts: unknown[] = [];
    const f = jest.fn(async (u: string, init?: RequestInit) => {
      if (u.includes('people.json')) return res(200, [{ id: 99, email_address: 'Sharath@colaberry.com' }]);
      posts.push(JSON.parse(String(init!.body)));
      return res(201, { id: 11 });
    });
    const c = httpGovBcClient('b', f as unknown as typeof fetch);
    expect(await c.createTodo('L', { title: 't', description: 'd', assigneeEmail: 'sharath@colaberry.com', dueOn: '2026-12-12' })).toBe('11');
    await c.createTodo('L', { title: 't', description: 'd', assigneeEmail: 'nobody@x.com', dueOn: '2026-12-12' });
    expect((posts[0] as { assignee_ids: number[] }).assignee_ids).toEqual([99]);
    expect((posts[1] as { assignee_ids: number[] }).assignee_ids).toEqual([17454835]);
  });

  it('finds a comment by marker across pages', async () => {
    const f = jest.fn(async (u: string) => (u.includes('page=2')
      ? res(200, [{ id: 3, content: 'ref gov-evt:p:k' }])
      : res(200, [{ id: 1, content: 'other' }], { Link: '<https://3.basecampapi.com/1/x.json?page=2>; rel="next"' })));
    expect(await httpGovBcClient('b', f as unknown as typeof fetch).findCommentWithMarker('9', 'gov-evt:p:k')).toBe('3');
  });

  it('GP4 attempt 4: past the page cap it answers "not found" (logged), never throws; found within it is found', async () => {
    const many = (hitOn: number | null) => jest.fn(async (u: string) => {
      const n = Number(/page=(\d+)/.exec(u)?.[1] ?? 1);
      return res(200, [{ id: n, content: n === hitOn ? 'ref gov-prog:x' : 'other' }], { Link: `<https://3.basecampapi.com/1/x.json?page=${n + 1}>; rel="next"` });
    });
    const capped = many(null);
    const spies = (['warn', 'log', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
    expect(await httpGovBcClient('b', capped as unknown as typeof fetch).findCommentWithMarker('9', 'gov-prog:x')).toBeNull();
    expect(capped).toHaveBeenCalledTimes(20);
    expect(spies.flatMap((s) => s.mock.calls).map((c) => String(c[0])).join('\n')).toContain('gov_basecamp_pagination_capped');
    spies.forEach((s) => s.mockRestore());
    expect(await httpGovBcClient('b', many(7) as unknown as typeof fetch).findCommentWithMarker('9', 'gov-prog:x')).toBe('7');
    const short = jest.fn(async () => res(200, [{ id: 1, content: 'other' }]));
    expect(await httpGovBcClient('b', short as unknown as typeof fetch).findCommentWithMarker('9', 'gov-prog:x')).toBeNull();
  });
});

describe('httpGovBcClient feed reads (GP2)', () => {
  const res = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 200, headers });
  beforeEach(() => { (token.lastBcIdentityCheck as jest.Mock).mockReturnValue({ outcome: 'mismatch' }); }); // GETs still read

  it('recentComments: every page, newest first, capped, GET only', async () => {
    const f = jest.fn(async (u: string, init: RequestInit) => {
      expect(init.method).toBe('GET');
      return String(u).includes('page=2')
        ? res([{ id: 3, created_at: '2026-12-08T10:00:00Z', content: '<b>new</b>', creator: { name: 'Ama' } }])
        : res([{ id: 1, created_at: '2026-12-01T10:00:00Z', content: 'old' }, { id: 2, created_at: '2026-12-05T10:00:00Z', content: 'mid', creator: { name: 'Obi' } }],
          { Link: '<https://3.basecampapi.com/1/x.json?page=2>; rel="next"' });
    });
    const out = await httpGovBcClient('b', f as unknown as typeof fetch).recentComments('9', 2);
    expect(out).toEqual([{ id: '3', at: '2026-12-08T10:00:00.000Z', who: 'Ama', html: '<b>new</b>' }, { id: '2', at: '2026-12-05T10:00:00.000Z', who: 'Obi', html: 'mid' }]);
    expect(String(f.mock.calls[0][0])).toContain('/buckets/b/recordings/9/comments.json');
  });

  it('completedTodos: the completed list, when and by whom (falls back to updated_at), at most 3 pages', async () => {
    let n = 0;
    const f = jest.fn(async () => { n += 1; return res([{ id: n, content: `T${n}`, completion: n === 1 ? { created_at: '2026-12-07T10:00:00Z', creator: { name: 'Ama' } } : undefined,
      updated_at: '2026-12-06T10:00:00Z' }], { Link: `<https://3.basecampapi.com/1/x.json?page=${n + 1}>; rel="next"` }); });
    const out = await httpGovBcClient('b', f as unknown as typeof fetch).completedTodos('77');
    expect(f).toHaveBeenCalledTimes(3);
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain('/buckets/b/todolists/77/todos.json?completed=true');
    expect(out[0]).toEqual({ id: '1', at: '2026-12-07T10:00:00.000Z', who: 'Ama', title: 'T1' });
    expect(out[1]).toEqual({ id: '2', at: '2026-12-06T10:00:00.000Z', who: 'Someone', title: 'T2' });
  });
});
