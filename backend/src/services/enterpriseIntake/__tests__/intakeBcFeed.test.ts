/**
 * EI4a (CC-20261205-sch1): "Latest from Basecamp" for an intake. 120 s cache, 10 s budget, stale fallback, text only.
 */
import { createIntakeBcFeed, INTAKE_FEED_TTL_MS, INTAKE_FEED_COMMENTS, type IntakeFeedDeps } from '../intakeBcFeed';

const ID = '11111111-2222-4333-8444-555555555555';
const LIST = { bucket: '49670056', listId: '9001' };
const NOW = Date.parse('2026-12-08T18:00:00Z');
const day = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

function world(over: Partial<IntakeFeedDeps> = {}) {
  let t = NOW;
  const calls: string[] = [];
  const warns: Array<[string, Record<string, unknown>]> = [];
  const data: Record<string, unknown[]> = {
    comments: [
      { id: 1, created_at: day(2), content: '<div>Options <strong>sent</strong> &amp; booked</div>', creator: { name: 'Ali' } },
      { id: 2, created_at: day(1), content: '<script>window.pwned=1</script><img src=x onerror="window.pwned=1">Hi <b>there</b>', creator: { name: '<i>Eve</i>' } },
    ],
    open: [{ id: 10, updated_at: day(0.5), content: 'Book the review call', assignees: [{ name: 'Ali Muwwakkil' }] }],
    done: [{ id: 20, completion: { created_at: day(3), creator: { name: 'Ram' } }, content: 'Send options' },
      { id: 21, completion: { created_at: day(20), creator: { name: 'Ram' } }, content: 'Old done' }],
  };
  const deps: IntakeFeedDeps = {
    now: () => t,
    getAll: (async (p: string) => {
      calls.push(p);
      if (p.includes('/comments.json')) return data.comments;
      if (p.endsWith('?completed=true')) return data.done;
      return data.open;
    }) as IntakeFeedDeps['getAll'],
    warn: (e, c) => { warns.push([e, c]); },
    ...over,
  };
  return { feed: createIntakeBcFeed(deps), calls, warns, data, tick: (ms: number) => { t += ms; }, deps };
}

