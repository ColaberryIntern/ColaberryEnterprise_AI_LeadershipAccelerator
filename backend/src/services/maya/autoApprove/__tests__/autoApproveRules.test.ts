import { checkStaleDates, visibleText } from '../staleDateCheck';
import {
  AUTO_APPROVE_DEFAULTS, AutoApproveUpdateSchema, applyUpdate, loosens, normalizeSettings, stricterPacingOf, trip,
} from '../autoApproveSettings';
import { evaluateEligibility, qualityIsClean, type AutoApproveCandidate } from '../autoApproveEligibility';
import { copySubject } from '../autoApproveCopy';
import { exclamationFixNote, isExclamationFixNote } from '../../../explorerGrowth/drafts/exclamationFixNote';

/**
 * The pure rules behind Explorer auto-approval (Ali, 2026-12-21): "Add all the rules so I can't
 * accidentally burn myself". Each rule here is one a message must pass before the 5-minute tick
 * may approve it; the tick itself is tested in autoApproveRun.test.ts.
 */

// 10:00 CST on 2026-12-21, inside the send window.
const NOW = new Date('2026-12-21T16:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe('stale dates: a message never tells someone about a day that has passed', () => {
  const check = (body: string, composedAt = hoursAgo(1), subject: string | null = null) =>
    checkStaleDates({ subject, body, composedAt }, NOW);

  it('passes a message that names no date', () => {
    expect(check('<p>Hi Sam, the next class is open for you.</p>').ok).toBe(true);
  });

  it('refuses a named date before today', () => {
    expect(check('Join us on December 18 at noon')).toMatchObject({ ok: false, refusal: 'names_a_past_date', phrase: 'december 18' });
  });

  it('passes later dates', () => {
    expect(check('Join us on Dec 28th').ok).toBe(true);
    expect(check('Join us on 12/23').ok).toBe(true);
  });

  it("refuses today's date: a 3 AM draft's 10 AM session is over by a noon send (2026-12-22)", () => {
    expect(check('AI Internship Presentation Event, Tuesday, December 21 at 10:00 AM CT'))
      .toMatchObject({ ok: false, refusal: 'names_today', phrase: 'december 21' });
    expect(check('Class on 12/21').refusal).toBe('names_today');
    expect(check('hello', hoursAgo(1), 'Your seat for Dec 21').refusal).toBe('names_today');
  });

  it('reads a numeric date and a date in the subject', () => {
    expect(check('Class on 12/19').refusal).toBe('names_a_past_date');
    expect(check('hello', hoursAgo(1), 'Your seat for December 1').refusal).toBe('names_a_past_date');
  });

  it('treats an early-year date written in December as next year, not as past', () => {
    expect(check('Starts January 5').ok).toBe(true);
  });

  it('refuses "tomorrow" when the message was written on an earlier day', () => {
    expect(check('See you tomorrow', hoursAgo(30))).toMatchObject({ ok: false, refusal: 'relative_day_from_an_earlier_day', phrase: 'tomorrow' });
    expect(check('Class is on Monday', hoursAgo(30)).refusal).toBe('relative_day_from_an_earlier_day');
  });

  it('allows "today" when it was written today', () => {
    expect(check('Class is today at 6', hoursAgo(2)).ok).toBe(true);
  });

  it('ignores dates inside tags and styles, which the reader never sees', () => {
    expect(visibleText('<style>.x{}</style><a href="/12/1">link</a>')).toBe('link');
    expect(check('<a href="/12/1">link</a>').ok).toBe(true);
  });

  it('boundary: empty body and null subject pass', () => {
    expect(check('', hoursAgo(1), null).ok).toBe(true);
  });
});

