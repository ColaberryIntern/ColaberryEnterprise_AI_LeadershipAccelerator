const mockGet = jest.fn(), mockGetAll = jest.fn(), mockPost = jest.fn(), mockPut = jest.fn();
jest.mock('../basecampClient', () => ({
  bcGet: (...a: unknown[]) => mockGet(...a), bcGetAll: (...a: unknown[]) => mockGetAll(...a),
  bcPost: (...a: unknown[]) => mockPost(...a), bcPut: (...a: unknown[]) => mockPut(...a),
}));
import { byName, contractListName, createContractList, dueOn, ensureList, findTicket, idIn, openTicket, openTicketIn, postComment, resetForTests, LIST_NAME } from '../internRequestTickets';
import * as tickets from '../internRequestTickets';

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
    expect(await openTicket('change', { title: 'T', description: 'D', requesterEmail: 'v@x.com' }, now)).toEqual({ url: 'https://bc/t/900', todoId: '900', listId: '12', follower: true, missing: [] });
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
    expect(await openTicket('tool', { title: 'T', description: 'D', requesterEmail: 'v@x.com' })).toEqual({ url: 'https://bc/t/900', todoId: '900', listId: '11', follower: false, missing: [] });
  });
  it('a to-do Basecamp did not return is a failure, never a ticket without a link', async () => {
    ready(); mockPost.mockResolvedValue({});
    await expect(openTicket('tool', { title: 'T', description: 'D', requesterEmail: 'v@x.com' })).rejects.toThrow(/did not return/);
  });
  it('byName matches case-insensitively on name or title', () => {
    expect(byName([{ id: 1, title: 'Tools ' }], 'tools')?.id).toBe(1);
  });
});

/** T002 (2026-12-02): assignees by email, followers, the todo id returned, comments, completion, gov contract lists. */
describe('openTicketIn: assignees and followers by email', () => {
  const people = [{ id: 501, email_address: 'v@x.com' }, { id: 17454835, email_address: 'ali@colaberry.com' }, { id: 77, email_address: 'sharath@colaberry.com' }];
  beforeEach(() => {
    mockGetAll.mockImplementation(async (p: string) => (p.includes('/people.json') ? people : []));
    mockPost.mockResolvedValue({ id: 900, app_url: 'https://bc/t/900' });
    mockPut.mockReset(); mockPut.mockResolvedValue(null); // an earlier test leaves the subscribe set to fail
  });

  it('assigns the intern + the clicker by email, subscribes requester and followers, returns the todo id', async () => {
    const out = await openTicketIn(55, { title: 'T', description: 'D', requesterEmail: 'V@x.com',
      assigneeEmails: ['v@x.com', 'ALI@colaberry.com'], followerEmails: ['sharath@colaberry.com'] }, new Date('2026-12-02T12:00:00Z'));
    expect(out).toEqual({ url: 'https://bc/t/900', todoId: '900', listId: '55', follower: true, missing: [] });
    expect(mockPost).toHaveBeenCalledWith('/buckets/24865175/todolists/55/todos.json',
      { content: 'T', description: 'D', assignee_ids: [501, 17454835], due_on: '2026-12-05' });
    expect(mockPut).toHaveBeenCalledWith('/buckets/24865175/recordings/900/subscription.json', { subscriptions: [501, 77] });
    expect(mockGetAll.mock.calls.filter((c) => String(c[0]).includes('/people.json'))).toHaveLength(1);
  });

  it('someone not in the project is reported in missing and the ticket still opens (assigned to whoever was found)', async () => {
    const out = await openTicketIn(55, { title: 'T', description: 'D', requesterEmail: 'v@x.com', assigneeEmails: ['v@x.com', 'kes@colaberry.com'] });
    expect(out.missing).toEqual(['kes@colaberry.com']);
    expect(mockPost.mock.calls[0][1].assignee_ids).toEqual([501]);
  });

  it('nobody found: the default assignee (Ali) gets it, so a ticket is never unassigned', async () => {
    const out = await openTicketIn(55, { title: 'T', description: 'D', assigneeEmails: ['ghost@x.com'] });
    expect(mockPost.mock.calls[0][1].assignee_ids).toEqual([17454835]);
    expect(out).toMatchObject({ follower: false, missing: ['ghost@x.com'] });
    expect(mockPut).not.toHaveBeenCalled();
  });

  it('a people read that fails is logged; the ticket opens with the default assignee and everyone reported missing', async () => {
    mockGetAll.mockRejectedValue(new Error('timeout'));
    const out = await openTicketIn(55, { title: 'T', description: 'D', requesterEmail: 'v@x.com', assigneeEmails: ['v@x.com'] });
    expect(out.missing).toEqual(['v@x.com']);
    expect(mockPost.mock.calls[0][1].assignee_ids).toEqual([17454835]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('intern_ticket_people_failed'));
  });

  it('a Basecamp error creating the to-do propagates (no ticket, no silent success)', async () => {
    mockPost.mockRejectedValue(new Error('BC POST 500'));
    await expect(openTicketIn(55, { title: 'T', description: 'D' })).rejects.toThrow('BC POST 500');
  });

  it('idIn ignores blanks and matches case-insensitively', () => {
    expect(idIn(people, ' SHARATH@colaberry.com ')).toBe(77);
    expect(idIn(people, '')).toBeNull();
    expect(idIn([{ id: 1 }], 'x@y.com')).toBeNull();
  });
});

