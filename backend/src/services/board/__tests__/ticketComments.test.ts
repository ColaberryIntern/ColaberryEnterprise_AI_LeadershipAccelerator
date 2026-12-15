import { commentText, messageIdFor, readTicketComments, type CommentDeps, type TicketComment } from '../ticketComments';
import { runTicketSyncWith, type SyncDeps } from '../ticketSync';
import { lastTicketCommentAt } from '../ticketStore';

/** Basecamp 10604723940 follow-up: a comment made only on the ticket reaches the request, once, and nothing echoes. */
const KAL = 'kal@x.com', T = { id: 't1', todoId: '900', subjectId: 'r1' };
const c = (id: string, at: string, email = KAL, html = `<div>rule ${id}</div>`): TicketComment => ({ id, at, email, html });

function world(comments: TicketComment[], over: Partial<CommentDeps> = {}) {
  const keys = new Set<string>(['comments:from:2026-12-15T00:00:00.000Z']);
  const messages = new Map<string, { author: string; body: string; at: string }>();
  const deps: CommentDeps = {
    comments: async () => comments, requesterOf: async () => KAL, isApprover: (e) => e === 'ali@x.com',
    addMessage: async (m) => { if (!messages.has(m.id)) messages.set(m.id, { author: m.author, body: m.body, at: m.at }); },
    claim: async (_t, k) => (keys.has(k) ? false : !!keys.add(k)), release: async (_t, k) => { keys.delete(k); }, ...over };
  return { keys, messages, deps, run: () => readTicketComments(T, new Set(keys), deps) };
}
let warn: jest.SpyInstance;
beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('readTicketComments', () => {
  it('the requester\'s comment becomes their message at the time they wrote it; a second run adds nothing', async () => {
    const w = world([c('7', '2026-12-15T15:00:00.000Z', 'KAL@x.com', '<div>No scroll<br>Use R&amp;D</div>')]);
    expect(await w.run()).toBe(1);
    expect([...w.messages]).toEqual([[messageIdFor('7'), { author: KAL, body: 'No scroll\nUse R&D', at: '2026-12-15T15:00:00.000Z' }]]);
    expect(w.keys.has(`message:${messageIdFor('7')}`)).toBe(true);
    expect(await w.run()).toBe(0); expect(w.messages.size).toBe(1);
  });
  it('anyone else\'s comment is only noted; the sync\'s own and anything before the first read are skipped', async () => {
    const w = world([c('1', '2026-12-14T10:00:00.000Z'), c('2', '2026-12-15T10:00:00.000Z', 'ali@x.com'), c('3', '2026-12-15T11:00:00.000Z', 'ali@x.com')]);
    w.keys.add('own:2');
    expect(await w.run()).toBe(1); expect(w.messages.size).toBe(0);
    expect([...w.keys].filter((k) => k.startsWith('comment:'))).toEqual(['comment:2026-12-15T11:00:00.000Z:3:team']);
  });
  it('the first read takes nothing and asks Basecamp nothing', async () => {
    const w = world([c('1', '2026-12-14T10:00:00.000Z')], { comments: async () => { throw new Error('not called'); } }); w.keys.clear();
    expect(await w.run()).toBe(0); expect(warn).not.toHaveBeenCalled(); expect([...w.keys][0]).toMatch(/^comments:from:/);
  });
  it('an approver\'s own request never turns the sync\'s or an assistant\'s comments into messages', async () => {
    const w = world([c('4', '2026-12-15T10:00:00.000Z', 'ali@x.com')], { requesterOf: async () => 'ali@x.com' });
    await w.run(); expect(w.messages.size).toBe(0);
  });
  it('a failed write is retried next run without a duplicate; a failed read is logged, never thrown', async () => {
    let fail = true; const w = world([c('5', '2026-12-15T10:00:00.000Z')]); const add = w.deps.addMessage;
    w.deps.addMessage = async (m) => { if (fail) throw new Error('db down'); return add(m); };
    expect(await w.run()).toBe(0); fail = false; expect(await w.run()).toBe(1); expect(w.messages.size).toBe(1);
    const down = world([], { comments: async () => { throw new Error('bc down'); } });
    expect(await down.run()).toBe(0); expect(String(warn.mock.calls.at(-1)![0])).toContain('board_ticket_comments_failed');
  });
});

describe('commentText and messageIdFor', () => {
  it('keeps line breaks, drops markup and scripts, names a file, and stays under the thread limit', () => {
    expect(commentText('<script>x()</script><ul><li>One</li><li>Two &lt;b&gt;</li></ul>')).toBe('One\nTwo <b>');
    expect(commentText('<bc-attachment content-type="image/png"><img></bc-attachment>')).toMatch(/file or picture/);
    expect(commentText('<bc-attachment content-type="application/vnd.basecamp.mention">Ali</bc-attachment> hi')).toBe('Ali hi');
    expect(commentText('<div></div>')).toMatch(/empty comment/);
    expect(commentText('x'.repeat(9000)).length).toBeLessThanOrEqual(4000);
    expect(messageIdFor('7')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

it('through the whole sync: a ticket comment becomes a message and is not posted back; our own posts are not read back', async () => {
  const w = world([c('7', '2026-12-15T15:00:00.000Z')]); const posts: string[] = []; const basecamp = [c('7', '2026-12-15T15:00:00.000Z')];
  const deps: SyncDeps = { tickets: async () => [{ ...T, subjectType: 'request', kind: 'change', bucket: 'b', listId: null, url: 'u', createdBy: 'a', createdAt: '2026-12-15T00:00:00.000Z' }],
    requestSnapshot: async () => ({ id: 'r1', kind: 'change', status: 'submitted', decidedBy: null, decidedAt: null, declinedReason: null, decisions: [], scaffoldHtml: null,
      messages: [{ id: 'typed', author: 'ali@x.com', body: 'Which page?', at: '2026-12-15T16:00:00.000Z' }, ...[...w.messages].map(([id, m]) => ({ id, author: m.author, body: m.body, at: m.at }))] }),
    govSnapshot: async () => null, nameOf: async () => (x) => x, isPricing: () => false, posted: async () => new Set(w.keys), claim: w.deps.claim, release: w.deps.release,
    post: async (_t, html) => { posts.push(html); basecamp.push(c('our1', '2026-12-15T16:05:00.000Z', 'ali@x.com', html)); return 'our1'; }, complete: async () => undefined,
    comments: { comments: async () => basecamp, requesterOf: async () => KAL, isApprover: () => false, addMessage: w.deps.addMessage } };
  await runTicketSyncWith(deps); await runTicketSyncWith(deps); await runTicketSyncWith(deps);
  expect(posts).toHaveLength(1); expect(posts[0]).toContain('Which page?'); expect(w.messages.size).toBe(1);
  expect([...w.keys].some((k) => k.endsWith(':team'))).toBe(false);
});

it('lastTicketCommentAt reads the time back out of the key', async () => {
  expect(await lastTicketCommentAt('r1', (async () => [{ key: 'comment:2026-12-15T11:00:00.000Z:3:team' }]) as never)).toBe('2026-12-15T11:00:00.000Z');
  expect(await lastTicketCommentAt('r1', (async () => [{ key: null }]) as never)).toBeNull();
});
