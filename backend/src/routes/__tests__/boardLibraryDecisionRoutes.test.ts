jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockRevoke = jest.fn(), mockAccess = jest.fn(), mockLookup = jest.fn(), mockNames = jest.fn();
const mockAll = jest.fn(), mockGov = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(),
  verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: (...a: unknown[]) => mockRevoke(...a) } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: (...a: unknown[]) => mockGov(...a) }));
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: (...a: unknown[]) => mockNames(...a) }));
jest.mock('../../services/agentDomain/agentChangeRequestService', () => ({ listAllChangeRequests: (...a: unknown[]) => mockAll(...a) }));
jest.mock('../../services/board/boardAllRequests', () => ({ loadAllRequests: async () => [] }));
jest.mock('../../services/board/boardReplies', () => ({ loadRepliesWaiting: async () => [], loadLastMessages: async () => new Map() }));
jest.mock('../../services/board/ticketStore', () => ({ ticketUrls: async () => new Map() }));
// main (PR #4642): the queue carries vetted bids for approvers and the gov team. One fixed card, so the golden covers them.
jest.mock('../../services/board/boardVettedBids', () => ({ vettedBids: async () => [{ id: 'bid-1', title: 'County data platform', agency: 'Test County',
  closeDate: '2026-12-20', daysLeft: 18, priority: false, fitScore: 82, estimatedValue: 250000, valueBasis: 'estimated', category: 'IT services',
  coveragePct: 70, reason: 'Strong fit', quote: null, openUrl: 'https://enterprise.colaberry.ai/admin/gov-qualification', sourceUrl: null }] }));
jest.mock('../../services/library/libraryAccessService', () => ({ ...jest.requireActual('../../services/library/libraryAccessService'),
  libraryAccessFor: (...a: unknown[]) => mockAccess(...a) }));