describe('postComment / completeTodo', () => {
  it('posts a comment on the to-do recording and returns its id', async () => {
    mockPost.mockResolvedValue({ id: 4242 });
    expect(await postComment('900', '<p>Approved by Ali</p>')).toEqual({ id: '4242' });
    expect(mockPost).toHaveBeenCalledWith('/buckets/24865175/recordings/900/comments.json', { content: '<p>Approved by Ali</p>' });
  });
  it('a comment Basecamp did not return is a failure; an error propagates', async () => {
    mockPost.mockResolvedValue({});
    await expect(postComment('900', 'x')).rejects.toThrow(/did not return the new comment/);
    mockPost.mockRejectedValue(new Error('429'));
    await expect(postComment('900', 'x')).rejects.toThrow('429');
  });
  // BC_CLOSE_RULE_OVERRIDE: tests the decline-only completion Ali exempted from the two-PDF rule on 2026-12-02.
  it('completes the to-do through the todo completion endpoint (204 is success); an error propagates', async () => {
    mockPost.mockResolvedValue(null);
    await expect(tickets.completeTodo('900')).resolves.toBeUndefined();
    expect(mockPost).toHaveBeenCalledWith('/buckets/24865175/todos/900/completion.json', {});
    mockPost.mockRejectedValue(new Error('403'));
    await expect(tickets.completeTodo('900')).rejects.toThrow('403');
  });
});

