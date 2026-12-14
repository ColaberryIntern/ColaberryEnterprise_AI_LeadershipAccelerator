import {
  MAX_NUDGES,
  MIN_DAYS_BETWEEN,
  NUDGE_AFTER_DAYS,
  RecapNudgeError,
  STOP_AFTER_DAYS,
  daysBetween,
  dueClasses,
  isDue,
  nudgeEmail,
  skipReason,
  type UnsentClass,
} from '../recapNudgeRules';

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

const url = (id: string) => `https://enterprise.colaberry.ai/admin/live/studio/${id}`;

describe('daysBetween', () => {
  it('counts whole days forward', () => {
    expect(daysBetween('2026-12-07', '2026-12-11')).toBe(4);
  });

  it('counts backward as negative', () => {
    expect(daysBetween('2026-12-11', '2026-12-07')).toBe(-4);
  });

  it('is zero for the same day', () => {
    expect(daysBetween('2026-12-11', '2026-12-11')).toBe(0);
  });

  it('crosses a month boundary', () => {
    expect(daysBetween('2026-11-30', '2026-12-10')).toBe(10);
  });

  it('crosses a year boundary', () => {
    expect(daysBetween('2026-12-28', '2027-01-04')).toBe(7);
  });

  it('rejects a malformed date rather than guessing', () => {
    expect(() => daysBetween('2026-12-7', TODAY)).toThrow(RecapNudgeError);
    expect(() => daysBetween(TODAY, 'yesterday')).toThrow(/YYYY-MM-DD/);
  });

  it('rejects a date that matches the shape but is not real', () => {
    expect(() => daysBetween('2026-13-45', TODAY)).toThrow(RecapNudgeError);
  });

  it('tags its error so a caller can map it to a 400', () => {
    try {
      daysBetween('nope', TODAY);
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as Error).name).toBe('ValidationError');
    }
  });
});

describe('skipReason', () => {
  it('chases a class that is a day old with people waiting and no recap delivered', () => {
    expect(skipReason(cls({ date: '2026-12-10' }), TODAY)).toBeNull();
    expect(isDue(cls({ date: '2026-12-10' }), TODAY)).toBe(true);
  });

  it('leaves today\'s class alone', () => {
    expect(skipReason(cls({ date: TODAY }), TODAY)).toBe('too_new');
  });

  it('starts exactly at NUDGE_AFTER_DAYS, not before', () => {
    const justBefore = daysBetween(`2026-12-0${NUDGE_AFTER_DAYS}`, TODAY); // keeps the constant load-bearing
    expect(justBefore).toBeGreaterThan(0);
    expect(skipReason(cls({ date: '2026-12-11' }), TODAY)).toBe('too_new');
    expect(skipReason(cls({ date: '2026-12-10' }), TODAY)).toBeNull();
  });

  it('chases a class on the last day of the window but not the day after', () => {
    const lastDay = '2026-11-27'; // 14 days before TODAY
    expect(daysBetween(lastDay, TODAY)).toBe(STOP_AFTER_DAYS);
    expect(skipReason(cls({ date: lastDay }), TODAY)).toBeNull();
    expect(skipReason(cls({ date: '2026-11-26' }), TODAY)).toBe('too_old');
  });

  it('skips a class nobody attended, which is also how staff dry runs drop out', () => {
    expect(skipReason(cls({ date: '2026-12-07', attendees: 0 }), TODAY)).toBe('nobody_attended');
  });

  it('stops after MAX_NUDGES', () => {
    expect(skipReason(cls({ nudges: MAX_NUDGES - 1, lastNudgedOn: '2026-12-01' }), TODAY)).toBeNull();
    expect(skipReason(cls({ nudges: MAX_NUDGES, lastNudgedOn: '2026-12-01' }), TODAY)).toBe('enough_nudges');
  });

  it('will not chase the same class twice inside MIN_DAYS_BETWEEN days', () => {
    expect(skipReason(cls({ nudges: 1, lastNudgedOn: '2026-12-10' }), TODAY)).toBe('nudged_recently');
    const gap = '2026-12-09'; // exactly MIN_DAYS_BETWEEN days before TODAY
    expect(daysBetween(gap, TODAY)).toBe(MIN_DAYS_BETWEEN);
    expect(skipReason(cls({ nudges: 1, lastNudgedOn: gap }), TODAY)).toBeNull();
  });

  it('chases a class with no draft at all, because the guest loses the same thing', () => {
    expect(skipReason(cls({ drafted: false }), TODAY)).toBeNull();
  });

  it('checks age before anything else, so a stale class is never resurrected by a low nudge count', () => {
    expect(skipReason(cls({ date: '2026-01-01', nudges: 0, attendees: 50 }), TODAY)).toBe('too_old');
  });
});

