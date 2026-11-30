jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../../config/database', () => ({ sequelize: {} }));
jest.mock('../../factory/govContractsList', () => ({ listGovContractsFor: jest.fn() }));

import jwt from 'jsonwebtoken';
import { configuredBoardApprovers, resolveBoardIdentity, type IdentityDeps, type BoardIdentity } from '../boardIdentity';
import { startSignIn, verifySignIn, verifyBoardToken, MAX_ATTEMPTS, type BoardSessionStore } from '../boardSessionService';
import { createRequest, decideRequest, getRequest, listRequests, requestSections, DAILY_LIMIT, type BoardRequestRow, type BoardRequestStore } from '../boardRequestService';
import { govContractsFor, lineFor } from '../boardGovService';
import { ensureBoardSchema } from '../../../db/ensureBoardSchema';

/** Tab Board services (Gov Contracts pilot, CC-20261130-u0st): identity by email, sign-in by emailed code, requests, gov lines. */

const STATE = 'a'.repeat(48);

function memSessions(): BoardSessionStore & { codes: any[]; sessions: Map<string, any> } {
  const codes: any[] = [], sessions = new Map<string, any>();
  let n = 0;
  return {
    codes, sessions,
    async countCodesSince(email, since) { return codes.filter((c) => c.email === email && c.created_at > since).length; },
    async insertCode(r) { codes.push({ ...r, id: 'c' + codes.length, attempts: 0, used_at: null, created_at: new Date() }); },
    async latestCode(email, state) {
      const c = codes.filter((x) => x.email === email && x.state === state && !x.used_at && x.expires_at.getTime() > Date.now()).at(-1);
      return c ? { id: c.id, code_hash: c.code_hash, attempts: c.attempts } : null;
    },
    async failCode(id) { const c = codes.find((x) => x.id === id); c.attempts++; return c.attempts; },
    async useCode(id) { const c = codes.find((x) => x.id === id); if (c.used_at) return false; c.used_at = new Date(); return true; },
    async insertSession(r) { const id = String(++n).padStart(8, '0') + '-0000-4000-8000-000000000000'; sessions.set(id, { ...r, revoked_at: null, last_seen_at: null }); return id; },
    async loadSession(id) { return sessions.get(id) || null; },
    async touchSession(id) { sessions.get(id).last_seen_at = new Date(); },
    async revokeSession(id) { sessions.get(id).revoked_at = new Date(); },
  };
}
/** Starts a sign-in and returns the code that would have been emailed. */
async function codeFor(store: BoardSessionStore, email: string, state = STATE): Promise<string> {
  let sent = '';
  const out = await startSignIn(email, state, async () => true, async (_e, c) => { sent = c; return true; }, store);
  expect(out).toBe('sent');
  return sent;
}

describe('identity: matched by email, sections from the platform, approvers from config', () => {
  const deps = (over: Partial<IdentityDeps> = {}): IdentityDeps => ({
    approvers: () => ['ali@colaberry.com'], staffGrant: async () => null, adminLogin: async () => null,
    govMemberProjects: async () => [], enrolledName: async () => null, ...over,
  });
  it('an unknown email is known:false with no sections; case and spaces do not matter', async () => {
    expect(await resolveBoardIdentity(' Stranger@X.com ', deps())).toEqual({ email: 'stranger@x.com', name: 'stranger', known: false, isApprover: false, sections: [], govMember: false });
  });
  it('a gov intern is known through membership alone, with no management sections', async () => {
    const who = await resolveBoardIdentity('omolola@gmail.com', deps({ govMemberProjects: async () => ['p1'], enrolledName: async () => 'Omolola' }));
    expect(who).toMatchObject({ known: true, govMember: true, sections: [], name: 'Omolola', isApprover: false });
  });
  it('staff get exactly their role plus extra sections; an owner who is not the approver cannot approve', async () => {
    const jackie = await resolveBoardIdentity('jackie@x.com', deps({ staffGrant: async () => ({ role: 'community_organizer', extras: [], name: 'Jackie' }) }));
    expect(jackie.sections).toEqual(['comms_hub', 'dashboard']); expect(jackie.isApprover).toBe(false);
    const kes = await resolveBoardIdentity('kes@x.com', deps({ staffGrant: async () => ({ role: 'owner', extras: [], name: 'Kes' }) }));
    expect(kes.sections).toContain('gov_contracts'); expect(kes.isApprover).toBe(false);
  });
  it('the approver is known and reads every section', async () => {
    const ali = await resolveBoardIdentity('ALI@colaberry.com', deps());
    expect(ali).toMatchObject({ known: true, isApprover: true }); expect(ali.sections).toEqual(expect.arrayContaining(['gov_contracts', 'program', 'comms_hub']));
  });
  it('BOARD_APPROVERS widens by setting; blank never opens the gate', () => {
    expect(configuredBoardApprovers({ BOARD_APPROVERS: ' A@x.com, b@x.com ' } as any)).toEqual(['a@x.com', 'b@x.com']);
    expect(configuredBoardApprovers({ BOARD_APPROVERS: ' , ' } as any)).toEqual(['ali@colaberry.com']);
    expect(configuredBoardApprovers({} as any)).toEqual(['ali@colaberry.com']);
  });
});