jest.mock('../../services/library/libraryPeople', () => ({ ...jest.requireActual('../../services/library/libraryPeople'),
  createLinkedPeople: () => (email: string) => mockLookup(email) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { libraryRateLimit } from '../board/boardLibraryRoutes';
import { setLibraryReady } from '../../boot/libraryBoot';
import { sequelize } from '../../config/database';
import { state } from '../../services/library/__tests__/fixtures/fakeDecideDb';
import { ITEM, MISSING, resetWorld, V, world, worldDb } from './fixtures/libraryDecisionWorld';

/**
 * LB2.5 (CC-20261201-hn2n): deciding shares, the queue with ?shares=1 and the Library tracker, through the REAL board router,
 * requireBoard, libraryDecide.ts and libraryQueue.ts. The database is libraryDecisionWorld (in memory); D1's lookup and the
 * person's Library access are mocked per test. Proves C3 (byte-identical queue without ?shares=1), C4, C10 (never 401/403
 * after sign-in), C15, C18 (tracker and visibility), T15 (a failed share read never costs the queue) and the 503 gate.
 */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const ALI = 'ali@example.test', KES = 'kes@example.test', SENDER = 'sam.sender@example.test';
process.env.BOARD_LIBRARY_APPROVERS = ALI;
const ALL = ['employees', 'employees_and_interns'], INTERN_AUD = ['employees_and_interns'];
const who = (email: string, o: object = {}) => ({ email, name: 'N', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], ...o });
const PEOPLE: Record<string, { id: object; access: object }> = {
  libraryApprover: { id: who(ALI, { isApprover: true }), access: { role: 'libraryApprover', canUse: true, audiences: ALL, unclear: null } },
  boardApprover: { id: who(KES, { isApprover: true }), access: { role: 'boardApprover', canUse: true, audiences: ALL, unclear: null } },
  employee: { id: who('emma@example.test', { sections: ['program'] }), access: { role: 'employee', canUse: true, audiences: ALL, unclear: null } },
  sender: { id: who(SENDER, { sections: ['program'] }), access: { role: 'employee', canUse: true, audiences: ALL, unclear: null } },
  intern: { id: who('ivy@example.test'), access: { role: 'intern', canUse: true, audiences: INTERN_AUD, unclear: null } },
  internWithMgmt: { id: who('ian@example.test', { sections: ['program'] }), access: { role: 'intern', canUse: true, audiences: INTERN_AUD, unclear: null } },
  unclear: { id: who('una@example.test'), access: { role: 'intern', canUse: true, audiences: INTERN_AUD, unclear: 'linked_people' } },
  unknown: { id: who('nobody@example.test', { known: false }), access: { role: 'unknown', canUse: false, audiences: [], unclear: null } },
  // main (v1.40.0): on the gov team but not an approver. Reads the queue (its gov half), and must never get shares.
  govTeamMember: { id: who('gina.gov@example.test', { govTeam: true, sections: ['gov_contracts'] }), access: { role: 'employee', canUse: true, audiences: ALL, unclear: null } },
};
const as = (kind: string) => {
  const p = PEOPLE[kind];
  mockVerifyBoard.mockResolvedValue({ email: (p.id as { email: string }).email, sessionId: 's1' });
  mockIdentity.mockResolvedValue(p.id);
  mockAccess.mockResolvedValue({ ...p.access, linked: { clear: true, emails: [], records: {} } });
  return { Authorization: 'Bearer board.token.x' };
};
const SHARE = { type: 'prompt' as const, name: 'Weekly summary', fields: { description: 'Summarize the week' }, files: [{ path: 'prompt.md', text: 'Five bullets.' }] };
const group = (email: string) => ({ clear: true, emails: [email], records: { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } });

let sha = '';
let spies: jest.SpyInstance[] = [];
const NOW = Date.parse('2026-12-02T18:00:00.000Z');
const CHANGE = { id: '55555555-5555-4555-8555-555555555555', kind: 'tool', title: 'Need a CRM read tool', domain_key: 'admissions',
  requested_by_identity: 'om-b', requested_at: '2026-12-01T12:00:00.000Z' };
beforeEach(() => {
  // Every test here signs in as session s1; the per-minute Library limit (G7) counts per test, not per file.
  libraryRateLimit.resetKey('board:s1');
  jest.clearAllMocks(); setBoardReady(true); setLibraryReady(true);
  sha = resetWorld(SENDER, SHARE);
  spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
  spies.push(jest.spyOn(sequelize, 'query').mockImplementation(worldDb.query as never), jest.spyOn(sequelize, 'transaction').mockImplementation(worldDb.transaction as never),
    jest.spyOn(Date, 'now').mockReturnValue(NOW));
  mockLookup.mockImplementation(async (email: string) => group(email));
  mockNames.mockImplementation(async () => (e: unknown) => ({ [SENDER]: 'Sam Sender', 'om-b': 'Bea Builder' } as Record<string, string>)[String(e)]);
  mockAll.mockResolvedValue([CHANGE]);
  mockGov.mockResolvedValue({ scope: 'all', contracts: [] });
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const decide = (kind: string, body: object = {}, id = V) => request(app).post(`/api/board/library/shares/${id}/decide`).set(as(kind))
  .send({ decision: 'approve', decisionKey: 'decide-key-01', sha256: sha, expectedLiveVersionId: null, audience: 'employees', ...body });
const BODIES = [{}, { decision: 'send_back', audience: undefined, note: 'Add an example' }, { decision: 'reject', audience: undefined, note: 'Not for us' }];
const writes = () => world.seen.filter((s) => /^\s*(UPDATE|INSERT)/.test(s));
// 1.71.0 (AB4.1): the queue also reads which requests belong to a capability; that read is not a Library statement.
const librarySeen = () => world.seen.filter((s) => !/agent_request_capabilities/.test(s));

describe('decisions: who may decide (Q3 = B, C10)', () => {
  it.each(Object.keys(PEOPLE).filter((k) => k !== 'libraryApprover'))('%s: 409 NotAllowed for every decision, nothing read, still signed in', async (kind) => {
    for (const body of BODIES) {
      const r = await decide(kind, body);
      expect([r.status, r.body.error_class]).toEqual([409, 'NotAllowed']);
    }
    expect(librarySeen()).toEqual([]);
    expect(mockRevoke).not.toHaveBeenCalled();
    expect((await request(app).get('/api/board/me').set(as(kind))).status).toBe(200);
  });
  it('the Library approver approves with the audience they confirmed: 200, version 1, live, one record', async () => {
    const r = await decide('libraryApprover', { audience: 'employees_and_interns' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ versionId: V, itemId: ITEM, status: 'approved', versionNumber: 1, liveVersionId: V, audience: 'employees_and_interns', replayed: false });
    expect(r.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(state.events).toHaveLength(1);
  });
  it.each([[1, 'sent_back'], [2, 'rejected']])('send back and reject (%#): the note is required and saved on the version', async (i, status) => {
    expect((await decide('libraryApprover', { ...BODIES[i as number], note: undefined })).status).toBe(400);
    const r = await decide('libraryApprover', BODIES[i as number]);
    expect([r.status, r.body.status]).toEqual([200, status]);
    expect(state.versions[0].decision_note).toBe((BODIES[i as number] as { note: string }).note);
  });
  it('a repeated decision (same key) returns the first result: one version live, one record', async () => {
    const first = await decide('libraryApprover');
    const again = await decide('libraryApprover');
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ ...first.body, replayed: true });
    expect(state.events).toHaveLength(1);
  });
  it('bad input is 400 Invalid; a missing or malformed id is the Library 404', async () => {
    expect((await decide('libraryApprover', { decision: 'publish' })).body.error_class).toBe('Invalid');
    expect((await decide('libraryApprover', { extra: 1 })).status).toBe(400);
    expect((await decide('libraryApprover', {}, MISSING)).status).toBe(404);
    expect((await decide('libraryApprover', {}, 'not-an-id')).body.error_class).toBe('NotFound');
  });
});

describe('decisions: refusals change nothing (C4, C15)', () => {
  it('the wrong hash is 409 ContentChanged and nothing is written', async () => {
    const r = await decide('libraryApprover', { sha256: 'f'.repeat(64) });
    expect([r.status, r.body.error_class]).toEqual([409, 'ContentChanged']);
    expect(writes()).toEqual([]);
    expect(state.versions[0].status).toBe('submitted');
  });
  it('a live version the approver did not read: 409 LiveVersionChanged', async () => {
    const r = await decide('libraryApprover', { expectedLiveVersionId: MISSING });
    expect([r.status, r.body.error_class]).toEqual([409, 'LiveVersionChanged']);
    expect(writes()).toEqual([]);
  });
  it('the Library approver\'s own share, directly or through a linked email: 409 OwnShare for every decision', async () => {
    state.versions[0].submitter_email = ALI;
    for (const body of BODIES) { const r = await decide('libraryApprover', body); expect([r.status, r.body.error_class]).toEqual([409, 'OwnShare']); }
    state.versions[0].submitter_email = SENDER;
    mockLookup.mockImplementation(async (email: string) => ({ ...group(email), emails: [ALI, SENDER] }));
    for (const body of BODIES) { const r = await decide('libraryApprover', body); expect([r.status, r.body.error_class]).toEqual([409, 'OwnShare']); }
    expect(writes()).toEqual([]);
    expect(mockRevoke).not.toHaveBeenCalled();
  });
  it('an unclear lookup: 409 IdentityUnclear with a clear message for every decision, nothing changes, still signed in', async () => {
    mockLookup.mockImplementation(async (email: string) => (email === SENDER
      ? { clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: '7' } } : group(email)));
    for (const body of BODIES) {
      const r = await decide('libraryApprover', body);
      expect([r.status, r.body.error_class]).toEqual([409, 'IdentityUnclear']);
      expect(r.body.error).toMatch(/Nothing was changed/);
    }
    expect(writes()).toEqual([]);
    expect((await request(app).get('/api/board/me').set(as('libraryApprover'))).status).toBe(200);
  });
});

describe('the Library tracker (C18)', () => {
  const track = (kind: string, id = V) => request(app).get(`/api/board/track/library/${id}`).set({ ...as(kind), 'X-Correlation-ID': '00000000-0000-4000-8000-0000000000aa' });
  it('the Library approver reads every field and file, the check result, and where the audience starts', async () => {
    const r = await track('libraryApprover');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ kind: 'library', id: V, itemId: ITEM, sha256: sha, fields: SHARE.fields, files: SHARE.files, fromName: 'Sam Sender',
      update: false, expectedLiveVersionId: null, audienceDefault: 'employees', live: null, check: { blocked: false } });
    expect(JSON.stringify(r.body)).not.toMatch(/@/);
  });
  it.each(Object.keys(PEOPLE).filter((k) => k !== 'libraryApprover'))('%s gets the same 404 as a missing id, and nothing is read', async (kind) => {
    const hidden = await track(kind);
    const missing = await track('libraryApprover', MISSING);
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
    expect(world.seen.filter((s) => /envelope/.test(s)).length).toBe(1); // only the approver's lookup of the missing id
  });
});

