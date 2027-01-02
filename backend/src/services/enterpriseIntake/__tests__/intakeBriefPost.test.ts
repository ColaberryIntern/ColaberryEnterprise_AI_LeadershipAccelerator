/**
 * EI2 (CC-20261205-sch1): 📤 Post Brief. Attempt 4 (option A): the Brief posts ONLY the allowlisted structured fields
 * (company name, stage, service, build state, dates, counts, the record link). No free-text field the customer or the
 * AI wrote can reach Basecamp, whatever it holds: every known leak from attempts 1-3 is planted in every free-text
 * field below and none may appear. Posted once per Brief per Central day; a timed-out post is looked up before the
 * claim is released.
 */
import {
  briefFacts, briefHtml, briefKey, briefMarker, centralDay, postBrief, BriefPostFailed, BRIEF_FIELDS, type BriefPostDeps,
} from '../intakeBriefPost';
import { intakeBcEvents, resetIntakeBcEventsSchema, INTAKE_BC_EVENTS_DDL, type IntakeQ } from '../intakeBcEvents';
import type { ClientFile } from '../enterpriseClientFile';

const NOW = new Date('2026-12-08T18:00:00Z'); // Dec 8, noon Central
const ID = '11111111-2222-4333-8444-555555555555';
const RECORD = `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}`;

function file(over: Partial<Record<string, unknown>> = {}, rest: Partial<ClientFile> = {}): ClientFile {
  return {
    base: {
      company: 'Middlesex Glass', fullName: 'Jamie Morse', role: 'Controller', stage: 'Interviewed', engagement: 'build',
      department: 'Finance', peopleCount: 4, hoursPerYear: 338, startTiming: 'January', service: 'Finance automation',
      process: 'Month-end close takes two weeks of spreadsheets.', email: 'jamie@middlesex.example', phone: '555-0101',
      createdAt: new Date('2026-12-04T15:10:00Z'),
      writeup: [{ dimension: 'Pain', value: 'Manual reconciliations' }],
      pilotOptions: [{ name: 'Pilot A', price: '$48,000' }], proposal: { total: '$120,000' },
      plan: { interviewMode: null, interviewScheduledFor: null, meeting: null, files: [{ name: 'close-checklist.xlsx', size: 10, chars: 5, uploadedAt: null }], aliBriefSentAt: null },
      ...over,
    } as unknown as ClientFile['base'],
    clientResearch: null,
    build: { state: 'started', startedAt: null, reason: null, attempts: 1, failures: 0 },
    buildPlan: { running: false, notes: { kickoff: '', decisions: [] }, attempts: 0, project: false, plan: null, outline: null, published: null, storiesOnBoard: 0, pages: null },
    portal: {
      enabled: true, stage: null, trainingSeats: null,
      sections: {
        Meetings: [{ title: 'Meeting', status: 'booked', date: '2026-12-10T16:00:00Z' }],
        Requests: [
          { title: 'Send the GL export', status: 'open', date: '2026-12-12T00:00:00Z' },
          { title: 'Signed NDA', status: 'accepted', date: '2026-12-09T00:00:00Z' },
        ],
        Files: [{ title: 'gl.csv', status: null, date: '2026-12-05T00:00:00Z' }],
      },
    },
    emails: [
      { at: '2026-12-05T10:00:00Z', from: 'jamie@middlesex.example', subject: 'Re: options', text: 'Our budget is $50k' },
      { at: '2026-12-06T10:00:00Z', from: 'ali@colaberry.com', subject: 'Options', text: 'Here are the options' },
    ],
    calls: [{ at: '2026-12-05T11:00:00Z', direction: 'outbound', status: 'done', transcript: 'TRANSCRIPT-SECRET-WORDS' }],
    timeline: [
      { at: '2026-12-04T15:10:00Z', what: 'Intake submitted' },
      { at: '2026-12-06T10:00:00Z', what: 'Options sent at $48,000' },
    ],
    urls: { enterprise: RECORD, basecampList: null, basecampProject: null, website: null },
    ...rest,
  };
}
const html = (f: ClientFile) => briefHtml(briefFacts(f, NOW), NOW);