describe('sign-in: a 6-digit code emailed to the person, typed back into the board', () => {
  it('known email: a code is emailed and stored only as a hash; unknown email: nothing is sent, and the caller cannot tell', async () => {
    const store = memSessions(), sent: Array<[string, string]> = [];
    const send = async (e: string, c: string) => { sent.push([e, c]); return true; };
    expect(await startSignIn(' Sharath@X.com ', STATE, async (e) => e === 'sharath@x.com', send, store)).toBe('sent');
    expect(sent).toHaveLength(1); expect(sent[0][0]).toBe('sharath@x.com'); expect(sent[0][1]).toMatch(/^\d{6}$/);
    expect(JSON.stringify(store.codes)).not.toContain(sent[0][1]); // never stored in the clear
    expect(await startSignIn('nobody@x.com', STATE, async () => false, send, store)).toBe('unknown');
    expect(sent).toHaveLength(1); expect(store.codes).toHaveLength(1);
    expect(await startSignIn('not-an-email', STATE, async () => true, send, store)).toBe('invalid');
    expect(await startSignIn('a@x.com', 'nothex', async () => true, send, store)).toBe('invalid');
  });
  it('the right code, email and state give a board-role token, once', async () => {
    const store = memSessions(), code = await codeFor(store, 'sharath@x.com');
    expect(await verifySignIn('sharath@x.com', code, 'b'.repeat(48), store)).toBeNull(); // another board's state
    const out = (await verifySignIn('SHARATH@x.com', code, STATE, store))!;
    expect(out.email).toBe('sharath@x.com'); expect((jwt.decode(out.token) as any).role).toBe('board');
    expect(await verifySignIn('sharath@x.com', code, STATE, store)).toBeNull(); // single use
  });
  it('wrong tries burn the code; another email\'s code never works; expired codes are refused', async () => {
    const store = memSessions(), code = await codeFor(store, 'a@x.com');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await verifySignIn('a@x.com', wrong, STATE, store)).toBeNull();
    expect(await verifySignIn('a@x.com', code, STATE, store)).toBeNull(); // burned, even with the right code
    const other = await codeFor(store, 'b@x.com');
    expect(await verifySignIn('a@x.com', other, STATE, store)).toBeNull();
    const old = await codeFor(store, 'c@x.com');
    store.codes[store.codes.length - 1].expires_at = new Date(Date.now() - 1);
    expect(await verifySignIn('c@x.com', old, STATE, store)).toBeNull();
    expect(await verifySignIn('c@x.com', 'abcdef', STATE, store)).toBeNull();
  });
  it('at most 3 codes per email per 10 minutes; a mail that did not go is reported, not hidden', async () => {
    const store = memSessions();
    for (let i = 0; i < 3; i++) await codeFor(store, 'a@x.com');
    expect(await startSignIn('a@x.com', STATE, async () => true, async () => true, store)).toBe('throttled');
    expect(await startSignIn('z@x.com', STATE, async () => true, async () => false, store)).toBe('failed');
  });
  it('a token is valid only while its session row is live and matches', async () => {
    const store = memSessions();
    const { token } = (await verifySignIn('a@x.com', await codeFor(store, 'a@x.com'), STATE, store))!;
    const v = (await verifyBoardToken(token, store))!;
    expect(v.email).toBe('a@x.com');
    // Against this LIVE session: a web token (participant/admin) is never a board token, even with the right secret and sub.
    expect(await verifyBoardToken(jwt.sign({ sub: v.sessionId, email: 'a@x.com', role: 'participant' }, 'test-secret'), store)).toBeNull();
    expect(await verifyBoardToken(jwt.sign({ sub: v.sessionId, email: 'a@x.com', role: 'super_admin' }, 'test-secret'), store)).toBeNull();
    expect(await verifyBoardToken(jwt.sign({ sub: v.sessionId, email: 'a@x.com', role: 'board' }, 'other-secret'), store)).toBeNull();
    expect(await verifyBoardToken(jwt.sign({ sub: v.sessionId, email: 'a@x.com', role: 'board' }, 'test-secret'), store)).not.toBeNull(); // the control
    await store.revokeSession(v.sessionId);
    expect(await verifyBoardToken(token, store)).toBeNull();
    expect(await verifyBoardToken('garbage', store)).toBeNull();
  });
  it('an expired session or one belonging to another email is refused', async () => {
    const store = memSessions();
    const { token } = (await verifySignIn('a@x.com', await codeFor(store, 'a@x.com'), STATE, store))!;
    const id = (jwt.decode(token) as any).sub;
    store.sessions.get(id).expires_at = new Date(Date.now() - 1);
    expect(await verifyBoardToken(token, store)).toBeNull();
    store.sessions.get(id).expires_at = new Date(Date.now() + 1e9); store.sessions.get(id).email = 'b@x.com';
    expect(await verifyBoardToken(token, store)).toBeNull();
  });
});

