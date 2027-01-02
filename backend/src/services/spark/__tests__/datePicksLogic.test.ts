import {
  dateWindows, rejectReason, chooseFive, signVote, verifyVote, mutualPicks, DateOption, DateWindow,
  MAX_COST_USD, MIN_WINDOW_MINUTES, VOTE_LINK_DAYS,
} from '../datePicksLogic';
import { addDays } from '../sparkLogic';

const MON = '2027-01-04';
const keyOf = (u: string): string | null => { try { const x = new URL(u); return x.hostname + x.pathname; } catch { return null; } };

function opt(id: string, over: Partial<DateOption> = {}): DateOption {
  return { id, windowId: `${addDays(MON, 5)}-1`, band: 'weekend', date: addDays(MON, 5), start: '14:00', title: `Option ${id}`, kind: 'dinner', venue: 'Somewhere, Rowlett', url: `https://ex.com/${id}`, costUsd: 60, why: 'Nice.', ...over };
}

describe('dateWindows', () => {
  it('offers evenings on weeknights, a longer Friday and full weekend days when nothing is busy', () => {
    const w = dateWindows(MON, []);
    expect(w).toHaveLength(7);
    expect(w.map((x) => x.band)).toEqual(['weeknight', 'weeknight', 'weeknight', 'weeknight', 'friday', 'weekend', 'weekend']);
    expect(w[0]).toMatchObject({ date: MON, start: '18:00', end: '21:30' });
    expect(w[5]).toMatchObject({ date: addDays(MON, 5), start: '10:00', end: '22:00' });
  });

  it('removes busy time and splits a day around an event', () => {
    const sat = addDays(MON, 5);
    const w = dateWindows(MON, [{ date: sat, start: '13:00', end: '15:00' }]).filter((x) => x.date === sat);
    expect(w.map((x) => [x.start, x.end])).toEqual([['10:00', '13:00'], ['15:00', '22:00']]);
    expect(new Set(w.map((x) => x.id)).size).toBe(2);
  });

  it('drops a gap shorter than the minimum and a fully busy evening', () => {
    const w = dateWindows(MON, [
      { date: MON, start: '17:00', end: '23:00' },
      { date: addDays(MON, 1), start: '18:00', end: '20:31' },
    ]);
    expect(w.find((x) => x.date === MON)).toBeUndefined();
    expect(w.find((x) => x.date === addDays(MON, 1))).toBeUndefined(); // 20:31 to 21:30 is under 90 min
    expect(MIN_WINDOW_MINUTES).toBe(90);
  });
});

describe('rejectReason', () => {
  const windows: DateWindow[] = dateWindows(MON, []);
  const sourced = new Set(['ex.com/a']);
  const ok = opt('a', { url: 'https://ex.com/a' });

  it('accepts a sourced option inside its window and under budget', () => {
    expect(rejectReason(ok, windows, sourced, keyOf, [])).toBeNull();
  });
  it('refuses a URL the search never returned', () => {
    expect(rejectReason({ ...ok, url: 'https://made-up.com/a' }, windows, sourced, keyOf, [])).toBe('unsourced');
    expect(rejectReason({ ...ok, url: 'not a url' }, windows, sourced, keyOf, [])).toBe('unsourced');
  });
  it('refuses a time outside the window, including one that ends past it', () => {
    expect(rejectReason({ ...ok, start: '09:00' }, windows, sourced, keyOf, [])).toBe('outside the window');
    expect(rejectReason({ ...ok, start: '21:30' }, windows, sourced, keyOf, [])).toBe('outside the window');
    expect(rejectReason({ ...ok, start: '2pm' }, windows, sourced, keyOf, [])).toBe('outside the window');
  });
  it('refuses an unknown window or a date that does not match it', () => {
    expect(rejectReason({ ...ok, windowId: 'nope' }, windows, sourced, keyOf, [])).toBe('no such window');
    expect(rejectReason({ ...ok, date: MON }, windows, sourced, keyOf, [])).toBe('no such window');
  });
  it('enforces the budget cap at the boundary', () => {
    expect(rejectReason({ ...ok, costUsd: MAX_COST_USD }, windows, sourced, keyOf, [])).toBeNull();
    expect(rejectReason({ ...ok, costUsd: MAX_COST_USD + 1 }, windows, sourced, keyOf, [])).toBe('over budget');
    expect(rejectReason({ ...ok, costUsd: -1 }, windows, sourced, keyOf, [])).toBe('over budget');
  });
  it('refuses anything offered in recent weeks, ignoring case and punctuation', () => {
    expect(rejectReason(ok, windows, sourced, keyOf, ['option A!'])).toBe('repeat');
  });
});

