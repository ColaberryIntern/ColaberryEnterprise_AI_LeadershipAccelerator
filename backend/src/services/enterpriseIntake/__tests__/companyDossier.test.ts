/**
 * companyDossier (2026-12-22): the public research on a prospect, with a source for every fact.
 * The guarantees under test: a fact survives only with a source the search actually returned (or
 * "interview"); a malformed answer degrades instead of failing; the switch and the daily cap refuse
 * before any spend; a failed call returns a reason and never throws. OpenAI is never reached here.
 */
jest.mock('../../openaiInstrumented', () => ({ getInstrumentedOpenAI: () => { throw new Error('tests never reach OpenAI'); } }));
const mockEmit = jest.fn(async () => undefined);
jest.mock('../../aiEventService', () => ({ emitAiEvent: (...a: unknown[]) => (mockEmit as any)(...a) }));

/* eslint-disable import/first */
import {
  buildDossier, dossierForPrompt, dossierPrompt, factCount, keepSourced, parseAnswer, searchedUrls, urlKey, DossierInput,
} from '../companyDossier';
/* eslint-enable import/first */

const INPUT: DossierInput = {
  company: 'W.T. Kenney Company', website: 'https://www.wtkenney.com/', department: 'Operations',
  process: 'Change orders', interview: ['[current_workflow] Phone calls, texts and paper.'],
};

/** A Responses API answer: one search that returned two pages, and the model's JSON. */
function response(json: unknown, sources = ['https://www.wtkenney.com/about/', 'https://trade.example/painters?utm=x']) {
  return {
    output: [
      { type: 'web_search_call', action: { type: 'search', query: 'q', sources: sources.map((url) => ({ type: 'url', url })) } },
      { type: 'message', content: [{ type: 'output_text', text: '', annotations: [{ type: 'url_citation', url: 'https://cited.example/story' }] }] },
    ],
    output_text: typeof json === 'string' ? json : JSON.stringify(json),
    usage: { input_tokens: 20000, output_tokens: 3000 },
  };
}

const ANSWER = {
  industry: 'Commercial painting', location: 'Arlington, MA',
  sections: {
    profile: [
      { text: 'Commercial and institutional painting across New England.', source: 'https://wtkenney.com/about' },
      { text: 'Founded in 1958 and family owned.', source: 'https://made-up.example/kenney' },
    ],
    how_they_work: [{ text: 'T and M tickets are paper.', source: 'interview' }],
    industry_problem: [{ text: 'Unsigned extra work is the usual cause of unpaid change orders.', source: 'https://cited.example/story' }],
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.ENTERPRISE_DOSSIER_ENABLED;
  delete process.env.ENTERPRISE_DOSSIER_DAILY_MAX;
});

describe('sources', () => {
  it('compares pages by host and path: www, trailing slash, query and case do not matter', () => {
    expect(urlKey('https://www.WTKenney.com/About/?x=1')).toBe(urlKey('http://wtkenney.com/about'));
    expect(urlKey('javascript:alert(1)')).toBeNull();
    expect(urlKey('not a url')).toBeNull();
  });

  it('collects the pages the search returned and the answer cited, nothing else', () => {
    expect(searchedUrls(response(ANSWER)).sort()).toEqual(['https://cited.example/story', 'https://trade.example/painters?utm=x', 'https://www.wtkenney.com/about/'].sort());
    expect(searchedUrls({})).toEqual([]);
  });

  it('keeps interview facts and searched pages, drops a URL nobody searched, and cites the real URL', () => {
    const parsed = parseAnswer(JSON.stringify(ANSWER))!;
    const kept = keepSourced(parsed.sections, searchedUrls(response(ANSWER)));
    expect(kept.dropped).toBe(1);
    expect(kept.sections.profile).toEqual([{ text: 'Commercial and institutional painting across New England.', source: 'https://www.wtkenney.com/about/' }]);
    expect(kept.sections.how_they_work).toEqual([{ text: 'T and M tickets are paper.', source: 'interview' }]);
    expect(kept.used.sort()).toEqual(['https://cited.example/story', 'https://www.wtkenney.com/about/']);
  });

  it('with no searched pages at all, keeps only what the client told us (fails closed)', () => {
    const kept = keepSourced(parseAnswer(JSON.stringify(ANSWER))!.sections, []);
    expect(factCount(kept)).toBe(1);
    expect(kept.dropped).toBe(3);
  });

  it('turns long dashes plain, since the dossier text flows into the brief', () => {
    const kept = keepSourced({ unknowns: [{ text: 'Size \u2014 not found', source: 'interview' }] }, []);
    expect(kept.sections.unknowns![0].text).toBe('Size - not found');
  });
});

