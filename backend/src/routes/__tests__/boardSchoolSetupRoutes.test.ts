jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../campusRoutes', () => ({
  logFailure: jest.fn(),
  sendValidated: (res: any, schema: any, body: any) => { schema.parse(body); res.json(body); },
}));
const mockQuery = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import express from 'express';
import request from 'supertest';
import { schoolSetupRoutes } from '../board/boardSchoolSetupRoutes';
import { classify, sqlSetupStore, SETUP_CHECKS, type SetupCheck, type SetupStore, type StudentSignals, type GridState } from '../../services/board/schoolSetup';

/** SE1.7 (CC-20261205-sch1): setup status and the staff batch grid. */
const NOW = new Date('2026-12-05T20:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400e3);
const allOk = (): SetupCheck[] => SETUP_CHECKS.map((id) => ({ id, ok: true }));

describe('classify: exactly one state per student, first match wins', () => {
  const base: StudentSignals = { setupPosted: true, setupAllOk: true, lastCompletedAt: daysAgo(1), openQuestions: 0 };
  const table: Array<[string, Partial<StudentSignals>, GridState]> = [
    ['active this week', {}, 'set_up'],
    ['exactly 7 days ago is still active', { lastCompletedAt: daysAgo(7) }, 'set_up'],
    ['7 days and a minute is quiet', { lastCompletedAt: new Date(daysAgo(7).getTime() - 60e3) }, 'quiet'],
    ['set up but never completed a card', { lastCompletedAt: null }, 'quiet'],
    ['a failing check', { setupAllOk: false }, 'stuck'],
    ['setup never posted', { setupPosted: false, setupAllOk: false, lastCompletedAt: null }, 'not_started'],
    ['open #support question beats everything', { setupPosted: false, setupAllOk: false, openQuestions: 1 }, 'help'],
    ['open question while active', { openQuestions: 2 }, 'help'],
  ];
  it.each(table)('%s', (_name, over, want) => { expect(classify({ ...base, ...over }, NOW)).toBe(want); });
});

function memStore(): SetupStore & { saved: Map<string, SetupCheck[]> } {
  const saved = new Map<string, SetupCheck[]>();
  const roster = [{ id: 'e-ada', full_name: 'Ada' }, { id: 'e-ben', full_name: 'Ben' }, { id: 'e-cy', full_name: 'Cy' }, { id: 'e-dee', full_name: 'Dee' }, { id: 'e-eve', full_name: 'Eve' }];
  saved.set('e-ada', allOk()); saved.set('e-ben', allOk()); saved.set('e-dee', allOk());
  saved.set('e-cy', allOk().map((c) => (c.id === 'node' ? { ...c, ok: false } : c)));
  return {
    saved,
    async upsert(e, _c, checks) { saved.set(e, checks); },
    async roster(c) { return c === 'c1' ? roster : []; },
    async setups(ids) { return ids.filter((i) => saved.has(i)).map((i) => ({ enrollment_id: i, checks: saved.get(i)! })); },
    async lastCompleted() { return [{ enrollment_id: 'e-ada', last: daysAgo(2) }, { enrollment_id: 'e-ben', last: daysAgo(20) }]; },
    async openQuestions() { return [{ enrollment_id: 'e-dee', n: '1' }]; },
  };
}

const STUDENT = { email: 'ada@example.com', name: 'Ada', known: false, isApprover: false, staff: false, student: { enrollmentId: 'e-ada', cohortId: 'c1', activeProjectId: null } };
const STAFF = { email: 'jordan@colaberry.com', name: 'Jordan', known: true, isApprover: false, staff: true };
function appFor(store: SetupStore, who: object) {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).board = who; next(); });
  app.use(schoolSetupRoutes(store, () => NOW));
  return app;
}

