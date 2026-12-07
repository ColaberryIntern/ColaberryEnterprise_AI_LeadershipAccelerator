/**
 * Enterprise cold trace + continue-after-hold (2026-12-07, session CC-20261125-k4vd).
 */
import { coldInputsTrace, holdAndContinue } from '../enterpriseColdTrace';
import { resolveIndustry } from '../enterpriseColdIndustry';
import { screenEnterpriseColdDraft } from '../enterpriseColdProfile';

const PLAYBOOK = [
  { key: 'higher_ed', label: 'education', match: ['higher education'], examples: ['admissions inquiries'], case_study_industries: ['education'] },
  { key: 'other', label: 'their industry', match: [], examples: ['re-keying'] },
];

function ctx(industry: string, loaded = true): any {
  const ind = resolveIndustry(industry, PLAYBOOK);
  return {
    lead: { industry },
    campaign: loaded ? { enterpriseCold: { seriesSubjects: ['a', 'b'], industry: ind, caseStudies: [{ slug: 'every-lead', title: 't', summary: 's', industry: 'Education', url: 'u', sameIndustry: true }] } } : {},
  };
}

describe('coldInputsTrace', () => {
  it('records the industry as stored, the entry it matched, the stories offered and subjects seen', () => {
    expect(coldInputsTrace(ctx('higher education'))).toEqual({
      lead_industry: 'higher education', industry_key: 'higher_ed', industry_matched: true,
      case_studies: [{ slug: 'every-lead', industry: 'Education', same_industry: true }], subjects_seen: 2,
    });
  });
  it('an unmatched industry is recorded as the other entry, not matched', () => {
    expect(coldInputsTrace(ctx('research'))).toMatchObject({ industry_key: 'other', industry_matched: false, lead_industry: 'research' });
  });
  it('null when the inputs were not loaded (so a missing trace is visible, not faked)', () => {
    expect(coldInputsTrace(ctx('x', false))).toBeNull();
    expect(coldInputsTrace(null)).toBeNull();
  });
});

describe('case-study outcome claims', () => {
  const url = 'https://enterprise.colaberry.ai/stories/a';
  const body = (s: string) => `<p>Hi Priya,</p><p>${Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')} ${s} <a href="${url}">story</a></p><p>Worth a look?</p>`;
  const screen = (s: string, required = [url]) => screenEnterpriseColdDraft({ subject: 'x', body: body(s), links: [url], requiredOneOf: required });
  it('rejects outcomes the story does not state, from the live run', () => {
    expect(screen('improving their process significantly.').join()).toMatch(/claims an outcome/);
    expect(screen('which saved time for the team.').join()).toMatch(/claims an outcome/);
  });
  it('the problem and what was built are fine', () => {
    expect(screen('an admissions team lost calls, so a recovery job was built.')).toEqual([]);
  });
  it('only checked on case-study steps', () => {
    expect(screen('improving reporting', [])).toEqual([]);
  });
});

describe('holdAndContinue', () => {
  const action = { id: 'a1', lead_id: 7, step_index: 2 };
  it('cancels the held email, then schedules the next step', async () => {
    const order: string[] = [];
    const cancel = jest.fn(async () => { order.push('cancel'); });
    const scheduleNext = jest.fn(async () => { order.push('next'); return { step_index: 3, scheduled_for: new Date() }; });
    const next = await holdAndContinue(action, ['p'], { cancel, scheduleNext, log: () => {} });
    expect(order).toEqual(['cancel', 'next']);
    expect(cancel).toHaveBeenCalledWith(action, 'enterprise_cold_copy_held', { problems: ['p'] });
    expect(next?.step_index).toBe(3);
  });
  it('the last step: nothing to schedule, returns null (the exit sweep finishes the chapter)', async () => {
    const next = await holdAndContinue(action, ['p'], { cancel: jest.fn(async () => {}), scheduleNext: jest.fn(async () => null), log: () => {} });
    expect(next).toBeNull();
  });
  it('a failed schedule is logged with error_class and never throws', async () => {
    const lines: string[] = [];
    const next = await holdAndContinue(action, ['p'], {
      cancel: jest.fn(async () => {}),
      scheduleNext: jest.fn(async () => { const e = new Error('db down'); e.name = 'ConnectionError'; throw e; }),
      log: (l) => lines.push(l),
    });
    expect(next).toBeNull();
    expect(JSON.parse(lines[0])).toMatchObject({ event: 'held_step_continue_failed', error_class: 'ConnectionError' });
  });
  it('replaying the same hold twice asks to schedule twice; scheduleNextStep itself refuses a duplicate', async () => {
    const scheduleNext = jest.fn().mockResolvedValueOnce({ step_index: 3, scheduled_for: new Date() }).mockResolvedValueOnce(null);
    await holdAndContinue(action, ['p'], { cancel: jest.fn(async () => {}), scheduleNext, log: () => {} });
    expect(await holdAndContinue(action, ['p'], { cancel: jest.fn(async () => {}), scheduleNext, log: () => {} })).toBeNull();
  });
});
