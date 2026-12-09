/**
 * EI4b (CC-20261205-sch1): intakeTabActivity. The ask scrub (stored for the in-app board only; never posted to Basecamp)
 * and the table's once-per-minute writes and reads. EI4b attempt 2: every intake store query times out through
 * bcTimeBudget.within (intake_tab_activity, intake_bc_events, intake_progress_cursor).
 */
import { scrubAsk, ASK_CAP, intakeTabActivity, resetIntakeTabActivitySchema, INTAKE_TAB_ACTIVITY_DDL } from '../intakeTabActivity';
import { intakeBcEvents, resetIntakeBcEventsSchema, type IntakeQ } from '../intakeBcEvents';
import { intakeProgressStore, resetIntakeProgressSchema } from '../intakeProgressStore';

describe('scrubAsk', () => {
  it.each([
    ['$48,000', 'Pilot is $48,000 a year', 'Pilot is [amount] a year'],
    ['a bare figure', 'They budgeted 48000 for it', 'They budgeted [amount] for it'],
    ['commas without $', 'about 1,250,000 saved', 'about [amount] saved'],
    ['decimals', 'rate 48.5 per hour', 'rate [amount] per hour'],
    ['k and million', 'between 48k and 2 million', 'between [amount] and [amount]'],
    ['USD and dollars', 'USD 500 or 500 dollars', '[amount] or [amount]'],
    ['$ with a suffix', 'maybe $1.2m total', 'maybe [amount] total'],
    ['an email', 'Ask jamie.morse@middlesexglass.com first', 'Ask [email] first'],
    ['a URL', 'See https://middlesexglass.com/about?x=1 now', 'See [link] now'],
    ['a bare domain', 'their site middlesexglass.com/careers', 'their site [link]'],
    ['www', 'www.example.org is down', '[link] is down'],
    ['a URL holding an email', 'https://x.com/?u=a@b.com', '[link]'],
  ])('%s', (_n, input, want) => { expect(scrubAsk(input)).toBe(want); });

  it('the coordinator case: "$48,000", an email and a URL leave nothing of themselves behind', () => {
    const s = scrubAsk('Send the $48,000 option to jamie@middlesexglass.com and link https://enterprise.colaberry.ai/cc/x?token=SECRET');
    expect(s).toBe('Send the [amount] option to [email] and link [link]');
    expect(s).not.toMatch(/\d|@|https?:|SECRET|middlesex|colaberry/);
  });

  it('keeps ordinary words and small numbers (steps, a year, a week count)', () => {
    expect(scrubAsk('Finish step 3 of 7 by Friday in 2026')).toBe('Finish step 3 of 7 by Friday in 2026');
  });

  it('one line: control characters and runs of space collapse', () => {
    expect(scrubAsk('line one\n\n\tline\u0007 two   ')).toBe('line one line two');
  });

  it('caps at ASK_CAP characters, with an ellipsis; exactly ASK_CAP is kept whole', () => {
    expect(scrubAsk('a'.repeat(ASK_CAP))).toBe('a'.repeat(ASK_CAP));
    const long = scrubAsk('b'.repeat(500));
    expect(long.length).toBe(ASK_CAP);
    expect(long.endsWith('…')).toBe(true);
  });

  it('empty, null and undefined give an empty string', () => {
    expect(scrubAsk('')).toBe('');
    expect(scrubAsk(null)).toBe('');
    expect(scrubAsk(undefined)).toBe('');
  });
});