describe('same-day events: a message never advertises something already over (2026-12-22)', () => {
  // 12:00 CST, Tuesday 2026-12-22. The day 160 pending drafts, written at 3 AM, advertised a 10 AM session.
  const NOON_TUE = new Date('2026-12-22T18:00:00Z');
  const written3am = new Date('2026-12-22T09:00:00Z');
  const check = (body: string) => checkStaleDates({ subject: null, body, composedAt: written3am }, NOON_TUE);

  it("refuses the real message: today's weekday with a time that has passed", () => {
    const real = 'This week is packed with great events. On Tuesday, join the AI Internship Presentation Event at 10:00 AM CT. '
      + 'On Wednesday, the AI Strategy And Collaboration Session at 10:00 AM CT.';
    expect(check(real)).toMatchObject({ ok: false, refusal: 'names_today', phrase: 'tuesday' });
  });

  it("refuses today's date with a passed time, and today's date with no time at all", () => {
    expect(check('AI Internship Presentation Event, Tuesday, December 22 at 10:00 AM CT').refusal).toBe('names_today');
    expect(check('See you on December 22').refusal).toBe('names_today');
  });

  it('passes a same-day event still comfortably ahead, refuses one under 30 minutes away', () => {
    expect(check('On Tuesday at 3:00 PM CT, join the session').ok).toBe(true);
    expect(check('Join us December 22 at 4 pm').ok).toBe(true);
    expect(check('On Tuesday at 12:15 PM, join the session').refusal).toBe('names_today');
  });

  it('refuses a weekday earlier this week, even in a message written today, but not "next Monday"', () => {
    expect(check('Monday was great, and more is coming')).toMatchObject({ ok: false, refusal: 'names_a_past_weekday', phrase: 'monday' });
    expect(check('Join us next Monday at 10 AM').ok).toBe(true);
  });

  it('passes later weekdays this week', () => {
    expect(check('On Wednesday at 10:00 AM CT and Friday at 9:00 AM CT').ok).toBe(true);
  });
});

describe('a weekday that carries its own date is judged by the date (2026-12-31)', () => {
  // 9:00 AM CST, Thursday 2026-12-31, drafts written at 3 AM: the day 15 held drafts all said
  // "Monday, January 4 at 6:30 PM CT", four days ahead, and were refused as a past weekday.
  const THU = new Date('2026-12-31T15:00:00Z');
  const written3am = new Date('2026-12-31T09:00:00Z');
  const check = (body: string) => checkStaleDates({ subject: null, body, composedAt: written3am }, THU);

  it('passes the real message, and the other ways of writing the same date', () => {
    expect(check('One to note is "A New Year Plan That Tracks Itself" on Monday, January 4 at 6:30 PM CT.').ok).toBe(true);
    expect(check('Join Ali on Monday Jan 4th at 6:30 PM CT').ok).toBe(true);
    expect(check('Join Ali on Monday, January 4, 2027 at 6:30 PM CT').ok).toBe(true);
    expect(check('Join Ali on Monday, 1/4 at 6:30 PM CT').ok).toBe(true);
  });

  it('still refuses a weekday whose date disagrees with it, or that has no date', () => {
    expect(check('Join Ali on Tuesday, January 4 at 6:30 PM CT')).toMatchObject({ ok: false, refusal: 'names_a_past_weekday', phrase: 'tuesday' });
    expect(check('Join Ali on Monday at 6:30 PM CT')).toMatchObject({ ok: false, refusal: 'names_a_past_weekday' });
    expect(check('Wednesday, February 31 is not a date')).toMatchObject({ ok: false, refusal: 'names_a_past_weekday' });
  });

  it('a matching weekday cannot rescue a past date or today without a time ahead', () => {
    expect(check('Our session on Monday, December 28 was great').refusal).toBe('names_a_past_date');
    expect(check('Join us Thursday, December 31 at 9:15 AM').refusal).toBe('names_today');
    expect(check('Join us Thursday, December 31 at 2:00 PM').ok).toBe(true);
  });

  it('a draft composed on an earlier day still refuses any weekday name, date or not', () => {
    const fromYesterday = checkStaleDates({ subject: null, body: 'on Monday, January 4 at 6:30 PM CT', composedAt: new Date('2026-12-30T09:00:00Z') }, THU);
    expect(fromYesterday.refusal).toBe('relative_day_from_an_earlier_day');
  });
});