function memRequests(): BoardRequestStore & { rows: BoardRequestRow[] } {
  const rows: BoardRequestRow[] = [];
  let n = 0;
  return {
    rows,
    async findByClientKey(email, k) { return rows.find((r) => r.requester_email === email && (r as any).client_key === k) || null; },
    async countSince(email, since) { return rows.filter((r) => r.requester_email === email && new Date(r.created_at) > since).length; },
    async insert(r) {
      const row: any = { id: `req-${++n}`, requester_email: r.email, requester_name: r.name, client_key: r.clientKey, section: r.section, kind: r.kind,
        title: r.title, body: r.body, record_ref: r.recordRef ?? null, context: r.context ?? null, status: 'open', decided_by_email: null,
        decided_at: null, decision_note: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      rows.push(row); return row;
    },
    async listMine(email) { return rows.filter((r) => r.requester_email === email); },
    async listQueue() { return rows; },
    async get(id) { return rows.find((r) => r.id === id) || null; },
    async decide(id, status, by, note) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.status !== 'open') return null;
      Object.assign(r, { status, decided_by_email: by, decided_at: new Date().toISOString(), decision_note: note }); return r;
    },
  };
}
const who = (o: Partial<BoardIdentity>): BoardIdentity => ({ email: 'omolola@gmail.com', name: 'Omolola', known: true, isApprover: false, sections: [], govMember: true, ...o });
const ALI = who({ email: 'ali@colaberry.com', name: 'Ali', isApprover: true, sections: ['gov_contracts', 'program'], govMember: false });
const req = (o = {}) => ({ clientKey: 'key-00001', section: 'gov_contracts', kind: 'ask' as const, title: 'Need the dossier answers', body: '3 questions on step 6', ...o });

describe('requests: anyone known asks; only the approver decides, once', () => {
  it('sections you can ask about: yours, your gov contracts, and general', () => {
    expect(requestSections(who({}))).toEqual(['general', 'gov_contracts']);
    expect(requestSections(who({ govMember: false, sections: ['comms_hub', 'dashboard'] }))).toEqual(['general', 'comms_hub', 'dashboard']);
  });
  it('a known person files; a double click returns the same request; unknown people and other sections are refused', async () => {
    const s = memRequests();
    const a = await createRequest(who({}), req(), s);
    expect(a.status).toBe('open');
    expect((await createRequest(who({}), req(), s)).id).toBe(a.id);
    expect(s.rows).toHaveLength(1);
    await expect(createRequest(who({ known: false }), req({ clientKey: 'key-00002' }), s)).rejects.toMatchObject({ status: 403 });
    await expect(createRequest(who({}), req({ clientKey: 'key-00003', section: 'marketing' }), s)).rejects.toMatchObject({ status: 403 });
  });
  it(`at most ${DAILY_LIMIT} a day per person; the approver is exempt`, async () => {
    const s = memRequests();
    for (let i = 0; i < DAILY_LIMIT; i++) await createRequest(who({}), req({ clientKey: `key-1000${i}` }), s);
    await expect(createRequest(who({}), req({ clientKey: 'key-19999' }), s)).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < DAILY_LIMIT + 1; i++) await createRequest(ALI, req({ clientKey: `key-2000${i}`, section: 'general' }), s);
  });
  it('only the approver decides; send back and reply need a note; a decided request cannot be decided again', async () => {
    const s = memRequests();
    const r = await createRequest(who({}), req(), s);
    await expect(decideRequest(who({}), r.id, 'approve', null, s)).rejects.toMatchObject({ status: 403 });
    await expect(decideRequest(who({ email: 'kes@x.com', sections: ['gov_contracts', 'program'] }), r.id, 'approve', null, s)).rejects.toMatchObject({ status: 403 });
    await expect(decideRequest(ALI, r.id, 'send_back', '  ', s)).rejects.toMatchObject({ status: 400 });
    await expect(decideRequest(ALI, r.id, 'reply', null, s)).rejects.toMatchObject({ status: 400 });
    const d = await decideRequest(ALI, r.id, 'reply', ' Use the 2024 references. ', s);
    expect(d).toMatchObject({ status: 'answered', decided_by_email: 'ali@colaberry.com', decision_note: 'Use the 2024 references.' });
    await expect(decideRequest(ALI, r.id, 'approve', null, s)).rejects.toMatchObject({ status: 409 });
    await expect(decideRequest(ALI, 'nope', 'approve', null, s)).rejects.toMatchObject({ status: 404 });
  });
  it('a lost race (the row changed between read and write) is 409, not a second decision', async () => {
    const s = memRequests();
    const r = await createRequest(who({}), req(), s);
    const decide = s.decide; s.decide = async () => null;
    await expect(decideRequest(ALI, r.id, 'approve', null, s)).rejects.toMatchObject({ status: 409 });
    s.decide = decide;
  });
  it('people see only their own; the approver sees the queue and any request', async () => {
    const s = memRequests();
    const mine = await createRequest(who({}), req(), s);
    const other = await createRequest(who({ email: 'obi@gmail.com' }), req({ clientKey: 'key-00009' }), s);
    expect((await listRequests(who({}), 'mine', s)).map((r) => r.id)).toEqual([mine.id]);
    await expect(listRequests(who({}), 'queue', s)).rejects.toMatchObject({ status: 403 });
    expect(await listRequests(ALI, 'queue', s)).toHaveLength(2);
    await expect(getRequest(who({}), other.id, s)).rejects.toMatchObject({ status: 404 });
    expect((await getRequest(ALI, other.id, s)).id).toBe(other.id);
  });
});

