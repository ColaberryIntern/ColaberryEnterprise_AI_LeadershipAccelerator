jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockRevoke = jest.fn(), mockAccess = jest.fn(), mockGov = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(),
  verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: (...a: unknown[]) => mockRevoke(...a) } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: (...a: unknown[]) => mockGov(...a) }));
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: async () => (e: unknown) => (String(e).includes('olive') ? 'Olive Other' : undefined) }));
jest.mock('../../services/library/libraryAccessService', () => ({ libraryAccessFor: (...a: unknown[]) => mockAccess(...a) }));

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { libraryRateLimit } from '../board/boardLibraryRoutes';
import { setLibraryReady } from '../../boot/libraryBoot';
import { buildEnvelope, sha256Hex } from '../../services/library/libraryHash';
import { sequelize } from '../../config/database';
import { fake, fakeSequelize, NEW_VERSION, readsContent, resetFake } from './fixtures/fakeLibraryDb';

/**
 * LB2.4 (CC-20261201-hn2n): the Library routes through the REAL board router, requireBoard, libraryRead.ts, librarySubmit.ts
 * and libraryStore.ts. The database is fakeLibraryDb (records every statement); the person's Library access is mocked per
 * kind of person (its real logic is LB2.3's). Proves C10 (never 401/403 after sign-in), C8/T4 (hidden = missing, filter in
 * the query), C18 (own shares only), C9 (same key, other text = 409), T13/T14, the 503 readiness gate, and that every
 * refusal happens before any item content is read.
 */
const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const ALL = ['employees', 'employees_and_interns'], INTERN_AUD = ['employees_and_interns'];
const who = (email: string, o: object = {}) => ({ email, name: 'N', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], ...o });
/** Every kind of person in the permission table, with the access LB2.3 would give them (gate = everyone unless noted). */
const PEOPLE: Record<string, { id: object; access: object }> = {
  libraryApprover: { id: who('ali@example.test', { isApprover: true }), access: { role: 'libraryApprover', canUse: true, audiences: ALL, unclear: null } },
  boardApprover: { id: who('kes@example.test', { isApprover: true }), access: { role: 'boardApprover', canUse: true, audiences: ALL, unclear: null } },
  employee: { id: who('emma@example.test', { sections: ['program'] }), access: { role: 'employee', canUse: true, audiences: ALL, unclear: null } },
  intern: { id: who('ivy@example.test'), access: { role: 'intern', canUse: true, audiences: INTERN_AUD, unclear: null } },
  internWithMgmt: { id: who('ian@example.test', { sections: ['program'] }), access: { role: 'intern', canUse: true, audiences: INTERN_AUD, unclear: null } },
  unclear: { id: who('una@example.test'), access: { role: 'intern', canUse: true, audiences: INTERN_AUD, unclear: 'linked_people' } },
  internGateClosed: { id: who('iris@example.test'), access: { role: 'intern', canUse: false, audiences: [], unclear: null } },
  employeeGateClosed: { id: who('eli@example.test', { sections: ['program'] }), access: { role: 'employee', canUse: false, audiences: [], unclear: null } },
  unknown: { id: who('nobody@example.test', { known: false }), access: { role: 'unknown', canUse: false, audiences: [], unclear: null } },
};
const as = (kind: string) => {
  const p = PEOPLE[kind];
  mockVerifyBoard.mockResolvedValue({ email: (p.id as any).email, sessionId: 's1' });
  mockIdentity.mockResolvedValue(p.id);
  mockAccess.mockResolvedValue({ ...p.access, linked: { clear: true, emails: [], records: {} } });
  return { Authorization: 'Bearer board.token.x' };
};

const OTHER = 'olive.other@example.test';
const ITEM_EMP = '11111111-1111-4111-8111-111111111111', ITEM_ALL = '22222222-2222-4222-8222-222222222222';
const MISSING = '33333333-3333-4333-8333-333333333333', V_OTHER = '44444444-4444-4444-8444-444444444444', V_MINE = '55555555-5555-4555-8555-555555555555';
const PROMPT = { type: 'prompt', name: 'Weekly summary', fields: { description: 'Summarize the week', expectedOutput: 'A short list', example: 'Five bullets',
  whyYouUseIt: 'Saves time' }, files: [{ path: 'prompt.md', text: 'Summarize my week in five bullets.' }] };
const SUBMIT = { idempotencyKey: 'key-00000001', share: PROMPT };
const envelope = (name: string) => buildEnvelope({ type: 'prompt', name, fields: { description: 'x' }, files: [{ path: 'prompt.md', text: `body of ${name}` }] });

