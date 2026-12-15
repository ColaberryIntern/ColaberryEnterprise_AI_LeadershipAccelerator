const mockPut = jest.fn();
jest.mock('../basecampClient', () => ({ bcGet: jest.fn(), bcGetAll: jest.fn(), bcPost: jest.fn(), bcPut: (...a: unknown[]) => mockPut(...a) }));
import { followTodo } from '../internRequestTickets';

/** CC-20261215-f7qn: one person added to a ticket's followers. */
const PEOPLE = [{ id: 1, email_address: 'ali@x.com' }, { id: 2, email_address: 'Intern@X.com' }];
beforeEach(() => mockPut.mockReset());

describe('followTodo', () => {
  it('subscribes the person by email (any case), adding to whoever already follows', async () => {
    mockPut.mockResolvedValue({ subscribers: [{ id: 1 }, { id: 2 }] });
    expect(await followTodo('900', 'intern@x.com', PEOPLE)).toBe('following');
    expect(mockPut).toHaveBeenCalledWith('/buckets/24865175/recordings/900/subscription.json', { subscriptions: [2] });
  });
  it('someone who is not in the project: says so and writes nothing', async () => {
    expect(await followTodo('900', 'gone@x.com', PEOPLE)).toBe('not_in_project');
    expect(await followTodo('900', '', PEOPLE)).toBe('not_in_project');
    expect(mockPut).not.toHaveBeenCalled();
  });
  it('Basecamp answers without them: an error, never a false success', async () => {
    mockPut.mockResolvedValue({ subscribers: [{ id: 1 }] });
    await expect(followTodo('900', 'intern@x.com', PEOPLE)).rejects.toThrow('did not add the follower');
  });
  it('a 204 with no body counts as done; a Basecamp error propagates', async () => {
    mockPut.mockResolvedValueOnce(null);
    expect(await followTodo('900', 'intern@x.com', PEOPLE)).toBe('following');
    mockPut.mockRejectedValueOnce(new Error('503'));
    await expect(followTodo('900', 'intern@x.com', PEOPLE)).rejects.toThrow('503');
  });
});
