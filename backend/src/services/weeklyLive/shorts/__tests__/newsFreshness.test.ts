import type { FoundVideo } from '../buzzRules';
import {
  BROKE_WITHIN_DAYS,
  beatsFrom,
  checkNewsFreshness,
  judgeFreshness,
  repeatedBeat,
  type DatedStory,
  type PriorRoundup,
} from '../newsFreshness';

const CLASS = '2026-12-14';

const video = (over: Partial<FoundVideo> = {}): FoundVideo => ({
  id: 'v1',
  url: 'https://www.youtube.com/watch?v=v1',
  title: 'Everyone is talking about it',
  channel: 'A Channel',
  description: '',
  views: 400_000,
  publishedAt: '2026-12-13T00:00:00Z',
  ageDays: 1,
  ...over,
});

const story = (label: string, over: Partial<DatedStory> = {}): DatedStory => ({
  label,
  pass: true,
  fresh: true,
  proof: video(),
  brokeOn: '2026-12-12',
  ...over,
});

const prior = (beats: string[], airDate = '2026-12-07'): PriorRoundup => ({ airDate, beats });

describe('judgeFreshness: when the story broke', () => {
  it('passes a story from inside the window', () => {
    expect(judgeFreshness(story('a new model'), { classDate: CLASS })).toEqual({ label: 'a new model', fresh: true });
  });

  it('passes a story that broke exactly on the edge of the window', () => {
    const edge = '2026-12-07'; // seven days before the class
    expect(judgeFreshness(story('x', { brokeOn: edge }), { classDate: CLASS }).fresh).toBe(true);
  });

  it('rejects a story that broke one day outside the window', () => {
    const v = judgeFreshness(story('x', { brokeOn: '2026-12-06' }), { classDate: CLASS });
    expect(v).toMatchObject({ fresh: false, reason: 'too_old' });
    expect(v.fresh === false && v.detail).toContain('8 days before the class');
  });

  it('rejects a story dated after the class, which has not happened for this episode', () => {
    const v = judgeFreshness(story('x', { brokeOn: '2026-12-16' }), { classDate: CLASS });
    expect(v).toMatchObject({ fresh: false, reason: 'too_old' });
    expect(v.fresh === false && v.detail).toContain('2 days after the class');
  });

  it('refuses to assume a story with no date is this week\'s', () => {
    const v = judgeFreshness(story('x', { brokeOn: undefined }), { classDate: CLASS });
    expect(v).toMatchObject({ fresh: false, reason: 'unknown_date' });
  });

  it('refuses a date that is not a date rather than reading it as zero', () => {
    for (const bad of ['last tuesday', '2026-13-45', '12/12/2026', '']) {
      expect(judgeFreshness(story('x', { brokeOn: bad }), { classDate: CLASS })).toMatchObject({ fresh: false, reason: 'unknown_date' });
    }
  });

  it('says so when the class date itself is unusable', () => {
    const v = judgeFreshness(story('x'), { classDate: 'monday' });
    expect(v).toMatchObject({ fresh: false, reason: 'unknown_date' });
  });

  it('takes a different window when one is given', () => {
    const old = story('x', { brokeOn: '2026-12-01' });
    expect(judgeFreshness(old, { classDate: CLASS }).fresh).toBe(false);
    expect(judgeFreshness(old, { classDate: CLASS, withinDays: 21 }).fresh).toBe(true);
  });

  it('uses a week as the window, which is the cadence of the show', () => {
    expect(BROKE_WITHIN_DAYS).toBe(7);
  });
});

describe('judgeFreshness: not repeating last week', () => {
  it('rejects a story whose label continues a prior beat', () => {
    const v = judgeFreshness(story('the Nvidia earnings call'), { classDate: CLASS, priors: [prior(['Nvidia'])] });
    expect(v).toMatchObject({ fresh: false, reason: 'repeats_last_week' });
    expect(v.fresh === false && v.detail).toContain('Nvidia');
  });

  it('rejects a story renamed between weeks, caught on the proof video title', () => {
    const renamed = story('a keynote nobody expected', { proof: video({ title: 'Jensen Huang says the quiet part' }) });
    const v = judgeFreshness(renamed, { classDate: CLASS, priors: [prior(['Jensen Huang'])] });
    expect(v).toMatchObject({ fresh: false, reason: 'repeats_last_week' });
  });

  it('matches a multi-word beat across any spacing', () => {
    const v = judgeFreshness(story('the  Bank   of England warning'), { classDate: CLASS, priors: [prior(['Bank of England'])] });
    expect(v.fresh).toBe(false);
  });

  it('ignores case', () => {
    expect(judgeFreshness(story('QWEN released a model'), { classDate: CLASS, priors: [prior(['qwen'])] }).fresh).toBe(false);
  });

  it('matches whole words only, so a beat does not swallow a longer word', () => {
    expect(judgeFreshness(story('a story about openness'), { classDate: CLASS, priors: [prior(['open'])] }).fresh).toBe(true);
    expect(judgeFreshness(story('an open model'), { classDate: CLASS, priors: [prior(['open'])] }).fresh).toBe(false);
  });

  it('never lets a beat act as a regular expression', () => {
    // A beat of ".*" would otherwise match every story ever.
    expect(judgeFreshness(story('anything at all'), { classDate: CLASS, priors: [prior(['.*'])] }).fresh).toBe(true);
    expect(judgeFreshness(story('a (parenthetical) thing'), { classDate: CLASS, priors: [prior(['(parenthetical)'])] }).fresh).toBe(false);
  });

  it('ignores a blank or whitespace beat rather than matching everything', () => {
    expect(judgeFreshness(story('anything'), { classDate: CLASS, priors: [prior(['', '   '])] }).fresh).toBe(true);
  });

  it('checks every prior roundup it is given, not only the newest', () => {
    const priors = [prior(['Qwen'], '2026-12-07'), prior(['encryption'], '2026-11-30')];
    expect(judgeFreshness(story('the encryption claim'), { classDate: CLASS, priors }).fresh).toBe(false);
  });

  it('reports the repeat even when the date would also have failed, because the repeat is the worse fault', () => {
    const v = judgeFreshness(story('Nvidia again', { brokeOn: '2026-01-01' }), { classDate: CLASS, priors: [prior(['Nvidia'])] });
    expect(v).toMatchObject({ reason: 'repeats_last_week' });
  });

  it('passes everything when there are no priors, and says nothing about freshness it cannot know', () => {
    expect(judgeFreshness(story('a brand new thing'), { classDate: CLASS, priors: [] }).fresh).toBe(true);
    expect(judgeFreshness(story('a brand new thing'), { classDate: CLASS }).fresh).toBe(true);
  });
});

