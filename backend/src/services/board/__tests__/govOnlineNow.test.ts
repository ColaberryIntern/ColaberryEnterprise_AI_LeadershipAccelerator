jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a), where: jest.fn(), fn: jest.fn(), col: jest.fn() } }));
jest.mock('../boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));
// boardRouteKit (govDeciders) imports campusRoutes, which loads the campus models; only logFailure is reached from it.
jest.mock('../../../routes/campusRoutes', () => ({ logFailure: jest.fn(), sendValidated: jest.fn() }));

import { govAudience, govRoleOf, makeGovAudience, type OnlinePerson } from '../govOnlineAudience';
import { __resetGovOnlineForTests, centralTime, enrollmentsFor, govCard, govLeadEmails, GovMessageRefused, govOnlineFor, openGovConversation,
  type GovOnlineDeps, type GovPerson } from '../govOnline';
import type { PresenceRow } from '../boardPresence';
import type { govContractsFor, GovContractLine } from '../boardGovService';

/**
 * GV3.2 (design "Online now + messages"): who on the gov team sees whom, the DM gate (an intern can never open a thread with
 * another intern), and the [govc:<id>] card's live stage.
 */
const NOW = Date.parse('2026-12-08T15:40:00Z');
const P1 = '11111111-1111-4111-8111-111111111111', P2 = '22222222-2222-4222-8222-222222222222';
const base = { known: true, isApprover: false, sections: [] as string[], agentDomains: [] as string[], govMember: false, govProjects: [] as string[] };
const person = (email: string, name: string, over: Partial<GovPerson> = {}): GovPerson => ({ ...base, email, name, ...over });
const ALI = person('ali@colaberry.com', 'Ali Muwwakkil', { isApprover: true, govTeam: true });
const KES = person('kes@colaberry.com', 'Kes', { isApprover: true, govTeam: true });
const RAM = person('ram@colaberry.com', 'Ram', { govTeam: true });
const SHARATH = person('sharath@colaberry.com', 'Sharath', { govTeam: true });
const OMO = person('omolola@gmail.com', 'Omolola', { govMember: true, govProjects: [P1] });
const OBI = person('obi@gmail.com', 'Obi', { govMember: true, govProjects: [P2] });
const STRANGER = person('who@x.com', 'Nobody', { known: false });
const AGENT = person('agent@x.com', 'Agent Builder', { agentDomains: ['ops'] });
const EVERYONE = [ALI, KES, RAM, SHARATH, OMO, OBI, STRANGER, AGENT];
const LEADS = new Set(['sharath@colaberry.com']);
const withRole = (p: GovPerson): OnlinePerson => ({ ...p, mgmtRole: LEADS.has(p.email) ? 'gov_proposals' : null });
const rule = makeGovAudience(['ali@colaberry.com']);
const sees = (v: GovPerson) => EVERYONE.filter((p) => rule(withRole(v), withRole(p))).map((p) => p.name).sort();

describe('govAudience: visibility per person', () => {
  it('an intern sees Sharath and Ali, never another intern, Kes, Ram or an agent builder', () => {
    expect(sees(OMO)).toEqual(['Ali Muwwakkil', 'Sharath']);
    expect(sees(OBI)).toEqual(['Ali Muwwakkil', 'Sharath']);
  });
  it('Sharath (gov_proposals) sees the interns on his contracts and Ali', () => {
    expect(sees(SHARATH)).toEqual(['Ali Muwwakkil', 'Obi', 'Omolola']);
  });
  it('Ali (the gov decider) sees everyone on the gov team, not himself', () => {
    expect(sees(ALI)).toEqual(['Obi', 'Omolola', 'Sharath']);
  });
  it('Kes sees no gov people via this rule, and nobody sees Kes through it (M0 decision 6)', () => {
    expect(sees(KES)).toEqual([]);
    expect(EVERYONE.filter((v) => rule(withRole(v), withRole(KES)))).toEqual([]);
  });
  it('an unknown person sees no one and is seen by no one; an agent builder or Ram is not on this rule', () => {
    expect(sees(STRANGER)).toEqual([]);
    expect(sees(AGENT)).toEqual([]);
    expect(sees(RAM)).toEqual([]);
    expect(EVERYONE.filter((v) => rule(withRole(v), withRole(STRANGER)))).toEqual([]);
    expect(rule(withRole(ALI), withRole({ ...SHARATH, known: false }))).toBe(false);
  });
  it('the sharath role comes from mgmt_role, not the email: without the role he is nobody here', () => {
    expect(rule(withRole(OMO), { ...SHARATH, mgmtRole: null })).toBe(false);
    expect(govRoleOf({ ...OMO, mgmtRole: 'gov_proposals' }, [])).toBe('lead');
  });
  it('emails compare case-insensitively; nobody sees themselves', () => {
    expect(rule(withRole(ALI), { ...withRole(ALI), email: 'ALI@colaberry.com ' })).toBe(false);
    expect(makeGovAudience([' ALI@Colaberry.com '])(withRole(OMO), withRole(ALI))).toBe(true);
  });
  it('govAudience reads GOV_DECIDERS like requireGovDecider: unset means Ali; set to Kes moves the decider role', () => {
    delete process.env.GOV_DECIDERS;
    expect(govAudience(withRole(OMO), withRole(ALI))).toBe(true);
    expect(govAudience(withRole(OMO), withRole(KES))).toBe(false);
    process.env.GOV_DECIDERS = 'kes@colaberry.com';
    expect(govAudience(withRole(OMO), withRole(KES))).toBe(true);
    expect(govAudience(withRole(OMO), withRole(ALI))).toBe(false);
    delete process.env.GOV_DECIDERS;
  });
  it('is pure: the same inputs give the same answer twice and nothing is changed', () => {
    const v = withRole(OMO), p = withRole(SHARATH), before = JSON.stringify([v, p]);
    expect(rule(v, p)).toBe(rule(v, p));
    expect(JSON.stringify([v, p])).toBe(before);
  });
});

const row = (email: string, agoMs: number): PresenceRow => ({ email, seen: new Date(NOW - agoMs), active: null });
const ENR: Record<string, { id: string; cohortId: string | null }> = {
  'ali@colaberry.com': { id: 'e-ali', cohortId: null }, 'sharath@colaberry.com': { id: 'e-sha', cohortId: null },
  'omolola@gmail.com': { id: 'e-omo', cohortId: 'c1' }, 'obi@gmail.com': { id: 'e-obi', cohortId: 'c2' }, 'kes@colaberry.com': { id: 'e-kes', cohortId: null },
};
function deps(over: Partial<GovOnlineDeps> = {}, rows: PresenceRow[] = [row('ali@colaberry.com', 1000), row('sharath@colaberry.com', 10 * 60_000),
  row('omolola@gmail.com', 2000), row('obi@gmail.com', 3000), row('kes@colaberry.com', 1000), row('who@x.com', 1000)]): GovOnlineDeps {
  const byEmail = new Map(EVERYONE.map((p) => [p.email, p]));
  return {
    presence: { recent: jest.fn(async () => rows) },
    resolve: jest.fn(async (e: string) => byEmail.get(e) ?? person(e, e, { known: false })),
    leads: jest.fn(async () => LEADS),
    enrollments: jest.fn(async (emails: string[]) => new Map(emails.filter((e) => ENR[e]).map((e) => [e, ENR[e]]))),
    openDm: jest.fn(async (a: string, b: string) => ({ roomId: 'room-' + [a, b].sort().join('-') })),
    deciders: () => ['ali@colaberry.com'],
    ...over,
  };
}

beforeEach(() => { __resetGovOnlineForTests(); mockQuery.mockReset(); });

describe('govOnlineFor', () => {
  it('an intern: Ali live, Sharath offline with last seen in Central; names only, never an email', async () => {
    const { people, emailByPeer } = await govOnlineFor(OMO, deps(), NOW);
    expect(people).toEqual([
      { peerKey: 'e-ali', name: 'Ali Muwwakkil', relation: 'Decides the gov bids', status: 'live', lastSeen: null },
      { peerKey: 'e-sha', name: 'Sharath', relation: 'Gov proposals lead', status: 'offline', lastSeen: 'Dec 8, 9:30 AM CT' },
    ]);
    expect(JSON.stringify(people)).not.toMatch(/@/);
    expect(emailByPeer.get('e-sha')).toBe('sharath@colaberry.com');
  });
  it('Sharath sees both interns and Ali; Ali sees both interns and Sharath', async () => {
    expect((await govOnlineFor(SHARATH, deps(), NOW)).people.map((p) => p.name)).toEqual(['Ali Muwwakkil', 'Obi', 'Omolola']);
    expect((await govOnlineFor(ALI, deps(), NOW)).people.map((p) => p.name)).toEqual(['Obi', 'Omolola', 'Sharath']);
  });
  it('Kes, Ram and an unknown viewer get an empty list without reading presence', async () => {
    for (const v of [KES, RAM, STRANGER]) {
      const d = deps();
      expect((await govOnlineFor(v, d, NOW)).people).toEqual([]);
      expect(d.presence.recent).not.toHaveBeenCalled();
    }
  });
  it('boundary: nobody checked in -> empty; a person with no portal account shows with peerKey null (no Message)', async () => {
    expect((await govOnlineFor(OMO, deps({}, []), NOW)).people).toEqual([]);
    const d = deps({ enrollments: jest.fn(async () => new Map()) });
    const { people, emailByPeer } = await govOnlineFor(OMO, d, NOW);
    expect(people.every((p) => p.peerKey === null)).toBe(true);
    expect(emailByPeer.size).toBe(0);
  });
  it('one identity that fails to resolve is skipped (logged), the rest still show', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const d = deps({ resolve: jest.fn(async (e: string) => { if (e === 'sharath@colaberry.com') throw new TypeError('db'); return EVERYONE.find((p) => p.email === e)!; }) });
    expect((await govOnlineFor(OMO, d, NOW)).people.map((p) => p.name)).toEqual(['Ali Muwwakkil']);
    expect(warn.mock.calls[0][0]).toContain('"error_class":"TypeError"');
    warn.mockRestore();
  });
  it('a presence read that fails rejects (the route answers 500)', async () => {
    await expect(govOnlineFor(OMO, deps({ presence: { recent: jest.fn(async () => { throw new Error('down'); }) } }), NOW)).rejects.toThrow('down');
  });
  it('many rows: duplicates collapse, 200 people do not break it, and it is the same twice', async () => {
    const many = Array.from({ length: 200 }, (_, i) => row(`intern${i}@gmail.com`, 1000));
    const d = deps({ resolve: jest.fn(async (e: string) => person(e, e.split('@')[0], { govMember: true, govProjects: [P1] })) },
      [...many, ...many]);
    const first = await govOnlineFor(ALI, d, NOW), second = await govOnlineFor(ALI, d, NOW);
    expect(first.people).toHaveLength(200);
    expect(second.people).toEqual(first.people);
  });
});

