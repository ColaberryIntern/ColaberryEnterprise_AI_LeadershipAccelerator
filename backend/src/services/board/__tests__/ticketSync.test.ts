import { MAX_POSTS_PER_TICKET, runTicketSyncWith, type SyncDeps } from '../ticketSync';
import { govEvents, requestEvents, type GovSnapshot, type RequestSnapshot } from '../ticketSyncEvents';
import type { StoredTicket } from '../ticketStore';

/**
 * CC-20261201-4x3a T008: the 15-minute ticket sync. The store is an in-memory board_ticket_events with the same claim
 * semantics (only the first claimer of a key gets true), so "a rerun posts nothing" is tested end to end.
 */
const CREATED = '2026-12-02T10:00:00.000Z';
const ticket = (o: Partial<StoredTicket> = {}): StoredTicket => ({ id: 't1', subjectType: 'request', subjectId: 'r1', kind: 'tool', bucket: '24865175',
  todoId: '900', listId: '12', url: 'https://bc/todos/900', createdBy: 'ali@colaberry.com', createdAt: CREATED, ...o });
const names = (id: string) => ({ 'om-v': 'Vee Intern', 'ali@colaberry.com': 'Ali', 'kes@colaberry.com': 'Kes' } as Record<string, string>)[id] ?? id;
const pricing = (n: { key: string; ask?: string }) => /pricing/.test(n.key + ' ' + (n.ask ?? ''));

const REQ: RequestSnapshot = { id: 'r1', kind: 'tool', status: 'submitted', decidedBy: null, decidedAt: null, declinedReason: null, scaffoldHtml: null,
  decisions: [{ id: 'd0', verb: 'send_back', by: 'kes@colaberry.com', at: '2026-12-01T09:00:00Z', reason: 'old, before the ticket', missingField: null, assignedTool: null },
    { id: 'd1', verb: 'send_back', by: 'kes@colaberry.com', at: '2026-12-02T11:00:00Z', reason: 'Which CRM?', missingField: 'reads', assignedTool: null }],
  messages: [{ id: 'm0', author: 'om-v', body: 'before', at: '2026-12-01T08:00:00Z' }, { id: 'm1', author: 'om-v', body: 'HubSpot <b>only</b>', at: '2026-12-02T12:00:00Z' }] };

function world(tickets: StoredTicket[], over: Partial<SyncDeps> = {}) {
  const events = new Map<string, Set<string>>();
  const posts: Array<[string, string]> = [];
  const completed: string[] = [];
  const keysOf = (id: string) => events.get(id) ?? events.set(id, new Set()).get(id)!;
  const deps: SyncDeps = {
    tickets: async () => tickets,
    requestSnapshot: async () => REQ,
    govSnapshot: async () => null,
    nameOf: async () => names,
    isPricing: pricing,
    posted: async (id) => new Set(keysOf(id)),
    claim: async (id, key) => { const k = keysOf(id); if (k.has(key)) return false; k.add(key); return true; },
    release: async (id, key) => { keysOf(id).delete(key); },
    post: async (todoId, html) => { posts.push([todoId, html]); },
    complete: async (todoId) => { completed.push(todoId); },
    ...over,
  };
  return { deps, posts, completed, events };
}

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('requestEvents', () => {
  it('posts only what happened after the ticket opened (the body already holds the rest), in time order, escaped', () => {
    const ev = requestEvents(REQ, CREATED, names);
    expect(ev.map((e) => e.key)).toEqual(['decision:d1', 'message:m1']);
    expect(ev[0].html).toContain('Sent back</strong> by Kes for more on reads: Which CRM?');
    expect(ev[1].html).toContain('<strong>Vee Intern</strong> wrote:');
    expect(ev[1].html).toContain('HubSpot &lt;b&gt;only&lt;/b&gt;');
  });
  it('a declined request: ONE note "Declined by <approver>: <reason>" that completes the ticket, last, even if declined before it opened', () => {
    const declined = { ...REQ, status: 'declined', decisions: [...REQ.decisions, { id: 'd2', verb: 'deny', by: 'ali@colaberry.com', at: '2026-12-01T09:30:00Z', reason: 'We have this already.', missingField: null, assignedTool: null }] };
    const ev = requestEvents(declined, CREATED, names);
    expect(ev.filter((e) => e.html?.includes('Declined'))).toHaveLength(1);
    expect(ev[ev.length - 1]).toMatchObject({ key: 'declined', complete: true });
    expect(ev[ev.length - 1].html).toContain('Declined by Ali:</strong> We have this already.');
  });
  it('a change request declined on its row (no tool decision) still says who and why', () => {
    const ev = requestEvents({ ...REQ, kind: 'change', status: 'declined', decisions: [], messages: [], decidedBy: 'kes@colaberry.com', declinedReason: 'Out of scope' }, CREATED, names);
    expect(ev).toEqual([expect.objectContaining({ key: 'declined', complete: true, html: expect.stringContaining('Declined by Kes:</strong> Out of scope') })]);
  });
  it('an approved tool carries its scaffold once, whatever screen approved it; an approved change says so', () => {
    expect(requestEvents({ ...REQ, status: 'approved', scaffoldHtml: '<pre>files</pre>' }, CREATED, names).map((e) => e.key)).toContain('scaffold');
    expect(requestEvents({ ...REQ, kind: 'change', status: 'approved', decisions: [], messages: [], decidedBy: 'ali@colaberry.com', decidedAt: '2026-12-02T13:00:00Z' }, CREATED, names))
      .toEqual([expect.objectContaining({ key: 'approved', html: expect.stringContaining('Approved</strong> by Ali') }), expect.objectContaining({ key: 'owner' }),
        expect.objectContaining({ key: 'owner:closed', html: null, whenCompleted: true })]);
  });
});