/** Every leak the graders found in attempts 1-3, plus the plain ones. */
const LEAKS = [
  '98765 43210', '(020) 7946 0958', '+44 20 7946 0958', '0207 946 0958', '+49 30 1234567', '0049 30 1234567',
  '+33 1 42 68 53 00', '+91 98765 43210', '214-555-1234 x4321', 'ext. 4321',
  'Rs 50000', 'Rs. 4,50,000', '₦50000', '₹75000', '5 lakh', '2 crore', '€48.000', '£12,500',
  'quote of 48000', 'invoice 7781 for 9000', 'worth 250000', 'revenue 3400000', 'salary 120000',
  '$48,000', '48k', 'forty-eight thousand dollars', 'half a million', '48 grand',
  'jamie@middlesex.example', 'cfo.private@gmail.com',
];
const stuffed = (field: string) => `FT_${field}_TOKEN ${LEAKS.join(' | ')}`;

/** The same file with every free-text field (and every non-enum value in an enum slot) holding every leak. */
function leakyFile(): ClientFile {
  const s = stuffed;
  return file({
    fullName: s('fullName'), role: s('role'), department: s('department'), startTiming: s('startTiming'), service: s('service'),
    process: s('process'), email: s('email'), phone: s('phone'), website: s('website'), requiredReturn: s('requiredReturn'),
    otherDeciders: s('otherDeciders'), transcript: s('transcript'), research: s('research'), lostReason: s('lostReason'),
    stage: s('stage'), engagement: s('engagement'), interviewedVia: s('interviewedVia'),
    writeup: [{ dimension: s('writeupDimension'), value: s('writeupValue') }],
    pilotOptions: [{ name: s('pilotName'), price: s('pilotPrice') }],
    optionsEmail: { subject: s('optionsSubject'), body: s('optionsBody'), sentAt: null },
    proposal: { subject: s('proposalSubject'), body: s('proposalBody'), draftedAt: null, sentAt: null },
    plan: { interviewMode: s('interviewMode'), interviewScheduledFor: null, meeting: { start: '2026-12-11T15:00:00Z', end: null, link: s('meetingLink') },
      files: [{ name: s('fileName'), size: 1, chars: 1, uploadedAt: null }], aliBriefSentAt: null },
  }, {
    clientResearch: { summary: s('clientResearch') },
    build: { state: 'started', startedAt: null, reason: s('buildReason'), attempts: 1, failures: 0 },
    portal: { enabled: true, stage: s('portalStage'), trainingSeats: null, sections: {
      Meetings: [{ title: s('meetingTitle'), status: s('meetingStatus'), date: '2026-12-10T16:00:00Z' }],
      Requests: [{ title: s('requestTitle'), status: 'open', date: '2026-12-12T00:00:00Z' }],
      Files: [{ title: s('portalFile'), status: null, date: null }],
      Invoices: [{ title: s('invoiceTitle'), status: 'sent', date: null }],
    } },
    emails: [{ at: '2026-12-05T10:00:00Z', from: s('emailFrom'), subject: s('emailSubject'), text: s('emailText') }],
    calls: [{ at: '2026-12-05T11:00:00Z', direction: 'outbound', status: 'done', transcript: s('callTranscript') }],
    timeline: [{ at: '2026-12-06T10:00:00Z', what: s('timelineWhat') }],
  });
}