const ROUTES: Array<[string, 'get' | 'post', string, object?]> = [
  ['submit', 'post', '/api/board/library/shares', SUBMIT],
  ['mine', 'get', '/api/board/library/shares/mine'],
  ['withdraw', 'post', `/api/board/library/shares/${V_MINE}/withdraw`],
  ['items', 'get', '/api/board/library/items?type=prompt&page=1'],
  ['item', 'get', `/api/board/library/items/${ITEM_ALL}`],
  ['me', 'get', '/api/board/library/me'],
];
const call = (method: 'get' | 'post', url: string, body?: object, headers: Record<string, string> = {}) => {
  const r = request(app)[method](url).set(headers);
  return body ? r.send(body) : r;
};
const contentReads = () => fake.calls.filter((c) => readsContent(c.sql));

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  // Every test here signs in as session s1; the per-minute Library limit (G7) counts per test, not per file.
  libraryRateLimit.resetKey('board:s1');
  jest.clearAllMocks(); resetFake(); setBoardReady(true); setLibraryReady(true);
  spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
  // The real Sequelize object (the models need it), with its two entry points answered by the recording fake.
  spies.push(jest.spyOn(sequelize, 'query').mockImplementation(fakeSequelize.query as any), jest.spyOn(sequelize, 'transaction').mockImplementation(fakeSequelize.transaction as any));
  mockGov.mockResolvedValue({ scope: 'none', contracts: [] });
  fake.items = [
    { id: ITEM_EMP, type: 'prompt', name: 'Staff only', owner: OTHER, audience: 'employees', liveVersionId: V_OTHER, envelope: envelope('Staff only'), submitter: OTHER },
    { id: ITEM_ALL, type: 'prompt', name: 'For all', owner: OTHER, audience: 'employees_and_interns', liveVersionId: V_OTHER, envelope: envelope('For all'), submitter: OTHER },
  ];
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

describe('mount order', () => {
  it('the Library router is mounted after requireBoard and before the board error and 404 handlers', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'boardRoutes.ts'), 'utf8');
    const auth = src.indexOf("router.use('/api/board', whenReady, requireBoard)"), lib = src.indexOf('router.use(libraryRoutes)');
    const errors = src.indexOf("router.use('/api/board', (err: unknown");
    expect(auth).toBeGreaterThan(0); expect(lib).toBeGreaterThan(auth); expect(errors).toBeGreaterThan(lib);
  });
});

describe('no token: requireBoard answers first, before any Library code or query', () => {
  // One argument per row: rows of different lengths would make jest pass its `done` callback as the body.
  it.each(ROUTES.map((r) => [r[0], r] as const))('%s', async (_n, [, method, url, body]) => {
    const r = await call(method, url, body);
    expect(r.status).toBe(401);
    expect(mockAccess).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
  });
});

describe('C10: every route x every kind of person: never 401 or 403, and the board stays signed in', () => {
  const kinds = Object.keys(PEOPLE);
  it.each(kinds)('%s', async (kind) => {
    for (const [name, method, url, body] of ROUTES) {
      fake.calls = []; fake.count = 0;
      fake.versions = [{ id: V_MINE, item_id: ITEM_ALL, submitter: (PEOPLE[kind].id as any).email, key: 'k-other-1', sha256: 'b'.repeat(64), status: 'submitted', name: 'Mine', note: null }];
      const r = await call(method, url, body, as(kind));
      expect([name, r.status]).not.toEqual([name, 401]);
      expect([name, r.status]).not.toEqual([name, 403]);
      expect(JSON.stringify(r.body)).not.toContain(OTHER);
      const closed = !(PEOPLE[kind].access as any).canUse;
      if (closed && name !== 'me') {
        expect([name, r.status, r.body.error_class]).toEqual([name, 409, 'LibraryClosed']);
        expect(contentReads()).toEqual([]); // the gate refuses before any item content is read
      } else {
        expect([name, r.status]).toEqual([name, name === 'submit' ? 201 : 200]);
      }
    }
    const me = await request(app).get('/api/board/me').set(as(kind));
    expect(me.status).toBe(200);
    expect(mockRevoke).not.toHaveBeenCalled();
  });
});