describe('settings: nothing stored can make it looser than the limits', () => {
  it('defaults to off, 3 a day, copy to Ali, 48 hours, no minimum score', () => {
    expect(normalizeSettings(undefined)).toMatchObject({
      enabled: false, dailyCap: 3, copyToReviewer: true, copyTo: 'ali@colaberry.com', maxAgeHours: 48, minScore: 0, tripped: null,
    });
  });

  it('clamps out-of-range stored numbers and replaces a bad address', () => {
    const s = normalizeSettings({ enabled: 'yes', dailyCap: 5000, maxAgeHours: 0, minScore: -5, copyTo: 'not an email', copyMode: 'x', tripPercent: 50 });
    expect(s).toMatchObject({ enabled: false, dailyCap: 660, maxAgeHours: 1, minScore: 0, copyTo: 'ali@colaberry.com', copyMode: 'each', tripPercent: 10 });
  });

  it('the update schema rejects out-of-range values and unknown keys instead of clamping', () => {
    expect(AutoApproveUpdateSchema.safeParse({ dailyCap: 661 }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ dailyCap: 600 }).success).toBe(true);
    expect(AutoApproveUpdateSchema.safeParse({ copyMode: 'weekly' }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ tripPercent: 11 }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ dailyCap: 0 }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ tripped: null }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ dailyCap: 5, copyTo: 'a@b.co' }).success).toBe(true);
  });

  it('knows which changes loosen it', () => {
    const cur = AUTO_APPROVE_DEFAULTS;
    expect(loosens(cur, { enabled: true })).toBe(true);
    expect(loosens(cur, { dailyCap: 4 })).toBe(true);
    expect(loosens(cur, { maxAgeHours: 72 })).toBe(true);
    expect(loosens(cur, { copyToReviewer: false })).toBe(true);
    expect(loosens({ ...cur, minScore: 40 }, { minScore: 30 })).toBe(true);
    expect(loosens(cur, { dailyCap: 2, maxAgeHours: 24, enabled: false })).toBe(false);
  });

  it('switching on clears a trip and stamps when; a trip switches it off and keeps why', () => {
    const tripped = trip({ ...AUTO_APPROVE_DEFAULTS, enabled: true }, 'auto_send_failed', 'approval x', NOW);
    expect(tripped).toMatchObject({ enabled: false, tripped: { reason: 'auto_send_failed', detail: 'approval x' } });
    const on = applyUpdate(tripped, { enabled: true }, 'ali@colaberry.com', NOW);
    expect(on).toMatchObject({ enabled: true, tripped: null, enabledAt: NOW.toISOString(), updatedBy: 'ali@colaberry.com' });
  });

  it('idempotent: applying the same update twice gives the same settings', () => {
    const once = applyUpdate(AUTO_APPROVE_DEFAULTS, { dailyCap: 5 }, 'a', NOW);
    expect(applyUpdate(once, { dailyCap: 5 }, 'a', NOW)).toEqual(once);
  });
});

