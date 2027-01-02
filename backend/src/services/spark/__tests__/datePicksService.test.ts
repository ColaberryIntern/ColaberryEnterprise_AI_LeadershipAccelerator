/**
 * The service against an in-memory stand-in for spark_records that honours the two unique indexes the
 * real table gets (one datepicks row per week, one datevote row per person+week+option). Proves the run
 * is idempotent end to end: generate twice = one search, send twice = one email, vote twice = one row.
 */
type Rec = { kind: string; person: string | null; week: string | null; day: string | null; data: any };
const table: Rec[] = [];

jest.mock('../../../config/database', () => ({
  sequelize: {
    query: jest.fn(async (sql: string, opts: { replacements?: Record<string, any> } = {}) => {
      const r = opts.replacements || {};
      if (/^CREATE/i.test(sql.trim())) return [];
      if (sql.includes("SELECT data FROM spark_records WHERE kind = 'datepicks' AND week = :week")) {
        return table.filter((x) => x.kind === 'datepicks' && x.week === r.week).slice(0, 1).map((x) => ({ data: x.data }));
      }
      if (sql.includes('week >= :from AND week < :week')) {
        return table.filter((x) => x.kind === 'datepicks' && x.week! >= r.from && x.week! < r.week).map((x) => ({ data: x.data }));
      }
      if (sql.includes("VALUES ('datepicks'")) {
        if (!table.some((x) => x.kind === 'datepicks' && x.week === r.week)) table.push({ kind: 'datepicks', person: null, week: r.week, day: null, data: JSON.parse(r.data) });
        return [];
      }
      if (sql.includes('UPDATE spark_records SET data = jsonb_set')) {
        const row = table.find((x) => x.kind === 'datepicks' && x.week === r.week);
        if (row) row.data = { ...row.data, sentAt: r.at };
        return [];
      }
      if (sql.includes("VALUES ('datevote'")) {
        const row = table.find((x) => x.kind === 'datevote' && x.person === r.person && x.week === r.week && x.day === r.option);
        if (row) row.data = JSON.parse(r.data);
        else table.push({ kind: 'datevote', person: r.person, week: r.week, day: r.option, data: JSON.parse(r.data) });
        return [];
      }
      throw new Error(`unexpected SQL in test: ${sql.slice(0, 80)}`);
    }),
  },
}));
jest.mock('../sparkService', () => ({
  ensureTable: jest.fn().mockResolvedValue(undefined),
  PEOPLE: { ali: { name: 'Ali', email: 'ali@colaberry.com' }, addie: { name: 'Addie', email: 'addie@example.com' } },
}));
jest.mock('../../aiEventService', () => ({ emitAiEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../../config/env', () => ({ env: { jwtSecret: 'test-secret', frontendUrl: 'https://site.example/', emailFrom: 'x@example.com', googleFamilyCalendarId: '' } }));

import { generateWeek, sendWeek, castVote, readVote, voteUrl, VOTERS, MIN_TO_SEND, FAMILY_CALENDAR_SCOPE } from '../datePicksService';
import { dateWindows } from '../datePicksLogic';
import { mondayOf, ctNow, addDays } from '../sparkLogic';

// A week in the future, so every window is still ahead of "today".
const WEEK = addDays(mondayOf(ctNow().date), 14);
const windows = dateWindows(WEEK, []);
const sat = windows.find((w) => w.band === 'weekend')!;
const fri = windows.find((w) => w.band === 'friday')!;
const tue = windows.find((w) => w.band === 'weeknight')!;

function searchReturning(items: Array<{ w: typeof sat; start: string; title: string; cost: number; url: string }>) {
  return jest.fn().mockResolvedValue({
    output: [{ type: 'web_search_call', action: { sources: items.map((i) => ({ url: i.url })) } }],
    output_text: JSON.stringify({ options: items.map((i) => ({ windowId: i.w.id, start: i.start, title: i.title, kind: 'dinner', venue: 'Place, Rowlett', url: i.url, costUsd: i.cost, why: 'Good.' })) }),
  });
}
const FIVE = [
  { w: sat, start: '12:00', title: 'Brunch', cost: 60, url: 'https://a.example/1' },
  { w: sat, start: '15:00', title: 'Couples massage', cost: 220, url: 'https://a.example/2' },
  { w: fri, start: '19:00', title: 'Movie', cost: 40, url: 'https://a.example/3' },
  { w: tue, start: '19:00', title: 'Ice cream', cost: 12, url: 'https://a.example/4' },
  { w: sat, start: '19:00', title: 'Live music', cost: 50, url: 'https://a.example/5' },
];

beforeEach(() => { table.length = 0; });

describe('Phase 1 guard', () => {
  it('votes and email go to Ali only', () => {
    expect(VOTERS).toEqual(['ali']);
  });
});

describe('generateWeek', () => {
  it('stores the five and a second call reuses them without searching again', async () => {
    const create = searchReturning(FIVE);
    const a = await generateWeek(WEEK, { busy: [], create });
    const b = await generateWeek(WEEK, { busy: [], create });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.picks.options).toHaveLength(5);
    expect(b.reused).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(table.filter((x) => x.kind === 'datepicks')).toHaveLength(1);
  });

  it('skips the week, storing nothing, when too few options survive the checks', async () => {
    const unsourced = searchReturning(FIVE.slice(0, 2));
    // Only two candidates: below the minimum to send.
    const r = await generateWeek(WEEK, { busy: [], create: unsourced });
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('only 2 usable') });
    expect(MIN_TO_SEND).toBe(3);
    expect(table).toHaveLength(0);
  });

  it('drops options whose link the search did not return', async () => {
    const create = jest.fn().mockResolvedValue({
      output: [{ type: 'web_search_call', action: { sources: [{ url: 'https://a.example/1' }] } }],
      output_text: JSON.stringify({ options: FIVE.map((i) => ({ windowId: i.w.id, start: i.start, title: i.title, kind: 'dinner', venue: 'Place', url: i.url, costUsd: i.cost, why: 'Good.' })) }),
    });
    const r = await generateWeek(WEEK, { busy: [], create });
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('"unsourced":4') });
  });

  it('a search failure stores nothing', async () => {
    const r = await generateWeek(WEEK, { busy: [], create: jest.fn().mockRejectedValue(new Error('timeout')) });
    expect(r.ok).toBe(false);
    expect(table).toHaveLength(0);
  });
});

