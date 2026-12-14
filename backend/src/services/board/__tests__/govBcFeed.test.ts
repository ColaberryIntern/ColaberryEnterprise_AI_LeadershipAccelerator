import { createGovBcFeed, type FeedDeps } from '../govBcFeed';
import type { GovBcFeedOps } from '../../factory/govBasecampClient';

/**
 * GP2 (CC-20261205-sch1): "From Basecamp". A 120 s cache per project, a 10 s budget per read, a stale copy on failure,
 * unavailable with no copy, and nothing at all without a ticket. Never throws.
 */
const T0 = Date.parse('2026-12-08T15:00:00Z');
const ticket = { bucket: '4001', todoId: '900', listId: '77' };

function rig(over: Partial<FeedDeps> = {}, ops: Partial<GovBcFeedOps> = {}) {
  let clock = T0;
  const client: GovBcFeedOps = {
    recentComments: jest.fn(async () => [
      { id: 'c2', at: '2026-12-08T14:00:00.000Z', who: 'Ama', html: '<div>Draft <b>up</b> &amp; ready</div>' },
      { id: 'c1', at: '2026-12-07T14:00:00.000Z', who: 'Obi', html: '&lt;img src=x onerror=alert(1)&gt;<script>steal()</script>' },
    ]),
    completedTodos: jest.fn(async () => [
      { id: 't1', at: '2026-12-08T10:00:00.000Z', who: 'Ama', title: 'Tab 2 Draft' },
      { id: 't0', at: '2026-11-01T10:00:00.000Z', who: 'Ama', title: 'Old one' }, // > 14 days: left out
    ]),
    ...ops,
  };
  const warn = jest.fn();
  const deps: FeedDeps = { ticket: jest.fn(async () => ticket), client: jest.fn(() => client), now: () => clock, warn, budgetMs: 50, ...over };
  return { feed: createGovBcFeed(deps), client, deps, warn, tick: (ms: number) => { clock += ms; } };
}

