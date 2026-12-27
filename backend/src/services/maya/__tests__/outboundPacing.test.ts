const mockFindOne = jest.fn();
const mockCount = jest.fn();

jest.mock('../../../models/MayaOutboundApproval', () => ({
  __esModule: true,
  default: {
    findOne: (...a: unknown[]) => mockFindOne(...a),
    count: (...a: unknown[]) => mockCount(...a),
  },
}));

import { Op } from 'sequelize';
import {
  DAILY_CEILING, MIN_GAP_MINUTES, PER_PERSON_COOLDOWN_DAYS,
  effectivePacing, evaluatePacing, isReplyToThem, pacingRules,
} from '../outboundPacing';

/**
 * The pacing rules, measured.
 *
 * Ali's two sentences, 2026-12-04: "I don't want her sending out messages less than 5 minutes a
 * part. No jumbo sending", and the per-person rule "an email every 3 days... unless it's a
 * response". The cases below are each one of those, plus the two rules that were assumptions
 * rather than instructions (the daily ceiling and the send window) so a later change to either
 * has to be deliberate.
 *
 * NOON CENTRAL IS THE DEFAULT CLOCK in these tests. 2026-12-04T18:00:00Z is 12:00 PM Central,
 * safely inside the send window, so a case about the 5-minute gap is not accidentally also a
 * case about the hours.
 */
const NOON_CT = new Date('2026-12-04T18:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  capability: 'sendEmail',
  composed_by: 'explorer_growth:abc',
  recipient_address: 'learner@example.com',
  ...over,
}) as Parameters<typeof evaluatePacing>[0];

/** Nothing has ever been sent, and nothing has gone out today. The permissive baseline. */
function quiet(): void {
  mockFindOne.mockResolvedValue(null);
  mockCount.mockResolvedValue(0);
}

const at = (iso: string) => ({ delivered_at: new Date(iso) });

beforeEach(() => {
  jest.clearAllMocks();
  quiet();
});

describe('the baseline is permissive, so every refusal below means something', () => {
  it('CONTROL - a quiet system at noon Central allows the send', async () => {
    const v = await evaluatePacing(row(), { now: () => NOON_CT });
    expect(v.allowed).toBe(true);
    expect(v.refusal).toBeUndefined();
    // Every rule is reported whether or not it refused, because the screen shows the schedule.
    expect(v.checks.map((c) => c.rule).sort()).toEqual([
      'daily_ceiling_reached', 'outside_send_window', 'person_contacted_too_recently', 'sending_too_soon',
    ]);
    expect(v.checks.every((c) => c.passed)).toBe(true);
  });
});

describe('the 5-minute floor between any two sends', () => {
  it('refuses a send 44 seconds after the last one, and says when it may go', async () => {
    // 44 seconds is not hypothetical: it is the real gap between the third and fourth messages
    // Maya sent on 2026-12-04, which is what produced this rule.
    mockFindOne.mockResolvedValue(at('2026-12-04T17:59:16Z'));
    const v = await evaluatePacing(row(), { now: () => NOON_CT });
    expect(v.allowed).toBe(false);
    expect(v.refusal).toBe('sending_too_soon');
    expect(v.message).toMatch(/44s ago/);
    expect(v.message).toMatch(/at least 5 minutes apart/);
    // The sentence has to tell the reviewer what to do next, which is wait until a stated time.
    expect(v.message).toMatch(/The same click will work at/);
    expect(v.message).toMatch(/Nothing changed/);
  });

  it('allows a send exactly at the floor', async () => {
    // Once for the global gap, then null for the per-person lookup: a single mockResolvedValue
    // would answer BOTH queries with the same timestamp and refuse on the 3-day cadence instead,
    // which would make this a test about the wrong rule.
    mockFindOne.mockResolvedValueOnce(at('2026-12-04T17:55:00Z')).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT })).allowed).toBe(true);
  });

  it('a delivery timestamp in the FUTURE refuses, rather than reading as a huge gap', async () => {
    // Clock skew on the host, or a bad backfill. With an absolute difference this read as "sent
    // 10 hours ago" and the floor stopped existing for as long as that row was the newest one.
    // Failing in the safe direction means a person waits; failing the other way means mail goes.
    mockFindOne.mockResolvedValueOnce(at('2026-12-05T04:00:00Z')).mockResolvedValueOnce(null);
    const v = await evaluatePacing(row(), { now: () => NOON_CT });
    expect(v.refusal).toBe('sending_too_soon');
  });

  it('refuses a send one second inside the floor', async () => {
    mockFindOne.mockResolvedValue(at('2026-12-04T17:55:01Z'));
    expect((await evaluatePacing(row(), { now: () => NOON_CT })).refusal).toBe('sending_too_soon');
  });

  it('measures against DELIVERY, not against a decision that sent nothing', async () => {
    // A failed delivery must not push the next legitimate send five minutes out: the rule is
    // about what the outside world received.
    await evaluatePacing(row(), { now: () => NOON_CT });
    const [query] = mockFindOne.mock.calls[0] as [Record<string, unknown>];
    expect(JSON.stringify(query)).toContain('delivered_at');
    expect((query.where as Record<string, unknown>).status).toBe('sent');
  });
});

