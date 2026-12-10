jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
let mockDeps: unknown = null;
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/govAsk', () => ({ ...jest.requireActual('../../services/board/govAsk'), defaultAskDeps: () => mockDeps }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { GovBcError } from '../../services/factory/govBasecampClient';
import { askHtml, internsToMention, mayAsk, type AskDeps, type AskMember } from '../../services/board/govAsk';

/**
 * GP3 (CC-20261205-sch1): POST /api/board/gov/:projectId/ask. Auth (401 / 403 intern / 403 non-owner), View as (409, no
 * Basecamp call), the strict body (400), no ticket (409), the happy post (mentions + escaped text + marker), idempotency
 * (twice → one post; a failed post is released and a retry posts; a POST that landed but timed out is not doubled) and the
 * identity guard (502, nothing posted).
 */
const app = express(); app.use(express.json()); app.use(router);
const base = { name: 'x', known: true, sections: [] as string[], govMember: false, govProjects: [] as string[], agentDomains: [] as string[] };
const P = '22222222-2222-4222-8222-222222222222';
const ALI = { ...base, name: 'Ali Muwwakkil', email: 'ali@colaberry.com', isApprover: true, govTeam: true };
const SHARATH = { ...base, name: 'Sharath', email: 'sharath@colaberry.com', isApprover: false, govTeam: true, isGovLead: true };
const RAM = { ...base, email: 'ram@colaberry.com', isApprover: false, govTeam: true };
const OWNER = { ...base, email: 'owner@colaberry.com', isApprover: false, govTeam: true };
const INTERN = { ...base, email: 'ama@colaberry.com', isApprover: false, govTeam: false, govMember: true, govProjects: [P] };
const as = (who: { email: string; name?: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const CID = '33333333-3333-4333-8333-333333333333';
const url = `/api/board/gov/${P}/ask`;

const MEMBERS: AskMember[] = [
  { email: 'owner@colaberry.com', role: 'delivery_owner' }, { email: 'Ama@colaberry.com', role: 'builder' },
  { email: 'kofi@colaberry.com', role: 'associate_builder' }, { email: 'ali@colaberry.com', role: 'qa_reviewer' },
  { email: 'gone@colaberry.com', role: 'builder' },
];
const PEOPLE = [{ email: 'ama@colaberry.com', sgid: 'SG-AMA' }, { email: 'kofi@colaberry.com', sgid: 'SG-KOFI' }, { email: 'owner@colaberry.com', sgid: 'SG-OWN' }];

function fakeDeps(over: Partial<AskDeps> = {}) {
  const claimed = new Set<string>();
  const posted: string[] = [];
  const bcCalls: string[] = [];
  const logs: string[] = [];
  const bc = {
    findCommentWithMarker: jest.fn(async (_todo: string, marker: string) => { bcCalls.push('find'); return posted.some((h) => h.includes(marker)) ? 'c0' : null; }),
    postComment: jest.fn(async (_todo: string, html: string) => { bcCalls.push('post'); posted.push(html); return `c${posted.length}`; }),
    projectPeople: jest.fn(async () => { bcCalls.push('people'); return PEOPLE; }),
  };
  const deps: AskDeps = {
    members: async () => MEMBERS,
    ticket: async () => ({ id: 't1', bucket: '99', todoId: '777' }),
    client: () => bc,
    claim: async (t, k) => { if (claimed.has(t + k)) return false; claimed.add(t + k); return true; },
    release: jest.fn(async (t: string, k: string) => { claimed.delete(t + k); }),
    flagged: async (t, k) => claimed.has(t + k),
    log: (e) => { logs.push(e); },
    ...over,
  };
  return { deps, bc, posted, bcCalls, logs, claimed };
}

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('POST /api/board/gov/:projectId/ask: who may ask', () => {
  it('401 without a board sign-in', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    expect((await request(app).post(url).send({ question: 'q', clientId: CID })).status).toBe(401);
    expect(f.bcCalls).toHaveLength(0);
  });
  it('403 for an intern (not the gov team), nothing read', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    const r = await request(app).post(url).set(as(INTERN)).send({ question: 'q', clientId: CID });
    expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotOnGovTeam');
    expect(f.bcCalls).toHaveLength(0);
  });
  it('403 for a gov-team member who is not this contract\'s owner, the lead or an approver; nothing posted', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    const r = await request(app).post(url).set(as(RAM)).send({ question: 'q', clientId: CID });
    expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotContractOwner');
    expect(f.bcCalls).toHaveLength(0); expect(f.claimed.size).toBe(0);
  });
  it('the contract\'s delivery owner, the gov lead and an approver may ask', async () => {
    for (const who of [OWNER, SHARATH, ALI]) {
      const f = fakeDeps(); mockDeps = f.deps;
      const r = await request(app).post(url).set(as(who)).send({ question: 'q', clientId: CID });
      expect(r.status).toBe(200); expect(r.body).toEqual({ posted: true });
    }
  });
  it('409 ViewingAs for ?as= or an identity in the body, with no Basecamp call and no claim', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    for (const [q, body] of [['?as=intern', { question: 'q', clientId: CID }], ['?as=owner', { question: 'q', clientId: CID }],
      ['', { question: 'q', clientId: CID, as: 'intern' }], ['', { question: 'q', clientId: CID, email: 'ama@colaberry.com' }]] as const) {
      const r = await request(app).post(url + q).set(as(ALI)).send(body);
      expect(r.status).toBe(409); expect(r.body.error_class).toBe('ViewingAs');
    }
    expect(f.bcCalls).toHaveLength(0); expect(f.claimed.size).toBe(0);
  });
});

