import { passGovContract, notBiddingNoteHtml, NOTE_KEY, type PassDeps, type QualHead } from '../boardGovPass';
import type { StoredTicket } from '../ticketStore';

const PID = '564c5c05-7fbd-42a5-9958-ec993aeaf309';
const HEAD: QualHead = { canonicalOpportunityId: 'gws:18c1b2dc', biddingEntity: 'colaberry', version: 7, decision: 'approved_bid_pursuit' };
const TICKET: StoredTicket = { id: 't1', subjectType: 'gov', subjectId: PID, kind: 'gov', bucket: '24865175', todoId: '10572722813', listId: null,
  url: 'https://app.basecamp.com/x', createdBy: 'ali@colaberry.com', createdAt: '2026-12-01T00:00:00.000Z' };

type MockDeps = { [K in keyof PassDeps]: jest.Mock } & PassDeps;
function deps(over: Partial<Record<keyof PassDeps, jest.Mock>> = {}): MockDeps {
  const claimed = new Set<string>();
  const d = {
    head: jest.fn().mockResolvedValue(HEAD),
    identityFor: jest.fn().mockResolvedValue('id-ali'),
    recordNoBid: jest.fn().mockResolvedValue(undefined),
    clearBidMark: jest.fn().mockResolvedValue(undefined),
    standDownInterns: jest.fn().mockResolvedValue(1),
    ticket: jest.fn().mockResolvedValue(TICKET),
    claim: jest.fn(async (t: string, k: string) => { const key = t + k; if (claimed.has(key)) return false; claimed.add(key); return true; }),
    release: jest.fn(async (t: string, k: string) => { claimed.delete(t + k); }),
    postComment: jest.fn().mockResolvedValue({ id: 'c1' }),
    completeTodo: jest.fn().mockResolvedValue(undefined),
    ...over,
  };
  return d as MockDeps;
}

let logSpy: jest.SpyInstance, warnSpy: jest.SpyInstance;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { logSpy.mockRestore(); warnSpy.mockRestore(); });

describe('passGovContract', () => {
  it('happy path: records no-bid in the approver\'s name, clears the bid mark, stands the intern down, notes and completes the to-do', async () => {
    const d = deps();
    const out = await passGovContract(PID, 'ali@colaberry.com', '  Product purchase, nothing to build.  ', d);
    expect(out).toEqual({ kind: 'passed', already: false, internsStoodDown: 1, ticket: 'completed', notDone: [] });
    expect(d.recordNoBid).toHaveBeenCalledWith(HEAD, 'Not bidding (Tab Board, ali@colaberry.com): Product purchase, nothing to build.', 'id-ali');
    expect(d.clearBidMark).toHaveBeenCalledWith(PID, 'ali@colaberry.com');
    expect(d.claim).toHaveBeenCalledWith('t1', NOTE_KEY);
    expect(d.postComment).toHaveBeenCalledWith('10572722813', expect.stringContaining('Reason: Product purchase, nothing to build.'));
    // the note goes up before the to-do closes
    expect(d.postComment.mock.invocationCallOrder[0]).toBeLessThan(d.completeTodo.mock.invocationCallOrder[0]);
  });

  it('idempotent: a second call writes no new decision and posts no second note', async () => {
    const d = deps();
    await passGovContract(PID, 'ali@colaberry.com', 'x', d);
    d.head.mockResolvedValue({ ...HEAD, decision: 'no_bid', version: 8 });
    d.standDownInterns.mockResolvedValue(0);
    const again = await passGovContract(PID, 'ali@colaberry.com', 'x', d);
    expect(again).toEqual({ kind: 'passed', already: true, internsStoodDown: 0, ticket: 'completed', notDone: [] });
    expect(d.recordNoBid).toHaveBeenCalledTimes(1);
    expect(d.postComment).toHaveBeenCalledTimes(1);
  });

  it('not a gov contract: not_found, nothing written', async () => {
    const d = deps({ head: jest.fn().mockResolvedValue(null) });
    expect(await passGovContract(PID, 'ali@colaberry.com', 'x', d)).toEqual({ kind: 'not_found' });
    expect(d.recordNoBid).not.toHaveBeenCalled(); expect(d.standDownInterns).not.toHaveBeenCalled();
  });

  it('no platform identity for the approver: no_identity, nothing written', async () => {
    const d = deps({ identityFor: jest.fn().mockResolvedValue(null) });
    expect(await passGovContract(PID, 'kes@colaberry.com', 'x', d)).toEqual({ kind: 'no_identity' });
    expect(d.recordNoBid).not.toHaveBeenCalled(); expect(d.completeTodo).not.toHaveBeenCalled();
  });

  it('the decision write failing throws, and nothing after it runs', async () => {
    const d = deps({ recordNoBid: jest.fn().mockRejectedValue(new Error('version conflict')) });
    await expect(passGovContract(PID, 'ali@colaberry.com', 'x', d)).rejects.toThrow('version conflict');
    expect(d.standDownInterns).not.toHaveBeenCalled(); expect(d.postComment).not.toHaveBeenCalled();
  });

  it('a failed note releases its claim, leaves the to-do open, and a retry posts it', async () => {
    const d = deps({ postComment: jest.fn().mockRejectedValueOnce(new Error('Basecamp 503')).mockResolvedValue({ id: 'c2' }) });
    const first = await passGovContract(PID, 'ali@colaberry.com', 'x', d);
    expect(first).toMatchObject({ ticket: 'failed', notDone: ['post the note on the Basecamp to-do'] });
    expect(d.release).toHaveBeenCalledWith('t1', NOTE_KEY);
    expect(d.completeTodo).not.toHaveBeenCalled();
    d.head.mockResolvedValue({ ...HEAD, decision: 'no_bid' });
    const retry = await passGovContract(PID, 'ali@colaberry.com', 'x', d);
    expect(retry).toMatchObject({ ticket: 'completed', notDone: [] });
    expect(d.postComment).toHaveBeenCalledTimes(2); expect(d.completeTodo).toHaveBeenCalledTimes(1);
  });

  it('later steps failing are named in notDone and do not stop the others', async () => {
    const d = deps({ clearBidMark: jest.fn().mockRejectedValue(new Error('db')), standDownInterns: jest.fn().mockRejectedValue(new Error('db')),
      completeTodo: jest.fn().mockRejectedValue(new Error('Basecamp 401')) });
    const out = await passGovContract(PID, 'ali@colaberry.com', 'x', d);
    expect(out).toEqual({ kind: 'passed', already: false, internsStoodDown: 0, ticket: 'failed',
      notDone: ['clear the "We\'re bidding" mark', 'stand the intern down', 'complete the Basecamp to-do'] });
    expect(d.postComment).toHaveBeenCalledTimes(1);
  });

  it('no Basecamp to-do yet: ticket none, nothing posted', async () => {
    const d = deps({ ticket: jest.fn().mockResolvedValue(null) });
    expect(await passGovContract(PID, 'ali@colaberry.com', 'x', d)).toMatchObject({ ticket: 'none', notDone: [] });
    expect(d.postComment).not.toHaveBeenCalled();
  });
});

describe('notBiddingNoteHtml', () => {
  it('escapes the reason and caps it at 1000 characters', () => {
    const html = notBiddingNoteHtml('<script>x</script> & "y"');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;');
    expect(html).not.toContain('<script>');
    expect(notBiddingNoteHtml('a'.repeat(5000)).match(/a+/g)!.some((s) => s.length === 1000)).toBe(true);
  });
});
