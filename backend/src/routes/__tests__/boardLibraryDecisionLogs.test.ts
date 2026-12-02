jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockLookup = jest.fn(), mockNames = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(),
  verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: async () => ({ scope: 'all', contracts: [] }) }));
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: (...a: unknown[]) => mockNames(...a) }));
jest.mock('../../services/agentDomain/agentChangeRequestService', () => ({ listAllChangeRequests: async () => [] }));
jest.mock('../../services/board/boardAllRequests', () => ({ loadAllRequests: async () => [] }));
jest.mock('../../services/board/boardReplies', () => ({ loadRepliesWaiting: async () => [], loadLastMessages: async () => new Map() }));
jest.mock('../../services/board/ticketStore', () => ({ ticketUrls: async () => new Map() }));
jest.mock('../../services/library/libraryPeople', () => ({ ...jest.requireActual('../../services/library/libraryPeople'),
  createLinkedPeople: () => (email: string) => mockLookup(email) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { setLibraryReady } from '../../boot/libraryBoot';
import { sequelize } from '../../config/database';
import { SQL } from '../../services/library/libraryDecide';
import { state } from '../../services/library/__tests__/fixtures/fakeDecideDb';
import { resetWorld, V, world, worldDb } from './fixtures/libraryDecisionWorld';

/**
 * LB2.5 safety rule 12 (CC-20261201-hn2n): every log line this task's Library code writes (decisions, the identity alert, the
 * queue's share source and name lookup, the tracker), when it succeeds, refuses a request or hits an error, is collected from
 * console and the process streams. An item text and email addresses made up for this test are in the share, the decision
 * note, a stored id, the request bodies and the database errors' messages, and in no log line.
 */
const TEXT = 'Quokka lantern 4417 saffron harbor';
const EMAIL = 'made.up.sender@library-log.test';
const DECIDER = 'made.up.decider@library-log.test';
const KES = 'made.up.kes@library-log.test';
process.env.BOARD_LIBRARY_APPROVERS = DECIDER;
const SHARE = { type: 'prompt' as const, name: `Summary ${TEXT}`, fields: { description: TEXT }, files: [{ path: 'prompt.md', text: `${TEXT}. Write to ${EMAIL}.` }] };

const app = express();
app.use(express.json());
app.use(router);

const lines: string[] = [];
let spies: jest.SpyInstance[] = [];
let sha = '';
const signIn = (email: string) => {
  mockVerifyBoard.mockResolvedValue({ email, sessionId: 's1' });
  mockIdentity.mockResolvedValue({ email, name: 'Made Up', known: true, isApprover: true, sections: ['program'], govMember: false, govProjects: [], agentDomains: [] });
  return { Authorization: 'Bearer board.token.x' };
};
const group = (email: string) => ({ clear: true, emails: [email], records: { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } });
const dbError = () => Object.assign(new Error(`duplicate key (${EMAIL}) for "${TEXT}"`), { name: 'SequelizeDatabaseError', parent: { code: '23505', detail: `${EMAIL} ${TEXT}` } });

beforeEach(() => {
  lines.length = 0; setBoardReady(true); setLibraryReady(true);
  sha = resetWorld(EMAIL, SHARE);
  const keep = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? String(x))).join(' ')); };
  spies = [
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation(keep)),
    jest.spyOn(process.stdout, 'write').mockImplementation(((c: unknown) => { keep(String(c)); return true; }) as never),
    jest.spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { keep(String(c)); return true; }) as never),
    jest.spyOn(sequelize, 'query').mockImplementation(worldDb.query as never),
    jest.spyOn(sequelize, 'transaction').mockImplementation(worldDb.transaction as never),
  ];
  mockLookup.mockImplementation(async (email: string) => group(email));
  mockNames.mockImplementation(async () => () => 'Sam Sender');
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const decide = (as: string, body: object = {}) => request(app).post(`/api/board/library/shares/${V}/decide`).set(signIn(as))
  .send({ decision: 'approve', decisionKey: 'decide-key-01', sha256: sha, expectedLiveVersionId: null, audience: 'employees', ...body });