describe('repeatedBeat', () => {
  it('names which beat was repeated, so a human can argue with it', () => {
    expect(repeatedBeat(story('the Qwen release'), [prior(['Nvidia', 'Qwen'])])).toBe('Qwen');
  });

  it('returns null when nothing is repeated', () => {
    expect(repeatedBeat(story('something else'), [prior(['Nvidia'])])).toBeNull();
  });

  it('survives a story with no proof video', () => {
    expect(repeatedBeat(story('Nvidia', { proof: null }), [prior(['Nvidia'])])).toBe('Nvidia');
  });
});

describe('checkNewsFreshness: the whole roundup', () => {
  it('says nothing when every story passes both halves', () => {
    expect(checkNewsFreshness([story('a'), story('b')], { classDate: CLASS })).toEqual([]);
  });

  it('reports every failing story rather than stopping at the first', () => {
    const stories = [story('a'), story('b', { brokeOn: '2026-11-01' }), story('c', { brokeOn: undefined })];
    const out = checkNewsFreshness(stories, { classDate: CLASS });
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('"b"');
    expect(out[1]).toContain('"c"');
  });

  it('speaks in the plan\'s voice, prefixed for slot C', () => {
    const out = checkNewsFreshness([story('x', { brokeOn: undefined })], { classDate: CLASS });
    expect(out[0].startsWith('C: ')).toBe(true);
    expect(out[0]).toContain('is not from this week');
  });

  it('is silent on an empty roundup, because the mix contract already reports a missing story', () => {
    expect(checkNewsFreshness([], { classDate: CLASS })).toEqual([]);
  });

  it('reproduces the 2026-12-10 result: three of four candidates fail', () => {
    // All four had a 100k+ proof video inside the window, so all four passed the buzzRules half.
    const priors = [prior(['Nvidia', 'Jensen Huang', 'encryption', 'Qwen', 'Kurzgesagt', 'Riemann'])];
    const candidates = [
      story('the Nvidia chip story'),
      story('AI and encryption'),
      story('the explainer channel', { brokeOn: '2026-12-03' }),
      story('the Microsoft warning'),
    ];
    const out = checkNewsFreshness(candidates, { classDate: CLASS, priors });
    expect(out).toHaveLength(3);
    expect(out.join(' ')).toContain('Nvidia');
    expect(out.join(' ')).toContain('encryption');
    expect(out.join(' ')).toContain('explainer channel');
    expect(out.join(' ')).not.toContain('Microsoft');
  });
});

describe('beatsFrom: what a delivered roundup leaves for next week', () => {
  it('keeps each label as written, so next week\'s rejection is readable', () => {
    expect(beatsFrom([story('the Nvidia chip story'), story('AI and encryption')]))
      .toEqual(['the Nvidia chip story', 'AI and encryption']);
  });

  it('counts a repeated label once', () => {
    expect(beatsFrom([story('same'), story('same')])).toEqual(['same']);
  });

  it('drops a blank label rather than contributing a beat that matches nothing', () => {
    expect(beatsFrom([story('  '), story('real')])).toEqual(['real']);
  });

  it('round-trips: what one week leaves behind rejects the same story the next week', () => {
    const delivered = [story('the Nvidia chip story')];
    const beats = beatsFrom(delivered);
    const nextWeek = judgeFreshness(story('the Nvidia chip story'), {
      classDate: '2026-12-21',
      priors: [{ airDate: CLASS, beats }],
    });
    expect(nextWeek).toMatchObject({ fresh: false, reason: 'repeats_last_week' });
  });
});
