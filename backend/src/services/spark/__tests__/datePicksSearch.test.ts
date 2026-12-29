jest.mock('../../aiEventService', () => ({ emitAiEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../openaiInstrumented', () => ({ getInstrumentedOpenAI: jest.fn(() => { throw new Error('tests must inject create'); }) }));

import { parseCandidates, searchDateOptions, searchPrompt } from '../datePicksSearch';
import { dateWindows } from '../datePicksLogic';

const MON = '2027-01-04';
const windows = dateWindows(MON, []);
const sat = windows.find((w) => w.band === 'weekend')!;

const answer = (options: unknown[]) => JSON.stringify({ options });
const good = { windowId: sat.id, start: '14:00', title: 'Couples massage — 60 min', kind: 'massage', venue: 'A Spa, Rowlett', url: 'https://spa.example.com/couples', costUsd: 210.4, why: 'Relaxing.' };

describe('parseCandidates', () => {
  it('reads good items, drops malformed ones, and keeps going', () => {
    const r = parseCandidates(`Here you go: ${answer([good, { title: 'no url' }, { ...good, start: '2pm' }])}`, windows);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 'o1', band: 'weekend', date: sat.date, costUsd: 210, title: 'Couples massage - 60 min' });
  });
  it('returns nothing for text without JSON, broken JSON or the wrong shape', () => {
    expect(parseCandidates('no json here', windows)).toEqual([]);
    expect(parseCandidates('{"options": [', windows)).toEqual([]);
    expect(parseCandidates('{"items": []}', windows)).toEqual([]);
    expect(parseCandidates('', windows)).toEqual([]);
  });
  it('maps an unknown kind to other instead of dropping the option', () => {
    expect(parseCandidates(answer([{ ...good, kind: 'karaoke' }]), windows)[0].kind).toBe('other');
  });
});

describe('searchPrompt', () => {
  it('lists every window and the avoid list', () => {
    const p = searchPrompt(windows, ['Old Movie']);
    for (const w of windows) expect(p).toContain(w.id);
    expect(p).toContain('Old Movie');
  });
});

describe('searchDateOptions', () => {
  it('returns candidates and only the URLs the search really returned', async () => {
    const create = jest.fn().mockResolvedValue({
      output: [
        { type: 'web_search_call', action: { sources: [{ url: 'https://spa.example.com/couples?utm=x' }] } },
        { type: 'message', content: [{ annotations: [{ type: 'url_citation', url: 'https://www.theater.example.com/showtimes/' }] }] },
      ],
      output_text: answer([good]),
    });
    const r = await searchDateOptions(windows, [], create);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates).toHaveLength(1);
    expect([...r.sourced].sort()).toEqual(['spa.example.com/couples', 'theater.example.com/showtimes']);
    const body = create.mock.calls[0][0];
    expect(body.tools[0].type).toBe('web_search');
    expect(body.max_tool_calls).toBeGreaterThan(0);
  });

  it('fails closed when the call throws, the answer is empty, or there are no windows', async () => {
    expect(await searchDateOptions(windows, [], jest.fn().mockRejectedValue(new Error('429 rate limited')))).toEqual({ ok: false, reason: expect.stringContaining('429') });
    expect(await searchDateOptions(windows, [], jest.fn().mockResolvedValue({ output: [], output_text: 'sorry' }))).toEqual({ ok: false, reason: expect.stringContaining('no readable') });
    const never = jest.fn();
    expect(await searchDateOptions([], [], never)).toEqual({ ok: false, reason: 'no free windows this week' });
    expect(never).not.toHaveBeenCalled();
  });
});
