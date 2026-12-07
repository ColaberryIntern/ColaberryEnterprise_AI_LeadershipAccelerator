jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../campusRoutes', () => ({
  logFailure: jest.fn(),
  sendValidated: (res: any, schema: any, body: any) => { schema.parse(body); res.json(body); },
}));

import express from 'express';
import request from 'supertest';
import { schoolLibraryRoutes } from '../board/boardSchoolLibraryRoutes';
import type { GlobalStatus, SchoolLibraryStore, SchoolShareRow } from '../../services/board/schoolLibrary';

/**
 * SE1.6 (CC-20261205-sch1): the SYNAPSE School Library through real Express routing. The REAL safety check (checkShare)
 * and envelope hash run; the store is in memory with the SQL's own rules (visibility, conditional transitions).
 */
function memStore(): SchoolLibraryStore & { rows: Array<SchoolShareRow & { idempotency_key: string; withdrawn: boolean }> } {
  const rows: Array<SchoolShareRow & { idempotency_key: string; withdrawn: boolean }> = [];
  const visible = (r: (typeof rows)[number], cohort: string | null) => !r.withdrawn && (r.cohort_id === cohort || r.global_status === 'approved');
  return {
    rows,
    async insert(r) {
      if (rows.some((x) => x.submitter_enrollment_id === r.submitter_enrollment_id && x.idempotency_key === r.idempotency_key)) return null;
      const id = `0000000${rows.length + 1}-0000-4000-8000-000000000000`;
      rows.push({ ...r, id, decided_by: null, created_at: '2026-12-05T20:00:00.000Z', withdrawn: false });
      return id;
    },
    async byKey(e, k) { return rows.find((x) => x.submitter_enrollment_id === e && x.idempotency_key === k) ?? null; },
    async visible(cohort) { return rows.filter((r) => visible(r, cohort)); },
    async visibleOne(id, cohort) { return rows.find((r) => r.id === id && visible(r, cohort)) ?? null; },
    async pending() { return rows.filter((r) => !r.withdrawn && r.global_status === 'pending'); },
    async transition(id, from, to, sha, by) {
      const r = rows.find((x) => x.id === id && x.sha256 === sha && from.includes(x.global_status) && !x.withdrawn);
      if (!r) return false;
      r.global_status = to as GlobalStatus; r.decided_by = by; return true;
    },
  };
}

const student = (enrollmentId: string, cohortId: string | null) => ({ email: `${enrollmentId}@example.com`, name: enrollmentId, known: false, isApprover: false,
  sections: [], govMember: false, govProjects: [], agentDomains: [], staff: false, student: { enrollmentId, cohortId, activeProjectId: null } });
const MENTOR = { email: 'mentor@colaberry.com', name: 'Mentor', known: true, isApprover: false, sections: ['dashboard'], staff: true };
const ALI = { email: 'ali@colaberry.com', name: 'Ali', known: true, isApprover: true, sections: [], staff: true };
const ADA = student('enr-ada', 'c1'), CY = student('enr-cy', 'c1'), BEN = student('enr-ben', 'c2');

function appFor(store: SchoolLibraryStore) {
  let who: object = ADA;
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use((req, _res, next) => { (req as any).board = who; next(); });
  app.use(schoolLibraryRoutes({ store, deciderRole: async (i) => (i.isApprover ? 'approver' : i.email === MENTOR.email ? 'mentor' : null) }));
  return { app, as: (w: object) => { who = w; return request(app); } };
}

const prompt = (name: string, text = 'Summarize the meeting notes into three decisions and their owners.') => ({
  type: 'prompt', name, files: [{ path: 'prompt.md', text }],
  fields: { description: 'Turns notes into decisions', expectedOutput: 'Three bullets', example: 'Weekly sync notes', whyYouUseIt: 'Saves an hour' },
});
const shareBody = (over: object = {}) => ({ idempotencyKey: 'key-00000001', scope: 'batch', share: prompt('Meeting decisions'), ...over });

