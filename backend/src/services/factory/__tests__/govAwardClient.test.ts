/**
 * GV3.4 list calls on GV3.3's Basecamp adapter: find the list by its marker in the project's to-dos, create it once per
 * call, a 500 is one attempt (the runner owns retries), a create refuses when the token is not Ali's, no to-dos tool fails clearly.
 */
jest.mock('../../ops/basecampToken', () => ({
  getBcToken: () => 'tok-secret',
  lastBcIdentityCheck: jest.fn(() => null),
  refreshBcToken: jest.fn(async () => 'tok2'),
}));
import * as token from '../../ops/basecampToken';
import { GovBcError, httpGovBcClient } from '../govBasecampClient';

const res = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const project = { dock: [{ name: 'message_board', id: 1 }, { name: 'todoset', id: 77 }] };

beforeEach(() => { (token.lastBcIdentityCheck as jest.Mock).mockReturnValue(null); });

it('findListWithMarker reads the project todoset and matches the description', async () => {
  const f = jest.fn(async (url: string) => (url.endsWith('/projects/24865175.json') ? res(200, project)
    : res(200, [{ id: 5, description: 'other' }, { id: 6, description: '<em>ref gov-evt:P:delivery_list</em>', app_url: 'https://3.basecamp.com/x/6' }])));
  const c = httpGovBcClient('24865175', f as unknown as typeof fetch);
  expect(await c.findListWithMarker('gov-evt:P:delivery_list')).toEqual({ id: '6', url: 'https://3.basecamp.com/x/6' });
  expect(String((f.mock.calls as unknown[][])[1][0])).toContain('/buckets/24865175/todosets/77/todolists.json');
  expect(await c.findListWithMarker('gov-evt:Q:delivery_list')).toBeNull();
});

it('createList POSTs name and description once; the URL falls back to the derived one', async () => {
  const f = jest.fn(async (url: string, init?: RequestInit) => (url.endsWith('.json') && init?.method === 'GET' && url.includes('/projects/') ? res(200, project) : res(201, { id: 9001 })));
  const c = httpGovBcClient('24865175', f as unknown as typeof fetch, {} as NodeJS.ProcessEnv);
  const made = await c.createList('Delivery: X', '<p>d</p>');
  expect(made).toEqual({ id: '9001', url: 'https://3.basecamp.com/3945211/buckets/24865175/todolists/9001' });
  const posts = (f.mock.calls as unknown as [string, RequestInit][]).filter(([, i]) => i.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(String(posts[0][1].body))).toEqual({ name: 'Delivery: X', description: '<p>d</p>' });
});

it('a 500 on create is ONE attempt and a retryable GovBcError', async () => {
  const f = jest.fn(async (_u: string, init?: RequestInit) => (init?.method === 'POST' ? res(500, {}) : res(200, project)));
  const err = await httpGovBcClient('b', f as unknown as typeof fetch).createList('n', 'd').catch((e) => e);
  expect(err).toBeInstanceOf(GovBcError); expect(err.status).toBe(500); expect(err.errorClass).toBe('UpstreamUnavailable');
  expect(f.mock.calls.filter((c) => (c as unknown as [string, RequestInit])[1].method === 'POST')).toHaveLength(1);
});

it('refuses to create when the token is not Ali\'s; a project without to-dos fails with ContractViolation', async () => {
  (token.lastBcIdentityCheck as jest.Mock).mockReturnValue({ outcome: 'mismatch' });
  const f = jest.fn(async () => res(200, project));
  const err = await httpGovBcClient('b', f as unknown as typeof fetch).createList('n', 'd').catch((e) => e);
  expect(err.errorClass).toBe('BasecampIdentityMismatch');
  (token.lastBcIdentityCheck as jest.Mock).mockReturnValue(null);
  const none = jest.fn(async () => res(200, { dock: [] }));
  expect((await httpGovBcClient('b', none as unknown as typeof fetch).findListWithMarker('m').catch((e) => e)).errorClass).toBe('ContractViolation');
});
