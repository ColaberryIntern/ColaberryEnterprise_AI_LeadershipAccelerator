import { postBriefWith, type BriefDeps } from '../boardBriefTicket';
import { briefPage, briefComment, esc, day } from '../boardBriefHtml';
import type { BriefSubject } from '../boardBriefHtml';
import type { StoredTicket } from '../ticketStore';

const NOW = new Date('2026-12-02T21:40:00Z'); // 3:40 PM Central
const ticket: StoredTicket = { id: 't1', subjectType: 'gov', subjectId: 'p1', kind: 'gov', bucket: 'b', todoId: '900', listId: '7', url: 'https://3.basecamp.com/x', createdBy: 'ali@colaberry.com', createdAt: NOW.toISOString() };
const gov: BriefSubject = { type: 'gov', brief: { projectId: 'p1', title: 'TxDOT Grant <Mgmt>', agency: 'TxDOT', stage: 'in_build', stageLabel: 'In build: the proposal is being written',
  closeDate: '2026-12-15', daysLeft: 13, priority: false, interns: ['Aki'], waitingOn: 'the project team', nextSteps: ['Draft section 3'],
  needs: [{ key: 'fact:staff', ask: 'How many staff?', kind: 'fact', blocking: 'no' }], readiness: { pct: 40, passing: 4, total: 10 }, stories: { total: 5, verified: 2, turn: null }, ticketUrl: null } };
const request: BriefSubject = { type: 'request', requesterName: 'Quincy N', track: { kind: 'change', id: 'r1', title: 'View-only access', domainKey: 'platform', status: 'approved',
  requestedAt: '2026-11-30T10:00:00Z', whereItStands: 'Approved; being built.', turn: 'platform', description: 'Let me see the health page',
  decisions: [{ verb: 'approve', reason: null, missing_field: null, assigned_tool_name: null, decided_at: '2026-12-01T10:00:00Z' }],
  messages: [{ author: 'kes@colaberry.com', body: 'Approved <script>x</script>', at: '2026-12-01T10:00:00Z' }], buildEvents: [], toolRequest: null, lastMessage: null, ticketUrl: null } };

function rig(over: Partial<BriefDeps> = {}) {
  const claimed = new Set<string>();
  const calls = { uploads: [] as Array<[string, string]>, comments: [] as Array<[string, string]>, released: [] as string[] };
  let n = 0;
  const d: BriefDeps = {
    ticket: async () => ticket,
    load: async (type) => (type === 'gov' ? gov : request),
    claim: async (_t, k) => (claimed.has(k) ? false : (claimed.add(k), true)),
    release: async (_t, k) => { claimed.delete(k); calls.released.push(k); },
    pdf: async () => Buffer.from('%PDF'),
    upload: async (name, _b, type) => { calls.uploads.push([name, type]); n += 1; return `sgid${n}`; },
    comment: async (todo, html) => { calls.comments.push([todo, html]); },
    now: () => NOW, ...over,
  };
  return { d, calls, claimed };
}

let logSpy: jest.SpyInstance, warnSpy: jest.SpyInstance;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { logSpy.mockRestore(); warnSpy.mockRestore(); });