describe('sharing', () => {
  it('a batch share goes live for the student\'s own cohort only, never another batch', async () => {
    const store = memStore(); const { as } = appFor(store);
    const r = await as(ADA).post('/api/board/school/library/shares').send(shareBody());
    expect(r.status).toBe(201); expect(r.body).toMatchObject({ globalStatus: 'none', replayed: false });
    expect((await as(CY).get('/api/board/school/library')).body.shares.map((s: { name: string }) => s.name)).toEqual(['Meeting decisions']);
    expect((await as(BEN).get('/api/board/school/library')).body.shares).toEqual([]);
    expect((await as(BEN).get(`/api/board/school/library/shares/${r.body.id}`)).status).toBe(404);
    const mine = await as(CY).get(`/api/board/school/library/shares/${r.body.id}`);
    expect(mine.status).toBe(200); expect(JSON.parse(mine.body.envelope).files[0].path).toBe('prompt.md');
  });

  it('a share carrying an API key is refused 422 with the rule and line, never the key itself, and nothing is stored', async () => {
    const store = memStore(); const { as } = appFor(store);
    const key = 'sk-ant-api03-' + 'A1b2C3d4E5f6G7h8'.repeat(6);
    const r = await as(ADA).post('/api/board/school/library/shares').send(shareBody({ share: prompt('Leaky', `Use this key: ${key}`) }));
    expect(r.status).toBe(422); expect(r.body.error_class).toBe('Blocked');
    expect(r.body.findings).toEqual(expect.arrayContaining([expect.objectContaining({ rule: 'secret_anthropic_key', file: 'prompt.md', level: 'block' })]));
    expect(JSON.stringify(r.body)).not.toContain(key.slice(0, 20));
    expect(store.rows).toHaveLength(0);
  });

  it('an email address is a warning, not a block: the share goes live and the warning comes back', async () => {
    const { as } = appFor(memStore());
    const r = await as(ADA).post('/api/board/school/library/shares').send(shareBody({ share: prompt('Ask me', 'Questions? Write to ada.lovelace@example.com any time.') }));
    expect(r.status).toBe(201); expect(r.body.warnings.map((w: { rule: string }) => w.rule)).toContain('email');
  });

  it('idempotent: the same key and content replays the first share; the same key with other content is a conflict', async () => {
    const store = memStore(); const { as } = appFor(store);
    const a = await as(ADA).post('/api/board/school/library/shares').send(shareBody());
    const b = await as(ADA).post('/api/board/school/library/shares').send(shareBody());
    expect([a.status, b.status]).toEqual([201, 200]); expect(b.body).toMatchObject({ id: a.body.id, replayed: true });
    const c = await as(ADA).post('/api/board/school/library/shares').send(shareBody({ share: prompt('Something else') }));
    expect(c.status).toBe(409); expect(c.body.error_class).toBe('IdempotencyConflict');
    expect(store.rows).toHaveLength(1);
  });

  it('malformed bodies are 400; a student with no batch yet gets 409 NoBatch; a non-student gets 401 access_ended', async () => {
    const { as } = appFor(memStore());
    for (const body of [{}, shareBody({ scope: 'everyone' }), shareBody({ extra: 1 }), shareBody({ idempotencyKey: 'x' })]) {
      expect((await as(ADA).post('/api/board/school/library/shares').send(body)).status).toBe(400);
    }
    expect((await as(student('enr-new', null)).post('/api/board/school/library/shares').send(shareBody())).body.error_class).toBe('NoBatch');
    expect((await as(MENTOR).post('/api/board/school/library/shares').send(shareBody())).status).toBe(401);
  });
});

