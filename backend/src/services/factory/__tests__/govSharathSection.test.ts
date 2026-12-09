/**
 * GV2.2 Sharath's Gov Contracts section: who may open it (the REAL requireSection with signed tokens), the four lists
 * (needs oldest first, packages at the review point, filings this week in Central, results to record), and answering a
 * need once (twice = one answer, two at once = one claim, a failed answer releases its claim).
 */

const fakes: { section: any; answer: any } = { section: null, answer: null };
jest.mock('../govSharathSectionData', () => ({
  sectionDeps: () => fakes.section,
  answerDeps: () => fakes.answer,
}));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import adminRouter from '../../../routes/admin/govSharathSectionRoutes';
import boardRouter from '../../../routes/board/boardGovSectionRoutes';
import {
  answerSectionNeed, buildGovSection, centralWeek, filingsThisWeek, packagesAtReview, resultsToRecord, sortNeedsOldestFirst,
  type AnswerDeps, type SectionContract, type SectionDeps, type SectionNeed,
} from '../govSharathSection';
import { adminAllowedSections } from '../../../middlewares/authMiddleware';
import type { HumanNeed } from '../proposal/proposalReviewTypes';

const P1 = '11111111-2222-4333-8444-555555555551';
const P2 = '11111111-2222-4333-8444-555555555552';
// Tuesday 2026-12-08 15:40 UTC = 9:40 AM CT. This week in Central: Dec 8 .. Sun Dec 13.
const NOW = Date.parse('2026-12-08T15:40:00Z');

const need = (key: string, extra: Partial<HumanNeed> = {}): HumanNeed => ({
  kind: 'fact', key, ask: `Ask ${key}`, why: 'Because', usedIn: [{ docKey: 'tech' }], format: 'text', blocking: 'score', ...extra,
});
const contract = (id: string, title: string, closeDate: string | null = null): SectionContract => ({
  deliveryProjectId: id, title, agency: 'City', closeDate, updatedAt: '2026-12-01T12:00:00Z',
});

function sectionFake(over: Partial<SectionDeps> = {}): SectionDeps {
  return {
    contracts: async () => [contract(P1, 'Alpha', '2026-12-10'), contract(P2, 'Beta', '2026-12-20')],
    needs: async (pid) => (pid === P1 ? [need('a'), need('b', { blocking: 'fatal' })] : [need('c')]),
    needSince: async () => new Map([[`${P1}:a`, '2026-12-05T10:00:00Z'], [`${P1}:b`, '2026-12-07T10:00:00Z'], [`${P2}:c`, '2026-12-02T10:00:00Z']]),
    packageDocs: async () => [],
    submissions: async () => [],
    now: () => NOW,
    ...over,
  };
}

/** An in-memory claim store + collection-form ingest that closes the need it answers. */
function answerFake(open: Map<string, string[]>, over: Partial<AnswerDeps> = {}) {
  const rows = new Map<string, { state: 'pending' | 'answered'; answeredAt: string | null }>();
  const ingest = jest.fn(async (pid: string, answers: Array<{ key: string }>) => {
    open.set(pid, (open.get(pid) ?? []).filter((k) => k !== answers[0].key));
    return { total: 1, resolved: 1, failed: 0, results: [{ key: answers[0].key, status: 200 }] };
  });
  const deps: AnswerDeps = {
    contracts: async () => [contract(P1, 'Alpha')],
    needs: async (pid) => (open.get(pid) ?? []).map((k) => need(k)),
    existing: async (pid, key) => rows.get(`${pid}:${key}`) ?? null,
    claim: async (pid, key) => { if (rows.has(`${pid}:${key}`)) return false; rows.set(`${pid}:${key}`, { state: 'pending', answeredAt: null }); return true; },
    markAnswered: async (pid, key) => { rows.set(`${pid}:${key}`, { state: 'answered', answeredAt: '2026-12-08T15:41:00Z' }); return '2026-12-08T15:41:00Z'; },
    release: async (pid, key) => { if (rows.get(`${pid}:${key}`)?.state === 'pending') rows.delete(`${pid}:${key}`); },
    forget: async (pid, key) => { rows.delete(`${pid}:${key}`); },
    ingest,
    ...over,
  };
  return { deps, rows, ingest };
}