describe('wrong person and wrong audience', () => {
  it('an intern asking for an employee-only item gets the same 404 as a missing item; only the filtered query ran', async () => {
    const hidden = await request(app).get(`/api/board/library/items/${ITEM_EMP}`).set(as('intern'));
    const missing = await request(app).get(`/api/board/library/items/${MISSING}`).set(as('intern'));
    const malformed = await request(app).get('/api/board/library/items/not-an-id').set(as('intern'));
    for (const r of [hidden, missing, malformed]) expect(r.status).toBe(404);
    const strip = (b: any) => ({ ...b, correlationId: undefined });
    expect(strip(hidden.body)).toEqual(strip(missing.body));
    expect(strip(malformed.body)).toEqual(strip(missing.body));
    for (const c of contentReads()) {
      expect(c.sql).toContain("v.status = 'approved' AND v.approved_audience IN (:libraryAudiences)");
      expect(c.replacements.libraryAudiences).toEqual(INTERN_AUD);
    }
  });

  it('an employee reads the employee-only item, with the author by name and no email', async () => {
    const r = await request(app).get(`/api/board/library/items/${ITEM_EMP}`).set(as('employee'));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: ITEM_EMP, author: 'Olive Other', files: [{ path: 'prompt.md', text: 'body of Staff only' }] });
    expect(JSON.stringify(r.body)).not.toContain('@');
  });

  it('Global for an intern lists only items for interns; for an employee, both', async () => {
    const i = await request(app).get('/api/board/library/items').set(as('intern'));
    const e = await request(app).get('/api/board/library/items').set(as('employee'));
    expect(i.body.items.map((x: any) => x.id)).toEqual([ITEM_ALL]);
    expect(e.body.items.map((x: any) => x.id).sort()).toEqual([ITEM_EMP, ITEM_ALL]);
    expect(JSON.stringify([i.body, e.body])).not.toContain('@');
  });

  it('my shares reads only the signed-in person\'s rows (C18), with the reason for their own sent-back share', async () => {
    fake.versions = [
      { id: V_MINE, item_id: ITEM_ALL, submitter: 'emma@example.test', key: 'k-emma-001', sha256: 'b'.repeat(64), status: 'sent_back', name: 'Mine', note: 'Add an example' },
      { id: V_OTHER, item_id: ITEM_ALL, submitter: OTHER, key: 'k-olive-01', sha256: 'c'.repeat(64), status: 'rejected', name: 'Theirs', note: 'Private reason' },
    ];
    const r = await request(app).get('/api/board/library/shares/mine').set(as('employee'));
    expect(r.body.shares).toEqual([expect.objectContaining({ id: V_MINE, status: 'sent_back', reason: 'Add an example' })]);
    expect(JSON.stringify(r.body)).not.toContain('Private reason');
    expect(fake.calls.find((c) => c.sql.includes('v.submitter_email = :me'))!.replacements).toEqual({ me: 'emma@example.test' });
  });

  it('withdrawing someone else\'s share is the same 404 as a missing one, and nothing is written', async () => {
    fake.versions = [{ id: V_OTHER, item_id: ITEM_ALL, submitter: OTHER, key: 'k-olive-01', sha256: 'c'.repeat(64), status: 'submitted', name: 'Theirs', note: null }];
    const theirs = await request(app).post(`/api/board/library/shares/${V_OTHER}/withdraw`).set(as('employee'));
    const missing = await request(app).post(`/api/board/library/shares/${MISSING}/withdraw`).set(as('employee'));
    expect([theirs.status, missing.status]).toEqual([404, 404]);
    expect({ ...theirs.body, correlationId: 0 }).toEqual({ ...missing.body, correlationId: 0 });
    expect(fake.calls.filter((c) => /^\s*(UPDATE|INSERT)/.test(c.sql))).toEqual([]);
  });

  it('a share naming an item the person cannot see (C5) is the normal 404; one they can see is a new version of it', async () => {
    const hidden = await request(app).post('/api/board/library/shares').set(as('intern')).send({ ...SUBMIT, itemId: ITEM_EMP });
    expect([hidden.status, hidden.body.error_class]).toEqual([404, 'NotFound']);
    expect(fake.calls.some((c) => c.sql.includes('INSERT'))).toBe(false);
    const seen = await request(app).post('/api/board/library/shares').set(as('intern')).send({ idempotencyKey: 'key-00000002', itemId: ITEM_ALL, share: { ...PROMPT, name: 'For all' } });
    expect([seen.status, seen.body.itemId]).toEqual([201, ITEM_ALL]);
  });

  it('an update under a new name is 409 NameChanged (G3), and nothing is inserted', async () => {
    const r = await request(app).post('/api/board/library/shares').set(as('intern')).send({ ...SUBMIT, itemId: ITEM_ALL });
    expect([r.status, r.body.error_class]).toEqual([409, 'NameChanged']);
    expect(fake.calls.some((c) => c.sql.includes('INSERT'))).toBe(false);
  });

  it('a new item named like another person\'s item (G2) is 409 NameTaken only when the sharer can see that item (C8)', async () => {
    const named = (key: string, name: string) => ({ idempotencyKey: key, share: { ...PROMPT, name } });
    const employee = await request(app).post('/api/board/library/shares').set(as('employee')).send(named('key-00000003', 'STAFF ONLY'));
    expect([employee.status, employee.body.error_class]).toEqual([409, 'NameTaken']);
    expect(JSON.stringify(employee.body)).not.toContain(ITEM_EMP);
    expect(fake.calls.some((c) => c.sql.includes('INSERT'))).toBe(false);
    const intern = await request(app).post('/api/board/library/shares').set(as('intern')).send(named('key-00000004', 'Staff only'));
    expect(intern.status).toBe(201);
  });
});