describe('govEvents', () => {
  const G: GovSnapshot = { stage: 'in_build', stageLabel: 'In build', daysLeft: 9, closeDate: '2026-12-11', answered: [
    { key: 'fact:staff', question: 'How many staff?', kind: 'fact', at: '2026-12-02T11:00:00Z' },
    { key: 'gold:go', question: 'Go / no-go', kind: 'approval', at: '2026-12-02T11:00:00Z' },
    { key: 'fact:pricing:rate', question: 'Hourly rate', kind: 'fact', at: '2026-12-02T11:00:00Z' },
    { key: 'fact:unknown_kind', question: 'Mystery', kind: null, at: '2026-12-02T11:00:00Z' },
    { key: 'fact:fee', question: 'Fee schedule', ask: 'What is your pricing for year 2?', kind: 'fact', at: '2026-12-02T11:00:00Z' },
    { key: 'fact:old', question: 'Answered before', kind: 'fact', at: '2026-12-01T11:00:00Z' }] };
  it('never posts an approval, a pricing need or a need of unknown kind; answers are never posted, only questions', () => {
    const ev = govEvents(G, CREATED, true, pricing);
    const all = JSON.stringify(ev);
    expect(ev.map((e) => e.key)).toEqual(['answered:fact:staff', 'stage:in_build']);
    expect(all).not.toMatch(/Go \/ no-go|Hourly rate|Mystery|Answered before|Fee schedule/);
  });
  it('the first sync records the stage silently (already in the body); 5 days out adds one priority note', () => {
    expect(govEvents(G, CREATED, false, pricing).find((e) => e.key === 'stage:in_build')?.html).toBeNull();
    expect(govEvents({ ...G, daysLeft: 5 }, CREATED, true, pricing).map((e) => e.key)).toContain('due5');
    expect(govEvents({ ...G, daysLeft: 6 }, CREATED, true, pricing).map((e) => e.key)).not.toContain('due5');
  });
});

