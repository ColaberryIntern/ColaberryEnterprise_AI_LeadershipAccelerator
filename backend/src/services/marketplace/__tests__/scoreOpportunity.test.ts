/** MK1.5 scorer: one test per row of the spec section 4 table, the bands, the floor, and determinism. Fake data only. */
import { scoreOpportunity, scoreBudget, scoreClient, scoreSpeed, bandFor, type ScorableOpportunity, type ScoringService } from '../scoreOpportunity';

const NOW = new Date('2026-12-06T12:00:00Z');
const H = 3_600_000;
const SVC = '11111111-1111-4111-8111-111111111111';
const SVC2 = '22222222-2222-4222-8222-222222222222';
const CS = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

// Ten keywords all present in the job text -> matcher score 10 -> strong.
const TEN = ['agent', 'intake', 'clinic', 'llm', 'rag', 'python', 'twilio', 'booking', 'voice', 'patients'];
const strongSvc: ScoringService = { id: SVC, name: 'AI Agents', keywords: TEN, demoUrl: 'https://demo.example.com' };
const base: ScorableOpportunity = {
  title: 'AI intake agent for a clinic', description: 'voice booking for patients with an llm and rag in python over twilio',
  skills: ['Python'], budgetType: 'fixed', budgetMin: 8000, budgetMax: 8000,
  client: { payment_verified: true, total_spent: 20000, hire_rate: 70, reviews: 4.8 },
  proposalsCount: 3, postedAt: new Date(NOW.getTime() - H),
};
const pts = (s: ReturnType<typeof scoreOpportunity>, f: string) => s.breakdown.find((l) => l.factor === f)!.points;

describe('happy path', () => {
  // Spec section 4 labels speed and competition "15" but its rules top out at 8 + 5 = 13, so the best possible
  // score is 98. The rules are implemented as written; the gap is logged for Ali (MK1.5 decision 4).
  it('a strong-fit $8,000 job with proof, a good client and fresh posting scores go (98, the maximum the rules allow)', () => {
    const s = scoreOpportunity(base, [strongSvc], { [SVC]: [CS] }, NOW);
    expect(s).toMatchObject({ score: 98, band: 'go', rejected: false, matchedServiceIds: [SVC], matchedCaseStudyIds: [CS] });
    expect(s.breakdown.map((l) => [l.factor, l.points, l.max])).toEqual([
      ['service_fit', 35, 35], ['budget', 20, 20], ['client_quality', 15, 15], ['proof_ready', 15, 15], ['speed_competition', 13, 15],
    ]);
  });
});

describe('service fit (35): strong 35 / moderate 20 / weak 8 / none 0', () => {
  it.each([[10, 35], [3, 20], [1, 8]])('%i matching keywords -> %i', (n, expected) => {
    const svc = { id: SVC, name: 'S', keywords: TEN.slice(0, n) };
    expect(pts(scoreOpportunity(base, [svc], {}, NOW), 'service_fit')).toBe(expected);
  });
  it('no overlap -> 0', () => {
    expect(pts(scoreOpportunity(base, [{ id: SVC, name: 'S', keywords: ['payroll'] }], {}, NOW), 'service_fit')).toBe(0);
  });
  it('failure: an empty catalog gives fit 0 and proof 0, and still scores', () => {
    const s = scoreOpportunity(base, [], {}, NOW);
    expect(pts(s, 'service_fit')).toBe(0);
    expect(s.breakdown[0].reason).toBe('Catalog is empty');
    expect(s.score).toBe(0 + 20 + 15 + 0 + 13);
  });
});

describe('budget (20)', () => {
  const b = (budgetType: string, amount: number | null) => scoreBudget({ title: 't', budgetType, budgetMin: amount, budgetMax: amount });
  it.each([
    [5000, 20, false], [4999, 10, false], [2500, 10, false], [2499, 4, false], [1000, 4, false], [999, 0, true],
  ])('fixed $%i -> %i (rejected %p)', (amount, points, rejected) => {
    expect(b('fixed', amount)).toMatchObject({ line: { points }, rejected });
  });
  it.each([[75, 20], [74, 12], [50, 12], [49, 6], [35, 6], [34, 0]])('hourly max $%i/hr -> %i', (rate, points) => {
    expect(b('hourly', rate)).toMatchObject({ line: { points }, rejected: false });
  });
  it.each([['unknown', null], ['fixed', null], ['hourly', null]])('unknown budget (%s, %p) -> 6', (type, amount) => {
    expect(b(type, amount).line.points).toBe(6);
  });
  it('uses the max of a range (fixed 3,000 to 6,000 -> 20)', () => {
    expect(scoreBudget({ title: 't', budgetType: 'fixed', budgetMin: 3000, budgetMax: 6000 }).line.points).toBe(20);
  });
  it('$999 fixed is rejected regardless of other points (band pass even when the score is high)', () => {
    const s = scoreOpportunity({ ...base, budgetMin: 999, budgetMax: 999 }, [strongSvc], { [SVC]: [CS] }, NOW);
    expect(s.score).toBeGreaterThanOrEqual(70);
    expect(s).toMatchObject({ rejected: true, band: 'pass' });
  });
});

