import { ensureGovTicketWith, govAssignees, govDueOn, govLeadEmail, govMarker, govTicketHtml, govTodoTitle, type GovTicketDeps } from '../govTicket';
import type { GovContractLine } from '../boardGovService';

/** CC-20261201-4x3a T007: the contract's own Basecamp list + one to-do, on the first click (I/O injected). */
const P = '33333333-3333-4333-8333-333333333333';
const LINE: GovContractLine = { key: 'k', title: 'Herriman <Work> Orders', agency: 'Herriman City', stage: 'in_build', closeDate: '2026-12-10T00:00:00Z',
  daysLeft: 8, buildPct: null, verified: null, total: null, deliveryProjectId: P, updatedAt: null,
  interns: [{ name: 'Omolola', email: 'Omolola@Gmail.com' }, { name: 'Dev No-Email' }] };
const NOW = new Date('2026-12-02T15:00:00Z');

function deps(over: Partial<GovTicketDeps> = {}) {
  const saved: any[] = [];
  const d: GovTicketDeps = {
    stored: jest.fn(async () => null),
    line: jest.fn(async () => LINE),
    createList: jest.fn(async () => ({ listId: 77, name: 'Gov: Herriman' })),
    findExisting: jest.fn(async () => null),
    open: jest.fn(async () => ({ url: 'https://3.basecamp.com/1/buckets/2/todos/900', todoId: '900', listId: '77', follower: true, missing: [] })),
    save: jest.fn(async (t) => { saved.push(t); return { id: 'k', createdAt: 'x', kind: 'gov', listId: null, ...t } as any; }),
    bucket: () => '24865175',
    lead: () => 'sharath@colaberry.com',
    now: () => NOW,
    ...over,
  };
  return { d, saved };
}

describe('gov ticket content', () => {
  it('the scope line comes first; no pricing promise is broken; the marker ties it to the contract; all escaped', () => {
    const html = govTicketHtml(LINE, P);
    expect(html.indexOf('This list is ONLY for the proposal for')).toBe(html.indexOf('<p><strong>') + '<p><strong>'.length);
    expect(html).toContain('Herriman &lt;Work&gt; Orders');
    expect(html).not.toContain('<Work>');
    expect(html).toContain('Pricing and approvals are never posted here');
    expect(html).toContain('final sign-off');
    expect(html.endsWith(`<p>${govMarker(P)}</p>`)).toBe(true);
    expect(govTodoTitle({ title: 'x'.repeat(400) }).length).toBe(250);
  });
  it('assignees: the interns by email, the gov lead, Ali, the clicker, each once and lower-case', () => {
    expect(govAssignees(LINE, 'Kes@Colaberry.com', 'sharath@colaberry.com'))
      .toEqual(['omolola@gmail.com', 'sharath@colaberry.com', 'ali@colaberry.com', 'kes@colaberry.com']);
    expect(govAssignees(LINE, 'ali@colaberry.com', 'sharath@colaberry.com')).toHaveLength(3);
  });
  it('due on the close date when it is today or later; a past or missing date falls back to the default', () => {
    expect(govDueOn(LINE, NOW)).toBe('2026-12-10');
    expect(govDueOn({ closeDate: '2026-12-02' }, NOW)).toBe('2026-12-02');
    expect(govDueOn({ closeDate: '2026-11-30' }, NOW)).toBeUndefined();
    expect(govDueOn({ closeDate: null }, NOW)).toBeUndefined();
  });
  it('the gov lead defaults to Sharath and follows BOARD_GOV_LEAD_EMAIL', () => {
    const was = process.env.BOARD_GOV_LEAD_EMAIL;
    delete process.env.BOARD_GOV_LEAD_EMAIL;
    expect(govLeadEmail()).toBe('sharath@colaberry.com');
    process.env.BOARD_GOV_LEAD_EMAIL = ' Lead@Colaberry.com ';
    expect(govLeadEmail()).toBe('lead@colaberry.com');
    if (was === undefined) delete process.env.BOARD_GOV_LEAD_EMAIL; else process.env.BOARD_GOV_LEAD_EMAIL = was;
  });
});