describe('runTicketSyncWith', () => {
  it('the first run posts N events, the second run posts 0 (exactly once)', async () => {
    const w = world([ticket()]);
    expect(await runTicketSyncWith(w.deps)).toEqual({ tickets: 1, posted: 2, skipped: 0, failed: 0 });
    expect(await runTicketSyncWith(w.deps)).toEqual({ tickets: 1, posted: 0, skipped: 0, failed: 0 });
    expect(w.posts).toHaveLength(2);
  });

  it('a decline posts its note once and completes the to-do once; a failed completion retries without a second note', async () => {
    const declined = { ...REQ, status: 'declined', decisions: [], messages: [], decidedBy: 'ali@colaberry.com', declinedReason: 'No' };
    let fail = true;
    const w = world([ticket()], { requestSnapshot: async () => declined,
      complete: async (id) => { if (fail) { fail = false; throw new Error('BC 503'); } w.completed.push(id); } });
    expect((await runTicketSyncWith(w.deps)).failed).toBe(1);
    expect((await runTicketSyncWith(w.deps)).failed).toBe(0);
    await runTicketSyncWith(w.deps);
    expect(w.posts.filter(([, h]) => h.includes('Declined'))).toHaveLength(1);
    expect(w.completed).toEqual(['900']);
  });

  it('the scaffold for a tool approved outside the board is posted once', async () => {
    const w = world([ticket()], { requestSnapshot: async () => ({ ...REQ, status: 'approved', scaffoldHtml: '<pre>scaffold</pre>', decisions: [], messages: [] }) });
    await runTicketSyncWith(w.deps); await runTicketSyncWith(w.deps);
    expect(w.posts.filter(([, h]) => h === '<pre>scaffold</pre>')).toHaveLength(1);
  });

  it('a gov approval or pricing need is never posted, through the whole run', async () => {
    const g: GovSnapshot = { stage: 'in_build', stageLabel: 'In build', daysLeft: 3, closeDate: '2026-12-05', answered: [
      { key: 'gold:go', question: 'Go / no-go', kind: 'approval', at: '2026-12-02T11:00:00Z' },
      { key: 'fact:pricing:rate', question: 'Hourly rate', kind: 'fact', at: '2026-12-02T11:00:00Z' }] };
    const w = world([ticket({ subjectType: 'gov', subjectId: 'p1', kind: 'gov' })], { govSnapshot: async () => g });
    await runTicketSyncWith(w.deps);
    expect(w.posts.map(([, h]) => h).join()).not.toMatch(/Go \/ no-go|Hourly rate/);
    expect(w.posts.map(([, h]) => h).join()).toContain('Priority');
  });

  it('one ticket failing does not stop the others; its key is released so the next run retries it, in order', async () => {
    const a = ticket({ id: 'a', todoId: 'A' }), b = ticket({ id: 'b', todoId: 'B' });
    let broken = true;
    const w = world([a, b], { post: async (todoId, html) => { if (todoId === 'A' && broken) throw new Error('BC 500'); w.posts.push([todoId, html]); } });
    expect(await runTicketSyncWith(w.deps)).toEqual({ tickets: 2, posted: 2, skipped: 0, failed: 1 });
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain('board_ticket_sync_failed');
    expect(w.events.get('a')?.size).toBe(0);
    broken = false;
    await runTicketSyncWith(w.deps);
    expect(w.posts.filter(([t]) => t === 'A')).toHaveLength(2);
  });

  it('a key another run already claimed is not posted twice (overlapping runs)', async () => {
    const w = world([ticket()]);
    w.events.set('t1', new Set());
    const claim = w.deps.claim;
    w.deps.claim = async (id, key) => { if (key === 'decision:d1') { await claim(id, key); return false; } return claim(id, key); };
    await runTicketSyncWith(w.deps);
    expect(w.posts.map(([, h]) => h).join()).not.toContain('Which CRM?');
  });

  it('a marketplace ticket is never read as an intern request; without the MK3.1 hook it is skipped', async () => {
    const requestSnapshot = jest.fn(async () => REQ);
    const w = world([ticket({ subjectType: 'marketplace', subjectId: '11111111-1111-4111-8111-111111111111' })], { requestSnapshot });
    expect(await runTicketSyncWith(w.deps)).toEqual({ tickets: 1, posted: 0, skipped: 1, failed: 0 });
    expect(requestSnapshot).not.toHaveBeenCalled();
  });

  it('MK3.1: the 15-minute run hands a marketplace ticket to the status sync; its throw counts as a failed ticket', async () => {
    const requestSnapshot = jest.fn(async () => REQ);
    const mk = ticket({ subjectType: 'marketplace', subjectId: '11111111-1111-4111-8111-111111111111' });
    const w = world([mk], { requestSnapshot });
    const marketplace = jest.fn(async () => 2);
    expect(await runTicketSyncWith({ ...w.deps, marketplace })).toEqual({ tickets: 1, posted: 2, skipped: 0, failed: 0 });
    expect(marketplace).toHaveBeenCalledWith(mk);
    expect(requestSnapshot).not.toHaveBeenCalled();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await runTicketSyncWith({ ...w.deps, marketplace: async () => { throw new Error('db down'); } })).toEqual({ tickets: 1, posted: 0, skipped: 0, failed: 1 });
    warn.mockRestore();
  });

  it('a subject that no longer exists is skipped, not an error; posts per ticket per run are capped', async () => {
    const gone = world([ticket()], { requestSnapshot: async () => null });
    expect(await runTicketSyncWith(gone.deps)).toEqual({ tickets: 1, posted: 0, skipped: 1, failed: 0 });
    const many = { ...REQ, messages: Array.from({ length: 15 }, (_, i) => ({ id: `x${i}`, author: 'om-v', body: `m${i}`, at: `2026-12-02T12:${String(i).padStart(2, '0')}:00Z` })), decisions: [] };
    const busy = world([ticket()], { requestSnapshot: async () => many });
    expect((await runTicketSyncWith(busy.deps)).posted).toBe(MAX_POSTS_PER_TICKET);
    expect((await runTicketSyncWith(busy.deps)).posted).toBe(15 - MAX_POSTS_PER_TICKET);
  });
});