describe('eligibility: only a fresh, clean, current Explorer email qualifies', () => {
  const s = { ...AUTO_APPROVE_DEFAULTS, enabled: true };
  const row = (over: Partial<AutoApproveCandidate> = {}): AutoApproveCandidate => ({
    id: '00000000-0000-4000-8000-000000000001',
    composed_by: 'explorer_growth:day2', status: 'pending_approval', channel: 'email',
    created_at: hoursAgo(2), expires_at: null, subject: 'Your next step', body: '<p>Hi</p>',
    correlation_id: '1', recipient_ref: 'lead:42', draft_status: 'explorer_draft',
    quality_gate: { valid: true, issues: [] }, score: 32, ...over,
  });
  const reason = (over: Partial<AutoApproveCandidate>, settings = s) => evaluateEligibility(row(over), settings, NOW);

  it('passes a clean, current row', () => {
    expect(reason({}).eligible).toBe(true);
  });

  it.each([
    [{ composed_by: 'maya:reply' }, 'not_explorer_email'],
    [{ channel: 'sms' }, 'not_explorer_email'],
    [{ status: 'approved' }, 'not_pending'],
    [{ created_at: hoursAgo(49) }, 'too_old'],
    [{ created_at: new Date(NOW.getTime() + 3_600_000) }, 'too_old'],
    [{ expires_at: hoursAgo(1) }, 'expired'],
    [{ draft_status: 'cancelled' }, 'draft_not_current'],
    [{ draft_status: null }, 'draft_not_current'],
    [{ quality_gate: null }, 'quality_not_clean'],
    [{ quality_gate: { valid: true, issues: [], auto_fixed: ['x'] } }, 'quality_not_clean'],
    // The exclamation repair is accepted only ALONE: beside any other fix the draft still waits.
    [{ quality_gate: { valid: true, issues: [], auto_fixed: [
      'replaced 1 exclamation mark(s) with a period (brand voice v1)',
      'absolutised 1 relative link(s) against https://enterprise.colaberry.ai',
    ] } }, 'quality_not_clean'],
    [{ quality_gate: { valid: true, issues: [], auto_fixed: 'replaced 1 exclamation mark(s) with a period (brand voice v1)' } }, 'quality_not_clean'],
    [{ quality_gate: { valid: true, issues: ['x'], auto_fixed: ['replaced 1 exclamation mark(s) with a period (brand voice v1)'] } }, 'quality_not_clean'],
    [{ body: 'Class on December 18' }, 'names_a_past_date'],
  ])('refuses %j as %s', (over, why) => {
    expect(reason(over as Partial<AutoApproveCandidate>)).toMatchObject({ eligible: false, reason: why });
  });

  it('accepts a draft whose ONLY fix was the exclamation repair, as the renderer writes it (Ali, 12-29 option A)', () => {
    const note = exclamationFixNote(2);
    expect(qualityIsClean({ valid: true, issues: [], auto_fixed: [note] })).toBe(true);
    expect(qualityIsClean({ valid: true, issues: [], auto_fixed: [exclamationFixNote(1), note] })).toBe(true);
    expect(reason({ quality_gate: { valid: true, issues: [], auto_fixed: [note] } }).eligible).toBe(true);
    // Lookalikes are not the note: a different count format, a prefix, a different fix.
    expect(isExclamationFixNote('replaced 0 exclamation mark(s) with a period (brand voice v1)')).toBe(false);
    expect(isExclamationFixNote(`${note} and rewrote a link`)).toBe(false);
    expect(isExclamationFixNote('stripped a subject label: "a" -> "b" (brand voice v1)')).toBe(false);
    expect(isExclamationFixNote(null)).toBe(false);
  });

  it('applies the score only when a minimum is set', () => {
    expect(reason({ score: null }).eligible).toBe(true);
    expect(reason({ score: null }, { ...s, minScore: 30 }).reason).toBe('score_missing');
    expect(reason({ score: 29 }, { ...s, minScore: 30 }).reason).toBe('score_below_minimum');
    expect(reason({ score: 30 }, { ...s, minScore: 30 }).eligible).toBe(true);
  });

  it('treats any reported issue as not clean', () => {
    expect(qualityIsClean({ valid: true, issues: [] })).toBe(true);
    expect(qualityIsClean({ valid: false, issues: [] })).toBe(false);
    expect(qualityIsClean({ valid: true, issues: [], copy_issues: ['x'] })).toBe(false);
    expect(qualityIsClean({ valid: true, issues: [], subject_issues: ['x'] })).toBe(false);
  });
});

describe('the reviewer copy says plainly that it was sent automatically', () => {
  it('names the recipient and keeps the subject', () => {
    expect(copySubject('sam@example.com', 'Your next step')).toBe('[Maya auto-sent to sam@example.com] Your next step');
  });
});


