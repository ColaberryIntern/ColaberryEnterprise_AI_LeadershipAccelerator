/**
 * 2026-12-22 (Ali: "make sure all this data is also passed into the Synapse E-intake"): the customer file the
 * E-Intake tab reads writes the dossier out like the admin Research tab, not as a key dump, and drops nothing.
 */
import { askText, optionsText, researchSourcesText, researchText } from '../enterpriseClientFileResearch';

const when = (v: unknown) => (v ? `T(${String(v)})` : '');
const asText = (v: unknown) => JSON.stringify(v);

const RESEARCH = {
  summary: 'Family-owned commercial HVAC contractor in Dallas since 1974.',
  industry: 'HVAC', size_signals: '10 to 50 employees', systems: ['Procore', 'Levelset'],
  open_questions: ['How are arrival times recorded?'],
  news: ['Won a hospital retrofit'], ai_trends: [],
  dossier: {
    industry: 'Commercial HVAC', location: 'Dallas, Texas', generated_at: '2026-12-22T20:16:15Z', dropped: 1, cost_usd: 0.2827,
    sources: ['https://kahn.test/about', 'https://peer.test/'],
    sections: {
      profile: [{ text: 'Family owned since 1974.', source: 'https://kahn.test/about' }],
      how_they_work: [{ text: 'Dispatcher tracks calls by hand.', source: 'interview' }],
      competitors: [{ text: 'Peer offers 30 minute ETAs.', source: 'https://peer.test/' }],
      unknowns: [{ text: '2 hour vs 4 hour rules are not public.', source: 'https://kahn.test/about' }],
    },
  },
};

describe('researchText', () => {
  it('writes the summary, at a glance, and every dossier section with numbered sources', () => {
    const t = researchText(RESEARCH, when, asText);
    expect(t).toContain('Family-owned commercial HVAC contractor');
    expect(t).toContain('Industry: Commercial HVAC');
    expect(t).toContain('Location: Dallas, Texas');
    expect(t).toContain('Systems they use: Procore, Levelset');
    expect(t).toContain('Public research: 4 facts from 2 sources, researched T(2026-12-22T20:16:15Z), 1 dropped as unsourced, cost $0.28.');
    expect(t).toContain('### Company profile\n- Family owned since 1974. [1]');
    expect(t).toContain('### How they work today\n- Dispatcher tracks calls by hand. [interview]');
    expect(t).toContain('### Peers and competitors\n- Peer offers 30 minute ETAs. [2]');
    expect(t).not.toContain('sections:');
  });

  it('keeps research keys it does not know (nothing on the record is dropped), and skips empty ones', () => {
    const t = researchText(RESEARCH, when, asText);
    expect(t).toContain('### Other research');
    expect(t).toContain('Won a hospital retrofit');
    expect(t).not.toContain('ai_trends');
  });

  it('says plainly when there is no dossier, and copes with no research at all', () => {
    expect(researchText({ summary: 'Old.' }, when, asText)).toContain('researched before the dossier existed');
    expect(researchText({ summary: 'Failed.', dossier: null }, when, asText)).toContain('could not be done for this run');
    expect(researchText(null, when, asText)).toBe('none');
  });

  it('2026-12-22: says why a dossier is missing and whether the sweep will try again', () => {
    const st = (reason: string, attempts: number) => ({ summary: 'x', dossier: null, dossier_status: { reason, message: 'timeout', attempts } });
    expect(researchText(st('failed', 1), when, asText)).toContain('Public research: not done yet (failed: timeout); the sweep tries again (1 of 3 tries used).');
    expect(researchText(st('failed', 3), when, asText)).toContain('Public research: GAVE UP after 3 tries (failed: timeout).');
    expect(researchText(st('off', 1), when, asText)).toContain('the dossier is switched off');
    expect(researchText(st('failed', 1), when, asText)).not.toContain('dossier_status');
  });

  it('marks a fact whose source is not in the list instead of hiding it (malformed input)', () => {
    const t = researchText({ summary: 'x', dossier: { sources: [], sections: { profile: [{ text: 'Odd.', source: 'ftp://x' }, { text: 'Bare.' }] } } }, when, asText);
    expect(t).toContain('- Odd. [source: ftp://x]');
    expect(t).toContain('- Bare. [no source]');
  });

  it('is the same text when rendered twice (idempotent)', () => {
    expect(researchText(RESEARCH, when, asText)).toBe(researchText(RESEARCH, when, asText));
  });
});

describe('askText and researchSourcesText', () => {
  it('lists what the research could not confirm, then the open questions', () => {
    expect(askText(RESEARCH)).toBe('- 2 hour vs 4 hour rules are not public. [1]\n- How are arrival times recorded? [interview]');
    expect(askText(null)).toBe('');
  });

  it('numbers the sources once each, matching the [n] tags', () => {
    expect(researchSourcesText({ dossier: { sources: ['https://kahn.test/about', 'https://peer.test/', 'https://kahn.test/about'] } }))
      .toBe('1. https://kahn.test/about\n2. https://peer.test/');
    expect(researchSourcesText({ summary: 'no dossier' })).toBe('');
  });
});

describe('optionsText', () => {
  const OPT = { title: 'Response tracking', service: 'Build', what_it_does: 'Tracks calls.', why_this_fits: 'Manual today.', success_measure: 'Every call timed.', first_step: 'Log calls.',
    roi: { hours_low: 624, hours_high: 936, share_low: 40, share_high: 60 } };

  it('writes each option in full with its hours, the first marked recommended', () => {
    const t = optionsText([OPT, { ...OPT, title: 'Invoices', service: 'Guide', roi: null }], 1560);
    expect(t).toContain('### 1. Response tracking [Build] (recommended)');
    expect(t).toContain('Why it fits: Manual today.');
    expect(t).toContain('Hours (internal): 624 to 936 hours back a year, 40 to 60% of the 1,560 hours spent today');
    expect(t).toContain('### 2. Invoices [Guide]\n');
    expect(t.split('Hours (internal)')).toHaveLength(2);
  });

  it('says when the AI gave no hours, and when there are no options (boundary)', () => {
    expect(optionsText([{ ...OPT, roi: { hours_low: null, hours_high: null, share_low: 10, share_high: 20 } }], null)).toContain('no hours given, 10 to 20%');
    expect(optionsText([], 100)).toBe('none');
    expect(optionsText(null, 100)).toBe('none');
  });
});
