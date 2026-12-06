import { publicReason } from '../scoreReasonPublic';
import { scoreBudget, scoreSpeed } from '../scoreOpportunity';
import { scoreCardPage } from '../marketplaceScoreCard';

/** MK2.6 fix (CC-20261206-ab28): Basecamp copies keep our band, never the job's budget figure or proposal count. */
const NOW = new Date('2026-12-06T15:00:00.000Z');
const budget = (budgetType: 'fixed' | 'hourly', amount: number) =>
  scoreBudget({ budgetType, budgetMin: amount, budgetMax: amount } as Parameters<typeof scoreBudget>[0]).line.reason;
const speed = (proposalsCount: number | null) =>
  scoreSpeed({ postedAt: null, proposalsCount } as Parameters<typeof scoreSpeed>[0], NOW).reason;

describe('publicReason keeps the band and drops the figure', () => {
  it.each([
    ['fixed', 9000, 'Fixed budget, 5,000 or more'],
    ['fixed', 3000, 'Fixed budget, 2,500 to 4,999'],
    ['fixed', 1000, 'Fixed budget, 1,000 to 2,499'],
    ['fixed', 400, 'Fixed budget under our 1,000 floor: auto-reject'],
    ['hourly', 120, 'Hourly rate, 75 or more an hour'],
    ['hourly', 20.5, 'Hourly rate, under 35 an hour'],
  ] as const)('%s %d', (type, amount, want) => {
    const out = publicReason('budget', budget(type, amount));
    expect(out).toBe(want);
    expect(out).not.toMatch(/\$/);
  });

  it('budget not stated is unchanged', () => {
    expect(publicReason('budget', budget('fixed', NaN))).toBe('Budget not stated');
  });

  it.each([[0, 'under 10'], [9, 'under 10'], [10, '10 to 19'], [19, '10 to 19'], [20, '20 or more'], [137, '20 or more']])(
    '%d proposals becomes a band', (n, band) => {
      const out = publicReason('speed_competition', speed(n));
      expect(out).toContain(`proposals ${band}`);
      expect(out).not.toMatch(/\d proposals/); // the count itself never survives
    });

  it('unknown proposals and the other factors pass through', () => {
    expect(publicReason('speed_competition', speed(null))).toBe('posted time unknown 4, proposals unknown 2.5');
    expect(publicReason('client_quality', 'payment verified 6, spent 10K+ 4')).toBe('payment verified 6, spent 10K+ 4');
    expect(publicReason('service_fit', 'strong match: RAG chatbot (Matches on keywords: rag)')).toBe('strong match: RAG chatbot (Matches on keywords: rag)');
  });

  it('the final guard removes any money amount from an unknown shape, on any factor', () => {
    for (const r of ['Fixed $6,000', 'about $12.50/hr', 'between $1,000 and $2,000']) expect(publicReason('anything', r)).not.toMatch(/\$|\d/);
  });

  it('empty, null and non-string input never throw', () => {
    expect(publicReason('budget', null)).toBe('');
    expect(publicReason(undefined, 42)).toBe('42');
  });

  it('is idempotent: applying it twice gives the same text', () => {
    for (const r of [budget('fixed', 9000), speed(7), budget('fixed', 400)]) {
      expect(publicReason('budget', publicReason('budget', r))).toBe(publicReason('budget', r));
    }
  });
});

describe('the score card PDF (posted to Basecamp)', () => {
  it('shows our bands, not the job budget or proposal count', () => {
    const html = scoreCardPage({
      source: 'upwork', sourceJobId: '~0TEST', score: 51, band: 'look',
      scoreBreakdown: [
        { factor: 'budget', points: 20, max: 20, reason: budget('fixed', 9000) },
        { factor: 'speed_competition', points: 7, max: 15, reason: speed(7) },
      ],
    }, NOW).html;
    expect(html).toContain('Fixed budget, 5,000 or more');
    expect(html).toContain('proposals under 10');
    expect(html).not.toMatch(/9,000|\$9|7 proposals/);
  });
});
