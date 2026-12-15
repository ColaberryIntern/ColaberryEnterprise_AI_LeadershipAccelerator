import { changeTicketHtml, changeTicketTitle, changePrompt, ensureTicketWith, ticketContent, todoIdFromUrl, workRules,
  type ChangeRequestLike, type EnsureDeps, type LoadedRequest } from '../requestTicket';
import { stageOf } from '../boardAllRequests';

/** CC-20261201-4x3a T003: one ticket per intern request, opened on the first open at ANY status (I/O injected). */
const R: ChangeRequestLike = { id: 'cr-1', kind: 'change', title: 'Sales list is <empty>', domain_key: 'sales', status: 'approved',
  description: 'The Sales candidate list shows nothing.', requested_by_identity: 'v@x.com' };
const DETAIL = { tool_name: 'crm_read', purpose: 'Read the CRM', task_unblocked: 'L3', manual_today: 'By hand', acts_on_output: 'Rep',
  judged_threshold: '90%', tried_in_product: 'used_by_hand', missing_from_product: 'No API', needed_by: '2026-12-10' };

describe('change ticket content', () => {
  it('opens with the scope line, then the request id, the ask, the thread and the work rules, all escaped', () => {
    const html = changeTicketHtml(R, 'Vee Intern', [{ author: 'ali@colaberry.com', body: 'Need <b>more</b>', at: '2026-12-02T10:00:00Z' }]);
    expect(html.indexOf('This ticket is ONLY for the change request')).toBeLessThan(html.indexOf('Domain:'));
    expect(html).toContain('Anything else, even a related idea or another capability, gets its own request.');
    expect(html).toContain('Change request id: cr-1');
    expect(html).toContain('The Sales candidate list shows nothing.');
    expect(html).toContain('Need &lt;b&gt;more&lt;/b&gt;');
    expect(html).toContain('&lt;empty&gt;');
    expect(html).not.toContain('<b>more</b>');
    expect(html).toContain('two visual PDFs');
    expect(html).toContain('follows this ticket');
  });
  it('says where the request stands when the ticket opens, for any status', () => {
    expect(changeTicketHtml({ ...R, status: 'submitted' }, '', [])).toContain('waiting on a decision from Ali or Kes');
    expect(changeTicketHtml({ ...R, status: 'declined' }, '', [])).toContain('It is declined');
  });
  it('a title-only request says so and tells the worker to ask on the ticket', () => {
    expect(changePrompt({ ...R, description: null }, '')).toMatch(/only the title was filed/);
  });
  it('title is bounded; a tool and a change have different definitions of done; a decline is the PDF exception', () => {
    expect(changeTicketTitle({ ...R, title: 'x'.repeat(400) }).length).toBe(250);
    expect(workRules('tool').join(' ')).toMatch(/usable: true/);
    expect(workRules('change').join(' ')).toMatch(/Ask Ali before merging or deploying/);
    expect(workRules('change').join(' ')).toMatch(/declined request is the one exception/);
  });
  it('ticketContent picks the tool builder for a tool and the change builder for a change', () => {
    const tool = ticketContent('tool', { r: { ...R, kind: 'tool', id: 't-1' }, detail: DETAIL, thread: [{ author: 'ali', body: 'Sent back', at: '2026-12-02' }], requesterName: 'Vee' });
    expect(tool.description).toContain('Sent back');
    expect(tool.title).toBe('Tool request: crm_read (sales)');
    expect(tool.description).toContain('Tool request id: t-1');
    expect(ticketContent('change', { r: R, detail: null, thread: [], requesterName: '' }).title).toBe('Change request: Sales list is <empty> (sales)');
  });
  it('todoIdFromUrl reads the to-do id from a Basecamp link, else null', () => {
    expect(todoIdFromUrl('https://3.basecamp.com/3945211/buckets/24865175/todos/9123')).toBe('9123');
    expect(todoIdFromUrl('https://example.com/x')).toBeNull();
  });
});

function deps(over: Partial<EnsureDeps> = {}, loaded: LoadedRequest | null = { r: R, detail: null, thread: [], requesterName: 'Vee' }) {
  const saved: any[] = [];
  const d: EnsureDeps = {
    stored: jest.fn(async () => null),
    load: jest.fn(async () => loaded),
    findLegacy: jest.fn(async () => null),
    open: jest.fn(async () => ({ url: 'https://bc/todos/900', todoId: '900', listId: '12', follower: true, missing: [] })),
    save: jest.fn(async (t) => { saved.push(t); return { id: 'k1', createdAt: 'x', kind: null, listId: null, ...t } as any; }),
    bucket: () => '24865175',
    ...over,
  };
  return { d, saved };
}

