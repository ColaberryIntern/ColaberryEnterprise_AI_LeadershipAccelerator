/**
 * GP2c (CC-20261205-sch1): the grader's pricing probes (2026-12-08) and the over-match guards. Every probe a non-approver
 * could have seen is now hidden; every near miss stays visible.
 */
import { MONEY, PRICING_HIDDEN, isPricingKey, isPricingLabel, stripPricing } from '../govPricing';
import * as viaRecord from '../govProjectRecord';

describe('(1) run-together keys', () => {
  it.each(['unitprice', 'UNITPRICE', 'totalcost', 'TOTALCOST', 'laborrate', 'LABORRATE', 'NOTTOEXCEED', 'nottoexceed', 'hourlyrate',
    'billingrate', 'ratecard', 'servicefee', 'contractceiling', 'basesalary', 'annualcompensation', 'unitPRICE', 'Total-Cost', 'cad', 'JPY', 'inr', 'aud', 'amount_cad'])('%s is pricing', (k) => {
    expect(isPricingKey(k)).toBe(true);
  });
  it.each(['rateLimit', 'rate_limit', 'ratelimit', 'RATELIMIT', 'rateLimiter', 'ceiling_height', 'ceilingHeight', 'CEILINGHEIGHT', 'refreshRate',
    'errorRate', 'conversion_rate', 'value', 'feedback', 'costume', 'amounted', 'priceless', 'generate', 'accurate', 'separate', 'coffee',
    'maxValue', 'min_value', 'page_limit_not_to_exceed', 'wordsNotToExceed', 'contractCeilingHeight', 'contractratelimit', 'CONTRACTCEILINGHEIGHT'])('%s is not pricing', (k) => {
    expect(isPricingKey(k)).toBe(false);
  });
});

describe('(2) money the patterns used to miss', () => {
  it.each(['40.000 €', '40,000€', '40 000 € total', 'Price: 40k', 'price: 40,000', 'fee of 40,000', 'Fee of 40k', 'cost is 9500', 'budget = 120000',
    'CAD 40,000', 'JPY 4000000', 'INR 50,000', 'AUD 9,000', '¥4000', '₹50,000', '＄40', '40,000 CAD', '3 rupees', '1,000 yen', 'USD 250,000', '$5',
    'salary of 85000', 'rate: 120', 'wage of 22.50'])('%p is money', (s) => {
    expect(MONEY.test(s)).toBe(true);
  });
  it.each(['3 pounds of paper', 'rate limit of 100 req/s', 'Page limit not to exceed 20 pages', 'cost of 20 pages', 'a fee of 2 days notice',
    'Section 3', 'version 2.1', 'Due in 30 days', 'rate of 100 requests', 'budget of 3 people', '20% of the score'])('%p is not money', (s) => {
    expect(MONEY.test(s)).toBe(false);
  });
});

describe('(3) plain numbers under pricing keys are dropped for a non-approver', () => {
  it('keys: total cost, amount, amt, hourly, run-together and spaced', () => {
    const out = stripPricing({ 'total cost': 48000, amount: 12, amt: 5000, hourly: 85, totalcost: 1, UNITPRICE: 2, laborrate: 3, NOTTOEXCEED: 4,
      pages: 20, seats: 40, value: 'Okta' }) as Record<string, unknown>;
    expect(out).toEqual({ pages: 20, seats: 40, value: 'Okta' });
  });
  it('a value whose label names pricing is dropped; the label stays; a non-pricing label keeps its value', () => {
    const out = stripPricing({ fields: [{ label: 'Total cost', value: 48000 }, { name: 'hourly', value: 85 }, { label: 'Seats', value: 40 },
      { label: 'Ceiling height', value: 9 }, { label: 'Page limit not to exceed 20 pages', value: 20 }] });
    expect(out).toEqual({ fields: [{ label: 'Total cost' }, { name: 'hourly' }, { label: 'Seats', value: 40 },
      { label: 'Ceiling height', value: 9 }, { label: 'Page limit not to exceed 20 pages', value: 20 }] });
  });
  it('money strings are hidden in any field', () => {
    expect(stripPricing({ note: 'fee of 40,000', other: '40.000 €', fine: '3 pounds of paper' })).toEqual({ note: PRICING_HIDDEN, other: PRICING_HIDDEN, fine: '3 pounds of paper' });
  });
});

describe('(4) not to exceed: money vs a size limit', () => {
  it.each(['Page limit not to exceed 20 pages', 'Not to exceed 5,000 words', 'NTE 10 pages', 'Response not-to-exceed 30 minutes', 'Ceiling height',
    'Rate limit of 100 req/s', 'Technical Approach', 'Past Performance'])('%p is not a pricing label', (s) => {
    expect(isPricingLabel(s)).toBe(false);
  });
  it.each(['Not to exceed amount', 'NTE', 'not-to-exceed $50,000', 'Budget Narrative', 'Rates', 'Price Proposal', 'Labor rates', 'Fee schedule',
    'Price ceiling', 'Salary table'])('%p is a pricing label', (s) => {
    expect(isPricingLabel(s)).toBe(true);
  });
});

describe('govProjectRecord re-exports the same rules', () => {
  it('one implementation', () => {
    expect(viaRecord.isPricingKey).toBe(isPricingKey);
    expect(viaRecord.isPricingLabel).toBe(isPricingLabel);
    expect(viaRecord.stripPricing).toBe(stripPricing);
    expect(viaRecord.MONEY).toBe(MONEY);
  });
});
