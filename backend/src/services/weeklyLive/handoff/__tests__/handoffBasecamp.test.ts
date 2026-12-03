jest.mock('../../../ops/basecampClient', () => ({ bcGet: jest.fn(), bcGetAll: jest.fn(), bcPost: jest.fn(), bcUploadAttachment: jest.fn(), bcUploadAttachmentStream: jest.fn() }));

import { bcGet, bcGetAll, bcPost } from '../../../ops/basecampClient';
import { findOrCreateTodo, liveTarget, personSgid } from '../handoffBasecamp';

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