function expectClean(): void {
  expect(lines.length).toBeGreaterThan(0); // the capture works
  for (const line of lines) {
    expect(line).not.toContain(TEXT);
    for (const e of [EMAIL, DECIDER, KES]) expect(line.toLowerCase()).not.toContain(e);
    expect(line).not.toMatch(/library-log\.test/);
  }
}

describe('decision logs never hold item text or an email (safety rule 12)', () => {
  it('on success: approve, send back with a note holding both values, reject, the tracker and the queue', async () => {
    expect((await request(app).get(`/api/board/track/library/${V}`).set(signIn(DECIDER))).status).toBe(200);
    expect((await request(app).get('/api/board/queue?shares=1').set(signIn(DECIDER))).status).toBe(200);
    expect((await decide(DECIDER, { decision: 'send_back', audience: undefined, note: `${TEXT} ${EMAIL}` })).status).toBe(200);
    sha = resetWorld(EMAIL, SHARE);
    expect((await decide(DECIDER, { decision: 'reject', audience: undefined, note: TEXT })).status).toBe(200);
    sha = resetWorld(EMAIL, SHARE);
    expect((await decide(DECIDER)).status).toBe(200);
    expect((await decide(DECIDER)).body.replayed).toBe(true);
    const json = lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    expect(json.filter((j) => j.outcome === 'success' && /board_library_(decided|track)/.test(j.event)).length).toBe(5);
    expectClean();
  });

  it('on refusals: not allowed, own share, an unclear identity with an address in a stored id, wrong hash, live changed, bad input, missing', async () => {
    expect((await decide(KES)).body.error_class).toBe('NotAllowed');
    expect((await request(app).get(`/api/board/track/library/${V}`).set(signIn(KES))).status).toBe(404);
    state.versions[0].submitter_email = DECIDER;
    expect((await decide(DECIDER)).body.error_class).toBe('OwnShare');
    state.versions[0].submitter_email = EMAIL;
    mockLookup.mockImplementation(async (email: string) => (email === EMAIL
      ? { clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: EMAIL } } : group(email)));
    expect((await decide(DECIDER)).body.error_class).toBe('IdentityUnclear');
    expect(lines.some((l) => l.includes('library_decision_identity_unclear'))).toBe(true);
    mockLookup.mockImplementation(async (email: string) => group(email));
    expect((await decide(DECIDER, { sha256: 'e'.repeat(64) })).body.error_class).toBe('ContentChanged');
    expect((await decide(DECIDER, { expectedLiveVersionId: '77777777-7777-4777-8777-777777777777' })).body.error_class).toBe('LiveVersionChanged');
    expect((await decide(DECIDER, { note: `${TEXT} ${EMAIL}` })).body.error_class).toBe('Invalid');
    expect((await decide(DECIDER, { decision: 'reject', audience: undefined, note: `${TEXT} ${EMAIL}`, extra: EMAIL })).status).toBe(400);
    expectClean();
  });

  it('on errors: a database error whose message holds both values, a failed share read and name lookup, and a missing table', async () => {
    const real = worldDb.query;
    spies.push(jest.spyOn(sequelize, 'query').mockImplementation((async (sql: string, o: object) => {
      if (sql === SQL.event) throw dbError();
      return real(sql, o);
    }) as never));
    expect((await decide(DECIDER)).status).toBe(500);
    world.queueFails = dbError();
    // Only the Library's own name lookup fails (boardPeople.requesterNames never throws for the queue's other requests).
    mockNames.mockImplementation(async (ids: string[]) => { if (ids.includes(EMAIL)) throw dbError(); return () => undefined; });
    expect((await request(app).get('/api/board/queue?shares=1').set(signIn(DECIDER))).status).toBe(200);
    world.queueFails = null;
    expect((await request(app).get('/api/board/queue?shares=1').set(signIn(DECIDER))).status).toBe(200);
    expect((await request(app).get(`/api/board/track/library/${V}`).set(signIn(DECIDER))).status).toBe(200);
    setLibraryReady(false, ['library_items is missing']);
    expect((await decide(DECIDER)).status).toBe(503);
    expect((await request(app).get(`/api/board/track/library/${V}`).set(signIn(DECIDER))).status).toBe(503);
    expect(lines.some((l) => l.includes('board_queue_library_failed'))).toBe(true);
    expect(lines.some((l) => l.includes('library_queue_names_failed'))).toBe(true);
    expectClean();
  });
});