describe('postBriefWith', () => {
  it('initial: PDF + HTML uploaded and posted on the ticket once; a second initial posts nothing', async () => {
    const { d, calls } = rig();
    expect(await postBriefWith('gov', 'p1', 'initial', 'ali@colaberry.com', d)).toBe('posted');
    expect(calls.uploads).toEqual([['gov-contract-txdot-grant-mgmt-brief-2026-12-02.pdf', 'application/pdf'], ['gov-contract-txdot-grant-mgmt-brief-2026-12-02.html', 'text/html']]);
    expect(calls.comments).toHaveLength(1);
    const [todo, html] = calls.comments[0];
    expect(todo).toBe('900');
    expect(html).toMatch(/📋 Brief<\/strong>: where this stands now \(Dec 2, 2026, 3:40 PM Central\)/);
    expect(html).toContain('<bc-attachment sgid="sgid1"></bc-attachment><bc-attachment sgid="sgid2"></bc-attachment>');
    expect(await postBriefWith('gov', 'p1', 'initial', 'ali@colaberry.com', d)).toBe('already');
    expect(calls.comments).toHaveLength(1);
  });

  it('manual: an updated copy each press, but a double click inside one minute posts once', async () => {
    let t = NOW.getTime();
    const { d, calls } = rig({ now: () => new Date(t) });
    expect(await postBriefWith('request', 'r1', 'manual', 'kes@colaberry.com', d)).toBe('posted');
    expect(await postBriefWith('request', 'r1', 'manual', 'kes@colaberry.com', d)).toBe('already');
    t += 61_000;
    expect(await postBriefWith('request', 'r1', 'manual', 'kes@colaberry.com', d)).toBe('posted');
    expect(calls.comments).toHaveLength(2);
    expect(calls.comments[0][1]).toMatch(/📋 Updated Brief<\/strong>, posted by kes@colaberry.com/);
  });

  it('the board sends its own Brief page: that exact page is what goes up (PDF from it, plus the HTML)', async () => {
    const pdfOf: string[] = [];
    const uploaded: Buffer[] = [];
    const { d } = rig({ pdf: async (h) => { pdfOf.push(h); return Buffer.from('%PDF'); }, upload: async (_n, b) => { uploaded.push(b); return 's' + uploaded.length; } });
    const PAGE = '<!doctype html><html><body>the Brief button page</body></html>';
    expect(await postBriefWith('request', 'r1', 'manual', 'ali@colaberry.com', d, PAGE)).toBe('posted');
    expect(pdfOf).toEqual([PAGE]); expect(uploaded[1].toString('utf8')).toBe(PAGE);
  });

  it('no ticket yet: nothing claimed, nothing posted', async () => {
    const { d, calls, claimed } = rig({ ticket: async () => null });
    expect(await postBriefWith('gov', 'p1', 'manual', 'a', d)).toBe('no_ticket');
    expect(claimed.size).toBe(0); expect(calls.comments).toHaveLength(0);
  });

  it('item gone: the claim is released and nothing is posted', async () => {
    const { d, calls, claimed } = rig({ load: async () => null });
    expect(await postBriefWith('gov', 'p1', 'initial', 'a', d)).toBe('not_found');
    expect(claimed.size).toBe(0); expect(calls.comments).toHaveLength(0);
  });

  it('PDF fails: the HTML Brief still posts, saying so', async () => {
    const { d, calls } = rig({ pdf: async () => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); } });
    expect(await postBriefWith('gov', 'p1', 'manual', 'a', d)).toBe('posted');
    expect(calls.uploads.map((u) => u[1])).toEqual(['text/html']);
    expect(calls.comments[0][1]).toMatch(/PDF did not render this time/);
  });

  it('Basecamp fails: the claim is released (press again works) and the error reaches the caller', async () => {
    let fail = true;
    const { d, calls, claimed } = rig({ comment: async () => { if (fail) throw new Error('bc 503'); } });
    await expect(postBriefWith('gov', 'p1', 'initial', 'a', d)).rejects.toThrow('bc 503');
    expect(calls.released).toEqual(['brief:initial']); expect(claimed.size).toBe(0);
    fail = false;
    expect(await postBriefWith('gov', 'p1', 'initial', 'a', d)).toBe('posted');
  });
});