describe('submit: the server check, the key and the daily limit', () => {
  it('the server runs its own check whatever the board sent: a secret is 400 ShareBlocked and nothing is queried', async () => {
    const bad = { ...PROMPT, files: [{ path: 'prompt.md', text: `Use token: "ghp_${'a'.repeat(36)}"` }] };
    const r = await request(app).post('/api/board/library/shares').set(as('employee')).send({ ...SUBMIT, share: bad, boardCheck: { blocked: false, findings: [] } });
    expect([r.status, r.body.error_class]).toEqual([400, 'ShareBlocked']);
    expect(r.body.findings).toEqual(expect.arrayContaining([expect.objectContaining({ rule: 'secret_github_token' })]));
    expect(JSON.stringify(r.body)).not.toContain('ghp_');
    expect(fake.calls).toEqual([]);
  });

  it('a clean share the board called blocked is saved with the server\'s own result', async () => {
    const r = await request(app).post('/api/board/library/shares').set(as('employee')).send({ ...SUBMIT, boardCheck: { blocked: true } });
    expect([r.status, r.body.versionId, r.body.check]).toEqual([201, NEW_VERSION, { blocked: false, findings: [] }]);
  });

  it('the sixth share in a Central day is 429 DailyLimit, and a retry of an accepted share still answers 200', async () => {
    fake.count = 5;
    const sixth = await request(app).post('/api/board/library/shares').set(as('employee')).send(SUBMIT);
    expect([sixth.status, sixth.body.error_class, sixth.body.limit]).toEqual([429, 'DailyLimit', 5]);
    const sha = sha256Hex(buildEnvelope(PROMPT as any));
    fake.versions = [{ id: V_MINE, item_id: ITEM_ALL, submitter: 'emma@example.test', key: SUBMIT.idempotencyKey, sha256: sha, status: 'submitted', name: 'x', note: null }];
    const retry = await request(app).post('/api/board/library/shares').set(as('employee')).send(SUBMIT);
    expect([retry.status, retry.body.versionId, retry.body.replayed]).toEqual([200, V_MINE, true]);
    expect(fake.calls.some((c) => c.sql.includes('INSERT'))).toBe(false);
  });

  it('the same key with different form text is 409 IdempotencyConflict, even with the same files (C9)', async () => {
    const sha = sha256Hex(buildEnvelope(PROMPT as any));
    fake.versions = [{ id: V_MINE, item_id: ITEM_ALL, submitter: 'emma@example.test', key: SUBMIT.idempotencyKey, sha256: sha, status: 'submitted', name: 'x', note: null }];
    const changed = { ...PROMPT, fields: { ...PROMPT.fields, whyYouUseIt: 'A different reason' } };
    const r = await request(app).post('/api/board/library/shares').set(as('employee')).send({ ...SUBMIT, share: changed });
    expect([r.status, r.body.error_class]).toEqual([409, 'IdempotencyConflict']);
    expect(fake.calls.some((c) => c.sql.includes('INSERT'))).toBe(false);
  });

  it.each([
    ['no key', { share: PROMPT }], ['a short key', { ...SUBMIT, idempotencyKey: 'short' }], ['an unknown type', { ...SUBMIT, share: { ...PROMPT, type: 'agent' } }],
    ['an extra field', { ...SUBMIT, owner: 'x' }], ['21 files', { ...SUBMIT, share: { ...PROMPT, files: Array.from({ length: 21 }, (_, i) => ({ path: `f${i}.md`, text: 'x' })) } }],
    ['a malformed itemId', { ...SUBMIT, itemId: 'nope' }], ['text that is not a string', { ...SUBMIT, share: { ...PROMPT, files: [{ path: 'prompt.md', text: 5 }] } }],
  ])('bad input (%s) is 400 Invalid before access or the database', async (_w, body) => {
    const r = await request(app).post('/api/board/library/shares').set(as('employee')).send(body);
    expect([r.status, r.body.error_class]).toEqual([400, 'Invalid']);
    expect(mockAccess).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
  });

  it('a body over the Library limit is 413 TooLarge from its size, before validation, access or the database', async () => {
    const big = { ...SUBMIT, share: { ...PROMPT, files: [{ path: 'prompt.md', text: 'x'.repeat(900 * 1024) }] } };
    const r = await request(app).post('/api/board/library/shares').set(as('employee')).send(big);
    expect([r.status, r.body.error_class]).toEqual([413, 'TooLarge']);
    expect(mockAccess).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
  });

  it('bad Global queries are 400 Invalid', async () => {
    for (const q of ['type=agent', 'page=0', 'page=abc', 'extra=1']) {
      const r = await request(app).get(`/api/board/library/items?${q}`).set(as('employee'));
      expect([q, r.status, r.body.error_class]).toEqual([q, 400, 'Invalid']);
    }
  });
});