describe('openGovConversation', () => {
  it('an intern cannot message another intern: 403 NotInYourGovList, no room opened', async () => {
    const d = deps();
    const err = await openGovConversation(OMO, 'e-obi', d, NOW).catch((e) => e);
    expect(err).toBeInstanceOf(GovMessageRefused);
    expect(err.status).toBe(403);
    expect(err.errorClass).toBe('NotInYourGovList');
    expect(d.openDm).not.toHaveBeenCalled();
  });
  it('Kes cannot open a gov thread through this route (403)', async () => {
    await expect(openGovConversation(KES, 'e-omo', deps(), NOW)).rejects.toMatchObject({ status: 403 });
  });
  it('an intern opens the thread with Sharath as themselves; twice gives the same room', async () => {
    const d = deps();
    const a = await openGovConversation(OMO, 'e-sha', d, NOW), b = await openGovConversation(OMO, 'e-sha', d, NOW);
    expect(a).toEqual(b);
    expect(d.openDm).toHaveBeenCalledWith('e-omo', 'e-sha', 'c1');
  });
  it('a cross-cohort refusal is retried from the staff side (Sharath), the same room', async () => {
    const dmErr = Object.assign(new Error('You can only message people in your cohort'), { name: 'DmError' });
    const openDm = jest.fn().mockRejectedValueOnce(dmErr).mockResolvedValueOnce({ roomId: 'r1' });
    expect(await openGovConversation(OMO, 'e-sha', deps({ openDm }), NOW)).toEqual({ roomId: 'r1' });
    expect(openDm).toHaveBeenLastCalledWith('e-sha', 'e-omo', null);
  });
  it('a refusal toward an intern is never retried from the other side (Ali -> intern rethrows)', async () => {
    const dmErr = Object.assign(new Error('nope'), { name: 'DmError' });
    const openDm = jest.fn().mockRejectedValue(dmErr);
    await expect(openGovConversation(ALI, 'e-omo', deps({ openDm }), NOW)).rejects.toMatchObject({ name: 'DmError' });
    expect(openDm).toHaveBeenCalledTimes(1);
  });
  it('409 when the viewer has no portal account; an upstream failure propagates', async () => {
    const enr = jest.fn(async (emails: string[]) => new Map(emails.filter((e) => e !== 'omolola@gmail.com' && ENR[e]).map((e) => [e, ENR[e]])));
    // the list lookup still needs Sharath's enrollment; the viewer's own is missing
    await expect(openGovConversation(OMO, 'e-sha', deps({ enrollments: enr }), NOW)).rejects.toMatchObject({ status: 409, errorClass: 'NoPortalAccount' });
    await expect(openGovConversation(OMO, 'e-sha', deps({ openDm: jest.fn(async () => { throw new TypeError('db'); }) }), NOW)).rejects.toThrow('db');
  });
});

