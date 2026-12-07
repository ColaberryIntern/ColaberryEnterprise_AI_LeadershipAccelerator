/**
 * The candidate client: two endpoint strings and three mirrored contracts.
 *
 * Nothing here is about rendering. It is about the two things that can silently break a client
 * which talks to a route in the other stack:
 *
 *   1. The ENDPOINT STRING. A typo here is a 404 at runtime and nothing at build time, because no
 *      type connects an axios path to an Express route.
 *   2. The MIRRORED ENUMS AND BOUNDS. `CANDIDATE_SOURCES`, `CANDIDATE_PRODUCT_STATES` and the
 *      title/note lengths are copied from the backend because the two stacks share no module.
 *      Copied constants drift, so each one is asserted against the backend's own source file
 *      rather than against a second copy written here.
 *
 * The backend read is deliberately a hard failure when the file cannot be found. A test that
 * quietly skipped would report green while the drift check it exists for was not running, which
 * is worse than not having it.
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../utils/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

import api from '../../utils/api';
import {
  fetchMyCandidates, createMyCandidate, errorMessage,
  CANDIDATE_SOURCES, CANDIDATE_PRODUCT_STATES,
  CANDIDATE_TITLE_MIN, CANDIDATE_TITLE_MAX, CANDIDATE_NOTE_MAX,
} from '../myCandidatesApi';

const get = (api as unknown as { get: jest.Mock }).get;
const post = (api as unknown as { post: jest.Mock }).post;

const ENDPOINT = '/api/admin/agent-domain-candidates-mine';

/** The backend files these constants are copied from, resolved from this test's own location. */
const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');
const SCHEMA_SRC = path.join(
  REPO_ROOT, 'backend', 'src', 'db', 'ensureAgentDomainCandidateSchema.ts',
);
const ROUTES_SRC = path.join(
  REPO_ROOT, 'backend', 'src', 'routes', 'admin', 'agentDomainCandidateRoutes.ts',
);

function backend(file: string): string {
  if (!fs.existsSync(file)) {
    throw new Error(
      `The backend source this test mirrors is not at ${file}. Fix the path rather than removing `
      + 'the assertion: without it the copied enums below are unchecked.',
    );
  }
  return fs.readFileSync(file, 'utf8');
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('the endpoint strings match the routes that serve them', () => {
  it('reads from the route the backend registers', async () => {
    get.mockResolvedValue({ data: { candidates: [], scoped_to_domains: [], reason: 'none' } });
    await fetchMyCandidates();
    expect(get).toHaveBeenCalledWith(ENDPOINT);
  });

  it('writes to the same route', async () => {
    post.mockResolvedValue({ data: { created: true, id: 'c1', note: 'On the list.' } });
    await createMyCandidate({ domain_key: 'd', title: 'a title', source: 'manager' });
    expect(post).toHaveBeenCalledWith(ENDPOINT, {
      domain_key: 'd', title: 'a title', source: 'manager',
    });
  });

  /**
   * Matched with a whitespace-tolerant regex rather than an exact `\n`, because this repo is
   * worked on from Windows and a CRLF checkout would fail a literal newline match while the route
   * registration was perfectly correct. A check that breaks on line endings teaches people to
   * delete it.
   */
  it('and the backend really registers it, for both verbs', () => {
    const src = backend(ROUTES_SRC);
    const registers = (verb: string) => new RegExp(
      `router\\.${verb}\\(\\s*'${ENDPOINT.replace(/\//g, '\\/')}'`,
    ).test(src);
    expect(registers('get')).toBe(true);
    expect(registers('post')).toBe(true);
  });
});

describe('the copied constants still match the backend', () => {
  it('sources are exactly the backend enum, in the same order', () => {
    const src = backend(SCHEMA_SRC);
    const m = src.match(/export const CANDIDATE_SOURCES = \[([^\]]*)\]/);
    expect(m).not.toBeNull();
    const theirs = (m![1].match(/'([a-z_]+)'/g) ?? []).map((s) => s.replace(/'/g, ''));
    expect([...CANDIDATE_SOURCES]).toEqual(theirs);
  });

  it('product states are exactly the backend enum, in the same order', () => {
    const src = backend(SCHEMA_SRC);
    const m = src.match(/export const CANDIDATE_PRODUCT_STATES = \[([\s\S]*?)\] as const/);
    expect(m).not.toBeNull();
    const theirs = (m![1].match(/'([a-z_]+)'/g) ?? []).map((s) => s.replace(/'/g, ''));
    expect([...CANDIDATE_PRODUCT_STATES]).toEqual(theirs);
  });

  it('the title and note bounds are the route\'s own zod bounds', () => {
    const src = backend(ROUTES_SRC);
    expect(src).toContain(`title: z.string().trim().min(${CANDIDATE_TITLE_MIN}).max(${CANDIDATE_TITLE_MAX})`);
    expect(src).toContain(`source_note: z.string().trim().max(${CANDIDATE_NOTE_MAX})`);
  });

  it('POSITIVE CONTROL: the drift detector fires on a value the backend does not have', () => {
    const src = backend(ROUTES_SRC);
    expect(src).not.toContain('title: z.string().trim().min(99).max(99)');
  });
});

describe('the server\'s own words survive the client', () => {
  it('passes the response body through unchanged, 200 and 201 alike', async () => {
    const body = { created: false, id: 'c1', note: 'Already on the list for this domain.' };
    post.mockResolvedValue({ data: body });
    await expect(
      createMyCandidate({ domain_key: 'd', title: 'a title', source: 'manager' }),
    ).resolves.toEqual(body);
  });

  it('surfaces the API error, and falls back only when there is none', () => {
    expect(errorMessage({ response: { data: { error: 'No such candidate.' } } }, 'fallback'))
      .toBe('No such candidate.');
    expect(errorMessage(new Error('socket hang up'), 'fallback')).toBe('fallback');
  });
});