describe('createContractList', () => {
  beforeEach(() => { mockGet.mockResolvedValue({ dock: [{ name: 'todoset', id: 77 }] }); });

  it('reuses the contract list found by name and creates nothing (idempotent)', async () => {
    mockGetAll.mockResolvedValue([{ id: 5, name: 'Gov: Fairfax Data Platform' }]);
    expect(await createContractList('Fairfax  Data Platform')).toEqual({ listId: 5, name: 'Gov: Fairfax Data Platform' });
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('creates "Gov: <contract>" in the internship project when missing, with the title escaped in the description', async () => {
    mockGetAll.mockResolvedValue([]);
    mockPost.mockResolvedValue({ id: 6, name: 'Gov: A<b>' });
    expect(await createContractList('A<b>')).toEqual({ listId: 6, name: 'Gov: A<b>' });
    expect(mockPost).toHaveBeenCalledWith('/buckets/24865175/todosets/77/todolists.json', expect.objectContaining({ name: 'Gov: A<b>' }));
    expect(mockPost.mock.calls[0][1].description).toContain('A&lt;b>');
  });

  it('a Basecamp error propagates', async () => {
    mockGetAll.mockRejectedValue(new Error('BC GET 502'));
    await expect(createContractList('X')).rejects.toThrow('BC GET 502');
  });

  it('contractListName trims whitespace and caps very long titles', () => {
    expect(contractListName('  a   b ')).toBe('Gov: a b');
    expect(contractListName('x'.repeat(200))).toHaveLength(5 + 120);
  });
});

describe('assignTodo: one owner, a due date, the requester still assigned (CC-20261212-knae)', () => {
  const TODO = { completed: false, content: 'Change request: X (sales)', description: '<div>Change request id: r1</div>', starts_on: null,
    completion_subscribers: [{ id: 3 }] };
  const PEOPLE = [{ id: 1, email_address: 'Ali@colaberry.com' }, { id: 2, email_address: 'vee@example.com' }];
  beforeEach(() => { mockGetAll.mockResolvedValue(PEOPLE); mockPut.mockResolvedValue(null); });

  it('assigns the owner AND the requester (Ali, 2026-12-14), with the due date, sends back what a PUT would otherwise clear, and subscribes the requester', async () => {
    mockGet.mockResolvedValue(TODO);
    expect(await tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-16', 'vee@example.com')).toBe('assigned');
    expect(mockGet).toHaveBeenCalledWith('/buckets/24865175/todos/900.json');
    expect(mockPut).toHaveBeenNthCalledWith(1, '/buckets/24865175/todos/900.json', {
      content: TODO.content, description: TODO.description, starts_on: null, completion_subscriber_ids: [3],
      assignee_ids: [1, 2], due_on: '2026-12-16', notify: true });
    expect(mockPut).toHaveBeenNthCalledWith(2, '/buckets/24865175/recordings/900/subscription.json', { subscriptions: [2] });
  });
  it('a second call sends the identical writes (idempotent: same input, same end state)', async () => {
    mockGet.mockResolvedValue(TODO);
    await tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-16', 'vee@example.com');
    const first = mockPut.mock.calls.map((c) => JSON.stringify(c));
    mockPut.mockClear();
    await tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-16', 'vee@example.com');
    expect(mockPut.mock.calls.map((c) => JSON.stringify(c))).toEqual(first);
  });
  it('a completed to-do is left alone: no people read, no write', async () => {
    mockGet.mockResolvedValue({ ...TODO, completed: true });
    expect(await tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-16')).toBe('completed');
    expect(mockGetAll).not.toHaveBeenCalled();
    expect(mockPut).not.toHaveBeenCalled();
  });
  it('an owner who is not in the project throws OwnerNotInProjectError and writes nothing (never someone else\'s ticket)', async () => {
    mockGet.mockResolvedValue(TODO);
    await expect(tickets.assignTodo('900', 'stranger@x.com', '2026-12-16')).rejects.toBeInstanceOf(tickets.OwnerNotInProjectError);
    expect(mockPut).not.toHaveBeenCalled();
  });
  it('a failed re-follow is logged and the assignment still stands; a failed assignment propagates', async () => {
    mockGet.mockResolvedValue(TODO);
    mockPut.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('500'));
    await expect(tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-16', 'vee@example.com')).resolves.toBe('assigned');
    expect(console.warn).toHaveBeenCalled();
    mockPut.mockReset().mockRejectedValue(new Error('429'));
    await expect(tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-16')).rejects.toThrow('429');
  });
});

describe('isTodoCompleted (CC-20261212-knae follow-up)', () => {
  it('reads the to-do and answers only true for completed; an error propagates', async () => {
    mockGet.mockResolvedValueOnce({ completed: true }).mockResolvedValueOnce({ completed: false }).mockResolvedValueOnce({});
    expect(await tickets.isTodoCompleted('900')).toBe(true);
    expect(mockGet).toHaveBeenCalledWith('/buckets/24865175/todos/900.json');
    expect(await tickets.isTodoCompleted('900')).toBe(false);
    expect(await tickets.isTodoCompleted('900')).toBe(false);
    mockGet.mockRejectedValueOnce(new Error('502'));
    await expect(tickets.isTodoCompleted('900')).rejects.toThrow('502');
  });
});

describe('assignTodo: the requester (Ali, 2026-12-14: "so they know what\'s going on")', () => {
  const TODO = { completed: false, content: 'c', description: 'd', starts_on: null, completion_subscribers: [] };
  beforeEach(() => { mockPut.mockResolvedValue(null); mockGet.mockResolvedValue(TODO); });
  it('a requester outside the project: the owner alone is assigned, logged, no subscribe', async () => {
    mockGetAll.mockResolvedValue([{ id: 1, email_address: 'ali@colaberry.com' }]);
    expect(await tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-17', 'quincy@x.com')).toBe('assigned');
    expect(mockPut).toHaveBeenCalledTimes(1);
    expect(mockPut.mock.calls[0][1]).toMatchObject({ assignee_ids: [1] });
    expect(console.warn).toHaveBeenCalled();
  });
  it('the requester IS the approver: one assignee, never a duplicate id', async () => {
    mockGetAll.mockResolvedValue([{ id: 1, email_address: 'ali@colaberry.com' }]);
    await tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-17', 'ali@colaberry.com');
    expect(mockPut.mock.calls[0][1]).toMatchObject({ assignee_ids: [1] });
  });
  it('no requester given: owner alone, no subscribe', async () => {
    mockGetAll.mockResolvedValue([{ id: 1, email_address: 'ali@colaberry.com' }]);
    await tickets.assignTodo('900', 'ali@colaberry.com', '2026-12-17');
    expect(mockPut).toHaveBeenCalledTimes(1);
    expect(mockPut.mock.calls[0][1]).toMatchObject({ assignee_ids: [1] });
  });
});

describe('addAssignees (Ali, 2026-12-13: assign the BC task to me and the user)', () => {
  const people = [{ id: 17454835, email_address: 'ali@colaberry.com' }, { id: 501, email_address: 'Mihret@x.com' }];
  const todo = { content: 'Design-token drift', description: '<p>scope</p>', due_on: '2026-12-15', starts_on: null,
    assignees: [{ id: 17454835 }], completion_subscribers: [{ id: 9 }] };
  it('adds the missing person and sends every other field back unchanged (Basecamp replaces what it is sent)', async () => {
    mockGetAll.mockResolvedValue(people); mockGet.mockResolvedValue(todo); mockPut.mockResolvedValue(null);
    expect(await tickets.addAssignees('24865175', '10583895415', ['mihret@x.com', 'ali@colaberry.com', 'ghost@x.com'])).toEqual({ added: [501], missing: ['ghost@x.com'] });
    expect(mockGetAll).toHaveBeenCalledWith('/projects/24865175/people.json');
    expect(mockPut).toHaveBeenCalledWith('/buckets/24865175/todos/10583895415.json', { content: 'Design-token drift', description: '<p>scope</p>',
      assignee_ids: [17454835, 501], completion_subscriber_ids: [9], due_on: '2026-12-15', starts_on: null });
  });
  it('everyone already assigned: nothing is written (idempotent)', async () => {
    mockGetAll.mockResolvedValue(people); mockGet.mockResolvedValue({ ...todo, assignees: [{ id: 17454835 }, { id: 501 }] });
    expect(await tickets.addAssignees('24865175', '1', ['mihret@x.com', 'ali@colaberry.com'])).toEqual({ added: [], missing: [] });
    expect(mockPut).not.toHaveBeenCalled();
  });
  it('a bad id never reaches Basecamp; no emails reads nothing', async () => {
    await expect(tickets.addAssignees('24865175', '1/../2', ['a@x.com'])).rejects.toThrow('Not a Basecamp id');
    expect(await tickets.addAssignees('24865175', '1', ['', ' '])).toEqual({ added: [], missing: [] });
    expect(mockGetAll).not.toHaveBeenCalled(); expect(mockGet).not.toHaveBeenCalled();
  });
});
