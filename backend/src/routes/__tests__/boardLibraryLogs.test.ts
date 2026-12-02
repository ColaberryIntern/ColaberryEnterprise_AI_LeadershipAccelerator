jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockAccess = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(),
  verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: async () => () => undefined }));
jest.mock('../../services/library/libraryAccessService', () => ({ libraryAccessFor: (...a: unknown[]) => mockAccess(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { setLibraryReady } from '../../boot/libraryBoot';
import { sequelize } from '../../config/database';
import { buildEnvelope, sha256Hex } from '../../services/library/libraryHash';
import { fake, fakeSequelize, resetFake } from './fixtures/fakeLibraryDb';

/**
 * LB2.4 safety rule 12 (CC-20261201-hn2n): every log line the Library routes and services write, when they succeed, refuse
 * a request or hit a database error, is collected (console and the process streams). An item text and an email address
 * made up for this test appear in the request, the stored rows and a database error's message, and in no log line.
 */
const TEXT = 'Zebra quill 7731 lighthouse marmalade';
const EMAIL = 'made.up.person@library-log.test';
const ITEM = '11111111-1111-4111-8111-111111111111', V = '22222222-2222-4222-8222-222222222222';
const PROMPT = { type: 'prompt', name: 'Weekly summary', fields: { description: TEXT, expectedOutput: 'A list', example: 'x', whyYouUseIt: 'y' },
  files: [{ path: 'prompt.md', text: `${TEXT}. Reply to ${EMAIL}.` }] };
const SUBMIT = { idempotencyKey: 'key-00000001', share: PROMPT };

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(router);

const lines: string[] = [];
let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  resetFake(); lines.length = 0; setBoardReady(true); setLibraryReady(true);
  const keep = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? String(x))).join(' ')); };
  spies = [
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation(keep)),
    jest.spyOn(process.stdout, 'write').mockImplementation(((c: unknown) => { keep(String(c)); return true; }) as any),
    jest.spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { keep(String(c)); return true; }) as any),
    jest.spyOn(sequelize, 'query').mockImplementation(fakeSequelize.query as any),
    jest.spyOn(sequelize, 'transaction').mockImplementation(fakeSequelize.transaction as any),
  ];
  mockVerifyBoard.mockResolvedValue({ email: EMAIL, sessionId: 's1' });
  mockIdentity.mockResolvedValue({ email: EMAIL, name: 'Made Up', known: true, isApprover: false, sections: ['program'], govMember: false, govProjects: [], agentDomains: [] });
  mockAccess.mockResolvedValue({ role: 'employee', canUse: true, audiences: ['employees', 'employees_and_interns'], unclear: null });
  fake.items = [{ id: ITEM, type: 'prompt', name: 'Weekly summary', owner: EMAIL, audience: 'employees', liveVersionId: V,
    envelope: buildEnvelope(PROMPT as any), submitter: EMAIL }];
  fake.versions = [{ id: V, item_id: ITEM, submitter: EMAIL, key: 'key-00000009', sha256: 'b'.repeat(64), status: 'submitted', name: TEXT, note: TEXT }];
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const H = { Authorization: 'Bearer board.token.x' };
async function everyPath(): Promise<number[]> {
  const s: number[] = [];
  const go = async (r: request.Test) => { s.push((await r).status); };
  await go(request(app).post('/api/board/library/shares').set(H).send(SUBMIT));
  await go(request(app).get('/api/board/library/shares/mine').set(H));
  await go(request(app).get('/api/board/library/items').set(H));
  await go(request(app).get(`/api/board/library/items/${ITEM}`).set(H));
  await go(request(app).post(`/api/board/library/shares/${V}/withdraw`).set(H));
  await go(request(app).get('/api/board/library/me').set(H));
  return s;
}
function expectClean(): void {
  expect(lines.length).toBeGreaterThan(0); // the capture works: something was logged
  for (const line of lines) {
    expect(line).not.toContain(TEXT);
    expect(line.toLowerCase()).not.toContain(EMAIL);
  }
}

describe('Library logs never hold item text or an email (safety rule 12)', () => {
  it('on success, every route logs one JSON line with a correlation id and neither value', async () => {
    expect(await everyPath()).toEqual([201, 200, 200, 200, 200, 200]);
    const json = lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    expect(json.filter((j) => j.outcome === 'success').length).toBe(6);
    for (const j of json) expect(j.correlation_id).toMatch(/^[0-9a-f-]{36}$/);
    expectClean();
  });

  it('on refusals: blocked share, closed gate, daily limit, key conflict, hidden item, bad input', async () => {
    const blocked = { ...SUBMIT, share: { ...PROMPT, files: [{ path: 'prompt.md', text: `${TEXT} token: "ghp_${'a'.repeat(36)}"` }] } };
    expect((await request(app).post('/api/board/library/shares').set(H).send(blocked)).status).toBe(400);
    expect((await request(app).post('/api/board/library/shares').set(H).send({ ...SUBMIT, extra: TEXT })).status).toBe(400);
    fake.count = 5;
    expect((await request(app).post('/api/board/library/shares').set(H).send(SUBMIT)).status).toBe(429);
    fake.versions.push({ id: V, item_id: ITEM, submitter: EMAIL, key: SUBMIT.idempotencyKey, sha256: sha256Hex('other'), status: 'submitted', name: TEXT, note: null });
    expect((await request(app).post('/api/board/library/shares').set(H).send(SUBMIT)).status).toBe(409);
    mockAccess.mockResolvedValue({ role: 'intern', canUse: true, audiences: ['employees_and_interns'], unclear: null });
    expect((await request(app).get(`/api/board/library/items/${ITEM}`).set(H)).status).toBe(404);
    mockAccess.mockResolvedValue({ role: 'unknown', canUse: false, audiences: [], unclear: null });
    expect((await everyPath()).slice(0, 5)).toEqual([409, 409, 409, 409, 409]);
    expectClean();
  });

  it('on errors: a database error whose message holds both values, and a missing table', async () => {
    fake.fail = Object.assign(new Error(`duplicate key (${EMAIL}) for "${TEXT}"`), { name: 'SequelizeDatabaseError', parent: { code: '23505', detail: `${EMAIL} ${TEXT}` } });
    expect(await everyPath()).toEqual([500, 500, 500, 500, 500, 500]);
    setLibraryReady(false, ['library_items is missing']);
    expect(await everyPath()).toEqual([503, 503, 503, 503, 503, 503]);
    expectClean();
  });
});
