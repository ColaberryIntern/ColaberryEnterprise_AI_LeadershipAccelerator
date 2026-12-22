import { THRESHOLDS as T } from '../attentionConfig';
import * as R from '../attentionRules';

// Thursday 17 Dec 2026, noon Central (CST, UTC-6).
const NOW = new Date('2026-12-17T18:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const H = 3600_000;
const D = 24 * H;

describe('proposalOwed: options sent, no proposal, past the 2nd working day', () => {
  const p = (sent: string, over: Partial<R.ProposalInput> = {}): R.ProposalInput => ({
    id: sent, label: `Client ${sent}`, optionsSentAt: new Date(`${sent}T16:00:00Z`), proposalSentAt: null, signedAt: null, lostAt: null, dealCents: null, ...over,
  });
  it('under: sent Wed, two working days end Fri, so Thu is not owed', () => expect(R.proposalOwed([p('2026-12-16')], NOW, T)).toBeNull());
  it('at: sent Tue, the 2nd working day is today (Thu), not yet owed', () => expect(R.proposalOwed([p('2026-12-15')], NOW, T)).toBeNull());
  it('over: sent Mon, the 2nd working day was Wed, owed today', () => {
    const i = R.proposalOwed([p('2026-12-14', { dealCents: 8_350_000 })], NOW, T)!;
    expect(i).toMatchObject({ rule: 'proposalOwed', lens: 'enterprise', when: 'today', title: 'Client 2026-12-14 is waiting on a proposal', moneyAtStake: 8_350_000, href: '/admin/enterprise-clients/2026-12-14' });
    expect(i.why).toBe('Options sent Dec 14; no proposal sent after 2 working days.');
  });
  it('a weekend does not count: sent Fri, the 2nd working day was Tue, owed', () => expect(R.proposalOwed([p('2026-12-11')], NOW, T)).not.toBeNull());
  it('a proposal sent, a signature or a loss clears it', () => {
    expect(R.proposalOwed([p('2026-12-14', { proposalSentAt: NOW })], NOW, T)).toBeNull();
    expect(R.proposalOwed([p('2026-12-14', { signedAt: NOW })], NOW, T)).toBeNull();
    expect(R.proposalOwed([p('2026-12-14', { lostAt: NOW })], NOW, T)).toBeNull();
  });
  it('several: one item, the longest wait named, money summed over known deal values only, list link', () => {
    const i = R.proposalOwed([p('2026-12-14', { dealCents: 100 }), p('2026-12-10'), p('2026-12-11', { dealCents: 50 })], NOW, T)!;
    expect(i.title).toBe('3 clients are waiting on a proposal');
    expect(i.why).toContain('to Client 2026-12-10, the longest wait');
    expect(i.moneyAtStake).toBe(150);
    expect(i.href).toBe('/admin/enterprise-clients');
  });
  it('no deal values: money at stake is unknown (null), not 0', () => expect(R.proposalOwed([p('2026-12-14')], NOW, T)!.moneyAtStake).toBeNull());
});

describe('paymentFailed: an uncollected failed charge in the last 7 days', () => {
  const c = (over: Partial<R.ChargeInput>): R.ChargeInput => ({ id: 'c', label: 'Payer A', amountCents: 19900, status: 'declined', collected: false, paymentDate: ago(D), ...over });
  it('over: 1 ms inside the window fires', () => expect(R.paymentFailed([c({ paymentDate: ago(7 * D - 1) })], NOW, T)).not.toBeNull());
  it('at: exactly 7 days ago still counts', () => expect(R.paymentFailed([c({ paymentDate: ago(7 * D) })], NOW, T)).not.toBeNull());
  it('under: 1 ms older than 7 days does not', () => expect(R.paymentFailed([c({ paymentDate: ago(7 * D + 1) })], NOW, T)).toBeNull());
  it('a collected charge or a non-failure status does not count', () => {
    expect(R.paymentFailed([c({ collected: true })], NOW, T)).toBeNull();
    expect(R.paymentFailed([c({ status: 'settled' })], NOW, T)).toBeNull();
    expect(R.paymentFailed([c({ status: null })], NOW, T)).toBeNull();
  });
  it('sums the money and names each payer once', () => {
    const i = R.paymentFailed([c({ id: '1' }), c({ id: '2', status: 'failed' }), c({ id: '3', label: 'Payer B', status: 'returned', amountCents: 49900 })], NOW, T)!;
    expect(i).toMatchObject({ rule: 'paymentFailed', lens: 'cash', when: 'today', title: '3 payments failed in the last 7 days', moneyAtStake: 89700 });
    expect(i.why.startsWith('Payer A and Payer B.')).toBe(true);
  });
});

describe('refundStuck: still pending 15 minutes after it started', () => {
  const r = (over: Partial<R.RefundInput>): R.RefundInput => ({ id: 'r', label: 'Payer C', amountCents: 19900, status: 'pending', createdAt: ago(20 * 60_000), ...over });
  it('under: 1 ms short of 15 minutes is still in flight', () => expect(R.refundStuck([r({ createdAt: ago(15 * 60_000 - 1) })], NOW, T)).toBeNull());
  it('at: exactly 15 minutes is stuck', () => expect(R.refundStuck([r({ createdAt: ago(15 * 60_000) })], NOW, T)).not.toBeNull());
  it('over, with its amount', () => expect(R.refundStuck([r({})], NOW, T)).toMatchObject({ rule: 'refundStuck', lens: 'refunds', title: '1 refund stuck in progress', moneyAtStake: 19900 }));
  it('succeeded or failed refunds are not stuck', () => {
    expect(R.refundStuck([r({ status: 'succeeded' }), r({ status: 'failed' })], NOW, T)).toBeNull();
  });
});

describe('stallingDeals: stall risk high', () => {
  const s = (risk: string, cents: number | null = 100): R.StallInput => ({ id: risk + String(cents), label: `Acme ${risk}`, stallRisk: risk, projectedCents: cents });
  it('medium does not count; high does', () => {
    expect(R.stallingDeals([s('medium'), s('low'), s('none')], NOW, T)).toBeNull();
    expect(R.stallingDeals([s('high', 300), s('high', null), s('medium')], NOW, T)).toMatchObject({ title: '2 deals at high stall risk', moneyAtStake: 300, lens: 'pipeline' });
  });
});

describe('highIntentUntouched: hot, no contact for 48 hours', () => {
  const l = (over: Partial<R.LeadInput>): R.LeadInput => ({ id: '7', label: 'Pat', temperature: 'hot', lastContactAt: ago(50 * H), createdAt: ago(30 * D), ...over });
  it('under: contacted 1 ms less than 48 h ago', () => expect(R.highIntentUntouched([l({ lastContactAt: ago(48 * H - 1) })], NOW, T)).toBeNull());
  it('at: exactly 48 h', () => expect(R.highIntentUntouched([l({ lastContactAt: ago(48 * H) })], NOW, T)).not.toBeNull());
  it('never contacted: measured from when the lead arrived', () => {
    expect(R.highIntentUntouched([l({ lastContactAt: null, createdAt: ago(47 * H) })], NOW, T)).toBeNull();
    expect(R.highIntentUntouched([l({ lastContactAt: null, createdAt: ago(49 * H) })], NOW, T)).toMatchObject({ href: '/admin/leads/7', moneyAtStake: null });
  });
  it('only hot leads count', () => {
    expect(R.highIntentUntouched([l({ temperature: 'warm' }), l({ temperature: null })], NOW, T)).toBeNull();
  });
});

describe('waitingForReview: pending prospects scoring 80+', () => {
  const q = (score: number, cents: number | null = null): R.ReviewInput => ({ id: String(score), label: `P${score}`, score, expectedCents: cents });
  it('79 does not, 80 and 81 do', () => {
    expect(R.waitingForReview([q(79)], NOW, T)).toBeNull();
    const i = R.waitingForReview([q(80), q(81, 500), q(79)], NOW, T)!;
    expect(i).toMatchObject({ title: '2 prospects in the Lead Queue score 80+', lens: 'leads', when: 'week', moneyAtStake: 500 });
    expect(i.why).toContain('P81 (81) and P80 (80)');
  });
});

describe('leakyPage: top-third traffic, booking under 1%', () => {
  const pages = (rows: Array<[string, number, number]>): R.PageInput[] => rows.map(([path, visitors, booked]) => ({ path, visitors, booked }));
  const nine = (third: [number, number]): R.PageInput[] => pages([
    ['/a', 9000, 900], ['/b', 8000, 800], ['/c', third[0], third[1]], ['/d', 900, 0], ['/e', 800, 0], ['/f', 700, 0], ['/g', 600, 0], ['/h', 500, 0], ['/i', 400, 0],
  ]);
  it('under 1% inside the top third fires', () => {
    expect(R.leakyPage(nine([1000, 9]), NOW, T)).toMatchObject({ title: '/c: 1,000 visitors, 0.9% book', lens: 'traffic', moneyAtStake: null });
  });
  it('exactly 1% does not', () => expect(R.leakyPage(nine([1000, 10]), NOW, T)).toBeNull());
  it('a page outside the top third never fires, however low its rate', () => expect(R.leakyPage(nine([1000, 50]), NOW, T)).toBeNull());
  it('ranks by visitors itself, whatever order the rows arrive in', () => {
    expect(R.leakyPage([...nine([1000, 9])].reverse(), NOW, T)!.title).toContain('/c:');
  });
  it('no pages: nothing', () => expect(R.leakyPage([], NOW, T)).toBeNull());
});

describe('renewalsDue: within 45 days', () => {
  const r = (inDays: number, due: string): R.RenewalInput => ({ id: String(inDays), label: 'M', amountCents: 199000, dueDate: due, inDays });
  it('45 counts, 46 does not, a past date does not', () => {
    expect(R.renewalsDue([r(46, '2027-02-01'), r(-1, '2026-12-16')], NOW, T)).toBeNull();
    expect(R.renewalsDue([r(45, '2027-01-31')], NOW, T)).toMatchObject({ title: '1 renewal in the next 45 days', why: '$1,990 due on Jan 31.', moneyAtStake: 199000 });
  });
  it('several: the span runs from the first due date to the last', () => {
    expect(R.renewalsDue([r(30, '2027-01-16'), r(0, '2026-12-17')], NOW, T)!.why).toBe('$3,980 due between Dec 17 and Jan 16.');
  });
  it('an unknown amount is unknown (null), never 0; a partly known total says so', () => {
    const u: R.RenewalInput = { id: 'u', label: 'M', amountCents: null, dueDate: '2027-01-10', inDays: 24 };
    expect(R.renewalsDue([u], NOW, T)).toMatchObject({ moneyAtStake: null, why: 'Amount unknown, due on Jan 10.' });
    expect(R.renewalsDue([u, r(30, '2027-01-16')], NOW, T)).toMatchObject({ moneyAtStake: 199000, why: '$1,990 known so far due between Jan 10 and Jan 16.' });
  });
});

describe('cannotBeMeasured', () => {
  const c = (over: Partial<R.CardInput>): R.CardInput => ({ key: 'k', label: 'Gov bids', status: 'live', drillDownKey: 'gov_bid_pursuit', ...over });
  it('fires on the uncountable verdict or the unmeasurable status, and only then', () => {
    expect(R.cannotBeMeasured([c({}), c({ verdict: 'in_flight' })])).toBeNull();
    expect(R.cannotBeMeasured([c({ verdict: 'uncountable' })])).toMatchObject({ title: '1 Revenue Room figure cannot be measured yet', href: '/admin/revenue-room/gov_bid_pursuit' });
    expect(R.cannotBeMeasured([c({ status: 'unmeasurable' }), c({ verdict: 'uncountable', label: 'Hypothesis' })])).toMatchObject({ href: '/admin/revenue-room' });
  });
});

describe('names', () => {
  it('lists up to three, then counts the rest', () => {
    expect(R.names(['A'])).toBe('A');
    expect(R.names(['A', 'B'])).toBe('A and B');
    expect(R.names(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more');
    expect(R.names([])).toBe('');
  });
});