describe('intakeBcFeed', () => {
  it('reads the list\'s comments, open and recently completed to-dos, newest first, as text', async () => {
    const w = world();
    const f = await w.feed.feed(ID, LIST);
    expect(f.stale).toBeUndefined();
    expect(f.items.map((x) => [x.kind, x.id])).toEqual([['open', '10'], ['comment', '2'], ['comment', '1'], ['completed', '20']]);
    expect(f.items.find((x) => x.id === '1')).toMatchObject({ who: 'Ali', text: 'Options sent & booked' });
    expect(f.items.find((x) => x.id === '10')).toMatchObject({ who: 'Ali Muwwakkil', text: 'Book the review call' });
    expect(f.items.some((x) => x.id === '21')).toBe(false); // completed 20 days ago: out of the 14-day window
    expect(w.calls).toEqual([
      '/buckets/49670056/recordings/9001/comments.json', '/buckets/49670056/todolists/9001/todos.json', '/buckets/49670056/todolists/9001/todos.json?completed=true']);
  });
  it('script and onerror come back as text, never markup', async () => {
    const f = await world().feed.feed(ID, LIST);
    const c = f.items.find((x) => x.id === '2')!;
    expect(c.text).toBe('Hi there');
    expect(c.who).toBe('Eve');
    expect(JSON.stringify(f)).not.toMatch(/<script|onerror|<img|pwned/);
  });
  it('drops a row with no id, and caps a long comment at 1,000 characters of text', async () => {
    const w = world();
    w.data.comments = [{ created_at: day(1), content: 'no id' }, null as unknown as object, { id: 5, created_at: day(1), content: '<p>' + 'x'.repeat(5000) + '</p>' }];
    w.data.open = [{ content: 'no id' }]; w.data.done = [{ completion: { created_at: day(1) }, content: 'no id' }];
    const f = await w.feed.feed(ID, LIST);
    expect(f.items.map((x) => x.id)).toEqual(['5']);
    expect(f.items[0].text.length).toBeLessThanOrEqual(1000);
    expect(f.items[0].text.length).toBeGreaterThan(900);
  });
  it('keeps only the latest 20 comments', async () => {
    const w = world();
    w.data.comments = Array.from({ length: 30 }, (_, i) => ({ id: 100 + i, created_at: day(i / 10), content: 'c' + i }));
    const f = await w.feed.feed(ID, LIST);
    const cs = f.items.filter((x) => x.kind === 'comment');
    expect(cs).toHaveLength(INTAKE_FEED_COMMENTS);
    expect(cs[0].id).toBe('100');
  });
  it('a cache hit inside 120 s makes no call; after it, one read', async () => {
    const w = world();
    await w.feed.feed(ID, LIST);
    w.tick(INTAKE_FEED_TTL_MS - 1);
    await w.feed.feed(ID, LIST);
    expect(w.calls).toHaveLength(3);
    w.tick(2);
    await w.feed.feed(ID, LIST);
    expect(w.calls).toHaveLength(6);
  });
  it('two reads at once share one Basecamp read', async () => {
    const w = world();
    await Promise.all([w.feed.feed(ID, LIST), w.feed.feed(ID, LIST)]);
    expect(w.calls).toHaveLength(3);
  });
  it('an error after a good read serves the copy as stale with when it was read, and warns once', async () => {
    const w = world();
    await w.feed.feed(ID, LIST);
    w.tick(INTAKE_FEED_TTL_MS + 1);
    w.deps.getAll = (async () => { throw Object.assign(new Error('x'), { error_class: 'UpstreamUnavailable' }); }) as IntakeFeedDeps['getAll'];
    const feed2 = createIntakeBcFeed(w.deps); // a fresh feed has no copy: unavailable
    expect(await feed2.feed(ID, LIST)).toEqual({ items: [], unavailable: true });
    const w2 = world();
    await w2.feed.feed(ID, LIST);
    w2.tick(INTAKE_FEED_TTL_MS + 1);
    w2.deps.getAll = (async () => { throw Object.assign(new Error('x'), { error_class: 'UpstreamUnavailable' }); }) as IntakeFeedDeps['getAll'];
    const f = await w2.feed.feed(ID, LIST);
    expect(f).toMatchObject({ stale: true, staleSince: new Date(NOW).toISOString() });
    expect(f.items.length).toBeGreaterThan(0);
    expect(w2.warns).toEqual([['intake_bc_feed_failed', { intake_id: ID, error_class: 'UpstreamUnavailable', served: 'stale' }]]);
    expect(w.warns.map((x) => x[1].served)).toEqual(['unavailable']);
  });

  it('the warn names a class, never the message: a bare Error is UpstreamUnavailable, a named one keeps its name', async () => {
    for (const [err, cls] of [[new Error('https://3.basecamp.com/x'), 'UpstreamUnavailable'], [Object.assign(new Error('x'), { name: 'AuthError' }), 'AuthError']] as const) {
      const w = world();
      w.deps.getAll = (async () => { throw err; }) as IntakeFeedDeps['getAll'];
      await w.feed.feed(ID, LIST);
      expect(w.warns.map((x) => x[1].error_class)).toEqual([cls]);
    }
  });
  it('a read over the 10 s budget is a TimeoutError: unavailable with no copy', async () => {
    jest.useFakeTimers();
    try {
      const w = world({ budgetMs: 10_000, getAll: (() => new Promise(() => undefined)) as IntakeFeedDeps['getAll'] });
      const p = w.feed.feed(ID, LIST);
      await jest.advanceTimersByTimeAsync(10_001);
      expect(await p).toEqual({ items: [], unavailable: true });
      expect(w.warns[0][1]).toMatchObject({ error_class: 'TimeoutError' });
    } finally { jest.useRealTimers(); }
  });
  it('no Basecamp list: noTicket, no call, not cached', async () => {
    const w = world();
    expect(await w.feed.feed(ID, null)).toEqual({ items: [], noTicket: true });
    expect(w.calls).toHaveLength(0);
    await w.feed.feed(ID, LIST);
    expect(w.calls).toHaveLength(3);
  });
});