describe('reading the answer', () => {
  it('finds the JSON inside prose and drops malformed facts one by one, not the whole answer', () => {
    const raw = `Here you go:\n${JSON.stringify({ ...ANSWER, sections: { ...ANSWER.sections, competitors: [{ text: 'x' }, 'junk', { text: 'Peer Painting Co. works in Boston.', source: 'interview' }] } })}`;
    const parsed = parseAnswer(raw)!;
    expect(parsed.sections.competitors).toEqual([{ text: 'Peer Painting Co. works in Boston.', source: 'interview' }]);
  });

  it('cuts a long section to 10 facts and fills missing fields', () => {
    const many = Array.from({ length: 14 }, (_, n) => ({ text: `Fact number ${n}.`, source: 'interview' }));
    const parsed = parseAnswer(JSON.stringify({ sections: { profile: many } }))!;
    expect(parsed.sections.profile).toHaveLength(10);
    expect(parsed.industry).toBe('not stated');
    expect(parsed.sections.unknowns).toEqual([]);
  });

  it('returns null for no JSON, broken JSON, or an empty answer', () => {
    expect(parseAnswer('I could not find anything.')).toBeNull();
    expect(parseAnswer('{"sections": ')).toBeNull();
    expect(parseAnswer('')).toBeNull();
  });
});

describe('the call', () => {
  const create = jest.fn();
  const usedToday = jest.fn(async () => 0);

  it('builds a sourced dossier, asks for the search sources, and records the cost', async () => {
    create.mockResolvedValue(response(ANSWER));
    const out = await buildDossier(INPUT, { usedToday, create });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.dossier.industry).toBe('Commercial painting');
    expect(factCount(out.dossier)).toBe(3);
    expect(out.dossier.dropped).toBe(1);
    expect(out.dossier.cost_usd).toBeGreaterThan(0);
    const body = create.mock.calls[0][0];
    expect(body.include).toEqual(['web_search_call.action.sources']);
    expect(body.tools).toEqual([expect.objectContaining({ type: 'web_search' })]);
    expect(body.max_tool_calls).toBeLessThanOrEqual(12);
    expect(mockEmit).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'success', workflow_id: 'enterprise_company_dossier' }));
  });

  it('is off when switched off, and refuses at the daily cap, both before any call', async () => {
    process.env.ENTERPRISE_DOSSIER_ENABLED = 'false';
    expect(await buildDossier(INPUT, { usedToday, create })).toEqual(expect.objectContaining({ ok: false, reason: 'off' }));
    delete process.env.ENTERPRISE_DOSSIER_ENABLED;
    process.env.ENTERPRISE_DOSSIER_DAILY_MAX = '3';
    expect(await buildDossier(INPUT, { usedToday: async () => 3, create })).toEqual(expect.objectContaining({ ok: false, reason: 'daily_cap' }));
    expect(create).not.toHaveBeenCalled();
  });

  it('returns a reason instead of throwing when the API fails or the answer is unreadable', async () => {
    create.mockRejectedValueOnce(new Error('Request timed out'));
    expect(await buildDossier(INPUT, { usedToday, create })).toEqual({ ok: false, reason: 'failed', message: 'Request timed out' });
    expect(mockEmit).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failure' }));
    create.mockResolvedValueOnce(response('no json here'));
    expect(await buildDossier(INPUT, { usedToday, create })).toEqual(expect.objectContaining({ ok: false, reason: 'unreadable' }));
  });

  it('is repeatable: the same answer gives the same dossier apart from its timestamp', async () => {
    create.mockResolvedValue(response(ANSWER));
    const a = await buildDossier(INPUT, { usedToday, create });
    const b = await buildDossier(INPUT, { usedToday, create });
    const strip = (o: any) => ({ ...o.dossier, generated_at: '' });
    expect(strip(a)).toEqual(strip(b));
  });
});

describe('the prompt', () => {
  it('names the company, the site, the interview and every section, and asks for one source per fact', () => {
    const p = dossierPrompt(INPUT);
    expect(p).toContain('"W.T. Kenney Company"');
    expect(p).toContain('If it cannot be opened, find what other public pages say about them');
    expect(p).toContain('- [current_workflow] Phone calls, texts and paper.');
    for (const key of ['profile', 'customers_and_work', 'how_they_work', 'industry_problem', 'ai_in_industry', 'competitors', 'unknowns']) expect(p).toContain(key);
    expect(p).toMatch(/ONE source/);
  });

  it('renders for the research model with the source kind, and says so plainly when there is none', () => {
    expect(dossierForPrompt(null)).toBe('No public research could be done.');
    const text = dossierForPrompt({
      industry: 'Painting', location: 'MA', sources: [], dropped: 0, model: 'm', cost_usd: 0, generated_at: '',
      sections: { profile: [{ text: 'Paints hospitals.', source: 'https://x.example' }], how_they_work: [{ text: 'Paper tickets.', source: 'interview' }] },
    });
    expect(text).toContain('The company:\n- Paints hospitals. (public source)');
    expect(text).toContain('- Paper tickets. (interview)');
    expect(text).not.toContain('Peers and competitors');
  });
});