describe('until it is approved, only the sender and the Library approver can see a share (C18)', () => {
  it('Global does not list it or serve it; Kes and an employee cannot track it; the sender sees it in My shares', async () => {
    for (const kind of ['employee', 'boardApprover', 'intern', 'libraryApprover']) {
      const list = await request(app).get('/api/board/library/items').set(as(kind));
      expect(list.body.items).toEqual([]);
      expect((await request(app).get(`/api/board/library/items/${ITEM}`).set(as(kind))).status).toBe(404);
    }
    const mine = await request(app).get('/api/board/library/shares/mine').set(as('sender'));
    expect(mine.body.shares.map((s: { id: string }) => s.id)).toEqual([V]);
    expect((await request(app).get('/api/board/library/shares/mine').set(as('employee'))).body.shares).toEqual([]);
  });
  it('once approved for employees: an employee reads it from Global, an intern gets the 404', async () => {
    await decide('libraryApprover', { audience: 'employees' });
    expect((await request(app).get(`/api/board/library/items/${ITEM}`).set(as('employee'))).status).toBe(200);
    expect((await request(app).get(`/api/board/library/items/${ITEM}`).set(as('intern'))).status).toBe(404);
  });
  it('a sent-back note reaches the sender in My shares, and never Global or the queue', async () => {
    await decide('libraryApprover', BODIES[1]);
    const mine = await request(app).get('/api/board/library/shares/mine').set(as('sender'));
    expect(mine.body.shares[0]).toMatchObject({ status: 'sent_back', reason: 'Add an example' });
    const q = await request(app).get('/api/board/queue?shares=1').set(as('libraryApprover'));
    expect(q.text).not.toContain('Add an example');
  });
});

