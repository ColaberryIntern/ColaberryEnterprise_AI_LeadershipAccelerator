const mockGet = jest.fn(), mockGetAll = jest.fn(), mockPost = jest.fn(), mockPut = jest.fn();
jest.mock('../basecampClient', () => ({
  bcGet: (...a: unknown[]) => mockGet(...a), bcGetAll: (...a: unknown[]) => mockGetAll(...a),
  bcPost: (...a: unknown[]) => mockPost(...a), bcPut: (...a: unknown[]) => mockPut(...a),
}));
import { byName, dueOn, ensureList, findTicket, openTicket, resetForTests, LIST_NAME } from '../internRequestTickets';

/** CC-20261201-4x3a: the Intern Requests list in the internship project, its two groups, tickets and followers. */
const route = (lists: unknown[], groups: unknown[], todos: Record<string, unknown[]> = {}, people: unknown[] = []) => {
  mockGet.mockResolvedValue({ dock: [{ name: 'message_board', id: 1 }, { name: 'todoset', id: 77 }] });
  mockGetAll.mockImplementation(async (p: string) => {
    if (p.includes('/todosets/77/todolists.json')) return lists;
    if (p.endsWith('/groups.json')) return groups;
    if (p.includes('/people.json')) return people;
    const m = p.match(/todolists\/(\d+)\/todos\.json\?completed=(true|false)/);
    return m ? (todos[`${m[1]}:${m[2]}`] || []) : [];
  });
};
beforeEach(() => { jest.clearAllMocks(); resetForTests(); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });

describe('ensureList', () => {
  it('reuses the list and both groups found by name, in the internship project, and creates nothing', async () => {
    route([{ id: 5, name: 'Other' }, { id: 9, name: 'intern requests' }], [{ id: 11, name: 'Tools' }, { id: 12, name: 'Change Requests' }]);
    expect(await ensureList()).toEqual({ listId: 9, groups: { tool: 11, change: 12 } });
    expect(mockGet).toHaveBeenCalledWith('/projects/24865175.json');
    expect(mockPost).not.toHaveBeenCalled();
  });
  it('creates whatever is missing, once per process', async () => {
    route([], []);
    mockPost.mockImplementation(async (p: string, body: { name: string }) => ({ id: body.name === LIST_NAME ? 9 : body.name === 'Tools' ? 11 : 12, name: body.name }));
    expect(await ensureList()).toEqual({ listId: 9, groups: { tool: 11, change: 12 } });
    await ensureList();
    expect(mockPost.mock.calls.map((c) => c[1].name)).toEqual([LIST_NAME, 'Tools', 'Change Requests']);
  });
  it('a project without a to-dos tool is an error, and the next call tries again', async () => {
    mockGet.mockResolvedValueOnce({ dock: [] });
    await expect(ensureList()).rejects.toThrow(/no to-dos tool/);
    route([{ id: 9, name: LIST_NAME }], [{ id: 11, name: 'Tools' }, { id: 12, name: 'Change Requests' }]);
    await expect(ensureList()).resolves.toMatchObject({ listId: 9 });
  });
});

describe('tickets', () => {
  const ready = (todos = {}, people: unknown[] = []) => route([{ id: 9, name: LIST_NAME }], [{ id: 11, name: 'Tools' }, { id: 12, name: 'Change Requests' }], todos, people);
  it('findTicket searches only its own group, open then completed, by the request id in the description', async () => {
    ready({ '12:true': [{ description: 'Change request id: cr-1', app_url: 'https://bc/done' }] });
    expect(await findTicket('change', 'cr-1')).toBe('https://bc/done');
    expect(await findTicket('tool', 'cr-1')).toBeNull();
    expect(await findTicket('change', '')).toBeNull();
  });
  it('openTicket posts into the kind\'s group, assigned to Ali with a due date, and adds the requester as a follower', async () => {
    ready({}, [{ id: 501, email_address: 'V@X.com' }]);
    mockPost.mockResolvedValue({ id: 900, app_url: 'https://bc/t/900' });
    const now = new Date('2026-12-02T12:00:00Z');
    expect(await openTicket('change', { title: 'T', description: 'D', requesterEmail: 'v@x.com' }, now)).toEqual({ url: 'https://bc/t/900', follower: true });
    expect(mockPost).toHaveBeenCalledWith('/buckets/24865175/todolists/12/todos.json', { content: 'T', description: 'D', assignee_ids: [17454835], due_on: '2026-12-05' });
    expect(mockPut).toHaveBeenCalledWith('/buckets/24865175/recordings/900/subscription.json', { subscriptions: [501] });
    expect(dueOn(now)).toBe('2026-12-05');
  });
  it('an intern who is not in the project, or a failed subscribe, leaves the ticket standing with follower: false', async () => {
    ready({}, []);
    mockPost.mockResolvedValue({ id: 900, app_url: 'https://bc/t/900' });
    expect((await openTicket('tool', { title: 'T', description: 'D', requesterEmail: 'nobody@x.com' })).follower).toBe(false);
    expect(mockPut).not.toHaveBeenCalled();
    ready({}, [{ id: 501, email_address: 'v@x.com' }]); mockPut.mockRejectedValue(new Error('403'));
    expect(await openTicket('tool', { title: 'T', description: 'D', requesterEmail: 'v@x.com' })).toEqual({ url: 'https://bc/t/900', follower: false });
  });
  it('a to-do Basecamp did not return is a failure, never a ticket without a link', async () => {
    ready(); mockPost.mockResolvedValue({});
    await expect(openTicket('tool', { title: 'T', description: 'D', requesterEmail: 'v@x.com' })).rejects.toThrow(/did not return/);
  });
  it('byName matches case-insensitively on name or title', () => {
    expect(byName([{ id: 1, title: 'Tools ' }], 'tools')?.id).toBe(1);
  });
});