describe('one person, once every 3 days, unless they wrote to us', () => {
  it('refuses a second message inside the window and says when they may be contacted', async () => {
    mockFindOne
      .mockResolvedValueOnce(at('2026-12-04T10:00:00Z'))  // last send overall, 8h ago: gap fine
      .mockResolvedValueOnce(at('2026-12-03T18:00:00Z')); // to THEM, 1 day ago: inside the window
    const v = await evaluatePacing(row(), { now: () => NOON_CT });
    expect(v.refusal).toBe('person_contacted_too_recently');
    expect(v.message).toMatch(/within the last 3 days/);
    expect(v.message).toMatch(/can be contacted again from/);
    // And it says the exemption exists, so a reviewer is not left thinking a reply is blocked.
    expect(v.message).toMatch(/reply/i);
  });

  it('allows a message once the window has passed', async () => {
    mockFindOne
      .mockResolvedValueOnce(at('2026-12-04T10:00:00Z'))
      .mockResolvedValueOnce(at('2026-11-30T18:00:00Z')); // 4 days ago
    expect((await evaluatePacing(row(), { now: () => NOON_CT })).allowed).toBe(true);
  });

  it('a reply is exempt, and does not even query for their last message', async () => {
    mockFindOne.mockResolvedValue(at('2026-12-04T10:00:00Z'));
    const v = await evaluatePacing(
      row({ capability: 'agentEmailReply' }), { now: () => NOON_CT },
    );
    expect(v.allowed).toBe(true);
    const check = v.checks.find((c) => c.rule === 'person_contacted_too_recently');
    expect(check?.exempt).toBe(true);
    expect(check?.detail).toMatch(/reply to them/);
    // One findOne only: the global gap. The per-person lookup must not have been made.
    expect(mockFindOne).toHaveBeenCalledTimes(1);
  });

  it('recognises both reply shapes that exist in this repo, and nothing else', () => {
    expect(isReplyToThem({ capability: 'agentEmailReply', composed_by: 'x' })).toBe(true);
    expect(isReplyToThem({ capability: 'sendEmail', composed_by: 'maya_reply:2451' })).toBe(true);
    // CONTROL: the outreach shapes must NOT be read as replies, or the cadence never binds.
    expect(isReplyToThem({ capability: 'sendEmail', composed_by: 'explorer_growth:abc' })).toBe(false);
    expect(isReplyToThem({ capability: 'sendDocument', composed_by: 'send_document' })).toBe(false);
  });

  it('matches the person by address without using a LIKE', async () => {
    // `_` is a LIKE wildcard and an ordinary character in an address, so an iLike lookup would
    // read a_b@x.com and axb@x.com as the same person and suppress a message that should go.
    mockFindOne.mockResolvedValueOnce(at('2026-12-04T10:00:00Z')).mockResolvedValueOnce(null);
    await evaluatePacing(row({ recipient_address: 'A_B@Example.com' }), { now: () => NOON_CT });
    const [query] = mockFindOne.mock.calls[1] as [Record<string, unknown>];
    expect(JSON.stringify(query)).not.toMatch(/iLike|\bLIKE\b/i);
  });
});

describe('the daily ceiling', () => {
  it('refuses once the day is full', async () => {
    mockCount.mockResolvedValue(DAILY_CEILING);
    const v = await evaluatePacing(row(), { now: () => NOON_CT });
    expect(v.refusal).toBe('daily_ceiling_reached');
    expect(v.message).toMatch(new RegExp(`ceiling is ${DAILY_CEILING}`));
    expect(v.message).toMatch(/can be sent tomorrow/);
  });

  it('allows the last send of the day', async () => {
    mockCount.mockResolvedValue(DAILY_CEILING - 1);
    expect((await evaluatePacing(row(), { now: () => NOON_CT })).allowed).toBe(true);
  });

  it('counts over the Central day, not the UTC day', async () => {
    // 8 PM Central on the 4th, which is already the 5th in UTC. The window must still be the
    // Central day that began at 06:00Z on the 4th, or the ceiling resets six hours early nightly.
    await evaluatePacing(row(), { now: () => new Date('2026-12-05T02:00:00Z') });
    const [query] = mockCount.mock.calls[0] as [{ where: { delivered_at: Record<symbol, Date> } }];
    const range = query.where.delivered_at;
    // Read through the Op symbols: Sequelize operators are symbol keys, so `Object.values` and
    // `JSON.stringify` both see an empty object and an assertion built on either reads as a pass.
    expect(range[Op.gte].toISOString()).toBe('2026-12-04T06:00:00.000Z');
    expect(range[Op.lt].toISOString()).toBe('2026-12-05T06:00:00.000Z');
  });
});

