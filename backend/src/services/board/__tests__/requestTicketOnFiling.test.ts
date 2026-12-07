import { openTicketOnFiling } from '../requestTicketOnFiling';
import type { TicketOutcome } from '../requestTicket';

// IC1.2 (CC-20261205-sch1): a filed request opens its Basecamp ticket through ensureRequestTicket, with the first approver
// as the actor (so the ticket is assigned to the intern and the approver), and nothing about it can fail the filing.
describe('openTicketOnFiling', () => {
  const approvers = () => ['ali@colaberry.com', 'kes@colaberry.com'];
  let warn: jest.SpyInstance; let info: jest.SpyInstance;
  beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => {}); info = jest.spyOn(console, 'log').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); info.mockRestore(); });

  it('opens the ticket once, as the first approver, with the right kind', async () => {
    const ensure = jest.fn(async (): Promise<TicketOutcome> => ({ kind: 'opened', url: 'https://3.basecamp.com/1/buckets/2/todos/3', follower: true, missing: [] }));
    const out = await openTicketOnFiling({ id: 'r1', kind: 'change' }, { ensure, approvers });
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(ensure).toHaveBeenCalledWith('change', 'r1', 'ali@colaberry.com');
    expect(out?.kind).toBe('opened');
    await openTicketOnFiling({ id: 't1', kind: 'tool' }, { ensure, approvers });
    expect(ensure).toHaveBeenLastCalledWith('tool', 't1', 'ali@colaberry.com');
  });

  it('a second call for the same request reuses the stored ticket (exists), so nothing is opened twice', async () => {
    const stored = new Set<string>();
    const ensure = jest.fn(async (_k: string, id: string): Promise<TicketOutcome> => {
      if (stored.has(id)) return { kind: 'exists', url: 'https://3.basecamp.com/x/todos/9', follower: null, missing: [] };
      stored.add(id); return { kind: 'opened', url: 'https://3.basecamp.com/x/todos/9', follower: true, missing: [] };
    });
    expect((await openTicketOnFiling({ id: 'r1', kind: 'change' }, { ensure, approvers }))?.kind).toBe('opened');
    expect((await openTicketOnFiling({ id: 'r1', kind: 'change' }, { ensure, approvers }))?.kind).toBe('exists');
  });

  it('Basecamp failing is logged with an error class and never throws', async () => {
    const ensure = jest.fn(async (): Promise<TicketOutcome> => ({ kind: 'failed', message: 'Basecamp did not open the ticket.' }));
    await expect(openTicketOnFiling({ id: 'r1', kind: 'change' }, { ensure, approvers })).resolves.toEqual({ kind: 'failed', message: 'Basecamp did not open the ticket.' });
    expect(String(warn.mock.calls[0][0])).toMatch(/"event":"request_ticket_on_file_failed".*"error_class":"UpstreamUnavailable"/);
  });

  it('a thrown error resolves to null and is logged; no approver configured opens nothing', async () => {
    const ensure = jest.fn(async (): Promise<TicketOutcome> => { throw new TypeError('boom'); });
    await expect(openTicketOnFiling({ id: 'r1', kind: 'change' }, { ensure, approvers })).resolves.toBeNull();
    expect(String(warn.mock.calls.at(-1)?.[0])).toMatch(/"error_class":"TypeError"/);
    const none = jest.fn();
    await expect(openTicketOnFiling({ id: 'r1', kind: 'change' }, { ensure: none, approvers: () => [] })).resolves.toBeNull();
    expect(none).not.toHaveBeenCalled();
  });
});
