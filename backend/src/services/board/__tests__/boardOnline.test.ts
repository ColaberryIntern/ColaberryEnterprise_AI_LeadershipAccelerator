import { onlineFor, __resetOnlineForTests, type OnlineDeps } from '../boardOnline';
import type { BoardIdentity } from '../boardIdentity';

/** AB2.1: who shows in Online now, in what order, with what status, and never an email (CC-20261205-sch1). */
const id = (email: string, p: Partial<BoardIdentity> = {}): BoardIdentity => ({ email, name: email.split('@')[0], known: true, isApprover: false, sections: [],
  govMember: false, govProjects: [], agentDomains: [], mgmtRole: null, ...p });
const NOW = Date.parse('2026-12-08T16:00:00Z');
const people: Record<string, BoardIdentity> = {
  'ali@colaberry.com': id('ali@colaberry.com', { isApprover: true, mgmtRole: 'owner', name: 'Ali' }),
  'sohail@colaberry.com': id('sohail@colaberry.com', { mgmtRole: 'marketing', name: 'Sohail' }),
  'ruth@x.com': id('ruth@x.com', { agentDomains: ['curriculum'], name: 'Ruth' }),
  'broken@x.com': id('broken@x.com'),
};
const deps = (enrolled: string[]): OnlineDeps => ({
  presence: { beat: jest.fn(), recent: jest.fn(async () => [
    { email: 'ruth@x.com', seen: new Date(NOW - 10_000), active: new Date(NOW - 10_000) },
    { email: 'sohail@colaberry.com', seen: new Date(NOW - 20_000), active: null },
    { email: 'broken@x.com', seen: new Date(NOW - 5_000), active: null },
    { email: 'ali@colaberry.com', seen: new Date(NOW - 3 * 3600_000), active: null },
  ]) },
  resolve: jest.fn(async (e: string) => { if (e === 'broken@x.com') throw new Error('db'); return people[e]; }),
  enrollments: jest.fn(async (emails: string[]) => new Map(emails.filter((e) => enrolled.includes(e)).map((e) => [e, { id: `enr-${e.split('@')[0]}`, cohortId: null }]))),
});

beforeEach(() => { __resetOnlineForTests(); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });

it('an intern sees their manager live and Ali offline with last seen in Central; not other interns; a broken row is skipped', async () => {
  const me = id('sarbjit@x.com', { agentDomains: ['marketing'] });
  const out = await onlineFor(me, deps(['sohail@colaberry.com', 'ali@colaberry.com']), NOW);
  expect(out.people).toEqual([
    { peerKey: 'enr-sohail', name: 'Sohail', relation: 'Your manager · Marketing', kind: 'other', status: 'live', lastSeen: null },
    { peerKey: 'enr-ali', name: 'Ali', relation: 'Approver', kind: 'employee', status: 'offline', lastSeen: 'Dec 8, 7:00 AM CT' },
  ]);
  expect(JSON.stringify(out.people)).not.toContain('@');
  expect(out.emailByPeer.get('enr-sohail')).toBe('sohail@colaberry.com');
});

it('someone with no portal account shows without a Message key', async () => {
  const me = id('sarbjit@x.com', { agentDomains: ['marketing'] });
  const out = await onlineFor(me, deps([]), NOW);
  expect(out.people.every((p) => p.peerKey === null)).toBe(true);
});

it('Ali sees everyone known, active first', async () => {
  const out = await onlineFor(people['ali@colaberry.com'], deps([]), NOW);
  expect(out.people.map((p) => [p.name, p.status])).toEqual([['Ruth', 'active'], ['Sohail', 'live']]);
});
