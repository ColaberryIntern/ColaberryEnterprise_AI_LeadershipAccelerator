import { buildPrompt, cleanAnswer, groupAnswers, normalize, surveyKpis, type AnswerRow } from '../surveyRules';

const at = (s: number) => new Date(Date.UTC(2026, 11, 7, 0, 30, s));
const row = (norm: string, firstS: number, updS = firstS, changes = 0): AnswerRow => ({ norm, first_at: at(firstS), updated_at: at(updS), changes });

describe('cleanAnswer', () => {
  it('accepts up to 5 words and groups by a lowercase key', () => {
    expect(cleanAnswer('  Email   Triage!  ')).toEqual({ ok: true, text: 'Email Triage!', norm: 'email triage' });
    expect(cleanAnswer('one two three four five')).toMatchObject({ ok: true });
  });
  it('refuses 6 words with the plain message', () => {
    expect(cleanAnswer('one two three four five six')).toEqual({ ok: false, message: 'Keep it to 5 words or less.' });
  });
  it('refuses over 60 characters even in 5 words', () => {
    expect(cleanAnswer(`${'a'.repeat(30)} ${'b'.repeat(31)}`)).toEqual({ ok: false, message: 'Keep it to 5 words or less.' });
  });
  it('refuses empty, punctuation only, emails, phones and links', () => {
    expect(cleanAnswer('   ')).toEqual({ ok: false, message: 'Type a few words first.' });
    expect(cleanAnswer('!!!')).toEqual({ ok: false, message: 'Type a few words first.' });
    expect(cleanAnswer(null)).toEqual({ ok: false, message: 'Type a few words first.' });
    for (const bad of ['mail me a@b.co', 'call 214 555 0199', 'see https://x.io', 'go to colaberry.com']) {
      expect(cleanAnswer(bad)).toEqual({ ok: false, message: 'Leave out emails, phone numbers and links.' });
    }
  });
  it('refuses profanity as a whole word, not inside other words', () => {
    expect(cleanAnswer('this is shit')).toEqual({ ok: false, message: 'Please keep it classroom friendly.' });
    expect(cleanAnswer('Dickens novels')).toMatchObject({ ok: true });
  });
  it('keeps inner apostrophes and hyphens in the key', () => {
    expect(normalize("Don't re-type data.")).toBe("don't re-type data");
    expect(normalize("'quoted'")).toBe('quoted');
  });
});

describe('groupAnswers', () => {
  it('counts per key, biggest first, ties to the first seen; order is first-seen rank', () => {
    const words = groupAnswers([row('reports', 5), row('email', 2), row('reports', 9), row('meetings', 3), row('email', 8)]);
    expect(words).toEqual([
      { text: 'email', count: 2, order: 0 },
      { text: 'reports', count: 2, order: 2 },
      { text: 'meetings', count: 1, order: 1 },
    ]);
  });
  it('an edited answer moves: the chart grows and shrinks', () => {
    const before = groupAnswers([row('email', 1), row('reports', 2)]);
    const after = groupAnswers([row('reports', 1, 20, 1), row('reports', 2)]);
    expect(before.map((w) => w.count)).toEqual([1, 1]);
    expect(after).toEqual([{ text: 'reports', count: 2, order: 0 }]);
  });
  it('empty is empty', () => { expect(groupAnswers([])).toEqual([]); });
});

describe('surveyKpis', () => {
  const opened = at(0);
  it('computes every KPI from the rows', () => {
    const rows = [row('email', 10), row('email', 20, 40, 2), row('reports', 30), row('meetings', 60)];
    expect(surveyKpis(rows, 8, opened, at(120))).toEqual({
      answered: 4, checkedIn: 8, responseRate: 50, perMinute: 2, distinct: 3, topShare: 50, medianSeconds: 25, changed: 1,
    });
  });
  it('no answers: zeros and nulls, never NaN', () => {
    expect(surveyKpis([], 0, opened, at(30))).toEqual({ answered: 0, checkedIn: 0, responseRate: null, perMinute: 0, distinct: 0, topShare: null, medianSeconds: null, changed: 0 });
  });
  it('unknown open time: time-based KPIs are null', () => {
    const k = surveyKpis([row('email', 5)], 2, null, at(30));
    expect(k.perMinute).toBeNull();
    expect(k.medianSeconds).toBeNull();
    expect(k.responseRate).toBe(50);
  });
  it('response rate is capped at 100 when more answer than are counted in', () => {
    expect(surveyKpis([row('a', 1), row('b', 2)], 1, opened, at(60)).responseRate).toBe(100);
  });
});

describe('buildPrompt', () => {
  it('uses only the words passed in, with their counts', () => {
    const p = buildPrompt('What eats your week?', [{ text: 'email triage', count: 3, order: 0 }, { text: 'reports', count: 1, order: 1 }], '');
    expect(p).toContain('"What eats your week?"');
    expect(p).toContain('- email triage (3)\n- reports (1)');
    expect(p).toContain('Using only these answers:');
    expect(p).not.toMatch(/meetings/);
  });
  it('uses the slide ask when there is one, and nothing when there are no answers', () => {
    expect(buildPrompt('Q?', [{ text: 'x', count: 1, order: 0 }], 'Pick the one to automate first.')).toContain('Pick the one to automate first.');
    expect(buildPrompt('Q?', [], 'anything')).toBe('');
  });
});