describe('Global: mentors decide, Ali can reverse, students cannot', () => {
  async function pendingShare() {
    const store = memStore(); const ctx = appFor(store);
    const r = await ctx.as(ADA).post('/api/board/school/library/shares').send(shareBody({ scope: 'global' }));
    expect(r.body.globalStatus).toBe('pending');
    return { ...ctx, store, id: r.body.id as string, sha: store.rows[0].sha256 };
  }

  it('pending is batch-only until a mentor approves; then every school student sees it as Global; Ali\'s reverse removes it', async () => {
    const { as, id, sha } = await pendingShare();
    expect((await as(BEN).get('/api/board/school/library')).body.shares).toEqual([]);
    const queue = await as(MENTOR).get('/api/board/school/library/pending');
    expect(queue.status).toBe(200); expect(queue.body.shares[0]).toMatchObject({ id, sha256: sha }); expect(queue.body.shares[0].envelope).toContain('prompt.md');
    expect((await as(MENTOR).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'approve', sha256: sha })).body.globalStatus).toBe('approved');
    expect((await as(BEN).get('/api/board/school/library')).body.shares).toEqual([expect.objectContaining({ id, scope: 'global' })]);
    expect((await as(ALI).post(`/api/board/school/library/shares/${id}/reverse`).send({ current: 'approved', sha256: sha })).body.globalStatus).toBe('reversed');
    expect((await as(BEN).get('/api/board/school/library')).body.shares).toEqual([]);
    expect((await as(CY).get('/api/board/school/library')).body.shares).toHaveLength(1); // still live for the batch
  });

  it('a student calling decide or the queue gets 403 (still signed in); a mentor cannot reverse; nothing changes', async () => {
    const { as, id, sha, store } = await pendingShare();
    for (const who of [ADA, CY, BEN]) {
      expect((await as(who).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'approve', sha256: sha })).status).toBe(403);
    }
    expect((await as(ADA).get('/api/board/school/library/pending')).status).toBe(403);
    await as(MENTOR).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'reject', sha256: sha }).expect(200);
    expect((await as(MENTOR).post(`/api/board/school/library/shares/${id}/reverse`).send({ current: 'rejected', sha256: sha })).status).toBe(403);
    expect(store.rows[0].global_status).toBe('rejected');
    expect((await as(ALI).post(`/api/board/school/library/shares/${id}/reverse`).send({ current: 'rejected', sha256: sha })).body.globalStatus).toBe('approved');
  });

  it('a decision on a stale sha256 or an already-decided share is 409 Stale: two deciders at once, exactly one wins', async () => {
    const { as, id, sha } = await pendingShare();
    expect((await as(MENTOR).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'approve', sha256: 'f'.repeat(64) })).status).toBe(409);
    const [a, b] = await Promise.all([
      as(MENTOR).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'approve', sha256: sha }),
      as(ALI).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'reject', sha256: sha }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  // IC2.2 (2026-12-07 internship call: the Global share queue on the staff Enterprise page): Ali, as the board approver,
  // decides from the same queue a mentor sees, and the approved share is in every school student's Global list.
  it('an approver (Ali) reads the queue and approves; the share then shows as Global to another batch', async () => {
    const { as, id, sha } = await pendingShare();
    expect((await as(ALI).get('/api/board/school/library/pending')).body.shares.map((s: { id: string }) => s.id)).toEqual([id]);
    expect((await as(ALI).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'approve', sha256: sha })).body).toEqual({ id, globalStatus: 'approved' });
    expect((await as(BEN).get('/api/board/school/library')).body.shares).toEqual([expect.objectContaining({ id, scope: 'global', globalStatus: 'approved' })]);
    expect((await as(ALI).get('/api/board/school/library/pending')).body.shares).toEqual([]); // it has left the queue
  });

  it('deciding twice leaves one decision (the second is 409, the state unchanged); a malformed id is 404, an unknown one 409', async () => {
    const { as, id, sha, store } = await pendingShare();
    await as(ALI).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'approve', sha256: sha }).expect(200);
    const again = await as(ALI).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'reject', sha256: sha });
    expect(again.status).toBe(409); expect(again.body.error_class).toBe('Stale');
    expect(store.rows[0].global_status).toBe('approved');
    expect((await as(ALI).post('/api/board/school/library/shares/not-a-uuid/decide').send({ decision: 'approve', sha256: sha })).status).toBe(404);
    // A well-formed id with no pending share is 409 Stale: the queue page's answer is the same either way (reload; it is gone).
    expect((await as(ALI).post('/api/board/school/library/shares/99999999-9999-4999-8999-999999999999/decide').send({ decision: 'approve', sha256: sha })).status).toBe(409);
    expect((await as(ALI).post(`/api/board/school/library/shares/${id}/decide`).send({ decision: 'maybe', sha256: sha })).status).toBe(400);
  });

  it('a store failure is a 500 with one sentence, never the error text', async () => {
    const store = memStore(); store.visible = async () => { throw new Error('db down'); };
    const r = await appFor(store).as(ADA).get('/api/board/school/library');
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('db down');
  });
});