describe('the send window', () => {
  it('refuses at 1:30 AM Central, which is when the nightly render runs', async () => {
    const v = await evaluatePacing(row(), { now: () => new Date('2026-12-04T07:30:00Z') });
    expect(v.refusal).toBe('outside_send_window');
    expect(v.message).toMatch(/between 8:00 and 19:00 Central/);
  });

  it('refuses at 7:00 PM Central, one hour past the window', async () => {
    expect((await evaluatePacing(row(), { now: () => new Date('2026-12-05T01:00:00Z') })).refusal)
      .toBe('outside_send_window');
  });

  it('allows the first minute of the window', async () => {
    expect((await evaluatePacing(row(), { now: () => new Date('2026-12-04T14:00:00Z') })).allowed).toBe(true);
  });
});

describe('which refusal is reported when more than one rule says no', () => {
  it('reports the gap first, because that is the one a quick click hits', async () => {
    // 1:30 AM Central, two minutes after the last send, to somebody contacted yesterday, on a day
    // that is already full. All four rules say no.
    const now = new Date('2026-12-04T07:30:00Z');
    mockFindOne
      .mockResolvedValueOnce(at('2026-12-04T07:28:00Z'))
      .mockResolvedValueOnce(at('2026-12-03T18:00:00Z'));
    mockCount.mockResolvedValue(DAILY_CEILING);

    const v = await evaluatePacing(row(), { now: () => now });
    expect(v.refusal).toBe('sending_too_soon');
    // ...and every other failure is still visible, so the screen shows the whole picture rather
    // than one rule at a time.
    expect(v.checks.filter((c) => !c.passed).map((c) => c.rule).sort()).toEqual([
      'daily_ceiling_reached', 'outside_send_window', 'person_contacted_too_recently', 'sending_too_soon',
    ]);
  });
});

describe('the rules can be stated without evaluating anything', () => {
  it('reports the numbers the screen prints', () => {
    expect(pacingRules()).toMatchObject({
      min_gap_minutes: MIN_GAP_MINUTES,
      per_person_cooldown_days: PER_PERSON_COOLDOWN_DAYS,
      daily_ceiling: DAILY_CEILING,
      reply_exempt_from: ['person_contacted_too_recently'],
    });
  });
});