describe('sendWeek', () => {
  it('emails once; a second run after success sends nothing', async () => {
    const g = await generateWeek(WEEK, { busy: [], create: searchReturning(FIVE) });
    if (!g.ok) throw new Error('setup');
    const send = jest.fn().mockResolvedValue(true);
    expect((await sendWeek(g.picks, send)).sent).toEqual(['ali']);
    expect(send).toHaveBeenCalledWith('ali@colaberry.com', expect.stringContaining('Date Night Picks'), expect.stringContaining('/api/spark/date-vote?t='));
    const again = await generateWeek(WEEK, { busy: [] });
    if (!again.ok) throw new Error('reuse');
    expect((await sendWeek(again.picks, send)).skipped).toMatch(/already sent/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a failed or blocked send leaves the week unsent so a re-run delivers it', async () => {
    const g = await generateWeek(WEEK, { busy: [], create: searchReturning(FIVE) });
    if (!g.ok) throw new Error('setup');
    expect((await sendWeek(g.picks, jest.fn().mockResolvedValue(false))).sent).toEqual([]);
    const again = await generateWeek(WEEK, { busy: [] });
    if (!again.ok) throw new Error('reuse');
    expect(again.picks.sentAt).toBeUndefined();
  });
});

describe('votes', () => {
  const tokenOf = (url: string) => decodeURIComponent(new URL(url).searchParams.get('t')!);

  it('records a vote, and tapping again replaces it instead of adding a row', async () => {
    const g = await generateWeek(WEEK, { busy: [], create: searchReturning(FIVE) });
    if (!g.ok) throw new Error('setup');
    const id = g.picks.options[0].id;
    const love = tokenOf(voteUrl({ week: WEEK, option: id, person: 'ali', vote: 'love' }));
    const no = tokenOf(voteUrl({ week: WEEK, option: id, person: 'ali', vote: 'no' }));
    expect(await castVote(love)).toMatchObject({ ok: true, vote: 'love' });
    expect(await castVote(love)).toMatchObject({ ok: true, vote: 'love' });
    expect(await castVote(no)).toMatchObject({ ok: true, vote: 'no' });
    const rows = table.filter((x) => x.kind === 'datevote');
    expect(rows).toHaveLength(1);
    expect(rows[0].data.vote).toBe('no');
  });

  it('reading a link (the confirm page) records nothing', async () => {
    const g = await generateWeek(WEEK, { busy: [], create: searchReturning(FIVE) });
    if (!g.ok) throw new Error('setup');
    const t = tokenOf(voteUrl({ week: WEEK, option: g.picks.options[0].id, person: 'ali', vote: 'sure' }));
    expect(await readVote(t)).toMatchObject({ ok: true, vote: 'sure' });
    expect(table.filter((x) => x.kind === 'datevote')).toHaveLength(0);
  });

  it('refuses forged tokens, unknown options and anyone who is not a voter yet', async () => {
    const g = await generateWeek(WEEK, { busy: [], create: searchReturning(FIVE) });
    if (!g.ok) throw new Error('setup');
    expect(await castVote('garbage.token')).toEqual({ ok: false, reason: 'invalid' });
    expect(await castVote(tokenOf(voteUrl({ week: WEEK, option: 'o99', person: 'ali', vote: 'love' })))).toEqual({ ok: false, reason: 'unknown option' });
    expect(await castVote(tokenOf(voteUrl({ week: WEEK, option: g.picks.options[0].id, person: 'addie', vote: 'love' })))).toEqual({ ok: false, reason: 'not a voter' });
    expect(table.filter((x) => x.kind === 'datevote')).toHaveLength(0);
  });
});

describe('family calendar scope', () => {
  it('asks for the full calendar scope, the only one domain-wide delegation allows (readonly fails in prod)', () => {
    expect(FAMILY_CALENDAR_SCOPE).toBe('https://www.googleapis.com/auth/calendar');
  });
});