describe('the body and the ticket', () => {
  it.each([[{}], [{ question: '', clientId: CID }], [{ question: '   ', clientId: CID }], [{ question: 'q', clientId: 'nope' }],
    [{ question: 'x'.repeat(2001), clientId: CID }], [{ question: 'q', clientId: CID, extra: 1 }], [{ question: 5, clientId: CID }]])('400 for %j', async (body) => {
    const f = fakeDeps(); mockDeps = f.deps;
    const r = await request(app).post(url).set(as(ALI)).send(body);
    expect(r.status).toBe(400); expect(f.bcCalls).toHaveLength(0);
  });
  it('2000 characters is accepted', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    expect((await request(app).post(url).set(as(ALI)).send({ question: 'x'.repeat(2000), clientId: CID })).status).toBe(200);
  });
  it('400 for a project id that is not a uuid', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    expect((await request(app).post('/api/board/gov/nope/ask').set(as(ALI)).send({ question: 'q', clientId: CID })).status).toBe(400);
  });
  it('409 NoTicket when the contract has no gov ticket; nothing posted, nothing claimed', async () => {
    const f = fakeDeps({ ticket: async () => null }); mockDeps = f.deps;
    const r = await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(r.status).toBe(409); expect(r.body.error_class).toBe('NoTicket');
    expect(f.bcCalls).toHaveLength(0); expect(f.claimed.size).toBe(0);
  });
});

describe('the post', () => {
  it('mentions the assigned interns (not the asker, not a reviewer), escapes the question, ends with the marker', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    const r = await request(app).post(url).set(as(OWNER)).send({ question: 'Is <b>section 3</b> done?\nThanks & go', clientId: CID });
    expect(r.status).toBe(200);
    expect(f.posted).toHaveLength(1);
    const html = f.posted[0];
    expect(html).toContain('<bc-attachment sgid="SG-AMA" content-type="application/vnd.basecamp.mention"></bc-attachment>');
    expect(html).toContain('sgid="SG-KOFI"');
    expect(html).not.toContain('SG-OWN');
    expect(html).toContain('Is &lt;b&gt;section 3&lt;/b&gt; done?<br>Thanks &amp; go');
    expect(html).not.toContain('<b>section');
    expect(html.trim().endsWith(`<p><em>ref gov-ask:${CID}</em></p>`)).toBe(true);
    expect(f.bc.postComment.mock.calls[0][0]).toBe('777');
  });
  it('GP3a: the post says who asked (it goes out on Ali\'s token): Sharath\'s says Sharath; Ali\'s names only Ali', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    await request(app).post(url).set(as(SHARATH)).send({ question: 'q', clientId: CID });
    expect(f.posted[0]).toContain('<strong>Question from Sharath (via the board):</strong>');
    const g = fakeDeps(); mockDeps = g.deps;
    await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(g.posted[0]).toContain('Question from Ali Muwwakkil (via the board)');
    expect(g.posted[0]).not.toContain('Sharath');
  });
  it('GP3a: the asker\'s name is escaped; no name falls back to the email\'s local part', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    await request(app).post(url).set(as({ ...SHARATH, name: '<img src=x onerror=alert(1)>' })).send({ question: 'q', clientId: CID });
    expect(f.posted[0]).not.toContain('<img'); expect(f.posted[0]).toContain('&lt;img');
    const g = fakeDeps(); mockDeps = g.deps;
    await request(app).post(url).set(as({ ...SHARATH, name: '  ' })).send({ question: 'q', clientId: CID });
    expect(g.posted[0]).toContain('Question from sharath (via the board)');
  });
  it('GP3a: a Basecamp timeout says it may have posted and that pressing again is safe', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    f.bc.postComment.mockImplementationOnce(async () => { throw new GovBcError('timed out', 0, 'TimeoutError'); });
    const r = await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(r.status).toBe(502); expect(r.body.error).toMatch(/It may have posted; pressing Ask again is safe/);
    expect(r.body.error).not.toMatch(/Nothing was posted/);
  });
  it('an assigned member who is not in the Basecamp project is posted without a mention and logged', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    await request(app).post(url).set(as(OWNER)).send({ question: 'q', clientId: CID });
    expect(f.logs).toEqual(['gov_ask_mention_missing']);
    expect(f.posted).toHaveLength(1);
  });
  it('pressing twice with the same clientId posts once (200 already_asked)', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    expect((await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID })).body).toEqual({ posted: true });
    const again = await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(again.status).toBe(200); expect(again.body).toEqual({ posted: false, reason: 'already_asked' });
    expect(f.posted).toHaveLength(1);
  });
  it('a press while the same draft is still in flight (claim held, comment not landed yet) posts nothing and calls no Basecamp', async () => {
    const f = fakeDeps({ claim: async () => false }); mockDeps = f.deps;
    const r = await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(r.body).toEqual({ posted: false, reason: 'already_asked' });
    expect(f.bcCalls).toHaveLength(0); expect(f.deps.release).not.toHaveBeenCalled();
  });
  it('a new draft (new clientId) with the same words posts again', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: '44444444-4444-4444-8444-444444444444' });
    expect(f.posted).toHaveLength(2);
  });
  it('a failed post is released (502 with its error_class) and the retry posts', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    f.bc.postComment.mockImplementationOnce(async () => { throw new GovBcError('BC POST -> 503', 503, 'UpstreamUnavailable'); });
    const r = await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(r.status).toBe(502); expect(r.body.error_class).toBe('UpstreamUnavailable');
    expect(f.deps.release).toHaveBeenCalledWith('t1', `ask:${CID}`);
    expect((await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID })).body).toEqual({ posted: true });
    expect(f.posted).toHaveLength(1);
  });
  it('a POST that landed but timed out is not doubled: the retry finds the marker', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    f.bc.postComment.mockImplementationOnce(async (_t: string, html: string) => { f.posted.push(html); throw new GovBcError('timed out', 0, 'TimeoutError'); });
    expect((await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID })).status).toBe(502);
    const retry = await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(retry.body).toEqual({ posted: false, reason: 'already_asked' });
    expect(f.posted).toHaveLength(1);
  });
  it('the identity guard (token not Ali\'s) → 502 BasecampIdentityMismatch, nothing posted, claim released', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    f.bc.postComment.mockImplementationOnce(async () => { throw new GovBcError('Refusing POST', 0, 'BasecampIdentityMismatch'); });
    const r = await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID });
    expect(r.status).toBe(502); expect(r.body.error_class).toBe('BasecampIdentityMismatch');
    expect(f.posted).toHaveLength(0); expect(f.claimed.size).toBe(0);
  });
  it('a non-Basecamp failure is a logged 500 and the claim is released', async () => {
    const f = fakeDeps(); mockDeps = f.deps;
    f.bc.projectPeople.mockImplementationOnce(async () => { throw new Error('boom'); });
    expect((await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID })).status).toBe(500);
    expect(f.claimed.size).toBe(0); expect(f.posted).toHaveLength(0);
  });
});

