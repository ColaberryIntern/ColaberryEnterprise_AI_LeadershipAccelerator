import { bidScore, buildDecisionBrief } from '../boardDecisionBrief';
import { toVettedItems } from '../boardVettedBids';

/** The bid decision half of a Brief and the vetted-bid cards (CC-20261201-4x3a, Ali 2026-12-02). */
const counts = (have: number, partial: number, n: number) => ({ have, partial, new: n });

describe('bidScore (pure): four visible parts, unknown parts left out, the AI saying pass caps it', () => {
  it('all known: weighted 45/25/15/15 and banded', () => {
    const s = bidScore({ coveragePct: 100, fitScore: 80, daysLeft: 14, counts: counts(5, 0, 0), verdict: 'pursue' });
    expect(s.score).toBe(95); // (100*45 + 80*25 + 100*15 + 100*15) / 100
    expect(s).toMatchObject({ band: 'go', bandLabel: 'Go for it', confidence: 100 });
    expect(s.parts.map((p) => p.weight).reduce((a, b) => a + b, 0)).toBe(100);
  });
  it('boundaries: 70 is go, 69 look, 50 look, 49 pass; overdue counts as no time', () => {
    expect(bidScore({ coveragePct: 70, fitScore: null, daysLeft: null, counts: null, verdict: null })).toMatchObject({ score: 70, band: 'go' });
    expect(bidScore({ coveragePct: 69, fitScore: null, daysLeft: null, counts: null, verdict: null }).band).toBe('look');
    expect(bidScore({ coveragePct: 50, fitScore: null, daysLeft: null, counts: null, verdict: null }).band).toBe('look');
    expect(bidScore({ coveragePct: 49, fitScore: null, daysLeft: null, counts: null, verdict: null }).band).toBe('pass');
    expect(bidScore({ coveragePct: null, fitScore: null, daysLeft: -3, counts: null, verdict: null })).toMatchObject({ score: 0, band: 'pass' });
  });
  it('nothing known: no score, confidence 0; partial knowledge shows its confidence', () => {
    expect(bidScore({ coveragePct: null, fitScore: null, daysLeft: null, counts: null, verdict: null })).toMatchObject({ score: null, band: null, confidence: 0 });
    expect(bidScore({ coveragePct: null, fitScore: 60, daysLeft: null, counts: null, verdict: null })).toMatchObject({ score: 60, confidence: 25 });
  });
  it('gaps cost 25 each and partials 8 (floored at 0); a pass verdict caps at 40', () => {
    const g = bidScore({ coveragePct: null, fitScore: null, daysLeft: null, counts: counts(1, 2, 2), verdict: null });
    expect(g.score).toBe(34);
    expect(bidScore({ coveragePct: null, fitScore: null, daysLeft: null, counts: counts(0, 0, 9), verdict: null }).score).toBe(0);
    expect(bidScore({ coveragePct: 100, fitScore: 100, daysLeft: 30, counts: counts(3, 0, 0), verdict: 'pass' }).score).toBe(40);
  });
});

