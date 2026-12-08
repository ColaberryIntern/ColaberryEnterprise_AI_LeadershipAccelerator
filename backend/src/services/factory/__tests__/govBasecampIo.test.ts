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

  it('reports done, busy, and takes over a stale pending row', async () => {
    expect(await sqlGovBcEventStore(fakeQuery([[], [], [{ status: 'done' }]]).q).claim('p', 'k')).toBe('done');
    expect(await sqlGovBcEventStore(fakeQuery([[], [], [{ status: 'pending' }]]).q).claim('p', 'k')).toBe('busy');
    const stale = fakeQuery([[], [{ id: '1' }]]);
    expect(await sqlGovBcEventStore(stale.q).claim('p', 'k')).toBe('claimed');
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
});