describe('govCard: the live stage of a [govc:<id>] card', () => {
  const line = (id: string, stage: GovContractLine['stage']): GovContractLine => ({ key: 'k', title: 'TxDOT Grants', agency: null, stage, closeDate: null, daysLeft: 4, buildPct: null,
    verified: null, total: null, interns: [], deliveryProjectId: id, updatedAt: null });
  it('shows the contract\'s current stage, and a later read shows the new one', async () => {
    // Typed as the real reader (govContractsFor), so the mock checks against its contract.
    const list = jest.fn<ReturnType<typeof govContractsFor>, Parameters<typeof govContractsFor>>()
      .mockResolvedValueOnce({ scope: 'member', contracts: [line(P1, 'ready_to_assign')] })
      .mockResolvedValueOnce({ scope: 'member', contracts: [line(P1, 'in_build')] });
    expect(await govCard(OMO, P1, list)).toEqual({ projectId: P1, title: 'TxDOT Grants', stage: 'ready_to_assign', stageLabel: 'Ready to assign: waiting for interns', daysLeft: 4 });
    expect((await govCard(OMO, P1, list))!.stageLabel).toBe('In build: the proposal is being written');
  });
  it('null for a contract the reader\'s board does not show (another intern\'s, or passed)', async () => {
    const list = jest.fn(async () => ({ scope: 'member' as const, contracts: [line(P1, 'in_build')] }));
    expect(await govCard(OMO, P2, list)).toBeNull();
    expect(await govCard(OMO, P1, jest.fn(async () => ({ scope: 'none' as const, contracts: [] })))).toBeNull();
  });
});