describe('intakeTabActivity', () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  let calls: Array<[string, Record<string, unknown>]>;
  let answer: unknown[];
  const q = jest.fn(async (sql: string, r: Record<string, unknown>) => { calls.push([sql, r]); return /^CREATE/.test(sql.trim()) ? [] : answer; }) as any;
  beforeEach(() => { calls = []; answer = []; resetIntakeTabActivitySchema(); q.mockClear(); });

  it('creates the table once, then records with the server minute and ON CONFLICT DO NOTHING; the ask is scrubbed', async () => {
    const t = intakeTabActivity(q);
    answer = [{ kind: 'tab_state' }];
    expect(await t.record(ID, 'tab_state', 'needs', 'Quote $48,000?')).toBe(true);
    answer = [];
    expect(await t.record(ID, 'tab_state', 'needs', 'Quote $48,000?')).toBe(false);
    expect(calls.filter(([s]) => s === INTAKE_TAB_ACTIVITY_DDL)).toHaveLength(1);
    const ins = calls.filter(([s]) => /INSERT INTO intake_tab_activity/.test(s));
    expect(ins).toHaveLength(2);
    expect(ins[0][0]).toMatch(/date_trunc\('minute', NOW\(\)\)/);
    expect(ins[0][0]).toMatch(/ON CONFLICT \(intake_id, kind, state, at_minute\) DO NOTHING/);
    expect(ins[0][1]).toEqual({ intakeId: ID, kind: 'tab_state', state: 'needs', ask: 'Quote [amount]?' });
  });

  it('an ask that scrubs to nothing is stored as null; no ask is null', async () => {
    const t = intakeTabActivity(q);
    await t.record(ID, 'tab_state', 'stopped', '   ');
    await t.record(ID, 'tab_opened', '', null);
    const ins = calls.filter(([s]) => /INSERT/.test(s)).map(([, r]) => r.ask);
    expect(ins).toEqual([null, null]);
  });

  it('a failed CREATE is tried again on the next call', async () => {
    const bad = jest.fn().mockRejectedValueOnce(Object.assign(new Error('down'), { name: 'SequelizeConnectionError' })).mockResolvedValue([]);
    const t = intakeTabActivity(bad as any);
    await expect(t.record(ID, 'tab_opened', '', null)).rejects.toMatchObject({ name: 'SequelizeConnectionError' });
    await expect(t.record(ID, 'tab_opened', '', null)).resolves.toBe(false);
    expect((bad.mock.calls as any[]).filter(([s]) => s === INTAKE_TAB_ACTIVITY_DDL)).toHaveLength(2);
  });

  it('since reads oldest first from the cursor (null: everything); latest and activeSince read once for many', async () => {
    const t = intakeTabActivity(q);
    answer = [{ intake_id: ID, kind: 'tab_opened', state: '', ask: null, at_minute: '2026-12-09T15:04:00.000Z' }];
    expect(await t.since(ID, null)).toEqual(answer);
    const [sql, r] = calls[calls.length - 1];
    expect(sql).toMatch(/ORDER BY at_minute/);
    expect(sql).toMatch(/at_minute >= CAST\(:since AS timestamptz\)/);
    expect(r).toEqual({ intakeId: ID, since: null });
    answer = [{ intake_id: ID, at: new Date('2026-12-09T15:04:00Z') }];
    expect(await t.latest([ID, 'b'])).toEqual(new Map([[ID, '2026-12-09T15:04:00.000Z']]));
    expect(calls[calls.length - 1][1]).toEqual({ ids: [ID, 'b'] });
    expect(await t.latest([])).toEqual(new Map());
    answer = [{ intake_id: ID }];
    expect(await t.activeSince('2026-12-07T00:00:00.000Z')).toEqual([ID]);
  });
});

describe('EI4b attempt 2: a hung query times out through bcTimeBudget.within, in every intake store', () => {
  const hang: IntakeQ = () => new Promise<never>(() => undefined);
  beforeEach(() => { resetIntakeTabActivitySchema(); resetIntakeBcEventsSchema(); resetIntakeProgressSchema(); jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  it.each([
    ['intake_tab_activity', 'intake_tab_activity query timed out', () => intakeTabActivity(hang).since('i-1', null)],
    ['intake_bc_events', 'intake_bc_events query timed out', () => intakeBcEvents(hang).claim('i-1', 'k')],
    ['intake_progress_cursor', 'intake progress query timed out', () => intakeProgressStore(hang, '1').cursor('i-1')],
  ])('%s: rejects as TimeoutError at 10 s, not before', async (_t, message, call) => {
    let settled: unknown = 'pending';
    const p = (call as () => Promise<unknown>)().then(() => 'resolved', (e) => e);
    void p.then((v) => { settled = v; });
    await jest.advanceTimersByTimeAsync(9_999);
    expect(settled).toBe('pending');
    await jest.advanceTimersByTimeAsync(1);
    expect(await p).toMatchObject({ name: 'TimeoutError', message });
  });
});