describe('owner: an approved change request names ONE owner with a due date (CC-20261212-knae)', () => {
  // Friday 11 Dec 2026, 18:00 Central: three working days later is Wednesday 16 Dec.
  const NOW = new Date('2026-12-12T00:00:00Z');
  const CHANGE: RequestSnapshot = { ...REQ, kind: 'change', status: 'approved', decisions: [], messages: [], decidedBy: 'ali@colaberry.com',
    decidedAt: '2026-12-01T12:00:00Z', requestedBy: 'om-v' }; // before the ticket opened: only `owner` fires

  it('approved change -> owner event: the approver, due 3 working days out (Central), requester following, names escaped', () => {
    const owner = requestEvents(CHANGE, CREATED, names, NOW).find((e) => e.key === 'owner')!;
    expect(owner.assign).toMatchObject({ email: 'ali@colaberry.com', dueOn: '2026-12-16', followerEmail: 'om-v' });
    expect(owner.html).toContain('Owner: Ali</strong>, due Wed 16 Dec');
    expect(owner.html).toContain('Vee Intern, who asked for it, stays on this ticket');
    const evil = requestEvents(CHANGE, CREATED, () => '<b>x</b>', NOW).find((e) => e.key === 'owner')!;
    expect(evil.html).not.toContain('<b>x</b>');
  });
  it('backfill: approved BEFORE the ticket opened still gets an owner, dated from now, not from the old approval', () => {
    const ev = requestEvents({ ...CHANGE, decidedAt: '2026-11-01T00:00:00Z' }, CREATED, names, NOW);
    expect(ev.map((e) => e.key)).toEqual(['owner', 'owner:closed']);
    expect(ev[0].assign!.dueOn).toBe('2026-12-16');
  });
  it('no owner for a tool, a submitted, a declined request, or one with no recorded approver', () => {
    for (const s of [{ ...CHANGE, kind: 'tool' as const }, { ...CHANGE, status: 'submitted' }, { ...CHANGE, status: 'declined' }, { ...CHANGE, decidedBy: null }]) {
      expect(requestEvents(s, CREATED, names, NOW).some((e) => e.key === 'owner')).toBe(false);
    }
  });

  const run = (assign: SyncDeps['assign']) => {
    const calls: string[] = [];
    const w = world([ticket({ kind: 'change' })], { requestSnapshot: async () => CHANGE,
      assign: assign && (async (...a) => { calls.push('assign'); return assign(...a); }) });
    const post = w.deps.post;
    w.deps.post = async (id, html) => { calls.push('post'); return post(id, html); };
    return { w, calls };
  };

  it('assigns BEFORE it posts the owner comment, once: a rerun assigns and posts nothing', async () => {
    const assign = jest.fn(async () => 'assigned' as const);
    const { w, calls } = run(assign);
    await runTicketSyncWith(w.deps);
    expect(calls).toEqual(['assign', 'post']);
    expect(assign).toHaveBeenCalledWith('900', 'ali@colaberry.com', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 'om-v');
    await runTicketSyncWith(w.deps);
    expect(calls).toEqual(['assign', 'post']);
  });
  it('a completed to-do: the key is kept and nothing is posted', async () => {
    const { w, calls } = run(async () => 'completed');
    await runTicketSyncWith(w.deps);
    expect(calls).toEqual(['assign']);
    expect(w.events.get('t1')!.has('owner')).toBe(true);
    expect(w.posts).toEqual([]);
  });
  it('a transient Basecamp failure releases the key (next run retries) and posts nothing', async () => {
    const { w } = run(async () => { throw new Error('429'); });
    expect((await runTicketSyncWith(w.deps)).failed).toBe(1);
    expect(w.events.get('t1')!.has('owner')).toBe(false);
    expect(w.posts).toEqual([]);
  });
  it('an owner outside the project: ONE note, key kept, never retried (bounded)', async () => {
    const err = Object.assign(new Error('not in project'), { name: 'OwnerNotInProjectError' });
    const assign = jest.fn(async () => { throw err; });
    const { w } = run(assign);
    await runTicketSyncWith(w.deps);
    await runTicketSyncWith(w.deps);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(w.posts).toHaveLength(1);
    expect(w.posts[0][1]).toContain('No owner assigned');
  });
  it('no assigner wired: the ticket fails (logged) rather than announcing an owner it does not have', async () => {
    const { w } = run(undefined);
    expect((await runTicketSyncWith(w.deps)).failed).toBe(1);
    expect(w.posts).toEqual([]);
  });
});

