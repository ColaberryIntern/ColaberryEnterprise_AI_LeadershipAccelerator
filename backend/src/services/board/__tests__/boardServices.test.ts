jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../../config/database', () => ({ sequelize: {} }));
jest.mock('../../factory/govContractsList', () => ({ listGovContractsFor: jest.fn() }));

import jwt from 'jsonwebtoken';
import { resolveBoardIdentity, sqlIdentityDeps, type IdentityDeps, type BoardIdentity } from '../boardIdentity';
import { startSignIn, verifySignIn, verifyBoardToken, MAX_ATTEMPTS, type BoardSessionStore } from '../boardSessionService';
import { govContractsFor, lineFor } from '../boardGovService';
import { ensureBoardSchema } from '../../../db/ensureBoardSchema';

/** Tab Board services (CC-20261130-u0st): identity by email, sign-in by emailed code, gov lines. No board request system (decision C). */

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
    govMemberProjects: async () => [], agentDomains: async () => [], enrolledName: async () => null, ...over,
  });
  it('an unknown email is known:false with no sections; case and spaces do not matter', async () => {
    expect(await resolveBoardIdentity(' Stranger@X.com ', deps())).toEqual({ email: 'stranger@x.com', name: 'stranger', known: false, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], govTeam: false, isGovDecider: false, isGovLead: false, staff: false });
  });
  it('v1.40.0 gov team: Ram and the gov lead are known, on the gov team, see every contract (gov_contracts) and are not approvers', async () => {
    for (const email of ['Ram@Colaberry.com', 'sharath@colaberry.com']) {
      const who = await resolveBoardIdentity(email, deps());
      expect(who).toMatchObject({ known: true, govTeam: true, isApprover: false, sections: ['gov_contracts'] });
    }
    // An approver is always on it; a stranger never is; BOARD_GOV_TEAM_EMAILS replaces the default list (the gov lead stays).
    expect((await resolveBoardIdentity('stranger@x.com', deps())).govTeam).toBe(false);
    const { govTeamEmails, isGovTeam } = await import('../govTeam');
    expect(isGovTeam('nobody@x.com', true)).toBe(true);
    expect(govTeamEmails({ BOARD_GOV_TEAM_EMAILS: ' A@x.com, junk ,b@x.com' } as never)).toEqual(['a@x.com', 'b@x.com', 'sharath@colaberry.com']);
    expect(govTeamEmails({} as never)).toEqual(['ali@colaberry.com', 'ram@colaberry.com', 'kes@colaberry.com', 'sharath@colaberry.com']);
  });
  it('staff flag: only a Colaberry employee on the staff roster; interns and outside emails never; a roster error fails closed', async () => {
    const grant = async () => ({ role: 'admin', extras: [], name: 'Farhat' });
    expect((await resolveBoardIdentity('Farhat@Colaberry.com', deps({ staffGrant: grant }))).staff).toBe(true);
    // An intern with management sections through a staff grant on a non-company email is not staff.
    const outside = await resolveBoardIdentity('intern@gmail.com', deps({ staffGrant: grant }));
    expect(outside.sections.length).toBeGreaterThan(0);
    expect(outside.staff).toBe(false);
    // A gov intern or agent builder on a company email without a staff grant is not staff.
    expect((await resolveBoardIdentity('obi@colaberry.com', deps({ govMemberProjects: async () => ['p1'], agentDomains: async () => ['sales'] }))).staff).toBe(false);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const boom = await resolveBoardIdentity('farhat@colaberry.com', deps({ staffGrant: async () => { throw new TypeError('db down'); } }));
    expect(boom.staff).toBe(false);
    expect(warn.mock.calls.map((c) => String(c[0])).join(' ')).toContain('board_identity_staff_lookup_failed');
    warn.mockRestore();
    const { likeExact } = await import('../boardIdentity');
    expect(likeExact('a_b%c\\d@colaberry.com')).toBe('a\\_b\\%c\\\\d@colaberry.com');
    const { isStaff } = await import('../boardIdentity');
    expect(await isStaff('farhat@colaberry.com', deps({ staffGrant: grant }))).toBe(true);
    expect(await isStaff('farhat@gmail.com', deps({ staffGrant: grant }))).toBe(false);
    expect(await isStaff('nobody@colaberry.com', deps())).toBe(false);
  });
  it('a gov intern is known through membership alone, with no management sections', async () => {
    const who = await resolveBoardIdentity('omolola@gmail.com', deps({ govMemberProjects: async () => ['p1'], enrolledName: async () => 'Omolola' }));
    expect(who).toMatchObject({ known: true, govMember: true, govProjects: ['p1'], agentDomains: [], sections: [], name: 'Omolola', isApprover: false });
  });
  it('an agent builder is known through their domains alone (the My Domain definition), de-duplicated and sorted', async () => {
    const who = await resolveBoardIdentity('builder@x.com', deps({ agentDomains: async () => ['sales', 'admissions', 'sales'] }));
    expect(who).toMatchObject({ known: true, agentDomains: ['admissions', 'sales'], govProjects: [], sections: [], isApprover: false });
  });
  it('a person in both programs carries both scopes', async () => {
    const who = await resolveBoardIdentity('both@x.com', deps({ agentDomains: async () => ['finance'], govMemberProjects: async () => ['p2', 'p1'] }));
    expect(who).toMatchObject({ agentDomains: ['finance'], govProjects: ['p1', 'p2'], govMember: true });
  });
  it('staff get exactly their role plus extra sections; the owner ROLE alone never makes an approver', async () => {
    const jackie = await resolveBoardIdentity('jackie@x.com', deps({ staffGrant: async () => ({ role: 'community_organizer', extras: [], name: 'Jackie' }) }));
    // comms_hub_registrants is listed separately from comms_hub so a registrant-free Comms Hub grant
    // is expressible. The community organizer holds BOTH, so her reach here is unchanged; the
    // equivalence is asserted by value in agentFactoryDomainRoles.test.ts, not claimed in a comment.
    expect(jackie.sections).toEqual(['comms_hub', 'comms_hub_registrants', 'dashboard']); expect(jackie.isApprover).toBe(false);
    const kes = await resolveBoardIdentity('kes@x.com', deps({ staffGrant: async () => ({ role: 'owner', extras: [], name: 'Kes' }) }));
    expect(kes.sections).toContain('gov_contracts'); expect(kes.isApprover).toBe(false);
  });
  it('the approver is known and reads every section', async () => {
    const ali = await resolveBoardIdentity('ALI@colaberry.com', deps());
    expect(ali).toMatchObject({ known: true, isApprover: true }); expect(ali.sections).toEqual(expect.arrayContaining(['gov_contracts', 'program', 'comms_hub']));
  });
  it('Kes approves only when the ONE platform list names them (Ali 2026-11-30: "me and Kes"), matched case-insensitively', async () => {
    const kes = await resolveBoardIdentity('kes@colaberry.com', deps({ approvers: () => ['ali@colaberry.com', 'Kes@Colaberry.com'] }));
    expect(kes).toMatchObject({ known: true, isApprover: true });
  });
  it('GP1: isGovDecider follows GOV_DECIDERS (default Ali), not the approver list: Kes, an approver, is not a decider', async () => {
    const before = process.env.GOV_DECIDERS;
    try {
      delete process.env.GOV_DECIDERS;
      const both = deps({ approvers: () => ['ali@colaberry.com', 'kes@colaberry.com'] });
      expect((await resolveBoardIdentity('Ali@Colaberry.com', both)).isGovDecider).toBe(true);
      const kes = await resolveBoardIdentity('kes@colaberry.com', both);
      expect(kes).toMatchObject({ isApprover: true, isGovDecider: false });
      process.env.GOV_DECIDERS = ' Kes@Colaberry.com ';
      expect((await resolveBoardIdentity('kes@colaberry.com', both)).isGovDecider).toBe(true);
      expect((await resolveBoardIdentity('ali@colaberry.com', both)).isGovDecider).toBe(false);
    } finally { if (before === undefined) delete process.env.GOV_DECIDERS; else process.env.GOV_DECIDERS = before; }
  });
  it('GP5: isGovLead follows BOARD_GOV_LEAD_EMAIL (default Sharath), case-blind; nobody else is the lead', async () => {
    const before = process.env.BOARD_GOV_LEAD_EMAIL;
    try {
      delete process.env.BOARD_GOV_LEAD_EMAIL;
      expect((await resolveBoardIdentity('Sharath@Colaberry.com', deps())).isGovLead).toBe(true);
      expect((await resolveBoardIdentity('ali@colaberry.com', deps({ approvers: () => ['ali@colaberry.com'] }))).isGovLead).toBe(false);
      process.env.BOARD_GOV_LEAD_EMAIL = ' Lead@Colaberry.com ';
      expect((await resolveBoardIdentity('lead@colaberry.com', deps())).isGovLead).toBe(true);
      expect((await resolveBoardIdentity('sharath@colaberry.com', deps())).isGovLead).toBe(false);
    } finally { if (before === undefined) delete process.env.BOARD_GOV_LEAD_EMAIL; else process.env.BOARD_GOV_LEAD_EMAIL = before; }
  });
  it('the live approver list is the platform one (TOOL_GRANT_APPROVERS), not a board-only setting', () => {
    const before = { t: process.env.TOOL_GRANT_APPROVERS, b: process.env.BOARD_APPROVERS };
    try {
      process.env.BOARD_APPROVERS = 'intruder@x.com';
      process.env.TOOL_GRANT_APPROVERS = 'ali@colaberry.com,kes@colaberry.com';
      expect(sqlIdentityDeps.approvers()).toEqual(['ali@colaberry.com', 'kes@colaberry.com']);
      delete process.env.TOOL_GRANT_APPROVERS;
      expect(sqlIdentityDeps.approvers()).toEqual(['ali@colaberry.com']);
    } finally {
      if (before.t === undefined) delete process.env.TOOL_GRANT_APPROVERS; else process.env.TOOL_GRANT_APPROVERS = before.t;
      if (before.b === undefined) delete process.env.BOARD_APPROVERS; else process.env.BOARD_APPROVERS = before.b;
    }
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
  it('a sign-in outlives its token date while the session row is live (sliding sign-in), and only then', async () => {
    const store = memSessions();
    const { token } = (await verifySignIn('a@x.com', await codeFor(store, 'a@x.com'), STATE, store))!;
    const id = (jwt.decode(token) as any).sub, past = Math.floor(Date.now() / 1000) - 60;
    // A token whose own exp ran out a minute ago (30+ days after sign-in) while the row was kept alive by use.
    const old = jwt.sign({ sub: id, email: 'a@x.com', role: 'board', iat: past - 31 * 86400, exp: past }, 'test-secret');
    expect(() => jwt.verify(old, 'test-secret')).toThrow(/expired/); // the token really is past its date
    expect((await verifyBoardToken(old, store))!.email).toBe('a@x.com');
    expect((await verifyBoardToken(old, store))!.sessionId).toBe(id); // same answer twice
    // Every other check still holds for an out-of-date token.
    expect(await verifyBoardToken(jwt.sign({ sub: id, email: 'a@x.com', role: 'board', exp: past }, 'other-secret'), store)).toBeNull();
    expect(await verifyBoardToken(jwt.sign({ sub: id, email: 'a@x.com', role: 'participant', exp: past }, 'test-secret'), store)).toBeNull();
    store.sessions.get(id).expires_at = new Date(Date.now() - 1); // 30 days unused: the row ends it
    expect(await verifyBoardToken(old, store)).toBeNull();
    store.sessions.get(id).expires_at = new Date(Date.now() + 1e9); await store.revokeSession(id); // signed out: ends it
    expect(await verifyBoardToken(old, store)).toBeNull();
  });
});