describe('EI2 attempt 4: only the allowlisted fields reach Basecamp', () => {
  it('the allowlist is exactly these fields: a new field fails here until it is reviewed', () => {
    expect(BRIEF_FIELDS).toEqual([
      'readable', 'company', 'stage', 'engagement', 'build', 'created', 'lastActivity', 'nextStep',
      'emails', 'meetings', 'docs', 'openAsks', 'record',
    ]);
    expect(Object.keys(briefFacts(file(), NOW))).toEqual(BRIEF_FIELDS);
    expect(Object.keys(briefFacts(leakyFile(), NOW))).toEqual(BRIEF_FIELDS);
  });
  it('every free-text field stuffed with every known leak: no leak and no field token appears in the posted body', async () => {
    const posts: string[] = [];
    const d: BriefPostDeps = { identity: () => 'match', claim: async () => true, release: async () => undefined,
      post: async (h) => { posts.push(h); }, findMarker: async () => false, log: () => undefined };
    await postBrief(ID, leakyFile(), NOW, d);
    expect(posts).toHaveLength(1);
    const body = posts[0];
    for (const leak of LEAKS) expect(body).not.toContain(leak);
    expect(body).not.toMatch(/FT_\w+_TOKEN/);
    expect(body).not.toMatch(/@/); // no email address of any kind
    // No long figure in what a reader sees: only our record link's UUID and the ref marker's hash hold digit runs.
    const visible = body.replace(/<a href="[^"]*">/g, '').replace(/\[intake-brief:[^\]]*\]/g, '');
    expect(visible).not.toMatch(/\d{5,}/);
  });
  it('a request due before every meeting is the next date: "(request due)", and none of its title or any leak', () => {
    const lf = leakyFile();
    const portal = lf.portal as Exclude<ClientFile['portal'], null | { unavailable: string }>;
    portal.sections.Requests = [{ title: stuffed('earlyRequestTitle'), status: 'submitted', date: '2026-12-09T15:00:00Z' }];
    const h = html(lf);
    expect(h).toContain('<strong>Next date:</strong> Dec 9, 2026 (request due)');
    expect(h).not.toMatch(/FT_\w+_TOKEN/);
    for (const leak of LEAKS) expect(h).not.toContain(leak);
    expect(briefFacts(lf, NOW).nextStep).toEqual({ at: '2026-12-09T15:00:00.000Z', kind: 'request_due' });
  });
  it('the facts themselves carry no free text: enum slots holding text become null, never the raw string', () => {
    const f = briefFacts(leakyFile(), NOW);
    expect(JSON.stringify(f)).not.toMatch(/FT_\w+_TOKEN/);
    expect(f.stage).toBeNull();
    expect(f.engagement).toBeNull();
  });
});

