import { runRecapNudge, studioUrl } from '../recapNudgeJob';
import { MAX_NUDGES, type UnsentClass } from '../recapNudgeRules';

/**
 * The job's own tests. Everything that touches the database or the mail server is injected, so these
 * are fast and deterministic; the claim's real idempotency is proved against Postgres in
 * recapNudgeStore.integration.test.ts.
 */

// 2026-12-11 20:00 Central.
const NOW = new Date('2026-12-12T02:00:00Z');
const TODAY = '2026-12-11';

const cls = (over: Partial<UnsentClass> = {}): UnsentClass => ({
  sessionId: 'aaaaaaaa-0000-4000-8000-000000000001',
  date: '2026-12-07',
  title: 'My Boss Cannot See That',
  attendees: 16,
  drafted: true,
  nudges: 0,
  lastNudgedOn: null,
  ...over,
});

interface Sent { to: string; subject: string; html: string; text: string }

function harness(classes: UnsentClass[], over: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  const claimed: string[][] = [];
  const released: string[][] = [];
  const deps = {
    list: jest.fn(async () => classes),
    claim: jest.fn(async (ids: string[]) => { claimed.push(ids); return ids; }),
    release: jest.fn(async (ids: string[]) => { released.push(ids); }),
    send: jest.fn(async (to: string, subject: string, html: string, text: string) => { sent.push({ to, subject, html, text }); }),
    now: NOW,
    isEnabled: () => true,
    url: studioUrl,
    ...over,
  };
  return { deps, sent, claimed, released };
}

const silence = () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
};

beforeEach(silence);
afterEach(() => jest.restoreAllMocks());

describe('runRecapNudge', () => {
  it('does nothing at all when the kill switch is off', async () => {
    const { deps, sent } = harness([cls()], { isEnabled: () => false });
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: false, reason: 'disabled', emailed: false });
    expect(deps.list).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('sends one email naming every due class', async () => {
    const { deps, sent } = harness([cls(), cls({ sessionId: 'b', date: '2026-11-30', attendees: 18 })]);
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: true, unsent: 2, chased: 2, peopleWaiting: 34, emailed: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain('34 people waiting');
    expect(sent[0].to).toBe('ali@colaberry.com');
  });

  it('stays silent when nothing is outstanding', async () => {
    const { deps, sent } = harness([]);
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: true, unsent: 0, chased: 0, emailed: false });
    expect(deps.claim).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('stays silent when every unsent class is filtered out, and says why', async () => {
    const { deps, sent } = harness([cls({ date: TODAY }), cls({ sessionId: 'b', attendees: 0 })]);
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: true, unsent: 2, chased: 0, emailed: false });
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(['nobody_attended', 'too_new']);
    expect(sent).toHaveLength(0);
  });

  it('claims before it sends, so a crash between the two cannot double send', async () => {
    const order: string[] = [];
    const { deps } = harness([cls()], {
      claim: jest.fn(async (ids: string[]) => { order.push('claim'); return ids; }),
      send: jest.fn(async () => { order.push('send'); }),
    });
    await runRecapNudge(deps);
    expect(order).toEqual(['claim', 'send']);
  });

  it('sends nothing on a rerun the same day, when every claim is already taken', async () => {
    const { deps, sent } = harness([cls()], { claim: jest.fn(async () => []) });
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: true, chased: 0, emailed: false });
    expect(sent).toHaveLength(0);
  });

  it('names only what this run actually claimed', async () => {
    const a = cls({ sessionId: 'a', date: '2026-12-05', attendees: 7 });
    const b = cls({ sessionId: 'b', date: '2026-12-07', attendees: 16 });
    const { deps, sent } = harness([a, b], { claim: jest.fn(async () => ['b']) });
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ chased: 1, peopleWaiting: 16, emailed: true });
    expect(sent[0].text).toContain('2026-12-07');
    expect(sent[0].text).not.toContain('2026-12-05');
  });

  it('gives every claim back when the email throws, so tomorrow says it again', async () => {
    const { deps, released } = harness([cls({ sessionId: 'a' }), cls({ sessionId: 'b', date: '2026-12-05' })], {
      send: jest.fn(async () => { throw Object.assign(new Error('smtp down'), { name: 'TimeoutError' }); }),
    });
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: true, reason: 'email_failed', emailed: false, chased: 0 });
    // One release call holding every claim this run took. Order follows the email's (oldest first).
    expect(released).toHaveLength(1);
    expect([...released[0]].sort()).toEqual(['a', 'b']);
  });

  it('still reports the email failure when giving the claim back also fails', async () => {
    const { deps } = harness([cls()], {
      send: jest.fn(async () => { throw new Error('smtp down'); }),
      release: jest.fn(async () => { throw new Error('database gone'); }),
    });
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: true, reason: 'email_failed', emailed: false });
  });

  it('claims nothing when the database cannot be read', async () => {
    const { deps, sent } = harness([], { list: jest.fn(async () => { throw new Error('connection reset'); }) });
    const r = await runRecapNudge(deps);
    expect(r).toMatchObject({ ran: false, reason: 'list_failed', emailed: false });
    expect(deps.claim).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('respects the per class chase cap end to end', async () => {
    const { deps, sent } = harness([cls({ nudges: MAX_NUDGES, lastNudgedOn: '2026-12-01' })]);
    const r = await runRecapNudge(deps);
    expect(r.skipped).toEqual([{ sessionId: 'aaaaaaaa-0000-4000-8000-000000000001', reason: 'enough_nudges' }]);
    expect(sent).toHaveLength(0);
  });

  it('uses the Central calendar date, not the server clock\'s', async () => {
    // 2026-12-12T02:00Z is still 2026-12-11 in Chicago.
    const { deps } = harness([cls()]);
    const r = await runRecapNudge(deps);
    expect(r.date).toBe(TODAY);
    expect(deps.list).toHaveBeenCalledWith(TODAY);
  });
});

describe('studioUrl', () => {
  it('points at the class page and carries no trailing slash', () => {
    expect(studioUrl('sess-9')).toBe('https://enterprise.colaberry.ai/admin/live/studio/sess-9');
  });

  it('honours FRONTEND_URL and trims a trailing slash', () => {
    const old = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://staging.example.com/';
    try {
      expect(studioUrl('x')).toBe('https://staging.example.com/admin/live/studio/x');
    } finally {
      if (old === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = old;
    }
  });
});
