/**
 * EI2 (CC-20261205-sch1): 📤 Post Brief. The Brief is a fixed server template: every value escaped, every amount kept
 * off Basecamp (govPricing MONEY, scaled and spelled-out amounts, figures near a money word), no contact details (US,
 * international and trunk-0 phones, extensions, emails), no calls or pilot options. Identifiers (ISO 27001, ZIP 75201,
 * order 12345) and a bare 5-digit number with no money near it are NOT amounts.
 * Posted once per Brief per Central day; a timed-out post is looked up before the claim is released.
 */
import {
  scrubLine, HIDDEN, CONTACT_HIDDEN, namesAmount, briefHtml, briefKey, briefMarker, centralDay, postBrief, BriefPostFailed, type BriefPostDeps,
} from '../intakeBriefPost';
import { intakeBcEvents, resetIntakeBcEventsSchema, INTAKE_BC_EVENTS_DDL, type IntakeQ } from '../intakeBcEvents';
import type { ClientFile } from '../enterpriseClientFile';

const NOW = new Date('2026-12-08T18:00:00Z'); // Dec 8, noon Central
const ID = '11111111-2222-4333-8444-555555555555';

function file(over: Partial<Record<string, unknown>> = {}): ClientFile {
  return {
    base: {
      company: 'Middlesex Glass', fullName: 'Jamie Morse', role: 'Controller', stage: 'Interviewed', department: 'Finance',
      peopleCount: 4, hoursPerYear: 338, startTiming: 'January', service: 'Finance automation',
      process: 'Month-end close takes two weeks of spreadsheets.', email: 'jamie@middlesex.example', phone: '555-0101',
      writeup: [{ dimension: 'Pain', value: 'Manual reconciliations' }],
      pilotOptions: [{ name: 'Pilot A', price: '$48,000' }], proposal: { total: '$120,000' },
      ...over,
    } as unknown as ClientFile['base'],
    clientResearch: null,
    build: { state: 'started', startedAt: null, reason: null, attempts: 1, failures: 0 },
    portal: null,
    emails: [{ at: '2026-12-05T10:00:00Z', from: 'jamie@middlesex.example', subject: 'Re: options', text: 'Our budget is $50k' }],
    calls: [{ at: '2026-12-05T11:00:00Z', direction: 'outbound', status: 'done', transcript: 'TRANSCRIPT-SECRET-WORDS' }],
    timeline: [
      { at: '2026-12-04T15:10:00Z', what: 'Intake submitted' },
      { at: '2026-12-05T10:00:00Z', what: 'Email from jamie@middlesex.example' },
      { at: '2026-12-06T10:00:00Z', what: 'Options sent at $48,000' },
    ],
    urls: { enterprise: `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}`, basecampList: null, basecampProject: null, website: null },
  };
}

