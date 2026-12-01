/**
 * The Basecamp half of AF12.24's build handoff.
 *
 * This file exists because the search in `findHandoffTicket` IS the once-only guarantee. There is
 * no row to put a unique constraint on, so if the search stops looking at completed todos, or
 * stops matching on the request id, every click opens another ticket and nothing in the system
 * notices. Both of those are asserted here rather than assumed.
 *
 * `openHandoffTicket`'s assignee and due date are asserted for a smaller but real reason: this
 * repo requires every to-do to carry both, and a to-do without them is a to-do nobody is holding.
 */
jest.mock('../basecampClient', () => ({
  bcGetAll: jest.fn(),
  bcPost: jest.fn(),
}));

import { bcGetAll, bcPost } from '../basecampClient';
import {
  SEARCHED_STATES,
  findHandoffTicket,
  openHandoffTicket,
  ticketDeps,
} from '../toolBuildHandoffTicket';

const getAll = bcGetAll as unknown as jest.Mock;
const post = bcPost as unknown as jest.Mock;

const REQ = '7f3a1c2e-0b4d-4f9a-8c6e-2d5b1a9e4c70';
const URL = 'https://app.basecamp.com/3945211/buckets/7463955/todos/999';

beforeEach(() => {
  getAll.mockReset();
  post.mockReset();
});

describe('findHandoffTicket', () => {
  it('searches open todos AND completed ones', async () => {
    // A ticked ticket still means the handoff happened. Searching only open todos would open a
    // second one the moment somebody ticked the first.
    expect([...SEARCHED_STATES]).toEqual(['false', 'true']);
    getAll.mockResolvedValue([]);
    await findHandoffTicket(REQ);

    expect(getAll).toHaveBeenCalledTimes(2);
    const urls = getAll.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain('completed=false');
    expect(urls[1]).toContain('completed=true');
  });

  it('matches on the request id inside the description', async () => {
    getAll.mockResolvedValueOnce([
      { description: 'some other ticket', app_url: 'https://example.invalid/1' },
      { description: `carries Tool request id: ${REQ} in its body`, app_url: URL },
    ]);
    expect(await findHandoffTicket(REQ)).toBe(URL);
    // Found on the first pass, so the completed pass is never needed.
    expect(getAll).toHaveBeenCalledTimes(1);
  });

  it('finds a ticket that has already been completed', async () => {
    getAll
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ description: `done, was ${REQ}`, app_url: URL }]);
    expect(await findHandoffTicket(REQ)).toBe(URL);
    expect(getAll).toHaveBeenCalledTimes(2);
  });

  it('returns null when nothing in the list mentions the request', async () => {
    getAll.mockResolvedValue([{ description: 'unrelated', app_url: 'https://example.invalid/2' }]);
    expect(await findHandoffTicket(REQ)).toBeNull();
  });

  it('ignores a match that carries no url, because the next search could not find it either', async () => {
    getAll.mockResolvedValue([{ description: `mentions ${REQ}` }]);
    expect(await findHandoffTicket(REQ)).toBeNull();
  });

  it('asks Basecamp nothing for an empty request id, which would match every description', async () => {
    expect(await findHandoffTicket('')).toBeNull();
    expect(getAll).not.toHaveBeenCalled();
  });
});

describe('openHandoffTicket', () => {
  it('sends the title, an assignee and a due date', async () => {
    post.mockResolvedValue({ app_url: URL });
    const out = await openHandoffTicket(
      { title: 'Build approved tool: read_cron_registry (admissions)', description: '<div>x</div>' },
      new Date('2026-11-30T18:00:00Z'),
    );

    expect(out).toBe(URL);
    const [path, body] = post.mock.calls[0] as [string, Record<string, unknown>];
    expect(path).toContain('/todos.json');
    expect(body.content).toContain('read_cron_registry');
    expect(body.description).toBe('<div>x</div>');
    expect(Array.isArray(body.assignee_ids)).toBe(true);
    expect((body.assignee_ids as number[]).length).toBe(1);
    expect(body.due_on).toBe('2026-12-03');
  });

  it('treats a response with no url as a failure, even though the POST succeeded', async () => {
    // Nothing to show the approver, and nothing for the next search to find, so it is not a
    // handoff. The caller turns this into a reported ticket error and still returns the prompt.
    post.mockResolvedValue({});
    await expect(openHandoffTicket({ title: 't', description: 'd' })).rejects.toThrow(
      'Basecamp did not return the new to-do',
    );
  });

  it('lets a Basecamp failure through to the caller rather than swallowing it', async () => {
    post.mockRejectedValue(new Error('HTTP 503 on /todos.json'));
    await expect(openHandoffTicket({ title: 't', description: 'd' })).rejects.toThrow('503');
  });
});

describe('ticketDeps', () => {
  it('supplies exactly the two halves the service cannot do itself', () => {
    const deps = ticketDeps();
    expect(Object.keys(deps).sort()).toEqual(['findTicket', 'openTicket']);
    expect(typeof deps.findTicket).toBe('function');
    expect(typeof deps.openTicket).toBe('function');
  });
});