describe('gov lines: membership-scoped, no money, emails only for the approver', () => {
  const card = (o: any = {}) => ({ key: 'op:gov:1', isDecoupled: false, biddingEntity: 'x', title: 'Herriman Work Orders', agency: 'Herriman City', decision: 'approved_bid_pursuit',
    version: 1, stage: 'in_build', deliveryProjectId: 'p1', establishedCount: 3, readyToAdvance: true, zipAttested: true, pursuitKind: 'software',
    build: { studentProjectId: 's1', pct: 40, verified: 4, total: 10, studentProjectName: null }, closeDate: '2026-12-12T00:00:00.000Z',
    assignedInterns: [{ identityId: 'i1', name: 'Akiwam', email: 'akiwam@gmail.com' }], hasActiveIntern: true, updatedAt: null, createdAt: null, ...o });
  it('one line per contract: days left, build progress, interns; passed pursuits are left out; soonest first', async () => {
    const list = jest.fn().mockResolvedValue({ scope: 'member', projects: [card({ key: 'b', closeDate: '2026-12-20T00:00:00.000Z' }), card({ key: 'a' }), card({ key: 'p', stage: 'passed' })] });
    const out = await govContractsFor(who({}), list, Date.parse('2026-12-01T00:00:00.000Z'));
    expect(list).toHaveBeenCalledWith({ email: 'omolola@gmail.com', sections: [] });
    expect(out.contracts.map((c) => [c.key, c.daysLeft])).toEqual([['a', 11], ['b', 19]]);
    expect(out.contracts[0]).toMatchObject({ buildPct: 40, interns: [{ name: 'Akiwam' }] });
    expect(JSON.stringify(out)).not.toContain('akiwam@gmail.com');
    expect(Object.keys(out.contracts[0])).not.toEqual(expect.arrayContaining(['decision', 'establishedCount', 'biddingEntity']));
  });
  it('the approver sees interns\' emails; someone with no gov access gets nothing and nothing is read', async () => {
    expect(lineFor(card() as any, true).interns[0].email).toBe('akiwam@gmail.com');
    const list = jest.fn();
    expect(await govContractsFor(who({ govMember: false, sections: ['comms_hub'] }), list)).toEqual({ scope: 'none', contracts: [] });
    expect(list).not.toHaveBeenCalled();
  });
});

describe('schema', () => {
  it('creates four tables with the decided-together and once-per-client-key constraints, and survives a failing statement', async () => {
    const sql: string[] = [];
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await ensureBoardSchema(async (q) => { sql.push(q); if (q.includes('idx_board_sessions_email')) throw new Error('boom'); });
    const all = sql.join('\n');
    for (const t of ['board_signin_codes', 'board_sessions', 'board_requests', 'board_request_events']) expect(all).toContain(`CREATE TABLE IF NOT EXISTS ${t}`);
    expect(all).toContain('board_requests_decided_together'); expect(all).toContain('UNIQUE (requester_email, client_key)');
    expect(warn).toHaveBeenCalled(); warn.mockRestore();
  });
});