const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'x', email: 'sharath@colaberry.com', ...claims }, env.jwtSecret)}`;
const SHARATH = token({ role: 'admin', mgmt_role: 'gov_proposals' });
const STUDENT = token({ role: 'participant' });
const MARKETING = token({ role: 'admin', mgmt_role: 'marketing' });
const OWNER = token({ role: 'super_admin', mgmt_role: 'owner' });

const app = express();
app.use(express.json());
app.use(adminRouter);
const GET = '/api/admin/gov-contracts/my-section';
const POST = '/api/admin/gov-contracts/my-section/needs/answer';
const answerBody = { projectId: P1, key: 'a', submission: { value: '12 staff' } };

beforeEach(() => {
  fakes.section = sectionFake();
  fakes.answer = answerFake(new Map([[P1, ['a']]])).deps;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('section access by role (the real requireSection)', () => {
  it('the gov_proposals role holds the section', () => {
    expect(adminAllowedSections({ role: 'admin', mgmt_role: 'gov_proposals' })).toEqual(['dashboard', 'gov_contracts']);
  });
  it('gov_proposals 200 and owner 200', async () => {
    expect((await request(app).get(GET).set('Authorization', SHARATH)).status).toBe(200);
    expect((await request(app).get(GET).set('Authorization', OWNER)).status).toBe(200);
  });
  it('a student 403 and other staff 403, on both routes; nothing is read or written', async () => {
    const ingest = jest.fn();
    fakes.answer = answerFake(new Map([[P1, ['a']]]), { ingest }).deps;
    for (const t of [STUDENT, MARKETING]) {
      expect((await request(app).get(GET).set('Authorization', t)).status).toBe(403);
      expect((await request(app).post(POST).set('Authorization', t).send(answerBody)).status).toBe(403);
    }
    expect(ingest).not.toHaveBeenCalled();
  });
  it('no token 401; a forged token 401', async () => {
    expect((await request(app).get(GET)).status).toBe(401);
    const forged = `Bearer ${jwt.sign({ sub: 'x', email: 'e', role: 'admin', mgmt_role: 'gov_proposals' }, 'wrong-secret')}`;
    expect((await request(app).get(GET).set('Authorization', forged)).status).toBe(401);
  });
  it('503 when the gov workspace is not configured; 500 (logged with error_class) when a read throws', async () => {
    fakes.section = sectionFake({ contracts: async () => null });
    expect((await request(app).get(GET).set('Authorization', SHARATH)).status).toBe(503);
    fakes.section = sectionFake({ submissions: async () => { throw new TypeError('db down'); } });
    const r = await request(app).get(GET).set('Authorization', SHARATH);
    expect(r.status).toBe(500);
    expect((console.log as jest.Mock).mock.calls.map((c) => c[0]).join('\n')).toMatch(/"error_class":"TypeError"/);
  });
});

describe('the four lists', () => {
  it('needs are oldest first, with Central times', async () => {
    const r = await request(app).get(GET).set('Authorization', SHARATH);
    expect(r.body.needs.map((n: SectionNeed) => n.key)).toEqual(['c', 'a', 'b']);
    expect(r.body.needs[0].waitingSinceCt).toBe('Dec 2, 4:00 AM CT');
    expect(r.body.needs[0].daysWaiting).toBe(6);
    expect(r.body.generatedAtCt).toBe('Dec 8, 9:40 AM CT');
  });
  it('a need with no recorded time falls back to the contract, and an unknown time goes last', () => {
    const n = (key: string, since: string | null, blocking: 'fatal' | 'score' = 'score') => ({ key, waitingSince: since, blocking, contract: 'X' }) as SectionNeed;
    expect(sortNeedsOldestFirst([n('z', null), n('y', '2026-12-03T00:00:00Z'), n('x', '2026-12-03T00:00:00Z', 'fatal')]).map((x) => x.key)).toEqual(['x', 'y', 'z']);
  });
  it('empty: no contracts gives four empty lists and reads nothing else', async () => {
    const needSince = jest.fn();
    const out = await buildGovSection(sectionFake({ contracts: async () => [], needSince }));
    expect(out).toMatchObject({ needs: [], packages: [], filings: [], results: [], problems: [], unreadable: [] });
    expect(needSince).not.toHaveBeenCalled();
  });
  it('many: 300 needs across contracts stay oldest first', async () => {
    const keys = Array.from({ length: 300 }, (_, i) => `k${i}`);
    const since = new Map(keys.map((k, i) => [`${P1}:${k}`, new Date(NOW - (i + 1) * 3600e3).toISOString()]));
    const out = await buildGovSection(sectionFake({ contracts: async () => [contract(P1, 'A')], needs: async () => keys.map((k) => need(k)), needSince: async () => since }));
    expect(out!.needs).toHaveLength(300);
    expect(out!.needs[0].key).toBe('k299');
    expect(out!.needs[299].key).toBe('k0');
  });
  it('one contract whose needs cannot be read is named in problems; the rest still load', async () => {
    const out = await buildGovSection(sectionFake({ needs: async (pid) => { if (pid === P1) throw new Error('x'); return [need('c')]; } }));
    expect(out!.needs.map((n) => n.key)).toEqual(['c']);
    expect(out!.problems).toEqual(['The needs for "Alpha" could not be read just now.']);
    expect(out!.unreadable).toEqual(['Alpha']); // GP5b: the Needs summary names it
  });
  it('packages: only those at the review point (every eligible document passes, gold not given)', () => {
    const doc = (projectId: string, docKey: string, passes: boolean, goldApproved = false, superseded = false) =>
      ({ projectId, versionAt: '2026-12-07T20:00:00Z', doc: { docKey, passes, goldApproved, superseded } });
    const cs = [contract(P1, 'Alpha', '2026-12-10'), contract(P2, 'Beta'), contract('p3', 'Gamma'), contract('p4', 'Delta')];
    const out = packagesAtReview(cs, [
      doc(P1, 'tech', true), doc(P1, 'old', false, false, true), // ready (the superseded failing doc does not count)
      doc(P2, 'tech', true), doc(P2, 'price', false), // one document still failing: not yet
      doc('p3', 'tech', true, true), // gold already given: done
    ], '2026-12-08');
    expect(out.map((p) => p.contract)).toEqual(['Alpha']);
    expect(out[0]).toMatchObject({ documents: 1, daysLeft: 2, closeDateCt: 'Dec 10', readySinceCt: 'Dec 7, 2:00 PM CT' });
  });
  it('filings: this week in Central (today .. Sunday), not filed; Sunday in, Monday and yesterday out', () => {
    const week = centralWeek(NOW);
    expect(week).toEqual({ from: '2026-12-08', to: '2026-12-13' });
    const cs = [contract('a', 'Today', '2026-12-08'), contract('b', 'Sunday', '2026-12-13'), contract('c', 'Monday', '2026-12-14'),
      contract('d', 'Yesterday', '2026-12-07'), contract('e', 'Filed', '2026-12-09'), contract('f', 'No date'),
      contract('g', 'Late UTC', '2026-12-14T03:00:00Z')]; // 9 PM CT Sunday: still this week in Central
    const out = filingsThisWeek(cs, [{ projectId: 'e', status: 'externally_submitted', outcome: 'pending', externallySubmittedAt: null, externalRef: null }], week);
    expect(out.map((f) => f.contract)).toEqual(['Today', 'Late UTC', 'Sunday']);
    expect(out[0].daysLeft).toBe(0);
  });
  it('a Sunday is its own week', () => {
    expect(centralWeek(Date.parse('2026-12-13T18:00:00Z'))).toEqual({ from: '2026-12-13', to: '2026-12-13' });
  });
  it('results: filed with no outcome yet; won or not filed is left out', () => {
    const cs = [contract('a', 'A'), contract('b', 'B'), contract('c', 'C')];
    const out = resultsToRecord(cs, [
      { projectId: 'a', status: 'acknowledged', outcome: 'pending', externallySubmittedAt: '2026-12-01T17:00:00Z', externalRef: 'CONF-1' },
      { projectId: 'b', status: 'externally_submitted', outcome: 'won', externallySubmittedAt: '2026-12-01T17:00:00Z', externalRef: null },
      { projectId: 'c', status: 'exported', outcome: 'pending', externallySubmittedAt: null, externalRef: null },
    ]);
    expect(out).toEqual([{ projectId: 'a', contract: 'A', agency: 'City', submittedAt: '2026-12-01T17:00:00Z', submittedAtCt: 'Dec 1, 11:00 AM CT', externalRef: 'CONF-1' }]);
  });
});

describe('answering a need through the collection form', () => {
  it('answers once: the second call is 200 already, and the form ingest ran once as a non-approver', async () => {
    const f = answerFake(new Map([[P1, ['a']]]));
    fakes.answer = f.deps;
    const first = await request(app).post(POST).set('Authorization', SHARATH).send(answerBody);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ answered: true, already: false, answeredAtCt: 'Dec 8, 9:41 AM CT' });
    const second = await request(app).post(POST).set('Authorization', SHARATH).send(answerBody);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ answered: true, already: true });
    expect(f.ingest).toHaveBeenCalledTimes(1);
    expect(f.ingest).toHaveBeenCalledWith(P1, [{ key: 'a', submission: { value: '12 staff' } }], { email: 'sharath@colaberry.com', canApprove: false });
    expect([...f.rows.values()]).toEqual([{ state: 'answered', answeredAt: '2026-12-08T15:41:00Z' }]);
  });
  it('two at once: one claims, the other gets 409 and nothing runs twice', async () => {
    const f = answerFake(new Map([[P1, ['a']]]));
    f.rows.set(`${P1}:a`, { state: 'pending', answeredAt: null });
    const out = await answerSectionNeed({ email: 's@x' }, answerBody, f.deps);
    expect(out.status).toBe(409);
    expect(f.ingest).not.toHaveBeenCalled();
    const raced = answerFake(new Map([[P1, ['a']]]), { claim: async () => false });
    expect((await answerSectionNeed({ email: 's@x' }, answerBody, raced.deps)).status).toBe(409);
    expect(raced.ingest).not.toHaveBeenCalled();
  });
  it('a need open again after an earlier answer can be answered again', async () => {
    const f = answerFake(new Map([[P1, ['a']]]));
    f.rows.set(`${P1}:a`, { state: 'answered', answeredAt: '2026-11-01T00:00:00Z' });
    const out = await answerSectionNeed({ email: 's@x' }, answerBody, f.deps);
    expect(out.body).toMatchObject({ answered: true, already: false });
    expect(f.ingest).toHaveBeenCalledTimes(1);
  });
  it('a bad answer is 400 and releases the claim; an upstream failure is 502 and releases it; a throw releases it', async () => {
    for (const [status, expected] of [[400, 400], [500, 502]] as const) {
      const f = answerFake(new Map([[P1, ['a']]]), { ingest: jest.fn(async () => ({ total: 1, resolved: 0, failed: 1, results: [{ key: 'a', status }] })) });
      expect((await answerSectionNeed({ email: 's@x' }, answerBody, f.deps)).status).toBe(expected);
      expect(f.rows.size).toBe(0);
    }
    const t = answerFake(new Map([[P1, ['a']]]), { ingest: jest.fn(async () => { throw new Error('boom'); }) });
    fakes.answer = t.deps;
    expect((await request(app).post(POST).set('Authorization', SHARATH).send(answerBody)).status).toBe(500);
    expect(t.rows.size).toBe(0);
  });
  it('404 for a need that is not open for him (pricing, approvals, unknown) or a contract that is not live; 503 no workspace', async () => {
    const f = answerFake(new Map([[P1, ['a']]]));
    expect((await answerSectionNeed({ email: 's@x' }, { ...answerBody, key: 'pricing:rate' }, f.deps)).status).toBe(404);
    expect((await answerSectionNeed({ email: 's@x' }, { ...answerBody, projectId: P2 }, f.deps)).status).toBe(404);
    const none = answerFake(new Map(), { contracts: async () => null });
    expect((await answerSectionNeed({ email: 's@x' }, answerBody, none.deps)).status).toBe(503);
    expect(f.ingest).not.toHaveBeenCalled();
  });
  it('400 on a malformed body: missing, non-uuid project, empty or unknown answer fields, extra keys', async () => {
    for (const body of [{}, { ...answerBody, projectId: 'p1' }, { ...answerBody, submission: {} }, { ...answerBody, submission: { evil: 1 } },
      { ...answerBody, extra: true }, { ...answerBody, key: '' }, { ...answerBody, key: 'k'.repeat(201) }]) {
      expect((await request(app).post(POST).set('Authorization', SHARATH).send(body)).status).toBe(400);
    }
  });
});

describe('SYNAPSE: GET /api/board/gov-section', () => {
  const board = (sections: string[]) => {
    const a = express();
    a.use((req, _res, next) => { (req as any).board = { email: 'sharath@colaberry.com', sections }; next(); });
    a.use(boardRouter);
    return a;
  };
  it('a holder of the role reads the same four lists', async () => {
    const r = await request(board(['dashboard', 'gov_contracts'])).get('/api/board/gov-section');
    expect(r.status).toBe(200);
    expect(r.body.needs.map((n: SectionNeed) => n.key)).toEqual(['c', 'a', 'b']);
  });
  it('anyone else 403 (an intern, other staff, a student)', async () => {
    for (const s of [[], ['dashboard', 'campaigns'], ['students']]) {
      expect((await request(board(s)).get('/api/board/gov-section')).status).toBe(403);
    }
  });
  it('503 with no workspace', async () => {
    fakes.section = sectionFake({ contracts: async () => null });
    expect((await request(board(['gov_contracts'])).get('/api/board/gov-section')).status).toBe(503);
  });
});