describe('GET /api/board/school/grid', () => {
  it('maps each student of the batch to exactly one state, help first, with counts', async () => {
    const r = await request(appFor(memStore(), STAFF)).get('/api/board/school/grid?cohortId=c1');
    expect(r.status).toBe(200);
    expect(r.body.students.map((s: { name: string; state: string }) => [s.name, s.state])).toEqual([
      ['Dee', 'help'], ['Eve', 'not_started'], ['Cy', 'stuck'], ['Ben', 'quiet'], ['Ada', 'set_up']]);
    expect(r.body.students.find((s: { name: string }) => s.name === 'Cy').failedChecks).toEqual(['node']);
    expect(r.body.counts).toEqual({ help: 1, not_started: 1, stuck: 1, quiet: 1, set_up: 1 });
  });
  it('a student gets 403; a bad or missing cohortId is 400; an empty batch is an empty grid; a store failure is 500', async () => {
    expect((await request(appFor(memStore(), STUDENT)).get('/api/board/school/grid?cohortId=c1')).status).toBe(403);
    expect((await request(appFor(memStore(), STAFF)).get('/api/board/school/grid')).status).toBe(400);
    expect((await request(appFor(memStore(), STAFF)).get('/api/board/school/grid?cohortId=a%27b')).status).toBe(400);
    expect((await request(appFor(memStore(), STAFF)).get('/api/board/school/grid?cohortId=c9')).body.students).toEqual([]);
    const broken = memStore(); broken.roster = async () => { throw new Error('db down'); };
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = await request(appFor(broken, STAFF)).get('/api/board/school/grid?cohortId=c1');
    expect(f.status).toBe(500); expect(JSON.stringify(f.body)).not.toContain('db down');
    spy.mockRestore();
  });
});

describe('POST /api/board/school/setup', () => {
  it('saves the six checks for the student\'s own enrollment; the same post twice leaves the same row', async () => {
    const store = memStore(); store.saved.delete('e-ada');
    const app = appFor(store, STUDENT);
    const body = { checks: allOk().map((c) => (c.id === 'git' ? { ...c, ok: false, detail: 'git not found on PATH' } : c)) };
    expect((await request(app).post('/api/board/school/setup').send(body)).body).toEqual({ saved: true, allOk: false });
    const first = JSON.stringify(store.saved.get('e-ada'));
    await request(app).post('/api/board/school/setup').send(body).expect(200);
    expect(JSON.stringify(store.saved.get('e-ada'))).toBe(first);
    expect(store.saved.size).toBe(4); // the fixture's 3 others + this student, still one row each
  });
  it('400 unless all six checks are present exactly once; a non-student gets 401', async () => {
    const app = appFor(memStore(), STUDENT);
    for (const checks of [allOk().slice(0, 5), [...allOk().slice(0, 5), { id: 'vscode', ok: true }], [...allOk().slice(0, 5), { id: 'docker', ok: true }]]) {
      expect((await request(app).post('/api/board/school/setup').send({ checks })).status).toBe(400);
    }
    expect((await request(appFor(memStore(), STAFF)).post('/api/board/school/setup').send({ checks: allOk() })).status).toBe(401);
  });
});

describe('sqlSetupStore', () => {
  beforeEach(() => mockQuery.mockReset().mockResolvedValue([]));
  it('upsert is one INSERT ... ON CONFLICT (enrollment_id) DO UPDATE', async () => {
    await sqlSetupStore.upsert('e1', 'c1', allOk());
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(enrollment_id\) DO UPDATE SET/);
  });
  it('open questions are only open QUESTIONS in that batch\'s #support room', async () => {
    await sqlSetupStore.openQuestions('c1');
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/r\.slug = :slug AND m\.kind = 'question' AND m\.question_status = 'open' AND m\.deleted_at IS NULL/);
    expect(opts.replacements).toEqual({ slug: 'support-c1' });
  });
  it('the roster is the batch\'s active, non-guest enrollments', async () => {
    await sqlSetupStore.roster('c1');
    expect(mockQuery.mock.calls[0][0]).toMatch(/cohort_id = :c AND status = 'active'\s+AND \(tier IS NULL OR tier <> 'guest'\)/);
  });
});