describe('client quality (15)', () => {
  it.each([
    [{ payment_verified: true }, 6], [{ total_spent: 10000 }, 4], [{ total_spent: 9999 }, 2], [{ total_spent: 1000 }, 2],
    [{ total_spent: 999 }, 0], [{ hire_rate: 50 }, 3], [{ hire_rate: 49 }, 0], [{ reviews: 4.5 }, 2], [{ reviews: 4.4 }, 0],
    [{ payment_verified: false }, 0],
  ])('%p -> %i', (client, points) => {
    expect(scoreClient(client).points).toBe(points);
  });
  it('missing client data gives 0, never an error', () => {
    expect(scoreClient(null)).toMatchObject({ points: 0, reason: 'No client data' });
    expect(scoreClient(undefined).points).toBe(0);
    expect(() => scoreOpportunity({ title: 'x' }, [], {}, NOW)).not.toThrow();
  });
});

describe('proof ready (15)', () => {
  it('a confirmed case study on the matched service -> 10; plus a demo -> 15', () => {
    const noDemo = { ...strongSvc, demoUrl: null };
    expect(pts(scoreOpportunity(base, [noDemo], { [SVC]: [CS] }, NOW), 'proof_ready')).toBe(10);
    expect(pts(scoreOpportunity(base, [strongSvc], { [SVC]: [CS] }, NOW), 'proof_ready')).toBe(15);
  });
  it('a demo only -> 5; nothing -> 0; proof on an UNmatched service does not count', () => {
    expect(pts(scoreOpportunity(base, [strongSvc], {}, NOW), 'proof_ready')).toBe(5);
    const bare = { ...strongSvc, demoUrl: null };
    const other = { id: SVC2, name: 'Unrelated', keywords: ['payroll'], demoUrl: 'https://x.example.com' };
    expect(pts(scoreOpportunity(base, [bare, other], { [SVC2]: [CS] }, NOW), 'proof_ready')).toBe(0);
  });
  it('the best single matched service counts (a demo on one and a case study on another do not add up)', () => {
    const a = { id: SVC, name: 'A', keywords: TEN.slice(0, 5), demoUrl: 'https://a.example.com' };
    const c = { id: SVC2, name: 'C', keywords: TEN.slice(5, 8), demoUrl: null };
    expect(pts(scoreOpportunity(base, [a, c], { [SVC2]: [CS] }, NOW), 'proof_ready')).toBe(10);
  });
});

describe('speed and competition (15)', () => {
  const sp = (postedAt: Date | null, proposalsCount: number | null) => scoreSpeed({ title: 't', postedAt, proposalsCount }, NOW).points;
  it.each([
    [H * 2 - 1, 8], [H * 2, 4], [H * 24 - 1, 4], [H * 24, 0],
  ])('posted %i ms ago -> %i (with 25 proposals)', (age, points) => {
    expect(sp(new Date(NOW.getTime() - age), 25)).toBe(points);
  });
  it.each([[9, 5], [10, 2], [19, 2], [20, 0]])('%i proposals -> %i (posted 3 days ago)', (n, points) => {
    expect(sp(new Date(NOW.getTime() - 72 * H), n)).toBe(points);
  });
  it('unknown counts as half points: posted unknown 4, proposals unknown 2.5', () => {
    expect(sp(null, null)).toBe(6.5);
  });
});

describe('bands and determinism', () => {
  it.each([[100, 'go'], [70, 'go'], [69, 'look'], [50, 'look'], [49, 'pass'], [0, 'pass']])('%i -> %s', (n, band) => {
    expect(bandFor(n)).toBe(band);
  });
  it('same input gives the same output; rescoring changes nothing', () => {
    const a = scoreOpportunity(base, [strongSvc], { [SVC]: [CS] }, NOW);
    const b = scoreOpportunity(JSON.parse(JSON.stringify(base)), [strongSvc], { [SVC]: [CS] }, new Date(NOW));
    expect(b).toEqual({ ...a, breakdown: a.breakdown });
  });
  it('the total is rounded once (half points) and stays within 0..100', () => {
    const s = scoreOpportunity({ title: 'nothing matches', budgetType: 'unknown' }, [], {}, NOW);
    expect(s.score).toBe(Math.round(0 + 6 + 0 + 0 + 6.5));
  });
  it('every breakdown reason is one line', () => {
    const s = scoreOpportunity(base, [strongSvc], { [SVC]: [CS] }, NOW);
    for (const l of s.breakdown) { expect(l.reason).not.toMatch(/\n/); expect(l.reason.length).toBeGreaterThan(0); }
  });
});