describe('govAsk pure parts', () => {
  it('mayAsk: approver, gov lead, delivery owner / lead only', () => {
    const m: AskMember[] = [{ email: 'o@x.com', role: 'delivery_owner' }, { email: 'l@x.com', role: 'delivery_lead' }, { email: 'b@x.com', role: 'builder' }];
    expect(mayAsk({ email: 'z@x.com', isApprover: true, isGovLead: false }, m)).toBe(true);
    expect(mayAsk({ email: 'z@x.com', isApprover: false, isGovLead: true }, m)).toBe(true);
    expect(mayAsk({ email: 'O@X.com', isApprover: false, isGovLead: false }, m)).toBe(true);
    expect(mayAsk({ email: 'l@x.com', isApprover: false, isGovLead: false }, m)).toBe(true);
    expect(mayAsk({ email: 'b@x.com', isApprover: false, isGovLead: false }, m)).toBe(false);
    expect(mayAsk({ email: 'z@x.com', isApprover: false, isGovLead: false }, m)).toBe(false);
  });
  it('internsToMention: assigned roles, minus the asker, one per email', () => {
    expect(internsToMention('OWNER@colaberry.com', MEMBERS)).toEqual(['ama@colaberry.com', 'kofi@colaberry.com', 'gone@colaberry.com']);
    expect(internsToMention('x', [{ email: 'a@x.com', role: 'builder' }, { email: 'A@x.com', role: 'architect' }])).toEqual(['a@x.com']);
  });
  it('askHtml with no one to mention starts with the question', () => {
    expect(askHtml(' q ', [], CID, 'Kes')).toBe(`<div><strong>Question from Kes (via the board):</strong> q</div><p><em>ref gov-ask:${CID}</em></p>`);
  });
  it('no one to mention → the project people are never read', async () => {
    const f = fakeDeps({ members: async () => [{ email: 'ali@colaberry.com', role: 'delivery_owner' }] }); mockDeps = f.deps;
    expect((await request(app).post(url).set(as(ALI)).send({ question: 'q', clientId: CID })).status).toBe(200);
    expect(f.bc.projectPeople).not.toHaveBeenCalled();
  });
});