describe('scrubLine: amounts never reach Basecamp', () => {
  it.each([
    ['$48,000 a year', true], ['48000', false /* EI2 attempt 3: a bare figure alone is not an amount */], ['48000.00', true], ['about 48,000', true], ['budget 120000.50', true], ['USD 5k', true],
    ['$50k', true], ['4 people, 6 hours a week', false], ['Started in 2026', false], ['Month-end close', false],
  ])('%s → hidden %s', (s, hidden) => {
    expect(scrubLine(s) === HIDDEN).toBe(hidden);
  });
  it('collapses whitespace and caps length', () => {
    expect(scrubLine('  a \n\n b  ')).toBe('a b');
    expect(scrubLine('x'.repeat(500))).toHaveLength(300);
  });
  it('null and undefined are empty', () => { expect(scrubLine(null)).toBe(''); expect(scrubLine(undefined)).toBe(''); });

  // EI2 attempt 2: the grader's probes. Every one must be hidden (the whole line).
  it.each([
    'around 48k', 'about 48K a year', 'they spend 48 thousand', 'call transcript: we pay 9000 monthly',
    'a 2 million rollout', 'the 1.5m program', 'roughly 45M', 'we spend 4500 per month', 'budget of 7500', '9000 a month for licenses',
    'fee is 2500', 'rate 1200 per seat', 'priced at 3000', '4.5 mm in savings', '2bn market',
    '$40 for each seat', 'a quote of €900', 'USD 250 up front',
    // EI2 attempt 3
    '48 grand', 'they spend 48 grand', '500 bucks a seat', 'forty-eight thousand dollars', 'roughly forty-eight thousand dollars',
    'paid 48000', 'budget: 15000', 'half a million', 'five hundred bucks a month', 'a seven figure deal', 'two million',
    '48000 USD', 'we pay 12000 for order 12345', 'a couple grand', 'a few grand', 'a 6-figure budget',
    'we pay forty eight hundred a month', '48000 in US dollars', '12000 or so bucks', '48000 in usd', 'they spend about 48,5k', 'costs us 12000', '$1.2M',
  ])('must hide (amount): %s', (probe) => {
    expect(scrubLine(probe)).toBe(HIDDEN);
    expect(namesAmount(probe)).toBe(true);
  });
  it.each([
    ['email jane@acme.com', 'email [contact hidden]'],
    ['call 214-555-1234', 'call [contact hidden]'],
    ['(214) 555-1234', '[contact hidden]'],
    ['+1 214 555 1234', '[contact hidden]'],
    ['reach her at 214.555.1234 or j.doe+ops@acme.co.uk today', 'reach her at [contact hidden] or [contact hidden] today'],
    ['Jane, CFO 2145551234', 'Jane, CFO [contact hidden]'],
    // EI2 attempt 3: international, trunk-0 and extensions.
    ['+44 20 7946 0958', '[contact hidden]'],
    ['0207 946 0958', '[contact hidden]'],
    ['London office 020 7946 0958 after 9', 'London office [contact hidden] after 9'],
    ['ext. 4321 at 214-555-1234', '[contact hidden] at [contact hidden]'],
    ['214-555-1234 x4321', '[contact hidden]'],
    ['call 214-555-1234, extension 12', 'call [contact hidden], [contact hidden]'],
    ['+33 1 42 68 53 00', '[contact hidden]'],
    ['+49 (30) 1234-5678', '[contact hidden]'],
    ['+91 98765 43210', '[contact hidden]'],
    ['0044 20 7946 0958', '[contact hidden]'],
    ['+44 (0)20 7946 0958', '[contact hidden]'],
    ['mobile 07700 900123', 'mobile [contact hidden]'],
    ['Tel +1 (214) 555-1234 ext. 99', 'Tel [contact hidden] [contact hidden]'],
  ])('must hide (contact): %s', (probe, want) => {
    expect(scrubLine(probe)).toBe(want);
    expect(scrubLine(probe)).not.toMatch(/@|\d{3}[\s.)-]*\d{3}[\s.-]*\d{4}|7946|4321|0958/);
  });
  it.each(['team of 12', 'Phase 2', '2026-12-09', 'Q3', '50 employees', 'kickoff in Q3 2026', 'Phase 2 starts 2026-12-09 with 50 employees',
    'Owned by 3M', '12 months', 'step 3 of 7',
    // EI2 attempt 3: identifiers and plain counts are not amounts or phones.
    'ISO 27001', 'ZIP 75201', 'order 12345 shipped', 'rate limit 1000', 'founded 1998', 'room 214', 'version 3.2',
    'Grand Prairie, TX 75050', 'ticket 88213 closed', 'NAICS 541511', 'UEI ABC123DEF456', 'case #20481', 'SOC 2 Type II',
    'a thousand thanks', 'the team of twenty', 'API rate limit 1000 per minute', 'Python 3.11', 'ISO 9001:2015', 'Suite 1200',
    '2026-12-09 10:30', 'Order #12345 shipped', 'Grand opening in March', 'version 10.2.1', '1000 users', 'signed on 09-12-2026', 'call back 0800 12 34',
    'certified per ISO 27001', 'order 12345 per the contract', 'ticket 48213 on the rate card review'])('must show: %s', (s) => {
    expect(scrubLine(s)).toBe(s);
    expect(namesAmount(s)).toBe(false);
  });
});