const who = (o: Partial<BoardIdentity>): BoardIdentity => ({ email: 'omolola@gmail.com', name: 'Omolola', known: true, isApprover: false, sections: [],
  govMember: true, govProjects: ['p1'], agentDomains: [], ...o });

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
  it('v1.40.0 the gov team (Ram, not an approver, not a member) gets the broad list and the interns emails, like an approver', async () => {
    const list = jest.fn().mockResolvedValue({ scope: 'all', projects: [card({ deliveryProjectId: 'not-mine' })] });
    const ram = who({ email: 'ram@colaberry.com', govMember: false, govProjects: [], sections: ['gov_contracts'], govTeam: true });
    const out = await govContractsFor(ram, list);
    expect(list).toHaveBeenCalledWith({ email: 'ram@colaberry.com', sections: ['gov_contracts', 'program'] });
    expect(out.contracts[0]).toMatchObject({ deliveryProjectId: 'not-mine', interns: [{ name: 'Akiwam', email: 'akiwam@gmail.com' }] });
    // ...and the shared list Ram opens first is assigned to that contract's interns (real govContractsFor, Basecamp stubbed).
    const { ensureGovTicketWith } = await import('../govTicket');
    const open = jest.fn(async () => ({ url: 'https://3.basecamp.com/1/buckets/2/todos/9', todoId: '9', listId: '7', follower: true, missing: [] }));
    await ensureGovTicketWith('not-mine', 'ram@colaberry.com', {
      stored: async () => null, line: async (id: string) => (await govContractsFor(ram, list)).contracts.find((c) => c.deliveryProjectId === id) ?? null,
      createList: async () => ({ listId: 7, name: 'Gov: x' }), findExisting: async () => null, open,
      save: async (t: any) => ({ id: 'k', createdAt: 'x', kind: 'gov', listId: null, ...t }) as any, // test stub: the stored row shape is not under test
      bucket: () => '24865175', lead: () => ['ali@colaberry.com', 'ram@colaberry.com', 'kes@colaberry.com', 'sharath@colaberry.com'],
      now: () => new Date('2026-12-02T15:00:00Z'),
    } as any); // test stub: only the fields ensureGovTicketWith reads
    const input = (open.mock.calls[0] as unknown as [unknown, { assigneeEmails: string[] }])[1];
    expect(input.assigneeEmails).toEqual(expect.arrayContaining(['akiwam@gmail.com', 'ali@colaberry.com', 'ram@colaberry.com', 'kes@colaberry.com', 'sharath@colaberry.com']));
  });
  it('the approver sees interns\' emails; someone with no gov access gets nothing and nothing is read', async () => {
    expect(lineFor(card() as any, true).interns[0].email).toBe('akiwam@gmail.com');
    const list = jest.fn();
    expect(await govContractsFor(who({ govMember: false, sections: ['comms_hub'] }), list)).toEqual({ scope: 'none', contracts: [] });
    expect(list).not.toHaveBeenCalled();
  });
});

describe('schema', () => {
  it('creates the sign-in and ticket-store tables but no board REQUEST table (decision C: requests stay in the platform queues) and survives a failing statement', async () => {
    const sql: string[] = [];
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await ensureBoardSchema(async (q) => { sql.push(q); if (q.includes('idx_board_sessions_email')) throw new Error('boom'); });
    const all = sql.join('\n');
    for (const t of ['board_signin_codes', 'board_sessions']) expect(all).toContain(`CREATE TABLE IF NOT EXISTS ${t}`);
    expect(all).not.toMatch(/board_request/);
    expect(warn).toHaveBeenCalled(); warn.mockRestore();
  });
});