describe('briefHtml: the structured Brief', () => {
  it('happy path: renders every structured field', () => {
    const h = html(file());
    expect(h).toContain('📋 Brief · Dec 8, 2026');
    expect(h).toContain('<strong>Company:</strong> Middlesex Glass');
    expect(h).toContain('<strong>Stage:</strong> Interviewed');
    expect(h).toContain('<strong>Service:</strong> Build');
    expect(h).toContain('<strong>Command Center and demo:</strong> started');
    expect(h).toContain('<strong>Came in:</strong> Dec 4, 2026');
    expect(h).toContain('<strong>Last activity:</strong> Dec 6, 2026');
    expect(h).toContain('<strong>Next date:</strong> Dec 10, 2026 (meeting)');
    expect(h).toContain('<strong>Emails:</strong> 2');
    expect(h).toContain('<strong>Meetings:</strong> 1');
    expect(h).toContain('<strong>Documents:</strong> 2'); // one form upload + one portal file
    expect(h).toContain('<strong>Open requests:</strong> 1'); // the accepted one is not open
    expect(h).toContain(`<a href="${RECORD}">Customer record</a>`);
    expect(h).not.toContain('could not be read');
  });
  it('leaves out every free-text value of an ordinary customer too', () => {
    const h = html(file());
    for (const v of ['Jamie Morse', 'Controller', 'Finance', 'January', 'Month-end', 'Manual reconciliations', 'jamie@', '555-0101',
      '$48,000', '$120,000', '$50k', 'TRANSCRIPT', 'Re: options', 'Options sent', 'Send the GL export', 'close-checklist', 'gl.csv']) {
      expect(h).not.toContain(v);
    }
  });
  it('a missing optional field leaves its row out: no "undefined", "null", "NaN" or empty bullet', () => {
    const h = html(file({ company: '   ', stage: null, engagement: undefined, createdAt: null, plan: undefined }, {
      portal: null, emails: { unavailable: 'TimeoutError' }, timeline: [], urls: { enterprise: 'http://insecure.example/x', basecampList: null, basecampProject: null, website: null },
      build: { state: 'mystery' as never, startedAt: null, reason: null, attempts: 0, failures: 0 },
    }));
    expect(h).not.toMatch(/undefined|null|NaN|<li><\/li>|<strong>[^<]*:<\/strong>\s*</);
    for (const label of ['Company', 'Stage', 'Service', 'Command Center', 'Came in', 'Last activity', 'Next date', 'Emails', 'Meetings', 'Open requests', 'Customer record']) {
      expect(h).not.toContain(label);
    }
    expect(h).toContain('<strong>Documents:</strong> 0');
  });
  it('an unreadable customer record still posts a short Brief with what we have', () => {
    const h = html(file({}, { base: { unavailable: 'TimeoutError' } as ClientFile['base'] }));
    expect(h).toContain('The customer record could not be read just now.');
    expect(h).toContain('<strong>Emails:</strong> 2');
    expect(h).not.toMatch(/undefined|null|NaN|Company:/);
  });
  it('a count read up to its cap says "+"', () => {
    const many = Array.from({ length: 25 }, (_, n) => ({ at: '2026-12-05T10:00:00Z', from: 'x', subject: 'x', text: String(n) }));
    expect(html(file({}, { emails: many }))).toContain('<strong>Emails:</strong> 25+');
  });
  it('the company name is escaped and capped: no markup from the customer reaches Basecamp', () => {
    const h = html(file({ company: `<img src=x onerror=alert(1)> Acme & "Co" ${'y'.repeat(300)}` }));
    expect(h).not.toContain('<img');
    expect(h).toContain('&lt;img src=x onerror=alert(1)&gt; Acme &amp; &quot;Co&quot;');
    expect(h).not.toContain('y'.repeat(121));
  });
  it('next date: the earliest future one; past dates and accepted requests do not count', () => {
    const f = briefFacts(file({ plan: { interviewScheduledFor: '2026-12-01T15:00:00Z', meeting: { start: '2026-12-09T15:00:00Z', end: null, link: 'x' }, files: [] } }, {
      portal: { enabled: true, stage: null, trainingSeats: null, sections: { Requests: [{ title: 'a', status: 'accepted', date: '2026-12-08T19:00:00Z' }] } },
    }), NOW);
    expect(f.nextStep).toEqual({ at: '2026-12-09T15:00:00.000Z', kind: 'meeting' });
    expect(briefFacts(file({ plan: { interviewScheduledFor: '2026-12-09T14:00:00Z', meeting: null, files: [] } }, { portal: null }), NOW).nextStep)
      .toEqual({ at: '2026-12-09T14:00:00.000Z', kind: 'interview' });
  });
  it('a non-https or non-record link is left out', () => {
    for (const enterprise of ['http://enterprise.colaberry.ai/admin/enterprise-clients/' + ID, 'javascript:alert(1)', 'https://evil.example/phish']) {
      expect(html(file({}, { urls: { enterprise, basecampList: null, basecampProject: null, website: null } }))).not.toContain('Customer record');
    }
  });
  it('idempotent: the same intake twice gives the identical body', () => {
    expect(html(file())).toBe(html(file()));
    expect(html(leakyFile())).toBe(html(leakyFile()));
  });
});

describe('briefKey: once per Brief per Central day', () => {
  it('same Brief, same Central day → same key; next day or changed Brief → new key', () => {
    const h = html(file());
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
    await postBrief(ID, file({ stage: 'Proposal sent' }), NOW, d);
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