/**
 * The queue responses main gives for this exact fixture WITHOUT LB2.5: recorded by running this test against origin/main's
 * (201eaff26, PR #4642) boardQueue.ts and boardQueueRoutes.ts. BASE_QUEUE is an approver's; BASE_GOV_QUEUE a gov-team member's
 * who is not an approver (main's gov half). Without ?shares=1, and for anyone but the Library approver, the bytes stay these.
 */
const VETTED_JSON = '"vetted":[{"id":"bid-1","title":"County data platform","agency":"Test County","closeDate":"2026-12-20","daysLeft":18,'
  + '"priority":false,"fitScore":82,"estimatedValue":250000,"valueBasis":"estimated","category":"IT services","coveragePct":70,"reason":"Strong fit",'
  + '"quote":null,"openUrl":"https://enterprise.colaberry.ai/admin/gov-qualification","sourceUrl":null}]';
const ELSEWHERE_JSON = '"elsewhere":[{"label":"Capability confirmations","url":"https://enterprise.colaberry.ai/admin/capability-board"},'
  + '{"label":"Gov qualification approvals","url":"https://enterprise.colaberry.ai/admin/gov-qualification"},'
  + '{"label":"Company library facts pending approval","url":"https://enterprise.colaberry.ai/admin/gov-dossier"},'
  + '{"label":"Gov documents, evidence, Gold, mark submitted (per contract)","url":"https://enterprise.colaberry.ai/admin/internship"},'
  + '{"label":"Case studies to publish","url":"https://enterprise.colaberry.ai/admin/case-studies"}]';
const BASE_QUEUE = '{"items":[{"kind":"tool","id":"55555555-5555-4555-8555-555555555555","title":"Need a CRM read tool","from":"om-b",'
  + '"fromName":"Bea Builder","context":"agent domain admissions","waitingSince":"2026-12-01T12:00:00.000Z",'
  + '"decide":"/queue/tool/55555555-5555-4555-8555-555555555555/decide","lastMessage":null,"ticketUrl":null,"hoursWaiting":30,"stale":false}],'
  + `"staleCount":0,"replies":[],"all":[],"gov":[],${VETTED_JSON},${ELSEWHERE_JSON}}`;
const BASE_GOV_QUEUE = `{"items":[],"staleCount":0,"replies":[],"all":[],"gov":[],${VETTED_JSON},${ELSEWHERE_JSON}}`;