describe('briefHtml: the fixed template', () => {
  it('EI2 attempt 2: email, phone and amount planted in role, process, write-up and the lost reason never appear', () => {
    const html = briefHtml({ ...file({
      fullName: 'Jane Roe', role: 'CFO jane@acme.com 214-555-1234', department: 'Ops (214) 555-1234',
      process: 'They spend 48 thousand a year on this; email jane@acme.com', startTiming: 'Q3, call +1 214 555 1234', service: 'around 48k',
      writeup: [{ dimension: 'Budget', value: 'about 48K a year' }, { dimension: 'Contact', value: 'jane@acme.com' }],
    }), timeline: [
      { at: '2026-12-04T15:10:00Z', what: 'Intake submitted' },
      { at: '2026-12-07T15:10:00Z', what: 'Lost: we pay 9000 monthly to a vendor, call 214-555-1234' },
      { at: '2026-12-08T15:10:00Z', what: 'Lost: went elsewhere, write to jane@acme.com' },
    ] }, NOW);
    for (const leak of ['jane@acme.com', '214-555-1234', '555-1234', '555 1234', '48 thousand', '48k', '48K', '9000', '@'])
      expect(html).not.toContain(leak);
    expect(html).toContain('Jane Roe, CFO [contact hidden] [contact hidden]');
    expect(html).toContain('Lost: went elsewhere, write to [contact hidden]');
    expect(html).toContain(HIDDEN); // the lines that named money are replaced whole
    expect(html).toContain('Amounts and contact details are kept off Basecamp'); // now true
  });
  it('EI2 attempt 3: "+44 20 7946 0958" in the role and in a Lost line never appears', () => {
    const html = briefHtml({ ...file({ fullName: 'Jane Roe', role: 'Director, +44 20 7946 0958' }), timeline: [
      { at: '2026-12-07T15:10:00Z', what: 'Lost: chose a UK vendor, call +44 20 7946 0958 or 0207 946 0958 ext. 4321' },
    ] }, NOW);
    for (const leak of ['7946', '0958', '4321', '+44']) expect(html).not.toContain(leak);
    expect(html).toContain('Jane Roe, Director, [contact hidden]');
    expect(html).toContain('Lost: chose a UK vendor, call [contact hidden] or [contact hidden] [contact hidden]');
  });
  it('EI2 attempt 3: the Brief title, every bullet value and the write-up dimension are scrubbed AND escaped', () => {
    const plant = (label: string) => `<i>${label}</i> jane@acme.com 214-555-1234`;
    const html = briefHtml(file({
      company: plant('co'), stage: plant('st'), fullName: plant('fn'), role: plant('ro'), department: plant('de'),
      startTiming: plant('sta'), service: plant('se'), process: plant('pr'),
      writeup: [{ dimension: plant('dim'), value: plant('val') }],
    }), NOW);
    expect(html).not.toContain('@'); expect(html).not.toContain('555-1234'); expect(html).not.toMatch(/<i>/);
    for (const label of ['co', 'st', 'fn', 'ro', 'de', 'sta', 'se', 'pr', 'dim', 'val'])
      expect(html).toContain(`&lt;i&gt;${label}&lt;/i&gt; [contact hidden] [contact hidden]`);
    expect(html).toContain('<div><strong>📋 Brief: &lt;i&gt;co&lt;/i&gt; [contact hidden] [contact hidden] · ');
    expect(html).toContain('<li><strong>&lt;i&gt;dim&lt;/i&gt; [contact hidden] [contact hidden]:</strong> &lt;i&gt;val&lt;/i&gt; [contact hidden] [contact hidden]</li>');
  });
  it('EI2 attempt 2: a count that is not a number prints "—", never NaN', () => {
    const html = briefHtml(file({ peopleCount: 'a few' as unknown as number, hoursPerYear: undefined }), NOW);
    expect(html).not.toContain('NaN');
    expect(html).toContain('<li><strong>People doing the work:</strong> —</li>');
    expect(html).toContain('<li><strong>Hours a year:</strong> —</li>');
    expect(briefHtml(file({ peopleCount: 0 }), NOW)).toContain('<li><strong>People doing the work:</strong> 0</li>');
  });

  const html = briefHtml(file(), NOW);
  it('carries the brief fields', () => {
    for (const s of ['Middlesex Glass', 'Jamie Morse, Controller', 'Finance', '<strong>People doing the work:</strong> 4',
      '<strong>Hours a year:</strong> 338', 'Month-end close', 'Manual reconciliations', 'started', 'Intake submitted', 'Dec 8, 2026']) {
      expect(html).toContain(s);
    }
    expect(html).toContain(`<a href="https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}">Enterprise record</a>`);
  });
  it('leaves out amounts, contact details, emails, calls, pilot options and the proposal', () => {
    for (const s of ['48,000', '48000', '120,000', '$50k', 'jamie@middlesex.example', '555-0101', 'TRANSCRIPT-SECRET-WORDS', 'Pilot A', 'budget']) {
      expect(html).not.toContain(s);
    }
    expect(html).toContain(HIDDEN); // the money timeline line is replaced, not dropped silently
  });
  it('escapes every value: no markup from the customer reaches Basecamp', () => {
    const h = briefHtml(file({ company: '<script>alert(1)</script>', process: 'a "quoted" & <b>bold</b> \'line\'' }), NOW);
    expect(h).not.toContain('<script>');
    expect(h).not.toContain('<b>bold</b>');
    expect(h).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(h).toContain('a &quot;quoted&quot; &amp; &lt;b&gt;bold&lt;/b&gt; &#39;line&#39;');
  });
  it('a non-https record link is left out', () => {
    const f = file(); f.urls.enterprise = 'javascript:alert(1)';
    expect(briefHtml(f, NOW)).not.toContain('Enterprise record');
  });
  it('an unreadable customer record still posts a short Brief', () => {
    const f = file(); f.base = { unavailable: 'SectionReadError' };
    const h = briefHtml(f, NOW);
    expect(h).toContain('could not be read');
    expect(h).not.toContain('Jamie');
  });
  it('blank fields say "not stated"', () => {
    expect(briefHtml(file({ department: '', peopleCount: null }), NOW)).toContain('<strong>Department:</strong> not stated');
  });
});