describe('chooseFive', () => {
  const fri = addDays(MON, 4);
  const tue = addDays(MON, 1);
  it('returns nothing for no candidates and fewer than five when few exist', () => {
    expect(chooseFive([])).toEqual([]);
    expect(chooseFive([opt('a')])).toHaveLength(1);
  });

  it('covers every band before giving the weekend its extra slots, sorted by time', () => {
    const c = [
      opt('w1'), opt('w2', { start: '16:00' }), opt('w3', { start: '18:00' }), opt('w4', { start: '19:30' }),
      opt('f1', { band: 'friday', date: fri, windowId: `${fri}-1` }),
      opt('n1', { band: 'weeknight', date: tue, windowId: `${tue}-1`, start: '19:00' }),
    ];
    const five = chooseFive(c);
    expect(five).toHaveLength(5);
    expect(five.map((o) => o.band).sort()).toEqual(['friday', 'weekend', 'weekend', 'weekend', 'weeknight']);
    expect(five.map((o) => o.date + o.start)).toEqual([...five.map((o) => o.date + o.start)].sort());
  });

  it('swaps in a cheap option and a special one when the top five lack them', () => {
    const c = [
      ...['a', 'b', 'c', 'd', 'e'].map((id, i) => opt(id, { start: `1${i}:00`, costUsd: 70 })),
      opt('cheap', { start: '16:30', costUsd: 12, kind: 'treat' }),
      opt('spa', { start: '17:30', costUsd: 220, kind: 'massage' }),
    ];
    const ids = chooseFive(c).map((o) => o.id);
    expect(ids).toContain('cheap');
    expect(ids).toContain('spa');
    expect(ids).toHaveLength(5);
  });

  it('never picks two options with the same title or the same start on the same day', () => {
    const c = [opt('a'), opt('b', { title: 'option a' }), opt('c', { start: '14:00', title: 'Other' }), opt('d', { start: '18:00' })];
    const ids = chooseFive(c).map((o) => o.id);
    expect(ids).toEqual(['a', 'd']);
  });
});

describe('vote links', () => {
  const claim = { week: MON, option: 'o3', person: 'ali' as const, vote: 'love' as const };
  const token = signVote(claim, 'secret-1');

  it('round-trips a valid token', () => {
    expect(verifyVote(token, 'secret-1', MON)).toEqual(claim);
  });
  it('rejects a token signed with another secret, edited, truncated or not a string', () => {
    expect(verifyVote(token, 'secret-2', MON)).toBeNull();
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify([MON, 'o3', 'ali', 'no'])).toString('base64url');
    expect(verifyVote(`${forged}.${sig}`, 'secret-1', MON)).toBeNull();
    expect(verifyVote(body, 'secret-1', MON)).toBeNull();
    expect(verifyVote(`${body}.${sig.slice(1)}`, 'secret-1', MON)).toBeNull();
    expect(verifyVote(undefined, 'secret-1', MON)).toBeNull();
    expect(verifyVote('x'.repeat(500), 'secret-1', MON)).toBeNull();
  });
  it('expires after the link window and not before', () => {
    expect(verifyVote(token, 'secret-1', addDays(MON, VOTE_LINK_DAYS))).not.toBeNull();
    expect(verifyVote(token, 'secret-1', addDays(MON, VOTE_LINK_DAYS + 1))).toBeNull();
  });
  it('refuses a claim with an unknown person or vote even if signed', () => {
    const bad = signVote({ ...claim, person: 'bob' as never }, 'secret-1');
    expect(verifyVote(bad, 'secret-1', MON)).toBeNull();
    const bad2 = signVote({ ...claim, vote: 'maybe' as never }, 'secret-1');
    expect(verifyVote(bad2, 'secret-1', MON)).toBeNull();
  });
  it('gives the same token for the same claim (idempotent links)', () => {
    expect(signVote(claim, 'secret-1')).toBe(token);
  });
});

describe('mutualPicks', () => {
  const o = [opt('a'), opt('b'), opt('c')];
  it('keeps only options both said yes to, most loves first', () => {
    const r = mutualPicks(o, { ali: { a: 'sure', b: 'love', c: 'love' }, addie: { a: 'sure', b: 'love', c: 'no' } });
    expect(r.map((x) => x.id)).toEqual(['b', 'a']);
  });
  it('books nothing on a one-sided yes or no votes', () => {
    expect(mutualPicks(o, { ali: { a: 'love' }, addie: {} })).toEqual([]);
  });
});