describe('ensureGovTicketWith', () => {
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
  afterEach(() => { (console.warn as jest.Mock).mockRestore(); });

  it('opened: the contract list, one to-do assigned and followed by everyone, due on the close date, stored as gov', async () => {
    const { d, saved } = deps();
    const out = await ensureGovTicketWith(P, 'kes@colaberry.com', d);
    expect(out).toEqual({ kind: 'opened', url: 'https://3.basecamp.com/1/buckets/2/todos/900', follower: true, missing: ['Dev No-Email (no email on record)'] });
    expect(d.createList).toHaveBeenCalledWith('Herriman <Work> Orders');
    const [listId, input] = (d.open as jest.Mock).mock.calls[0];
    expect(listId).toBe(77);
    expect(input).toMatchObject({ title: 'Proposal: Herriman <Work> Orders', requesterEmail: 'Omolola@Gmail.com', dueOn: '2026-12-10',
      assigneeEmails: ['omolola@gmail.com', 'sharath@colaberry.com', 'ali@colaberry.com', 'kes@colaberry.com'] });
    expect(input.followerEmails).toEqual(input.assigneeEmails);
    expect(saved).toEqual([{ subjectType: 'gov', subjectId: P, kind: 'gov', bucket: '24865175', createdBy: 'kes@colaberry.com',
      todoId: '900', listId: '77', url: 'https://3.basecamp.com/1/buckets/2/todos/900' }]);
  });

  it('existing: a second click returns the stored one and touches nothing in Basecamp', async () => {
    const { d } = deps({ stored: jest.fn(async () => ({ url: 'https://bc/todos/1' } as any)) });
    expect(await ensureGovTicketWith(P, 'ali@colaberry.com', d)).toEqual({ kind: 'exists', url: 'https://bc/todos/1', follower: null, missing: [] });
    expect(d.line).not.toHaveBeenCalled(); expect(d.createList).not.toHaveBeenCalled(); expect(d.open).not.toHaveBeenCalled();
  });

  it('a to-do left by a run whose store write failed is adopted by its marker, not opened twice', async () => {
    const { d, saved } = deps({ findExisting: jest.fn(async () => 'https://3.basecamp.com/1/buckets/2/todos/555') });
    expect(await ensureGovTicketWith(P, 'ali@colaberry.com', d)).toMatchObject({ kind: 'exists', url: 'https://3.basecamp.com/1/buckets/2/todos/555' });
    expect(d.findExisting).toHaveBeenCalledWith(77, govMarker(P));
    expect(saved[0]).toMatchObject({ todoId: '555', listId: '77' });
    expect(d.open).not.toHaveBeenCalled();
  });

  it('not a live contract: not_found, nothing opened', async () => {
    const { d } = deps({ line: jest.fn(async () => null) });
    expect((await ensureGovTicketWith(P, 'ali@colaberry.com', d)).kind).toBe('not_found');
    expect(d.createList).not.toHaveBeenCalled();
  });

  it('Basecamp failing (list or to-do) is `failed`, logged, nothing stored, so the next click retries', async () => {
    for (const over of [{ createList: jest.fn(async () => { throw new Error('BC 503'); }) }, { open: jest.fn(async () => { throw new Error('BC 429'); }) }]) {
      const { d, saved } = deps(over as Partial<GovTicketDeps>);
      expect((await ensureGovTicketWith(P, 'ali@colaberry.com', d)).kind).toBe('failed');
      expect(saved).toEqual([]);
    }
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain('gov_ticket_open_failed');
  });

  it('a store failure after Basecamp opened it propagates (route: 500), never reported as a Basecamp failure', async () => {
    const { d } = deps({ save: jest.fn(async () => { throw new Error('db down'); }) });
    await expect(ensureGovTicketWith(P, 'ali@colaberry.com', d)).rejects.toThrow('db down');
    expect(console.warn).not.toHaveBeenCalled();
  });
});