describe('owner:closed: finished work stops showing an owner and a due date (CC-20261212-knae follow-up)', () => {
  const CHANGE: RequestSnapshot = { ...REQ, kind: 'change', status: 'approved', decisions: [], messages: [], decidedBy: 'ali@colaberry.com',
    decidedAt: '2026-12-01T12:00:00Z', requestedBy: 'om-v' };
  const setup = (completed: () => Promise<boolean>, preDone: string[] = []) => {
    const w = world([ticket({ kind: 'change' })], { requestSnapshot: async () => CHANGE, assign: async () => 'assigned', isCompleted: jest.fn(completed) });
    for (const k of preDone) void w.deps.claim('t1', k);
    return w;
  };

  it('an open to-do: no key is recorded, so the next run checks again; nothing is posted for it', async () => {
    const w = setup(async () => false);
    await runTicketSyncWith(w.deps);
    expect(w.events.get('t1')!.has('owner:closed')).toBe(false);
    expect(w.posts).toHaveLength(1); // the owner comment only
  });
  it('a to-do finished later: recorded once, silently, and never read again', async () => {
    let finished = false;
    const w = setup(async () => finished, ['owner']);
    await runTicketSyncWith(w.deps);
    expect(w.events.get('t1')!.has('owner:closed')).toBe(false);
    finished = true;
    await runTicketSyncWith(w.deps);
    expect(w.events.get('t1')!.has('owner:closed')).toBe(true);
    const reads = (w.deps.isCompleted as jest.Mock).mock.calls.length;
    await runTicketSyncWith(w.deps);
    expect((w.deps.isCompleted as jest.Mock).mock.calls.length).toBe(reads);
    expect(w.posts).toEqual([]);
  });
  it('the backlog case: owner already recorded on a finished to-do -> owner:closed on the first run, no comment', async () => {
    const w = setup(async () => true, ['owner']);
    await runTicketSyncWith(w.deps);
    expect(w.events.get('t1')!.has('owner:closed')).toBe(true);
    expect(w.posts).toEqual([]);
  });
  it('a failed read fails the ticket (logged) and leaves no key behind', async () => {
    const w = setup(async () => { throw new Error('502'); }, ['owner']);
    expect((await runTicketSyncWith(w.deps)).failed).toBe(1);
    expect(w.events.get('t1')!.has('owner:closed')).toBe(false);
  });
  it('no reader wired: never recorded, never an error', async () => {
    const w = world([ticket({ kind: 'change' })], { requestSnapshot: async () => CHANGE, assign: async () => 'assigned' });
    expect((await runTicketSyncWith(w.deps)).failed).toBe(0);
    expect(w.events.get('t1')!.has('owner:closed')).toBe(false);
  });
  it('a tool or an unapproved request never gets the marker', () => {
    for (const s of [{ ...CHANGE, kind: 'tool' as const }, { ...CHANGE, status: 'submitted' }]) {
      expect(requestEvents(s, CREATED, names).some((e) => e.key === 'owner:closed')).toBe(false);
    }
  });
});