describe('buildDecisionBrief (pure)', () => {
  const view = {
    status: 'completed', verdict: 'pursue', reason: 'Matches LMS work', quote: 'shall provide an LMS', coveragePct: 80,
    summary: { whatTheyWant: 'An LMS for 2,500 members', whatWedBuild: 'A hosted LMS' },
    fit: { capabilities: [
      { name: 'LMS', assessment: 'have', why: 'core' }, { name: 'Data migration', assessment: 'partial', why: 'records' },
      { name: 'On-site training', assessment: 'new', why: 'in person' }, { name: '', assessment: 'have' }, { name: 'Bad', assessment: 'maybe' }] },
    questions: { questions: [{ question: 'Which SSO?', ambiguity: 'connect to their system' }, { question: '' }] },
    opportunity: { fitScore: 70, estimatedValue: 250000, valueBasis: 'published_ceiling', category: 'IT Services', sourceUrl: 'https://bonfire/x' },
    extraction: { candidates: [1, 2, 3] },
  };
  it('paints the whole picture: call, score, what they want, capabilities, risks, questions, value, next steps', () => {
    const d = buildDecisionBrief({ view, daysLeft: 3, openUrl: 'https://enterprise/ws' });
    expect(d).toMatchObject({ verdict: 'pursue', headline: 'AI recommends bidding: 80% of the needed capabilities match.', fitScore: 70,
      estimatedValue: 250000, valueNote: 'published ceiling', category: 'IT Services', whatTheyWant: 'An LMS for 2,500 members',
      counts: { have: 1, partial: 1, new: 1 }, requirementsCount: 3, hasVetting: true, sourceUrl: 'https://bonfire/x', openUrl: 'https://enterprise/ws' });
    expect(d.capabilities.map((c) => c.name)).toEqual(['LMS', 'Data migration', 'On-site training']);
    expect(d.risks).toEqual(['Lacking: On-site training', 'Partly have: Data migration']);
    expect(d.questions).toEqual([{ question: 'Which SSO?', about: 'connect to their system' }]);
    expect(d.nextSteps.join(' | ')).toMatch(/1 capability gap .*1 clarifying question.*Only 3 days left.*approve it in the workspace/);
    expect(d.bidScore.score).not.toBeNull();
  });
  it('the feed record wins over the vetting snapshot; a non-https link is dropped; unknown value says so', () => {
    const d = buildDecisionBrief({ view: { ...view, opportunity: { fitScore: 10, sourceUrl: 'http://x' } }, opportunity: { fitScore: 90 }, daysLeft: null, openUrl: null });
    expect(d).toMatchObject({ fitScore: 90, sourceUrl: null, estimatedValue: null, valueNote: 'no value published' });
  });
  it('no vetting yet, still reading, pass and inconclusive each say so in one line', () => {
    expect(buildDecisionBrief({ view: null, daysLeft: null, openUrl: null })).toMatchObject({ hasVetting: false, verdict: null,
      headline: expect.stringMatching(/^Not vetted yet/), capabilities: [], questions: [], requirementsCount: null, bidScore: { score: null } });
    expect(buildDecisionBrief({ view: { status: 'running' }, daysLeft: null, openUrl: null }).headline).toMatch(/still reading/);
    expect(buildDecisionBrief({ view: { status: 'completed', verdict: 'pass' }, daysLeft: null, openUrl: null }).headline).toMatch(/passing/);
    expect(buildDecisionBrief({ view: { status: 'completed', verdict: 'inconclusive' }, daysLeft: null, openUrl: null }).headline).toMatch(/could not decide/);
  });
  it('bounds: long text is cut, at most 40 capabilities and 15 questions', () => {
    const many = { status: 'completed', verdict: 'pursue', reason: 'r'.repeat(5000),
      fit: { capabilities: Array.from({ length: 60 }, (_, i) => ({ name: `C${i}`, assessment: 'have', why: '' })) },
      questions: { questions: Array.from({ length: 30 }, (_, i) => ({ question: `Q${i}` })) } };
    const d = buildDecisionBrief({ view: many, daysLeft: null, openUrl: null });
    expect(d.reason).toHaveLength(1500);
    expect(d.capabilities).toHaveLength(40);
    expect(d.questions).toHaveLength(15);
  });
  it('is deterministic: same input, same brief', () => {
    expect(buildDecisionBrief({ view, daysLeft: 9, openUrl: null })).toEqual(buildDecisionBrief({ view, daysLeft: 9, openUrl: null }));
  });
});

describe('toVettedItems (pure): only vetted rows, soonest first, https links only', () => {
  const row = (uuid: string, stage: string, closeDate: string | null, extra: Record<string, unknown> = {}) => ({
    opportunity: { uuid, title: `T ${uuid}`, agency: 'A', closeDate, fitScore: 75, estimatedValue: null, sourceUrl: 'https://b/x', ...extra },
    stage, vetting: { status: 'completed', verdict: 'pursue', reason: '  why  ', quote: null, coveragePct: 90, errorClass: null, opportunity: null }, fromSnapshot: false,
  }) as any;
  const daysUntil = (d: string | null | undefined) => (d ? Number(d) : null);
  it('filters, maps and sorts (unknown date last)', () => {
    const out = toVettedItems([row('a', 'vetted', null), row('b', 'to_read', '1'), row('c', 'vetted', '9'), row('d', 'vetted', '2', { sourceUrl: 'http://no' })],
      '2026-12-02', (u) => `https://q/${u}`, daysUntil, (d) => d != null && d <= 5);
    expect(out.map((o) => o.id)).toEqual(['d', 'c', 'a']);
    expect(out[0]).toMatchObject({ priority: true, sourceUrl: null, openUrl: 'https://q/d', reason: 'why', coveragePct: 90, fitScore: 75 });
    expect(out[1]).toMatchObject({ priority: false, sourceUrl: 'https://b/x' });
  });
  it('empty in, empty out', () => { expect(toVettedItems([], '2026-12-02', () => '', daysUntil, () => false)).toEqual([]); });
});