describe('pacing dials: stricter than the agreed rules, never looser', () => {
  it('defaults are exactly the agreed rules', () => {
    expect(stricterPacingOf(AUTO_APPROVE_DEFAULTS)).toEqual({ minGapMinutes: 5, perPersonDays: 3, windowStartHour: 8, windowEndHour: 19 });
  });

  it('a stored value looser than the rules is clamped back to them', () => {
    const s = normalizeSettings({ minGapMinutes: 0, perPersonDays: 1, windowStartHour: 5, windowEndHour: 23 });
    expect(stricterPacingOf(s)).toEqual({ minGapMinutes: 1, perPersonDays: 3, windowStartHour: 8, windowEndHour: 19 });
  });

  it('an end at or before the start keeps a one-hour window after the start', () => {
    const s = normalizeSettings({ windowStartHour: 15, windowEndHour: 10 });
    expect([s.windowStartHour, s.windowEndHour]).toEqual([15, 16]);
  });

  it('the update schema refuses anything looser than the rules with a 400, not a clamp', () => {
    for (const bad of [{ minGapMinutes: 0 }, { perPersonDays: 2 }, { windowStartHour: 7 }, { windowEndHour: 20 }]) {
      expect(AutoApproveUpdateSchema.safeParse(bad).success).toBe(false);
    }
    expect(AutoApproveUpdateSchema.safeParse({ minGapMinutes: 30, perPersonDays: 7, windowStartHour: 9, windowEndHour: 17 }).success).toBe(true);
  });

  it('moving a dial back toward the agreed rule counts as loosening (Ali only)', () => {
    const strict = normalizeSettings({ minGapMinutes: 30, perPersonDays: 7, windowStartHour: 9, windowEndHour: 17 });
    expect(loosens(strict, { minGapMinutes: 10 })).toBe(true);
    expect(loosens(strict, { perPersonDays: 5 })).toBe(true);
    expect(loosens(strict, { windowStartHour: 8 })).toBe(true);
    expect(loosens(strict, { windowEndHour: 18 })).toBe(true);
    expect(loosens(strict, { minGapMinutes: 60, perPersonDays: 10, windowStartHour: 10, windowEndHour: 16 })).toBe(false);
  });

  it('applyUpdate stores them', () => {
    const s = applyUpdate(AUTO_APPROVE_DEFAULTS, { minGapMinutes: 15 }, 'ali', new Date('2026-12-22T15:00:00Z'));
    expect(s.minGapMinutes).toBe(15);
  });
});

describe('holiday greetings: right on the holiday, held for a person on any other day (2026-12-24)', () => {
  const s = { ...AUTO_APPROVE_DEFAULTS, enabled: true };
  const at = (iso: string) => new Date(iso);
  const row = (body: string, created: string): AutoApproveCandidate => ({
    id: '00000000-0000-4000-8000-000000000002',
    composed_by: 'explorer_growth:day2', status: 'pending_approval', channel: 'email',
    created_at: at(created), expires_at: null, subject: 'Your next step', body,
    correlation_id: '1', recipient_ref: 'lead:42', draft_status: 'explorer_draft',
    quality_gate: { valid: true, issues: [] }, score: 32,
  });
  const XMAS = '<p>Hi Sam,</p><p>Your next step is ready.</p><p>Merry Christmas from all of us at Colaberry.</p>';

  it('sends a Christmas greeting on Christmas Day', () => {
    // Composed 3 AM CT Dec 25, sending 10 AM CT Dec 25.
    expect(evaluateEligibility(row(XMAS, '2026-12-25T09:00:00Z'), s, at('2026-12-25T16:00:00Z')).eligible).toBe(true);
  });

  it('holds the same draft on the 26th', () => {
    expect(evaluateEligibility(row(XMAS, '2026-12-25T09:00:00Z'), s, at('2026-12-26T16:00:00Z')))
      .toEqual({ eligible: false, reason: 'holiday_greeting_off_day', phrase: 'merry christmas' });
  });
});

describe('the digest and the trip percentage are Ali-only to loosen (2026-12-26)', () => {
  const cur = normalizeSettings({ ...AUTO_APPROVE_DEFAULTS });

  it('defaults to a copy per send and a 2% trip', () => {
    expect(cur).toMatchObject({ copyMode: 'each', tripPercent: 2 });
  });

  it('fewer copies or a higher trip percentage is loosening; the reverse is not', () => {
    expect(loosens(cur, { copyMode: 'digest' })).toBe(true);
    expect(loosens(cur, { tripPercent: 3 })).toBe(true);
    const digest = normalizeSettings({ ...cur, copyMode: 'digest', tripPercent: 5 });
    expect(loosens(digest, { copyMode: 'each' })).toBe(false);
    expect(loosens(digest, { tripPercent: 1 })).toBe(false);
  });
});