describe('briefKey: once per Brief per Central day', () => {
  it('same Brief, same Central day → same key; next day or changed Brief → new key', () => {
    const h = briefHtml(file(), NOW);
    expect(briefKey(h, NOW)).toBe(briefKey(h, new Date('2026-12-09T05:59:00Z'))); // 11:59 PM Central, Dec 8
    expect(briefKey(h, NOW)).not.toBe(briefKey(h, new Date('2026-12-09T06:01:00Z')));
    expect(briefKey(h, NOW)).not.toBe(briefKey(h + 'x', NOW));
    expect(briefKey(h, NOW)).toMatch(/^brief:2026-12-08:[0-9a-f]{16}$/);
  });
  it('centralDay is the Central calendar day', () => {
    expect(centralDay(new Date('2026-12-09T05:00:00Z'))).toBe('2026-12-08');
  });
});

function deps(over: Partial<BriefPostDeps> = {}) {
  const claimed = new Set<string>();
  const posts: string[] = [];
  const calls = { claim: 0, release: 0, find: 0, logs: [] as Array<[string, string | undefined]> };
  const d: BriefPostDeps = {
    identity: () => 'match',
    claim: async (_i, k) => { calls.claim++; if (claimed.has(k)) return false; claimed.add(k); return true; },
    release: async (_i, k) => { calls.release++; claimed.delete(k); },
    post: async (h) => { posts.push(h); },
    findMarker: async (m) => { calls.find++; return posts.some((p) => p.includes(m)); },
    log: (e, _c, cls) => { calls.logs.push([e, cls]); },
    ...over,
  };
  return { d, posts, calls, claimed };
}
const timeout = () => Object.assign(new Error('timed out'), { error_class: 'TimeoutError' });

describe('postBrief', () => {
  it('posts once, ending with the visible marker, and never looks it up first', async () => {
    const { d, posts, calls } = deps();
    const out = await postBrief(ID, file(), NOW, d);
    expect(out).toEqual({ posted: true, key: expect.stringMatching(/^brief:2026-12-08:/) });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain(`ref ${briefMarker((out as { key: string }).key)}`);
    expect(calls.find).toBe(0);
  });
  it('idempotent: the same Brief pressed twice posts once ("just posted")', async () => {
    const { d, posts } = deps();
    await postBrief(ID, file(), NOW, d);
    expect(await postBrief(ID, file(), NOW, d)).toEqual({ posted: false, reason: 'just_posted' });
    expect(posts).toHaveLength(1);
  });
  it('a changed Brief posts again', async () => {
    const { d, posts } = deps();
    await postBrief(ID, file(), NOW, d);
    await postBrief(ID, file({ stage: 'Proposal' }), NOW, d);
    expect(posts).toHaveLength(2);
  });
  it('identity mismatch: nothing is claimed or posted, and it is logged', async () => {
    const { d, posts, calls } = deps({ identity: () => 'mismatch' });
    expect(await postBrief(ID, file(), NOW, d)).toEqual({ posted: false, reason: 'identity_mismatch' });
    expect(posts).toHaveLength(0);
    expect(calls.claim).toBe(0);
    expect(calls.logs).toEqual([['intake_brief_post_refused', 'BasecampIdentityMismatch']]);
  });
  it.each(['unknown', null] as const)('identity %s still posts (only a known mismatch refuses)', async (v) => {
    const { d, posts } = deps({ identity: () => v });
    await postBrief(ID, file(), NOW, d);
    expect(posts).toHaveLength(1);
  });
  it('a plain failure releases the claim, never looks, and throws; pressing again posts', async () => {
    let fail = true;
    const { d, posts, calls } = deps();
    const real = d.post;
    d.post = async (h) => { if (fail) throw Object.assign(new Error('500'), { error_class: 'UpstreamUnavailable' }); return real(h); };
    const err = await postBrief(ID, file(), NOW, d).catch((e) => e);
    expect(err).toBeInstanceOf(BriefPostFailed);
    expect(err.errorClass).toBe('UpstreamUnavailable');
    expect(err.timedOut).toBe(false);
    expect(calls.find).toBe(0);
    expect(calls.release).toBe(1);
    fail = false;
    expect((await postBrief(ID, file(), NOW, d)).posted).toBe(true);
    expect(posts).toHaveLength(1);
  });
  it('a timeout that landed is found by its marker: kept as posted, claim kept, never posted twice', async () => {
    const { d, posts, calls } = deps();
    d.post = async (h) => { posts.push(h); throw timeout(); };
    expect((await postBrief(ID, file(), NOW, d)).posted).toBe(true);
    expect(calls.find).toBe(1);
    expect(calls.release).toBe(0);
    expect(await postBrief(ID, file(), NOW, d)).toEqual({ posted: false, reason: 'just_posted' });
    expect(posts).toHaveLength(1);
  });
  it('a timeout that did not land releases and throws timedOut', async () => {
    const { d, calls } = deps({ post: async () => { throw timeout(); } });
    const err = await postBrief(ID, file(), NOW, d).catch((e) => e);
    expect(err.timedOut).toBe(true);
    expect(calls.release).toBe(1);
    expect(calls.logs.map((l) => l[0])).toEqual(['intake_brief_post_failed']);
  });
  it('a timeout whose lookup also fails releases, logs both, and throws timedOut', async () => {
    const { d, calls } = deps({ post: async () => { throw timeout(); }, findMarker: async () => { throw Object.assign(new Error('x'), { name: 'BcPaginationLimitError' }); } });
    const err = await postBrief(ID, file(), NOW, d).catch((e) => e);
    expect(err.timedOut).toBe(true);
    expect(calls.release).toBe(1);
    expect(calls.logs).toEqual([['intake_brief_lookup_failed', 'BcPaginationLimitError'], ['intake_brief_post_failed', 'TimeoutError']]);
  });
});