describe('dueClasses', () => {
  it('keeps only the due ones and puts the oldest first', () => {
    const list = [
      cls({ sessionId: 'b', date: '2026-12-09' }),
      cls({ sessionId: 'c', date: TODAY }),
      cls({ sessionId: 'a', date: '2026-12-03' }),
      cls({ sessionId: 'd', date: '2026-12-05', attendees: 0 }),
    ];
    expect(dueClasses(list, TODAY).map((c) => c.sessionId)).toEqual(['a', 'b']);
  });

  it('breaks a same-day tie on id so two runs order the email identically', () => {
    const list = [cls({ sessionId: 'z', date: '2026-12-08' }), cls({ sessionId: 'y', date: '2026-12-08' })];
    expect(dueClasses(list, TODAY).map((c) => c.sessionId)).toEqual(['y', 'z']);
  });

  it('returns nothing when nothing is due', () => {
    expect(dueClasses([cls({ date: TODAY })], TODAY)).toEqual([]);
  });

  it('does not mutate what it was given', () => {
    const list = [cls({ sessionId: 'b', date: '2026-12-09' }), cls({ sessionId: 'a', date: '2026-12-03' })];
    dueClasses(list, TODAY);
    expect(list.map((c) => c.sessionId)).toEqual(['b', 'a']);
  });
});

describe('nudgeEmail', () => {
  it('refuses to build an email for an empty run', () => {
    expect(() => nudgeEmail([], TODAY, url)).toThrow(RecapNudgeError);
  });

  it('counts the people waiting, not the classes, in the subject', () => {
    const { subject } = nudgeEmail([cls({ attendees: 16 }), cls({ sessionId: 'x', date: '2026-11-30', attendees: 18 })], TODAY, url);
    expect(subject).toBe('2 Weekly Live recaps are still unsent, 34 people waiting');
  });

  it('uses the singular for one class and one person', () => {
    const { subject, html } = nudgeEmail([cls({ attendees: 1 })], TODAY, url);
    expect(subject).toBe('1 Weekly Live recap is still unsent, 1 person waiting');
    expect(html).toContain('has heard nothing back');
  });

  it('says what is left to do for a drafted class and an undrafted one', () => {
    const { html } = nudgeEmail([cls({ drafted: true }), cls({ sessionId: 'x', date: '2026-12-03', drafted: false })], TODAY, url);
    expect(html).toContain('Written and waiting on the send button.');
    expect(html).toContain('No recap written yet.');
  });

  it('gives each class a direct link to its own Studio page', () => {
    const { html, text } = nudgeEmail([cls({ sessionId: 'sess-1' })], TODAY, url);
    expect(html).toContain('https://enterprise.colaberry.ai/admin/live/studio/sess-1');
    expect(text).toContain('https://enterprise.colaberry.ai/admin/live/studio/sess-1');
  });

  it('warns when this is the final reminder for a class', () => {
    const { html } = nudgeEmail([cls({ nudges: MAX_NUDGES - 1 })], TODAY, url);
    expect(html).toContain('This is the last reminder for this class.');
  });

  it('does not warn when more reminders are still to come', () => {
    const { html } = nudgeEmail([cls({ nudges: 0 })], TODAY, url);
    expect(html).not.toContain('This is the last reminder');
  });

  it('reports how long each class has been waiting', () => {
    const { html } = nudgeEmail([cls({ date: '2026-12-10' }), cls({ sessionId: 'x', date: '2026-11-30' })], TODAY, url);
    expect(html).toContain('1 day ago');
    expect(html).toContain('11 days ago');
  });

  it('escapes a title so a stray angle bracket cannot break the markup', () => {
    const { html } = nudgeEmail([cls({ title: 'Ship <b>it</b> & go' })], TODAY, url);
    expect(html).toContain('Ship &lt;b&gt;it&lt;/b&gt; &amp; go');
    expect(html).not.toContain('<b>it</b>');
  });

  it('carries a plain text half that is not markup', () => {
    const { text } = nudgeEmail([cls()], TODAY, url);
    expect(text).not.toMatch(/<[a-z]/i);
    expect(text).toContain('16 people checked in');
  });

  it('keeps house style: no emoji and no em dashes', () => {
    const { subject, html, text } = nudgeEmail([cls({ drafted: false, nudges: MAX_NUDGES - 1 })], TODAY, url);
    for (const s of [subject, html, text]) {
      expect(s).not.toMatch(/—/);
      expect(s).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    }
  });
});