describe('govBcFeed', () => {
  it('reads the latest 20 comments + to-dos completed in 14 days, newest first, as text', async () => {
    const { feed, client } = rig();
    const f = await feed.feed('p1');
    expect(f).toEqual({ items: [
      { kind: 'comment', id: 'c2', at: '2026-12-08T14:00:00.000Z', who: 'Ama', text: 'Draft up & ready' },
      { kind: 'completed', id: 't1', at: '2026-12-08T10:00:00.000Z', who: 'Ama', text: 'Tab 2 Draft' },
      { kind: 'comment', id: 'c1', at: '2026-12-07T14:00:00.000Z', who: 'Obi', text: '<img src=x onerror=alert(1)>' },
    ] });
    expect(client.recentComments).toHaveBeenCalledWith('900', 20);
    expect(client.completedTodos).toHaveBeenCalledWith('77');
  });

  it('a cache hit inside 120 s makes no call; after 120 s it reads again', async () => {
    const r = rig();
    await r.feed.feed('p1'); r.tick(119_000); await r.feed.feed('p1');
    expect(r.client.recentComments).toHaveBeenCalledTimes(1);
    r.tick(2_000); await r.feed.feed('p1');
    expect(r.client.recentComments).toHaveBeenCalledTimes(2);
  });

  it('two reads at once share one Basecamp read', async () => {
    const { feed, client } = rig();
    const [a, b] = await Promise.all([feed.feed('p1'), feed.feed('p1')]);
    expect(a).toEqual(b); expect(client.recentComments).toHaveBeenCalledTimes(1);
  });

  it('a read over the budget → the last copy, stale, with when it was read; one warn', async () => {
    let hang = false;
    const r = rig({}, { recentComments: jest.fn(async () => (hang ? new Promise<never>(() => undefined) : [{ id: 'c9', at: '2026-12-08T14:00:00.000Z', who: 'Ama', html: 'first' }])) });
    await r.feed.feed('p1');
    hang = true; r.tick(200_000);
    const f = await r.feed.feed('p1');
    expect(f).toEqual({ items: [expect.objectContaining({ id: 'c9', text: 'first' }), expect.objectContaining({ id: 't1' })], stale: true, staleSince: new Date(T0).toISOString() });
    expect(r.warn).toHaveBeenCalledTimes(1);
    expect(r.warn.mock.calls[0][0]).toBe('gov_bc_feed_failed');
    expect(r.warn.mock.calls[0][2]).toMatchObject({ error_class: 'TimeoutError', served: 'stale' });
  });

  it('an error with no copy → unavailable, never a throw', async () => {
    const err = Object.assign(new Error('BC 503'), { errorClass: 'UpstreamUnavailable' });
    const r = rig({}, { recentComments: jest.fn(async () => { throw err; }) });
    expect(await r.feed.feed('p1')).toEqual({ items: [], unavailable: true });
    expect(r.warn.mock.calls[0][2]).toMatchObject({ error_class: 'UpstreamUnavailable', served: 'unavailable' });
  });

  it('the class comes from errorClass or the name (a snake error_class is not read), never the message', async () => {
    const err = Object.assign(new Error('https://3.basecamp.com/x'), { error_class: 'RateLimitError' });
    const r = rig({}, { recentComments: jest.fn(async () => { throw err; }) });
    await r.feed.feed('p1');
    expect(r.warn.mock.calls[0][2]).toMatchObject({ error_class: 'Error' });
  });

  it('a ticket read that fails is a failure like any other (unavailable, not a throw)', async () => {
    const r = rig({ ticket: jest.fn(async () => { throw new Error('db'); }) });
    expect(await r.feed.feed('p1')).toEqual({ items: [], unavailable: true });
  });

  it('no ticket → noTicket, no Basecamp call, and not cached', async () => {
    const r = rig({ ticket: jest.fn(async () => null) });
    expect(await r.feed.feed('p1')).toEqual({ items: [], noTicket: true });
    await r.feed.feed('p1');
    expect(r.client.recentComments).not.toHaveBeenCalled(); expect(r.deps.ticket).toHaveBeenCalledTimes(2);
  });

  it('a ticket with no list reads comments only', async () => {
    const r = rig({ ticket: jest.fn(async () => ({ ...ticket, listId: null })) });
    expect((await r.feed.feed('p1')).items.map((i) => i.kind)).toEqual(['comment', 'comment']);
    expect(r.client.completedTodos).not.toHaveBeenCalled();
  });

  it('projects have separate caches', async () => {
    const r = rig();
    await r.feed.feed('p1'); await r.feed.feed('p2');
    expect(r.client.recentComments).toHaveBeenCalledTimes(2);
  });
});

// CC-20261211-7558: the queue's cards read the newest Basecamp activity from the cache, never waiting on Basecamp.
describe('govBcFeed.peekActivityAt', () => {
  it('no copy yet: answers null at once and starts ONE background read; the next peek has the newest activity', async () => {
    const r = rig();
    expect(r.feed.peekActivityAt('p1')).toBeNull();
    expect(r.feed.peekActivityAt('p1')).toBeNull(); // the read already running is shared, not doubled
    await new Promise((res) => setImmediate(res));
    expect(r.client.recentComments).toHaveBeenCalledTimes(1);
    expect(r.feed.peekActivityAt('p1')).toBe('2026-12-08T14:00:00.000Z');
  });
  it('a fresh copy makes no Basecamp call; an old one refreshes in the background and still answers from the copy', async () => {
    const r = rig();
    await r.feed.feed('p1');
    expect(r.feed.peekActivityAt('p1')).toBe('2026-12-08T14:00:00.000Z');
    expect(r.client.recentComments).toHaveBeenCalledTimes(1);
    r.tick(121_000);
    expect(r.feed.peekActivityAt('p1')).toBe('2026-12-08T14:00:00.000Z');
    await new Promise((res) => setImmediate(res));
    expect(r.client.recentComments).toHaveBeenCalledTimes(2);
  });
  it('Basecamp down: the peek never throws and answers null with no copy', async () => {
    const r = rig({}, { recentComments: jest.fn(async () => { throw new Error('503'); }) });
    expect(() => r.feed.peekActivityAt('p1')).not.toThrow();
    await new Promise((res) => setTimeout(res, 10));
    expect(r.feed.peekActivityAt('p1')).toBeNull();
  });
});
