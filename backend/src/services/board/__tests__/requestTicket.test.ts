import { changeTicketHtml, changeTicketTitle, changePrompt, prepareChangeTicket, ticketMessage, workRules, type ChangeRequestLike } from '../requestTicket';

/** CC-20261201-4x3a: a change request's ticket and the flow that opens it (I/O injected). */
const R: ChangeRequestLike = { id: 'cr-1', kind: 'change', title: 'Sales list is <empty>', domain_key: 'sales', status: 'approved',
  description: 'The Sales candidate list shows nothing.', requested_by_identity: 'v@x.com' };

describe('change ticket content', () => {
  it('carries the request id (what the duplicate search looks for), the ask, the thread and the work rules, all escaped', () => {
    const html = changeTicketHtml(R, 'Vee Intern', [{ author: 'ali@colaberry.com', body: 'Need <b>more</b>', at: '2026-12-02T10:00:00Z' }]);
    expect(html).toContain('cr-1');
    expect(html).toContain('The Sales candidate list shows nothing.');
    expect(html).toContain('Need &lt;b&gt;more&lt;/b&gt;');
    expect(html).not.toContain('<b>more</b>');
    expect(html).toContain('two visual PDFs');
    expect(html).toContain('They follow this ticket');
  });
  it('a title-only request says so and tells the worker to ask on the ticket', () => {
    expect(changePrompt({ ...R, description: null }, '')).toMatch(/only the title was filed/);
  });
  it('title is bounded; a tool and a change have different definitions of done', () => {
    expect(changeTicketTitle({ ...R, title: 'x'.repeat(400) }).length).toBe(250);
    expect(workRules('tool').join(' ')).toMatch(/usable: true/);
    expect(workRules('change').join(' ')).toMatch(/Ask Ali before merging or deploying/);
  });
  it('the thread note names the link, and says the intern follows only when they do', () => {
    expect(ticketMessage('https://bc/t/1', true)).toMatch(/https:\/\/bc\/t\/1[\s\S]*you are following it/);
    expect(ticketMessage('https://bc/t/1', false)).not.toMatch(/following/);
  });
});

describe('prepareChangeTicket', () => {
  const deps = () => ({ findTicket: jest.fn().mockResolvedValue(null), openTicket: jest.fn().mockResolvedValue({ url: 'https://bc/t/9', follower: true }) });
  it('opens one ticket for an approved change request, with the requester as the follower', async () => {
    const d = deps();
    expect(await prepareChangeTicket(R, 'Vee', [], d)).toEqual({ kind: 'opened', url: 'https://bc/t/9', follower: true });
    expect(d.openTicket).toHaveBeenCalledWith(expect.objectContaining({ title: 'Change request: Sales list is <empty> (sales)', requesterEmail: 'v@x.com' }));
  });
  it('an existing ticket is returned and nothing new is opened (idempotent)', async () => {
    const d = deps(); d.findTicket.mockResolvedValue('https://bc/t/1');
    expect(await prepareChangeTicket(R, 'Vee', [], d)).toEqual({ kind: 'exists', url: 'https://bc/t/1', follower: null });
    expect(d.openTicket).not.toHaveBeenCalled();
  });
  it('refuses a missing, unapproved or tool request without touching Basecamp', async () => {
    const d = deps();
    expect((await prepareChangeTicket(null, '', [], d)).kind).toBe('not_found');
    expect((await prepareChangeTicket({ ...R, status: 'submitted' }, '', [], d)).kind).toBe('not_approved');
    expect((await prepareChangeTicket({ ...R, kind: 'tool' }, '', [], d)).kind).toBe('wrong_kind');
    expect(d.findTicket).not.toHaveBeenCalled(); expect(d.openTicket).not.toHaveBeenCalled();
  });
  it('a Basecamp failure propagates to the route (which logs it), never a silent success', async () => {
    const d = deps(); d.openTicket.mockRejectedValue(new Error('503'));
    await expect(prepareChangeTicket(R, 'Vee', [], d)).rejects.toThrow('503');
  });
});