describe('readiness and failures', () => {
  it('a missing Library table: every Library route is 503 with no query, and the other board routes still work', async () => {
    setLibraryReady(false, ['library_items is missing']);
    for (const [name, method, url, body] of ROUTES) {
      const r = await call(method, url, body, as('employee'));
      expect([name, r.status, r.body.error_class]).toEqual([name, 503, 'LibraryUnavailable']);
    }
    expect(fake.calls).toEqual([]);
    expect(mockAccess).not.toHaveBeenCalled();
    expect((await request(app).get('/api/board/me').set(as('employee'))).status).toBe(200);
    expect((await request(app).get('/api/board/gov').set(as('employee'))).status).toBe(200);
  });

  it.each([
    ['a table dropped at run time (42P01)', '42P01', 503, 'LibraryUnavailable'],
    ['a lock wait timeout (55P03)', '55P03', 503, 'LibraryBusy'],
    ['a statement timeout (57014)', '57014', 503, 'LibraryBusy'],
    ['any other database error', '23502', 500, 'LibraryFailed'],
  ])('%s on every route that reads the database', async (_w, code, status, errorClass) => {
    fake.fail = Object.assign(new Error(`detail with ${OTHER}`), { name: 'SequelizeDatabaseError', parent: { code } });
    for (const [name, method, url, body] of ROUTES) {
      const r = await call(method, url, body, as('employee'));
      expect([name, r.status, r.body.error_class]).toEqual([name, status, errorClass]);
      expect(JSON.stringify(r.body)).not.toContain(OTHER);
    }
  });

  it('an unknown Library path is the same 404, and the correlation id the board sent comes back', async () => {
    const cid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const r = await request(app).get('/api/board/library/nope').set({ ...as('employee'), 'X-Correlation-ID': cid });
    expect([r.status, r.body.error_class, r.body.correlationId, r.headers['x-correlation-id']]).toEqual([404, 'NotFound', cid, cid]);
    const made = await request(app).get('/api/board/library/me').set({ ...as('employee'), 'X-Correlation-ID': 'not a uuid' });
    expect(made.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('answerFor: the tool-standard refusals (2026-12-03, CC-20261201-hn2n)', () => {
  // Imported here so this block reads on its own; the router above already loaded the module.
  const { answerFor } = require('../board/boardLibraryRoutes') as typeof import('../board/boardLibraryRoutes');
  const { LibraryRefused, LIBRARY_ERROR_CLASSES } = require('../../services/library/libraryRead') as typeof import('../../services/library/libraryRead');
  it.each([['FieldsMissing', 400], ['NameInvalid', 400], ['NameChanged', 409], ['NameTaken', 409], ['TooFast', 429], ['DailyLimit', 429], ['ShareBlocked', 400]] as const)(
    '%s is answered with %i and its own class', (cls, status) => {
      const a = answerFor(new LibraryRefused(cls, 'x'));
      expect([a.status, a.errorClass]).toEqual([status, cls]);
    });
  it('the fixed class list has 23 entries, the four new ones included', () => {
    expect(LIBRARY_ERROR_CLASSES).toHaveLength(23);
    expect(LIBRARY_ERROR_CLASSES).toEqual(expect.arrayContaining(['FieldsMissing', 'NameInvalid', 'NameChanged', 'TooFast']));
  });
});
