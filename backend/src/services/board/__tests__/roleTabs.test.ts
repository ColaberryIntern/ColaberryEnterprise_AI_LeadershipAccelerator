import { ROLE_DOMAINS, managerDomains, roleTabFor, viewAsEmails, finalApproverEmails, RoleTabError } from '../roleTabs';
import { MGMT_ROLES } from '../../access/mgmtRoles';
import { AGENT_AUDIENCES, canSeePerson, registerAudience, relationTo, centralTime, type OnlinePerson } from '../onlineNow';

const ALL = ['admissions', 'marketing', 'sales', 'learner_success', 'website'];
const ALI = { email: 'ali@colaberry.com', mgmtRole: 'owner', agentDomains: [] as string[] };
const MKT = { email: 'sohail@colaberry.com', mgmtRole: 'marketing', agentDomains: [] as string[] };

describe('roleTabs (AB1.1)', () => {
  it('maps every one of the 17 roles, with M0 1A: Revenue -> sales, Support -> learner_success', () => {
    expect(Object.keys(ROLE_DOMAINS).sort()).toEqual([...MGMT_ROLES].sort());
    expect(ROLE_DOMAINS.revenue).toEqual(['sales']);
    expect(ROLE_DOMAINS.support).toEqual(['learner_success']);
    expect(ROLE_DOMAINS.recruiter).toEqual(['recruiting']);
    expect(ROLE_DOMAINS.gov_proposals).toEqual([]); // GV2.2: no agent domain
  });

  it('a marketing holder sees a "Marketing" tab with no View as', () => {
    const t = roleTabFor(MKT, ALL)!;
    expect(t).toMatchObject({ role: 'marketing', label: 'Marketing', domains: ['marketing'], viewingAs: false, canViewAs: false, roles: [] });
  });

  it('Ali sees "Owner" with all 17 roles in View as, and every domain', () => {
    const t = roleTabFor(ALI, ALL)!;
    expect(t.label).toBe('Owner');
    expect(t.canViewAs).toBe(true);
    expect(t.roles).toHaveLength(17);
    expect(t.domains).toEqual([...ALL].sort());
  });

  it('View as shows that role exactly, flagged viewingAs', () => {
    expect(roleTabFor(ALI, ALL, 'marketing')).toMatchObject({ role: 'marketing', label: 'Marketing', domains: ['marketing'], viewingAs: true });
  });

  it('as= from anyone else is 403; an unknown role is 400', () => {
    expect(() => roleTabFor(MKT, ALL, 'revenue')).toThrow(RoleTabError);
    try { roleTabFor(MKT, ALL, 'revenue'); } catch (e) { expect((e as RoleTabError).status).toBe(403); }
    try { roleTabFor(ALI, ALL, 'ceo'); } catch (e) { expect((e as RoleTabError).status).toBe(400); }
  });

  it('an intern with no role gets no tab', () => {
    expect(roleTabFor({ email: 'i@x.com', mgmtRole: null, agentDomains: ['marketing'] }, ALL)).toBeNull();
  });

  it('RND-43: a person who MANAGES a domain (but does not build it) keeps the manager step (Swati, curriculum)', () => {
    expect(managerDomains({ email: 'swati@x.com', mgmtRole: 'curriculum', agentDomains: ['curriculum'], builtDomains: [] })).toEqual(['curriculum']);
  });

  it('RND-43: a person who both manages and builds a domain still never approves it (builtDomains wins)', () => {
    expect(managerDomains({ email: 'megan@x.com', mgmtRole: 'communications', agentDomains: ['communications'], builtDomains: ['communications'] })).toEqual([]);
  });

  it('RND-43: without builtDomains the old, stricter rule holds (a caller that cannot tell cannot widen access)', () => {
    expect(managerDomains({ email: 'swati@x.com', mgmtRole: 'curriculum', agentDomains: ['curriculum'] })).toEqual([]);
  });

  it('a role holder never manages the domain they build (Megan holds communications and builds it)', () => {
    expect(managerDomains({ email: 'megan@x.com', mgmtRole: 'communications', agentDomains: ['communications'] })).toEqual([]);
  });

  it('env lists override, default is Ali only', () => {
    expect(viewAsEmails('')).toEqual(['ali@colaberry.com']);
    expect(finalApproverEmails(' A@x.com , b@x.com ')).toEqual(['a@x.com', 'b@x.com']);
  });
});

const person = (p: Partial<OnlinePerson> & { email: string }): OnlinePerson => ({ mgmtRole: null, agentDomains: [], isApprover: false, known: true, ...p });
describe('onlineNow (AB2.1, M0 6A)', () => {
  const ali = person({ email: 'ali@colaberry.com', isApprover: true, mgmtRole: 'owner' });
  const kes = person({ email: 'kes@colaberry.com', isApprover: true });
  const mgr = person({ email: 'sohail@colaberry.com', mgmtRole: 'marketing' });
  const intern = person({ email: 'sarbjit@x.com', agentDomains: ['marketing'] });
  const other = person({ email: 'ruth@x.com', agentDomains: ['curriculum'] });

  it('an intern sees their manager, Ali and Kes, never another intern', () => {
    expect(canSeePerson(intern, mgr)).toBe(true);
    expect(canSeePerson(intern, ali)).toBe(true);
    expect(canSeePerson(intern, kes)).toBe(true);
    expect(canSeePerson(intern, other)).toBe(false);
  });
  it('a manager sees their interns and the approvers, not other domains', () => {
    expect(canSeePerson(mgr, intern)).toBe(true);
    expect(canSeePerson(mgr, other)).toBe(false);
    expect(canSeePerson(mgr, ali)).toBe(true);
  });
  it('approvers see everyone known; nobody sees an unknown email or themselves', () => {
    expect(canSeePerson(ali, other)).toBe(true);
    expect(canSeePerson(ali, person({ email: 'x@y.com', known: false }))).toBe(false);
    expect(canSeePerson(ali, ali)).toBe(false);
  });
  it('another build can register its own audience', () => {
    const off = registerAudience((v, p) => v.email === 'ruth@x.com' && p.email === 'sarbjit@x.com');
    expect(canSeePerson(other, intern)).toBe(true);
    off();
    expect(canSeePerson(other, intern)).toBe(false);
    expect(AGENT_AUDIENCES).toHaveLength(4);
  });
  it('says what each person is to the viewer', () => {
    const label = (r: string | null | undefined) => (r === 'marketing' ? 'Marketing' : r === 'owner' ? 'Owner' : null);
    expect(relationTo(intern, mgr, label)).toBe('Your manager · Marketing');
    expect(relationTo(mgr, intern, label)).toBe('Your intern · marketing');
    expect(relationTo(intern, ali, label)).toBe('Approver');
  });
  it('times are Central', () => {
    expect(centralTime(new Date('2026-12-08T15:40:00Z'))).toBe('Dec 8, 9:40 AM CT');
  });
});