describe('this module cannot send, defer, or schedule anything', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'outboundPacing.ts'), 'utf8');
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' ');

  it('CONTROL - the prose really does discuss deferring, so the stripping is load-bearing', () => {
    expect(SOURCE).toMatch(/defer/i);
    expect(code).not.toMatch(/defer/i);
  });

  it('has no timer, no scheduler and no write', () => {
    // A pacing module that could hold a message and release it later IS the mechanism that
    // replayed 851 DMs. It refuses; it never queues.
    expect(code).not.toMatch(/setTimeout|setInterval|cron|schedule/i);
    expect(code).not.toMatch(/\.update\(|\.create\(|\.destroy\(|\.save\(/);
  });
});


describe('stricter-only overrides (the auto-approval dials, Ali 2026-12-22 option A)', () => {
  it('cannot loosen any rule: lower gaps and cadences are raised, the window cannot widen', () => {
    expect(effectivePacing({ minGapMinutes: 1, perPersonDays: 0, windowStartHour: 3, windowEndHour: 23 }))
      .toEqual({ gapMinutes: MIN_GAP_MINUTES, cooldownDays: PER_PERSON_COOLDOWN_DAYS, startHour: 8, endHour: 19, lane: 'standard', dailyCeiling: 25 });
    expect(effectivePacing({ minGapMinutes: Number.NaN })).toEqual(effectivePacing());
  });

  it('can tighten every rule', () => {
    expect(effectivePacing({ minGapMinutes: 30, perPersonDays: 7, windowStartHour: 9, windowEndHour: 17 }))
      .toEqual({ gapMinutes: 30, cooldownDays: 7, startHour: 9, endHour: 17, lane: 'standard', dailyCeiling: 25 });
  });

  // Ali, 2026-12-26: Explorer auto-sends "1 minute apart", up to 660 a day; clicks keep 5 and 25.
  it('the Explorer auto lane floors the gap at 1 minute and the ceiling at 660, and nothing looser', () => {
    expect(effectivePacing({ lane: 'explorer_auto', minGapMinutes: 0 }))
      .toMatchObject({ lane: 'explorer_auto', gapMinutes: 1, dailyCeiling: 660, cooldownDays: 3, startHour: 8, endHour: 19 });
    expect(effectivePacing({ lane: 'explorer_auto', minGapMinutes: 5 }).gapMinutes).toBe(5);
    expect(effectivePacing({ minGapMinutes: 1 }).gapMinutes).toBe(MIN_GAP_MINUTES);
    expect(effectivePacing({ lane: 'nonsense' as never }).lane).toBe('standard');
  });

  it('the auto lane allows 5 seconds of tick jitter on its gap; a click gets none', async () => {
    const ago = (s: number) => at(new Date(NOON_CT.getTime() - s * 1000).toISOString());
    // Measured 2026-12-27: the next tick found the last send 59.4s ago and refused it.
    mockFindOne.mockResolvedValueOnce(ago(59.4)).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT }, { lane: 'explorer_auto' })).allowed).toBe(true);
    mockFindOne.mockResolvedValueOnce(ago(55)).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT }, { lane: 'explorer_auto' })).allowed).toBe(true);
    mockFindOne.mockResolvedValueOnce(ago(54)).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT }, { lane: 'explorer_auto' })).refusal).toBe('sending_too_soon');
    // A click: 4m58s is still too soon for the 5-minute floor.
    mockFindOne.mockResolvedValueOnce(ago(298)).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT })).refusal).toBe('sending_too_soon');
  });

  it('an auto-send 2 minutes after the last delivery goes; a click at the same moment does not', async () => {
    const twoAgo = at(new Date(NOON_CT.getTime() - 2 * 60000).toISOString());
    mockFindOne.mockResolvedValueOnce(twoAgo).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT }, { lane: 'explorer_auto' })).allowed).toBe(true);
    mockFindOne.mockResolvedValueOnce(twoAgo).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT })).refusal).toBe('sending_too_soon');
  });

  it('a click measures its gap and its 25 past auto-sends; the auto lane counts only auto-sends against 660', async () => {
    await evaluatePacing(row(), { now: () => NOON_CT });
    const clickGap = mockFindOne.mock.calls[0][0].where;
    const clickCount = mockCount.mock.calls[0][0].where;
    for (const w of [clickGap, clickCount]) {
      expect(w[Op.or]).toEqual([{ decided_by: null }, { decided_by: { [Op.ne]: 'setting:maya_explorer_auto_approve' } }]);
    }
    jest.clearAllMocks();
    quiet();
    await evaluatePacing(row(), { now: () => NOON_CT }, { lane: 'explorer_auto' });
    expect(mockFindOne.mock.calls[0][0].where[Op.or]).toBeUndefined();
    expect(mockFindOne.mock.calls[0][0].where.decided_by).toBeUndefined();
    expect(mockCount.mock.calls[0][0].where.decided_by).toBe('setting:maya_explorer_auto_approve');
    mockCount.mockResolvedValue(660);
    expect((await evaluatePacing(row(), { now: () => NOON_CT }, { lane: 'explorer_auto' })).refusal).toBe('daily_ceiling_reached');
    mockCount.mockResolvedValue(659);
    expect((await evaluatePacing(row(), { now: () => NOON_CT }, { lane: 'explorer_auto' })).allowed).toBe(true);
  });

  it('a 30-minute gap refuses a send 10 minutes after the last one, which the base rule allows', async () => {
    const tenAgo = at(new Date(NOON_CT.getTime() - 10 * 60000).toISOString());
    mockFindOne.mockResolvedValueOnce(tenAgo).mockResolvedValueOnce(null);
    expect((await evaluatePacing(row(), { now: () => NOON_CT })).allowed).toBe(true);
    mockFindOne.mockResolvedValueOnce(tenAgo).mockResolvedValueOnce(null);
    const v = await evaluatePacing(row(), { now: () => NOON_CT }, { minGapMinutes: 30 });
    expect(v).toMatchObject({ allowed: false, refusal: 'sending_too_soon' });
    expect(v.message).toContain('30 minutes apart');
  });

  it('a 7-day cadence refuses someone emailed 4 days ago', async () => {
    const fourDays = at(new Date(NOON_CT.getTime() - 4 * 86_400_000).toISOString());
    mockFindOne.mockResolvedValueOnce(fourDays).mockResolvedValueOnce(fourDays);
    const v = await evaluatePacing(row(), { now: () => NOON_CT }, { perPersonDays: 7 });
    expect(v).toMatchObject({ allowed: false, refusal: 'person_contacted_too_recently' });
  });

  it('a window ending at noon refuses a noon send', async () => {
    const v = await evaluatePacing(row(), { now: () => NOON_CT }, { windowEndHour: 12 });
    expect(v).toMatchObject({ allowed: false, refusal: 'outside_send_window' });
  });
});