describe('sql reads', () => {
  it('enrollmentsFor: no query for no emails; lower-cased, de-duplicated replacements', async () => {
    expect((await enrollmentsFor([])).size).toBe(0);
    expect(mockQuery).not.toHaveBeenCalled();
    mockQuery.mockResolvedValue([{ email: 'a@x.com', id: 'e1', cohortId: null }]);
    expect((await enrollmentsFor(['A@x.com', 'a@x.com'])).get('a@x.com')).toEqual({ id: 'e1', cohortId: null });
    expect(mockQuery.mock.calls[0][1].replacements).toEqual({ emails: ['a@x.com'] });
  });
  it('govLeadEmails: staff rows holding gov_proposals, parameterised', async () => {
    mockQuery.mockResolvedValue([{ email: 'sharath@colaberry.com' }]);
    expect([...(await govLeadEmails())]).toEqual(['sharath@colaberry.com']);
    expect(mockQuery.mock.calls[0][0]).toContain("cm.role = 'staff' AND cm.mgmt_role = :role");
    expect(mockQuery.mock.calls[0][1].replacements).toEqual({ role: 'gov_proposals' });
  });
  it('centralTime prints Central with CT', () => {
    expect(centralTime(new Date('2026-12-08T15:40:00Z'))).toBe('Dec 8, 9:40 AM CT');
  });
});
