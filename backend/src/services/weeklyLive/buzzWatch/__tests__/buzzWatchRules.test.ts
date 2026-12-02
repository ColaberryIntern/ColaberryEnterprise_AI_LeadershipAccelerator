import { centralDate, changeOf, dropAlert, isDue, type Watch } from '../buzzWatchRules';

/** WL9.2 pure rules: the Central date, what is due tonight, what changed, and the one alert email. */
describe('centralDate', () => {
  it('uses Central time, not the server clock', () => {
    expect(centralDate(new Date('2026-12-03T05:30:00Z'))).toBe('2026-12-02'); // 11:30 PM Central
    expect(centralDate(new Date('2026-12-03T06:30:00Z'))).toBe('2026-12-03');
  });
  it('handles the year boundary and the spring DST change', () => {
    expect(centralDate(new Date('2027-01-01T05:59:00Z'))).toBe('2026-12-31');
    expect(centralDate(new Date('2027-03-14T08:30:00Z'))).toBe('2027-03-14'); // 3:30 AM CDT
  });
});

describe('isDue', () => {
  it.each([
    [{ post_on: '2026-12-04', last_checked_on: null }, '2026-12-03', true],
    [{ post_on: '2026-12-04', last_checked_on: '2026-12-02' }, '2026-12-03', true],
    [{ post_on: '2026-12-04', last_checked_on: '2026-12-03' }, '2026-12-03', false], // already checked tonight
    [{ post_on: '2026-12-03', last_checked_on: '2026-12-02' }, '2026-12-03', true], // the post day still counts
    [{ post_on: '2026-12-02', last_checked_on: '2026-12-01' }, '2026-12-03', false], // posted: never again
  ])('%j on %s is %s', (w, today, due) => { expect(isDue(w, today)).toBe(due); });
});

describe('changeOf', () => {
  it.each([[null, true, 'first'], [null, false, 'first'], [true, true, 'held'], [true, false, 'dropped'], [false, true, 'recovered'], [false, false, 'still_failing']] as const)(
    '%s then %s is %s', (prev, now, change) => { expect(changeOf(prev, now)).toBe(change); });
});

describe('dropAlert', () => {
  const v = (id: string, title: string) => ({ id, url: `https://www.youtube.com/watch?v=${id}`, title, channel: 'c', description: '', views: 2_000_000, publishedAt: '', ageDays: 2 });
  const part = (meeting: number, proof = [v('a', 'Doomsday <trailer>')]) => ({ pass: meeting >= 3, days: 3, checked: 9, meeting, proof });
  const old = { pass: true, topic: part(5), likeOurs: part(4), reason: 'Both parts pass.', humanCheck: 'h', topicName: 'avengers doomsday', checkedAt: '', searches: 2 };
  const watch: Watch = { id: 'w', slot: 'B', topic: 'avengers doomsday', names: [], queries: ['q'], post_on: '2026-12-04', last_checked_on: '2026-12-02', last_pass: true, last_reason: old.reason, last_result: old, alerted_on: null };
  it('names the Short, the post date, tonight and before, and escapes titles', () => {
    const now = { ...old, pass: false, likeOurs: part(1), reason: 'Jokes like ours dropped to 1 of 3.' };
    const a = dropAlert(watch, now);
    expect(a.subject).toBe('Buzz watch: Short B "avengers doomsday" no longer passes');
    expect(a.html).toContain('posts on 2026-12-04');
    expect(a.html).toContain('Jokes like ours: 1 of 3');
    expect(a.html).toContain('Before (2026-12-02)');
    expect(a.html).toContain('Doomsday &lt;trailer&gt;');
    expect(a.html).not.toMatch(/[–—]/);
  });
});
