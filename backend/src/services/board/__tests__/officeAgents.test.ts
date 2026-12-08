const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
import { agentsFor, DEPT_NOTICE, inboxGeniusLink, liveDeliveredAgents, MAX_DEPT, type AgentDeps } from '../officeAgents';
import type { BoardIdentity } from '../boardIdentity';

/** WC1.4: InboxGenius only with an https INBOXGENIUS_URL; delivered department agents listed with "Chat coming". */
const STAFF: BoardIdentity = { email: 'farhat@colaberry.com', name: 'F', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], staff: true };
const onDuty = async () => ({ onDuty: true, enrollmentId: 'e1' });
const deps = (o: Partial<AgentDeps> = {}): AgentDeps => ({ mayaDesk: onDuty, env: {}, log: jest.fn(), ...o });
const DEPT = [{ id: '11111111-1111-4111-8111-111111111111', domainKey: 'sales', title: 'Lead follow-up drafter' },
  { id: '22222222-2222-4222-8222-222222222222', domainKey: 'finance', title: 'Invoice chaser' }];

describe('inboxGeniusLink', () => {
  it('https only; unset, blank, http:, javascript: and junk give no link', () => {
    expect(inboxGeniusLink({ INBOXGENIUS_URL: 'https://inbox.colaberry.ai' })).toBe('https://inbox.colaberry.ai/');
    for (const v of [undefined, '', '   ', 'http://inbox.colaberry.ai', 'javascript:alert(1)', 'not a url', 'https://']) {
      expect(inboxGeniusLink({ INBOXGENIUS_URL: v })).toBeNull();
    }
  });
});

describe('agentsFor (WC1.4)', () => {
  it('set → InboxGenius carries the link; unset → the row shows with no link; it never offers Chat', async () => {
    const set = (await agentsFor(STAFF, deps({ env: { INBOXGENIUS_URL: 'https://inbox.colaberry.ai/app' } }))).agents.find((a) => a.key === 'inboxgenius');
    expect(set).toMatchObject({ name: 'InboxGenius', chat: false, link: 'https://inbox.colaberry.ai/app' });
    const unset = (await agentsFor(STAFF, deps())).agents.find((a) => a.key === 'inboxgenius');
    expect(unset).toMatchObject({ chat: false, link: null });
    const http = (await agentsFor(STAFF, deps({ env: { INBOXGENIUS_URL: 'http://inbox.colaberry.ai' } }))).agents.find((a) => a.key === 'inboxgenius');
    expect(http?.link).toBeNull();
  });

  it('delivered department agents follow, each "Chat coming" with no Chat or link; order is Cory, Maya, InboxGenius, departments', async () => {
    const g = await agentsFor(STAFF, deps({ delivered: async () => DEPT }));
    expect(g.notice).toBeNull();
    expect(g.agents.map((a) => a.key)).toEqual(['cory', 'maya', 'inboxgenius', 'dept-' + DEPT[0].id, 'dept-' + DEPT[1].id]);
    expect(g.agents[3]).toEqual({ key: 'dept-' + DEPT[0].id, name: 'Lead follow-up drafter', title: 'Department agent · sales', chat: false, link: null, note: 'Chat coming' });
  });

  it('none delivered → no department rows and no notice', async () => {
    const g = await agentsFor(STAFF, deps({ delivered: async () => [] }));
    expect(g.agents.map((a) => a.key)).toEqual(['cory', 'maya', 'inboxgenius']); expect(g.notice).toBeNull();
  });

  it('the department read failing keeps Cory, Maya and InboxGenius, sets the notice and logs the class', async () => {
    const d = deps({ delivered: async () => { throw Object.assign(new Error('db'), { name: 'SequelizeDatabaseError' }); } });
    const g = await agentsFor(STAFF, d);
    expect(g.agents.map((a) => a.key)).toEqual(['cory', 'maya', 'inboxgenius']);
    expect(g.notice).toBe(DEPT_NOTICE);
    expect(d.log).toHaveBeenCalledWith('office_dept_agents_failed', 'SequelizeDatabaseError');
  });

  it('caps the department list at MAX_DEPT', async () => {
    const many = Array.from({ length: MAX_DEPT + 5 }, (_, i) => ({ id: String(i), domainKey: 'ops', title: 'Agent ' + i }));
    const g = await agentsFor(STAFF, deps({ delivered: async () => many }));
    expect(g.agents.filter((a) => a.key.startsWith('dept-'))).toHaveLength(MAX_DEPT);
  });
});

describe('liveDeliveredAgents', () => {
  it('reads delivered proposals only, newest first, capped, and maps the rows', async () => {
    mockQuery.mockResolvedValueOnce([{ id: 'a', domain_key: 'sales', title: 'T' }]);
    expect(await liveDeliveredAgents()).toEqual([{ id: 'a', domainKey: 'sales', title: 'T' }]);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/FROM agent_capability_proposals WHERE status = 'delivered' ORDER BY updated_at DESC LIMIT :n/);
    expect(opts.replacements).toEqual({ n: MAX_DEPT });
  });
  it('a query failure propagates (agentsFor turns it into the notice)', async () => {
    mockQuery.mockRejectedValueOnce(new Error('down'));
    await expect(liveDeliveredAgents()).rejects.toThrow('down');
  });
});
