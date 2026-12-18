import { runTicketSyncWith, type SyncDeps } from '../ticketSync';
import { missingFollowerHtml, type FollowResult } from '../ticketFollower';
import type { RequestSnapshot } from '../ticketSyncEvents';
import type { StoredTicket } from '../ticketStore';

/**
 * CC-20261215-f7qn: the requester really follows their ticket, run through the real sync with an in-memory event store.
 * The case that started it: an intern who joined the Basecamp project AFTER their tickets opened.
 */
const ticket = (o: Partial<StoredTicket> = {}): StoredTicket => ({ id: 't1', subjectType: 'request', subjectId: 'r1', kind: 'change', bucket: '1',
  todoId: '900', listId: '12', url: 'https://bc/todos/900', createdBy: 'ali@x.com', createdAt: '2026-12-02T10:00:00.000Z', ...o });
const REQ: RequestSnapshot = { id: 'r1', kind: 'change', status: 'submitted', decidedBy: null, decidedAt: null, declinedReason: null, scaffoldHtml: null,
  decisions: [], messages: [{ id: 'm1', author: 'in@x.com', body: 'hello', at: '2026-12-02T12:00:00Z' }], requestedBy: 'in@x.com' };

function world(follow: () => Promise<FollowResult>, over: Partial<SyncDeps> = {}, requester: string | null = 'in@x.com') {
  const keys = new Set<string>();
  const log: string[] = [];
  const followFn = jest.fn(async (todoId: string, email: string) => { log.push(`follow ${todoId} ${email}`); return follow(); });
  const deps: SyncDeps = {
    tickets: async () => [ticket()],
    requestSnapshot: async () => REQ,
    govSnapshot: async () => ({ stage: 's', stageLabel: 'S', daysLeft: 30, closeDate: null, answered: [] }),
    nameOf: async () => (id) => (id === 'in@x.com' ? 'Ina <Intern>' : id),
    isPricing: () => false,
    posted: async () => new Set(keys),
    claim: async (_t, k) => { if (keys.has(k)) return false; keys.add(k); return true; },
    release: async (_t, k) => { keys.delete(k); },
    post: async (_todo, html) => { log.push(html); },
    complete: async () => undefined,
    follower: { requesterOf: async () => requester, follow: followFn },
    ...over,
  };
  return { deps, keys, log, followFn };
}

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('the requester follows their ticket', () => {
  it('in the project: subscribed BEFORE the first update posts, with no extra comment, and never again', async () => {
    const w = world(async () => 'following');
    await runTicketSyncWith(w.deps);
    expect(w.log[0]).toBe('follow 900 in@x.com');
    expect(w.log).toHaveLength(2); // the follow, then the intern's message
    expect(w.log[1]).toContain('hello');
    await runTicketSyncWith(w.deps);
    expect(w.followFn).toHaveBeenCalledTimes(1);
    expect(w.log).toHaveLength(2);
  });

  it('not in the project: one note however many runs, then followed once they are added', async () => {
    let inProject = false;
    const w = world(async () => (inProject ? 'following' : 'not_in_project'));
    await runTicketSyncWith(w.deps);
    await runTicketSyncWith(w.deps);
    const notes = () => w.log.filter((l) => l.includes('is not getting these updates yet'));
    expect(notes()).toEqual([missingFollowerHtml('Ina <Intern>')]);
    expect(notes()[0]).toContain('Ina &lt;Intern&gt;');
    expect(w.keys.has('follower')).toBe(false);
    inProject = true;
    await runTicketSyncWith(w.deps);
    expect(w.keys.has('follower')).toBe(true);
    expect(notes()).toHaveLength(1);
  });

  it('a subscribe that fails is logged, retried next run, and never holds back the updates', async () => {
    let fail = true;
    const w = world(async () => { if (fail) throw new TypeError('Basecamp 503'); return 'following'; });
    expect(await runTicketSyncWith(w.deps)).toMatchObject({ posted: 1, failed: 0 });
    expect(w.keys.has('follower')).toBe(false);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('board_ticket_follower_failed'));
    fail = false;
    await runTicketSyncWith(w.deps);
    expect(w.keys.has('follower')).toBe(true);
  });

  it('a note that fails to post releases its key, so the next run posts it', async () => {
    let fail = true;
    const posts: string[] = [];
    const w = world(async () => 'not_in_project', { requestSnapshot: async () => ({ ...REQ, messages: [] }),
      post: async (_t, html) => { if (fail) throw new Error('503'); posts.push(html); } });
    await runTicketSyncWith(w.deps);
    expect(w.keys.has('follower:missing')).toBe(false);
    fail = false;
    await runTicketSyncWith(w.deps);
    expect(posts).toHaveLength(1);
  });

  it('no requester on record, or a gov ticket: nothing is subscribed', async () => {
    const none = world(async () => 'following', {}, null);
    await runTicketSyncWith(none.deps);
    expect(none.followFn).not.toHaveBeenCalled();
    const gov = world(async () => 'following', { tickets: async () => [ticket({ subjectType: 'gov', kind: 'gov' })] });
    await runTicketSyncWith(gov.deps);
    expect(gov.followFn).not.toHaveBeenCalled();
  });
});