describe('briefPage (pure)', () => {
  it('gov: stage, waiting on, readiness, next steps and needs; escaped; no decision, pricing or score field', () => {
    const { title, html, headline } = briefPage(gov, NOW);
    expect(title).toBe('Gov contract: TxDOT Grant <Mgmt>');
    expect(html).toContain('TxDOT Grant &lt;Mgmt&gt;'); expect(html).not.toContain('<Mgmt>');
    expect(html).toMatch(/In build: the proposal is being written\.<\/b> Waiting on: the project team/);
    expect(html).toMatch(/Proposal readiness: 40%/); expect(html).toContain('Draft section 3'); expect(html).toContain('How many staff?');
    expect(html).not.toMatch(/bid score|pricing|decision/i);
    expect(headline).toBe('In build: the proposal is being written. Waiting on the project team.');
  });
  it('request: where it stands, whose turn in words, the ask, decisions and the thread, escaped', () => {
    const { html } = briefPage(request, NOW);
    expect(html).toMatch(/Change request: View-only access/); expect(html).toMatch(/Approved; being built\./);
    expect(html).toContain('The platform'); expect(html).toContain('Let me see the health page'); expect(html).toMatch(/approve · 2026-12-01/);
    expect(html).toContain('Approved &lt;script&gt;x&lt;/script&gt;'); expect(html).not.toContain('<script>x');
    expect(html).toMatch(/requested by Quincy N/); expect(html).toMatch(/Brief as of Dec 2, 2026, 3:40 PM \(Central\)/);
  });
  it('dates come back from the database as Date objects (prod 2026-12-02: .slice crashed): rendered as days', () => {
    const t = (request as Extract<BriefSubject, { type: 'request' }>).track;
    const asDates = { ...request, track: { ...t, requestedAt: new Date('2026-11-30T10:00:00Z') as unknown as string,
      decisions: [{ ...t.decisions[0], decided_at: new Date('2026-12-01T10:00:00Z') as unknown as string }],
      messages: [{ ...t.messages[0], at: new Date('2026-12-01T10:00:00Z') as unknown as string }] } } as BriefSubject;
    const { html } = briefPage(asDates, NOW);
    expect(html).toContain('2026-11-30'); expect(html).toMatch(/approve · 2026-12-01/); expect(html).toMatch(/kes@colaberry.com · 2026-12-01/);
    expect(day(null)).toBe(''); expect(day('not a date')).toBe('not a date');
  });
  it('esc and comment escape what they are given', () => {
    expect(esc('<a href="x">\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&lt;/a&gt;');
    expect(briefComment({ first: false, by: '<b>', headline: '<i>', asOf: 'now', sgids: ['s"1'], pdfFailed: false }))
      .toBe('<div><strong>📋 Updated Brief</strong>, posted by &lt;b&gt; (now Central).</div><div>&lt;i&gt;</div><bc-attachment sgid="s&quot;1"></bc-attachment>');
  });
});

describe('GP2: "Latest from Basecamp" on the gov Brief', () => {
  const at = '2026-12-02T20:00:00.000Z';
  const items = Array.from({ length: 7 }, (_, i) => ({ kind: 'comment' as const, id: String(i), at, who: `P${i}`, text: `note ${i}` }));
  const withFeed = (basecamp: unknown): BriefSubject => ({ ...(gov as Extract<BriefSubject, { type: 'gov' }>), basecamp: basecamp as never });

  it('present: the last 5 items, escaped (a <img onerror> comment is text, never markup)', () => {
    const feed = { items: [{ kind: 'comment' as const, id: 'x', at, who: 'Ama <b>', text: '<img src=x onerror=alert(1)>' }, ...items] };
    const { html } = briefPage(withFeed(feed), NOW);
    expect(html).toContain('<h2>Latest from Basecamp</h2>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('Ama &lt;b&gt;');
    expect(html).toContain('note 3'); expect(html).not.toContain('note 4');
  });
  it('stale: the section says so', () => {
    const { html } = briefPage(withFeed({ items, stale: true, staleSince: at }), NOW);
    expect(html).toMatch(/could not be reached just now; this is the copy read Dec 2, 2026, 2:00 PM/);
  });
  it('a completed to-do says so; an empty feed says nothing is new', () => {
    expect(briefPage(withFeed({ items: [{ kind: 'completed', id: 't', at, who: 'Ama', text: 'Tab 2' }] }), NOW).html).toContain('completed a to-do');
    expect(briefPage(withFeed({ items: [] }), NOW).html).toContain('Nothing on the Basecamp to-do in the last 14 days.');
  });
  it('absent when the feed failed, is unavailable, or there is no ticket; the Brief still renders', () => {
    for (const f of [null, undefined, { items: [], unavailable: true }, { items: [], noTicket: true }]) {
      const { html } = briefPage(withFeed(f), NOW);
      expect(html).not.toContain('Latest from Basecamp');
      expect(html).toContain('<h2>Open needs</h2>');
    }
  });
});

describe('GP2b: briefFeed', () => {
  it('returns null and warns when the feed cannot be read at all; the feed otherwise', async () => {
    jest.resetModules();
    const feed = jest.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'TimeoutError' })).mockResolvedValueOnce({ items: [] });
    jest.doMock('../govBcFeed', () => ({ govBcFeed: () => ({ feed }) }));
    const { briefFeed } = await import('../boardBriefTicket');
    expect(await briefFeed('p1')).toBeNull();
    expect(warnSpy.mock.calls.map((c) => JSON.parse(String(c[0])).event)).toContain('board_brief_feed_failed');
    expect(await briefFeed('p1')).toEqual({ items: [] });
    jest.dontMock('../govBcFeed');
  });
});