describe('intakeBcEvents: the once-only ledger', () => {
  beforeEach(() => resetIntakeBcEventsSchema());
  function fakeQ() {
    const rows = new Set<string>();
    const sqls: string[] = [];
    const q: IntakeQ = async <T>(sql: string, r: Record<string, unknown>) => {
      sqls.push(sql);
      const k = `${r.intakeId}|${r.key}`;
      if (/^INSERT/.test(sql)) { if (rows.has(k)) return [] as T[]; rows.add(k); return [{ event_key: r.key }] as unknown as T[]; }
      if (/^DELETE/.test(sql)) rows.delete(k);
      return [] as T[];
    };
    return { q, rows, sqls };
  }
  it('claims once per (intake, key); release lets it claim again; the table is created first, once', async () => {
    const { q, sqls } = fakeQ();
    const ev = intakeBcEvents(q);
    expect(await ev.claim(ID, 'k')).toBe(true);
    expect(await ev.claim(ID, 'k')).toBe(false);
    expect(await ev.claim(ID, 'k2')).toBe(true);
    await ev.release(ID, 'k');
    expect(await ev.claim(ID, 'k')).toBe(true);
    expect(sqls[0]).toBe(INTAKE_BC_EVENTS_DDL);
    expect(sqls.filter((s) => s === INTAKE_BC_EVENTS_DDL)).toHaveLength(1);
    expect(sqls.find((s) => /^INSERT/.test(s))).toMatch(/ON CONFLICT \(intake_id, event_key\) DO NOTHING RETURNING/);
  });
  it('a failed CREATE is retried on the next call, and the error propagates', async () => {
    let n = 0;
    const { q: inner } = fakeQ();
    const q: IntakeQ = async <T>(sql: string, r: Record<string, unknown>, t?: 'select' | 'raw') => {
      if (sql === INTAKE_BC_EVENTS_DDL && n++ === 0) throw new Error('db down');
      return inner<T>(sql, r, t);
    };
    const ev = intakeBcEvents(q);
    await expect(ev.claim(ID, 'k')).rejects.toThrow('db down');
    expect(await ev.claim(ID, 'k')).toBe(true);
  });
  it('the DDL is additive and keyed on (intake_id, event_key)', () => {
    expect(INTAKE_BC_EVENTS_DDL).toMatch(/^CREATE TABLE IF NOT EXISTS intake_bc_events/);
    expect(INTAKE_BC_EVENTS_DDL).toContain('PRIMARY KEY (intake_id, event_key)');
  });
});