describe('ensureTicketWith', () => {
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
  afterEach(() => { (console.warn as jest.Mock).mockRestore(); });

  it('opens at ANY status, assigned to the intern + the approver who opened it, the intern following, and stores it', async () => {
    for (const status of ['submitted', 'approved', 'declined']) {
      const { d, saved } = deps({}, { r: { ...R, status }, detail: null, thread: [], requesterName: 'Vee' });
      const out = await ensureTicketWith('change', 'cr-1', 'kes@colaberry.com', d);
      expect(out).toEqual({ kind: 'opened', url: 'https://bc/todos/900', follower: true, missing: [] });
      expect(d.open).toHaveBeenCalledWith('change', expect.objectContaining({ requesterEmail: 'v@x.com', assigneeEmails: ['v@x.com', 'kes@colaberry.com'] }));
      expect(saved).toEqual([{ subjectType: 'request', subjectId: 'cr-1', kind: 'change', bucket: '24865175', createdBy: 'kes@colaberry.com',
        todoId: '900', listId: '12', url: 'https://bc/todos/900' }]);
    }
  });

  it('a tool request is built from its form, never through the build handoff (which refuses unapproved requests)', async () => {
    const { d } = deps({}, { r: { ...R, kind: 'tool', status: 'submitted' }, detail: DETAIL, thread: [], requesterName: 'Vee' });
    await ensureTicketWith('tool', 'cr-1', 'ali@colaberry.com', d);
    const input = (d.open as jest.Mock).mock.calls[0][1];
    expect(input.title).toBe('Tool request: crm_read (sales)');
    expect(input.description).toContain('This ticket is ONLY for the tool request "crm_read"');
    expect(input.description).toContain('Read the CRM');
  });

  it('a second open returns the stored ticket and opens nothing (idempotent)', async () => {
    const { d } = deps({ stored: jest.fn(async () => ({ url: 'https://bc/todos/1' } as any)) });
    expect(await ensureTicketWith('change', 'cr-1', 'ali@colaberry.com', d)).toEqual({ kind: 'exists', url: 'https://bc/todos/1', follower: null, missing: [] });
    expect(d.load).not.toHaveBeenCalled(); expect(d.open).not.toHaveBeenCalled();
  });

  it('2026-12-13: an existing ticket is topped up with the requester and whoever opened it; who cannot be assigned comes back', async () => {
    const assign = jest.fn(async () => ({ added: [501], missing: ['v@x.com'] }));
    const { d } = deps({ stored: jest.fn(async () => ({ url: 'https://bc/todos/1', bucket: '24865175', todoId: '1' } as any)), assign });
    expect(await ensureTicketWith('change', 'cr-1', 'ali@colaberry.com', d)).toEqual({ kind: 'exists', url: 'https://bc/todos/1', follower: null, missing: ['v@x.com'] });
    expect(assign).toHaveBeenCalledWith('24865175', '1', ['v@x.com', 'ali@colaberry.com']);
    expect(d.open).not.toHaveBeenCalled();
  });
  it('2026-12-13: an adopted legacy ticket is topped up too; a failing top-up still returns the ticket (logged)', async () => {
    const assign = jest.fn(async () => { throw new TypeError('bc down'); });
    const { d } = deps({ findLegacy: jest.fn(async () => 'https://3.basecamp.com/1/buckets/2/todos/777'), assign });
    expect(await ensureTicketWith('change', 'cr-1', 'ali@colaberry.com', d)).toMatchObject({ kind: 'exists', url: 'https://3.basecamp.com/1/buckets/2/todos/777', missing: [] });
    expect(assign).toHaveBeenCalledWith('24865175', '777', ['v@x.com', 'ali@colaberry.com']);
    expect((console.warn as jest.Mock).mock.calls.some((c) => String(c[0]).includes('request_ticket_assign_failed'))).toBe(true);
  });
  it('a ticket opened before the store existed (found in Basecamp by its request id) is adopted, not duplicated', async () => {
    const { d, saved } = deps({ findLegacy: jest.fn(async () => 'https://3.basecamp.com/1/buckets/2/todos/777') });
    expect(await ensureTicketWith('change', 'cr-1', 'ali@colaberry.com', d)).toMatchObject({ kind: 'exists', url: 'https://3.basecamp.com/1/buckets/2/todos/777' });
    expect(saved[0]).toMatchObject({ todoId: '777', listId: null });
    expect(d.open).not.toHaveBeenCalled();
  });

  it('unknown request -> not_found; the wrong kind -> wrong_kind; nothing opened', async () => {
    const a = deps({}, null);
    expect((await ensureTicketWith('tool', 'x', 'ali@colaberry.com', a.d)).kind).toBe('not_found');
    const b = deps();
    expect((await ensureTicketWith('tool', 'cr-1', 'ali@colaberry.com', b.d)).kind).toBe('wrong_kind');
    expect(a.d.open).not.toHaveBeenCalled(); expect(b.d.open).not.toHaveBeenCalled();
  });

  it('Basecamp failing to open is `failed` (logged), and nothing is stored so the next click retries', async () => {
    const { d, saved } = deps({ open: jest.fn(async () => { throw new Error('BC POST 503'); }) });
    expect(await ensureTicketWith('change', 'cr-1', 'ali@colaberry.com', d)).toMatchObject({ kind: 'failed' });
    expect(saved).toEqual([]);
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain('request_ticket_open_failed');
  });

  it('a store failure after Basecamp opened it propagates (route: 500); the retry adopts that to-do by its id', async () => {
    const { d } = deps({ save: jest.fn(async () => { throw new Error('db down'); }) });
    await expect(ensureTicketWith('change', 'cr-1', 'ali@colaberry.com', d)).rejects.toThrow('db down');
  });

  it('opening a ticket on a SUBMITTED request writes no thread message, so it stays waiting on you (stageOf = you)', async () => {
    const { d } = deps({}, { r: { ...R, status: 'submitted' }, detail: null, thread: [], requesterName: 'Vee' });
    await ensureTicketWith('change', 'cr-1', 'ali@colaberry.com', d);
    // The deps offer no way to post a message: the only writes are Basecamp (open) and the store (save).
    expect(Object.keys(d).sort()).toEqual(['bucket', 'findLegacy', 'load', 'open', 'save', 'stored']);
    expect(stageOf('submitted', null, false)).toBe('you');
  });
});
