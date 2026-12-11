jest.mock('../../../ops/basecampClient', () => ({ bcGet: jest.fn(), bcGetAll: jest.fn(), bcPost: jest.fn(), bcUploadAttachment: jest.fn(), bcUploadAttachmentStream: jest.fn() }));

import { bcGet, bcGetAll, bcPost } from '../../../ops/basecampClient';
import { contentAssignees, findOrCreateTodo, findOrCreateTodoWith, findTodoByTitle, listComments, liveTarget, personSgid } from '../handoffBasecamp';

/** WL9.4 Basecamp side: never a second to-do for one class, and a wrong person id never posts silently. */
const T = { bucket: 49210714, list: 10496600129, assignee: 53082893, mentions: [47335940] };
const TITLE = 'Weekly Live Ep Nov 30, 2026: class video and transcript';
const getAll = bcGetAll as jest.Mock; const post = bcPost as jest.Mock;

beforeEach(() => jest.resetAllMocks());

describe('findOrCreateTodo', () => {
  it('reuses an open to-do with the exact title', async () => {
    getAll.mockImplementation(async (p: string) => (p.includes('completed=true') ? [] : [{ id: 5, content: `  ${TITLE} ` }]));
    expect(await findOrCreateTodo(T, TITLE, '2026-12-02')).toEqual({ id: 5, created: false });
    expect(post).not.toHaveBeenCalled();
  });
  it('reuses a completed one too, so checking it off never makes a second', async () => {
    getAll.mockImplementation(async (p: string) => (p.includes('completed=true') ? [{ id: 6, content: TITLE }] : []));
    expect(await findOrCreateTodo(T, TITLE, '2026-12-02')).toEqual({ id: 6, created: false });
    expect(post).not.toHaveBeenCalled();
  });
  it('creates one with assignee, notify and due date when none matches (a near title does not count)', async () => {
    getAll.mockResolvedValue([{ id: 7, content: 'Weekly Live Ep Nov 23, 2026: class video and transcript' }]);
    post.mockResolvedValue({ id: 8, content: TITLE });
    expect(await findOrCreateTodo(T, TITLE, '2026-12-02')).toEqual({ id: 8, created: true });
    expect(post).toHaveBeenCalledWith('/buckets/49210714/todolists/10496600129/todos.json', expect.objectContaining({ content: TITLE, assignee_ids: [53082893], notify: true, due_on: '2026-12-02' }));
  });
  it('a failed list read creates nothing', async () => {
    getAll.mockRejectedValue(new Error('Basecamp 503'));
    await expect(findOrCreateTodo(T, TITLE, '2026-12-02')).rejects.toThrow('503');
    expect(post).not.toHaveBeenCalled();
  });
});

/** WL9.6: the content work order needs its own description and two assignees, under the same no-duplicate rule. */
describe('findOrCreateTodoWith', () => {
  const CONTENT = 'Weekly Live content Nov 30, 2026: long video, Shorts, quote cards and LinkedIn post';
  const p = { title: CONTENT, due: '2026-12-07', description: '<div>work order</div>', assigneeIds: [53082893, 47335940] };

  it('creates one with both assignees, the description and the due date', async () => {
    getAll.mockResolvedValue([]);
    post.mockResolvedValue({ id: 9, content: CONTENT });
    expect(await findOrCreateTodoWith(T, p)).toEqual({ id: 9, created: true });
    expect(post).toHaveBeenCalledWith('/buckets/49210714/todolists/10496600129/todos.json', {
      content: CONTENT, description: '<div>work order</div>', assignee_ids: [53082893, 47335940], notify: true, due_on: '2026-12-07',
    });
  });

  it('adopts the one made by hand instead of making a second', async () => {
    getAll.mockImplementation(async (u: string) => (u.includes('completed=true') ? [] : [{ id: 10588760451, content: CONTENT }]));
    expect(await findOrCreateTodoWith(T, p)).toEqual({ id: 10588760451, created: false });
    expect(post).not.toHaveBeenCalled();
  });

  it('does not confuse the content to-do with the video to-do in the same list', async () => {
    getAll.mockImplementation(async (u: string) => (u.includes('completed=true') ? [] : [{ id: 777, content: TITLE }]));
    post.mockResolvedValue({ id: 9 });
    expect(await findOrCreateTodoWith(T, p)).toEqual({ id: 9, created: true });
  });
});

describe('contentAssignees', () => {
  it('is the assignee plus everyone mentioned', () => {
    expect(contentAssignees(T)).toEqual([53082893, 47335940]);
  });
  it('drops a repeat, so Basecamp is never sent the same person twice', () => {
    expect(contentAssignees({ ...T, mentions: [53082893, 47335940] })).toEqual([53082893, 47335940]);
  });
  it('survives no assignee at all', () => {
    expect(contentAssignees({ ...T, assignee: null })).toEqual([47335940]);
  });
});

describe('findTodoByTitle and listComments', () => {
  it('finds a done to-do and creates nothing', async () => {
    getAll.mockImplementation(async (u: string) => (u.includes('completed=true') ? [{ id: 42, content: ' X ' }] : []));
    expect(await findTodoByTitle(T, 'X')).toBe(42);
    expect(post).not.toHaveBeenCalled();
  });
  it('returns null rather than throwing when nothing matches', async () => {
    getAll.mockResolvedValue([{ id: 1, content: 'something else' }]);
    expect(await findTodoByTitle(T, 'X')).toBeNull();
  });
  it('reads a to-do\'s comments from the recording endpoint', async () => {
    getAll.mockResolvedValue([{ id: 3, content: '<div>hi</div>' }]);
    expect(await listComments(T, 4242)).toEqual([{ id: 3, content: '<div>hi</div>' }]);
    expect(getAll).toHaveBeenCalledWith('/buckets/49210714/recordings/4242/comments.json');
  });
});

describe('personSgid and liveTarget', () => {
  it('throws when the person has no mention sgid', async () => {
    (bcGet as jest.Mock).mockResolvedValue({});
    await expect(personSgid(1)).rejects.toThrow('no mention sgid');
  });
  it('uses the env overrides, ignoring junk ids', () => {
    process.env.WEEKLY_LIVE_HANDOFF_BUCKET = '7463955'; process.env.WEEKLY_LIVE_HANDOFF_MENTION = '1, x, 2';
    try { expect(liveTarget()).toMatchObject({ bucket: 7463955, list: 10496600129, mentions: [1, 2] }); }
    finally { delete process.env.WEEKLY_LIVE_HANDOFF_BUCKET; delete process.env.WEEKLY_LIVE_HANDOFF_MENTION; }
  });
});
