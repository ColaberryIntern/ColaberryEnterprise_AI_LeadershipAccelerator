import { listIndustries, opportunityByKey } from '../expressLibrary';
import { EXPRESS_RESULT, type ExpressResult } from '../expressContract';
import { defaultAnnual, MAX_ANSWER_CHARS, MAX_FACT_CHARS, matchAnswer, rankOpportunities } from '../expressMatcher';

const keysOf = (picks: ReturnType<typeof rankOpportunities>) =>
  picks.map((p) => (p.kind === 'custom' ? `custom:${p.text}` : p.opportunity.key));

describe('matchAnswer: every sample answer', () => {
  it.each(listIndustries().map((i) => [i.id, i.sampleAnswer]))('%s: its own industry, the raised problems first', (id, sample) => {
    const result = matchAnswer(sample);
    expect(EXPRESS_RESULT.parse(result)).toEqual(result);
    expect(result.industry_id).toBe(id);
    expect(result.problems.length).toBeGreaterThanOrEqual(1);
    const picks = rankOpportunities(result);
    expect(picks).toHaveLength(3);
    const raised = result.problems.map((p) => p.opportunity_key);
    expect(keysOf(picks).slice(0, raised.length)).toEqual(raised);
    picks.slice(0, raised.length).forEach((p) => expect(p).toMatchObject({ kind: 'library', raised: true }));
  });

  it('reads size, place and the clause each problem was said in', () => {
    const r = matchAnswer(listIndustries()[0].sampleAnswer);
    expect(r).toMatchObject({ industry_id: 'construction', size: '35 employees', place: 'Dallas', custom_problem: null });
    expect(r.problems).toEqual([
      { opportunity_key: 'construction.faster_estimates', quote: 'We have about 35 employees, and we struggle with getting estimates out fast enough and keeping up with customers' },
      { opportunity_key: 'construction.consistent_follow_up', quote: 'We have about 35 employees, and we struggle with getting estimates out fast enough and keeping up with customers' },
    ]);
  });
});

describe('the ranking rule', () => {
  it('keeps the order the visitor raised problems in, not the library order', () => {
    const r = matchAnswer('Our construction crew never follows up on proposals, and estimates are slow too.');
    expect(r.problems.map((p) => p.opportunity_key)).toEqual(['construction.consistent_follow_up', 'construction.faster_estimates']);
    expect(keysOf(rankOpportunities(r))).toEqual(['construction.consistent_follow_up', 'construction.faster_estimates', 'construction.change_order_capture']);
  });

  it('fills the rest by default annual return, highest first', () => {
    const r = matchAnswer('We are a construction company.');
    expect(r.problems).toEqual([]);
    const picks = rankOpportunities(r);
    const values = picks.map((p) => (p.kind === 'library' ? defaultAnnual(p.opportunity) : 0));
    expect([...values].sort((a, b) => b - a)).toEqual(values);
    picks.forEach((p) => expect(p).toMatchObject({ kind: 'library', raised: false, quote: null }));
  });

  it('puts a custom problem first and still shows exactly three', () => {
    const r: ExpressResult = { ...matchAnswer(listIndustries()[0].sampleAnswer), custom_problem: 'Permit tracking across cities' };
    const picks = rankOpportunities(r);
    expect(keysOf(picks)).toEqual(['custom:Permit tracking across cities', 'construction.faster_estimates', 'construction.consistent_follow_up']);
    expect(picks.map((p) => p.rank)).toEqual([1, 2, 3]);
  });

  it('ignores duplicates, unknown keys and keys from another industry', () => {
    const r: ExpressResult = {
      industry_id: 'construction', size: null, place: null, custom_problem: null,
      problems: [
        { opportunity_key: 'healthcare.scheduling', quote: 'scheduling' },
        { opportunity_key: null, quote: 'something else' },
        { opportunity_key: 'construction.change_order_capture', quote: 'change orders' },
        { opportunity_key: 'construction.change_order_capture', quote: 'again' },
      ],
    };
    expect(keysOf(rankOpportunities(r))[0]).toBe('construction.change_order_capture');
    expect(new Set(keysOf(rankOpportunities(r))).size).toBe(3);
    expect(keysOf(rankOpportunities(r)).every((k) => k.startsWith('construction.'))).toBe(true);
  });
});

describe('unknown industry and edge answers', () => {
  it('an unrecognized business uses the general library and claims no industry', () => {
    const r = matchAnswer('We run a small nonprofit choir in Austin with 30 people.');
    expect(r).toMatchObject({ industry_id: 'general', size: '30 people', place: 'Austin', problems: [] });
    expect(keysOf(rankOpportunities(r)).every((k) => k.startsWith('services.'))).toBe(true);
  });

  it('the general library still hears a problem it knows', () => {
    const r = matchAnswer('We run a small nonprofit and our weekly status reports are always late.');
    expect(r.industry_id).toBe('general');
    expect(keysOf(rankOpportunities(r))[0]).toBe('services.project_reporting');
  });

  it.each([['empty', ''], ['spaces only', '   \n\t '], ['punctuation only', '?!.']])('a %s answer returns the general defaults', (_l, answer) => {
    const r = matchAnswer(answer);
    expect(r).toEqual({ industry_id: 'general', size: null, place: null, problems: [], custom_problem: null });
    expect(rankOpportunities(r)).toHaveLength(3);
  });

  it('a very long answer is matched on its first part only and stays inside the contract', () => {
    const long = `${'We build things. '.repeat(200)}Our construction estimates are slow.`;
    expect(long.length).toBeGreaterThan(MAX_ANSWER_CHARS);
    const r = matchAnswer(long);
    expect(() => EXPRESS_RESULT.parse(r)).not.toThrow();
    expect(r.problems).toEqual([]);
  });

  it.each([
    ['a 101-character place', `We are in A${'b'.repeat(100)} with 5 people`, 'place'],
    ['a 128-character size', `1${',1'.repeat(60)} people`, 'size'],
  ])('drops %s instead of breaking the contract', (_l, answer, field) => {
    const r = matchAnswer(answer);
    expect(() => EXPRESS_RESULT.parse(r)).not.toThrow();
    expect(r[field as 'place' | 'size']).toBeNull();
    expect(MAX_FACT_CHARS).toBe(80);
  });

  it('keeps a size or place right at the limit', () => {
    const place = `A${'b'.repeat(MAX_FACT_CHARS - 1)}`;
    expect(matchAnswer(`We are in ${place}.`).place).toBe(place);
  });

  it('is deterministic: the same answer gives the same result', () => {
    const sample = listIndustries()[4].sampleAnswer;
    expect(matchAnswer(sample)).toEqual(matchAnswer(sample));
    expect(rankOpportunities(matchAnswer(sample))).toEqual(rankOpportunities(matchAnswer(sample)));
  });

  it('defaultAnnual is the reference formula at the library rate', () => {
    expect(defaultAnnual(opportunityByKey('construction.faster_estimates')!)).toBeCloseTo(60 * 45 / 60 * 52 * 0.6 * 30, 6);
  });
});