describe('the queue (C3, T15)', () => {
  const queue = (kind: string, query = '') => request(app).get(`/api/board/queue${query}`).set(as(kind));
  it('without ?shares=1 the response is byte-for-byte what the base commit sends, with a share waiting', async () => {
    const r = await queue('libraryApprover');
    expect(r.status).toBe(200);
    expect(r.text).toBe(BASE_QUEUE);
    expect(librarySeen()).toEqual([]); // no Library statement ran
  });
  it.each(['?shares=0', '?shares=true', '?shares=1&shares=1', '?share=1'])('%s is ignored: the same bytes', async (query) => {
    expect((await queue('libraryApprover', query)).text).toBe(BASE_QUEUE);
  });
  it('Kes with ?shares=1 gets no shares: the same bytes', async () => {
    expect((await queue('boardApprover', '?shares=1')).text).toBe(BASE_QUEUE);
  });
  it('a gov-team member who is not an approver never gets shares: ?shares=1 gives main\'s gov-half bytes, and no Library statement runs', async () => {
    const plain = await queue('govTeamMember');
    expect(plain.status).toBe(200);
    expect(plain.text).toBe(BASE_GOV_QUEUE);
    for (const query of ['?shares=1', '?shares=0']) {
      const r = await queue('govTeamMember', query);
      expect([r.status, r.text]).toEqual([200, BASE_GOV_QUEUE]);
    }
    expect(librarySeen()).toEqual([]);
    // Even with the member on the Library approver list, the gov half has no shares (loadQueue returns before any source runs).
    process.env.BOARD_LIBRARY_APPROVERS = `${ALI},gina.gov@example.test`;
    try { expect((await queue('govTeamMember', '?shares=1')).text).toBe(BASE_GOV_QUEUE); } finally { process.env.BOARD_LIBRARY_APPROVERS = ALI; }
    expect(librarySeen()).toEqual([]);
  });
  it('the Library approver with ?shares=1 gets the share with the sender\'s name and no email, after every other request', async () => {
    const r = await queue('libraryApprover', '?shares=1');
    expect(r.status).toBe(200);
    const lib = r.body.items.filter((i: { kind: string }) => i.kind === 'library');
    expect(lib).toEqual([expect.objectContaining({ id: V, title: 'Weekly summary', from: 'Sam Sender', fromName: 'Sam Sender', decide: `/library/shares/${V}/decide`,
      library: { itemId: ITEM, type: 'prompt', update: false, warnings: 1 } })]);
    expect(r.body.items.map((i: { kind: string }) => i.kind)).toEqual(['tool', 'library']);
    expect(JSON.stringify(lib)).not.toMatch(/@/);
    const withoutShares = { ...r.body, items: r.body.items.filter((i: { kind: string }) => i.kind !== 'library') };
    expect(JSON.stringify(withoutShares)).toBe(BASE_QUEUE);
  });
  it('a failed name lookup still loads the queue and the share, without a name', async () => {
    mockNames.mockImplementation(async (ids: string[]) => { if (ids.includes(SENDER)) throw new TypeError('names down'); return () => undefined; });
    const r = await queue('libraryApprover', '?shares=1');
    expect(r.status).toBe(200);
    expect(r.body.items.find((i: { kind: string }) => i.kind === 'library')).toMatchObject({ from: 'Name not on record' });
  });
  it.each([
    ['a database error', () => { world.queueFails = Object.assign(new Error('boom'), { name: 'SequelizeDatabaseError', parent: { code: '57014' } }); }],
    ['a missing Library table', () => { world.queueFails = Object.assign(new Error('no table'), { name: 'SequelizeDatabaseError', parent: { code: '42P01' } }); }],
    ['the Library not ready', () => { setLibraryReady(false, ['library_items is missing']); }],
  ])('%s: logged, and every other request still appears', async (_n, breakIt) => {
    breakIt();
    const r = await queue('libraryApprover', '?shares=1');
    expect(r.status).toBe(200);
    expect(r.text).toBe(BASE_QUEUE);
    const warned = (spies[1].mock.calls as unknown[][]).map((c) => String(c[0])).filter((l) => l.includes('board_queue_library_failed'));
    expect(warned).toHaveLength(1);
  });
});

describe('a missing Library table (503 for Library routes only)', () => {
  it('decisions and the tracker answer 503; the queue, /me and the agent tracker still work', async () => {
    setLibraryReady(false, ['library_versions is missing']);
    const d = await decide('libraryApprover');
    expect([d.status, d.body.error_class]).toEqual([503, 'LibraryUnavailable']);
    const t = await request(app).get(`/api/board/track/library/${V}`).set(as('libraryApprover'));
    expect([t.status, t.body.error_class]).toEqual([503, 'LibraryUnavailable']);
    expect(librarySeen()).toEqual([]);
    expect((await request(app).get('/api/board/queue').set(as('libraryApprover'))).status).toBe(200);
    expect((await request(app).get('/api/board/me').set(as('libraryApprover'))).status).toBe(200);
  });
});

describe('mount order', () => {
  it('decisions are mounted after requireBoard and before the Library router (whose last handler is its 404)', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'boardRoutes.ts'), 'utf8') as string;
    const auth = src.indexOf("router.use('/api/board', whenReady, requireBoard)");
    const dec = src.indexOf('router.use(libraryDecisionRoutes)'), lib = src.indexOf('router.use(libraryRoutes)');
    expect(auth).toBeGreaterThan(0); expect(dec).toBeGreaterThan(auth); expect(lib).toBeGreaterThan(dec);
  });
  it('no token: requireBoard answers 401 before any Library code', async () => {
    expect((await request(app).post(`/api/board/library/shares/${V}/decide`).send({})).status).toBe(401);
    expect((await request(app).get(`/api/board/track/library/${V}`)).status).toBe(401);
    expect(librarySeen()).toEqual([]);
  });
});
