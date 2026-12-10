/**
 * GP2c (CC-20261205-sch1): the grader's pricing probes (2026-12-08) and the over-match guards. Every probe a non-approver
 * could have seen is now hidden; every near miss stays visible.
 */
import { MONEY, PRICING_HIDDEN, isPricingKey, isPricingLabel, maskMoney, stripPricing } from '../govPricing';
import * as viaRecord from '../govProjectRecord';

describe('(1) run-together keys', () => {
  it.each(['unitprice', 'UNITPRICE', 'totalcost', 'TOTALCOST', 'laborrate', 'LABORRATE', 'NOTTOEXCEED', 'nottoexceed', 'hourlyrate',
    'billingrate', 'ratecard', 'servicefee', 'contractceiling', 'basesalary', 'annualcompensation', 'unitPRICE', 'Total-Cost', 'cad', 'JPY', 'inr', 'aud', 'amount_cad'])('%s is pricing', (k) => {
    expect(isPricingKey(k)).toBe(true);
  });
  it.each(['rateLimit', 'rate_limit', 'ratelimit', 'RATELIMIT', 'rateLimiter', 'ceiling_height', 'ceilingHeight', 'CEILINGHEIGHT', 'refreshRate',
    'errorRate', 'conversion_rate', 'value', 'feedback', 'costume', 'amounted', 'priceless', 'generate', 'accurate', 'separate', 'coffee',
    // maxValue moved to pricing (coordinator, GP4 nits, 2026-12-08); min_value and maxValueLength stay visible.
    'maxValueLength', 'min_value', 'page_limit_not_to_exceed', 'wordsNotToExceed', 'contractCeilingHeight', 'contractratelimit', 'CONTRACTCEILINGHEIGHT'])('%s is not pricing', (k) => {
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

describe('GP2d (1): not to exceed / NTE / ceiling / amount / total / value / hourly followed by a number', () => {
  it.each(['Not-to-exceed amount 500000', 'not to exceed 500,000', 'NTE 500000', 'NTE: 500,000', 'Contract ceiling: 2000000',
    'ceiling of 2,000,000', 'amount: 500000', 'Award amount: 250000', 'hourly: 85', 'The contract value is 1,200,000', 'Total: 48,000',
    'Estimated value: 75,000', 'not_to_exceed=90000', 'total value of 3000000'])('hides "%s"', (s) => {
    expect(MONEY.test(s)).toBe(true);
    expect(stripPricing({ note: s })).toEqual({ note: PRICING_HIDDEN });
    expect(maskMoney(s)).toBe(PRICING_HIDDEN);
  });
  it.each(['not to exceed 20 pages', 'not to exceed 10 MB', 'Ceiling height 12 ft', 'Amount of training hours: 40',
    'NTE 15 pages', 'Total: 12 pages', 'not to exceed 2 GB per file', 'Page limit not to exceed 20 pages'])('keeps "%s"', (s) => {
    expect(MONEY.test(s)).toBe(false);
    expect(stripPricing({ note: s })).toEqual({ note: s });
    expect(maskMoney(s)).toBe(s);
  });
});

describe('GP2e: award / subtotal / totals / maximum value / "per unit" followed by a number', () => {
  it.each(['Award: 250000', 'Contract award 250,000', 'Subtotal: 900', 'Totals: 48000', 'price per unit 40', 'maximum value 500000',
    'Maximum contract value: 2,000,000', 'max value 75000', 'cost per hour: 85', 'fee per month 1200'])('hides "%s"', (s) => {
    expect(MONEY.test(s)).toBe(true);
    expect(maskMoney(s)).toBe(PRICING_HIDDEN);
  });
  it.each(['not to exceed 20 pages', 'not to exceed 10 MB', 'Ceiling height 12 ft', 'Amount of training hours: 40', 'Award date to be announced',
    'price per page limit: 10 pages', 'Subtotal of 3 items'])('keeps "%s"', (s) => {
    expect(MONEY.test(s)).toBe(false);
  });
  it.each(['award', 'Awards', 'award_value', 'awardTotal', 'maximumValue', 'maximum_contract_value', 'MaxContractValue', 'maxValue', 'max_value', 'estimatedMaximumValue', 'totalMaximumValue', 'contractMaximumValue', 'awardMaximumValue', 'estimated_maximum_value'])('key "%s" is pricing', (k) => {
    expect(isPricingKey(k)).toBe(true);
  });
  it.each(['awardDate', 'award_number', 'awardee', 'awardNotice', 'maxPages', 'maximumPages', 'maxValueLength', 'sliderMaxValue'])('key "%s" is not pricing', (k) => {
    expect(isPricingKey(k)).toBe(false);
  });
  it.each(['Award', 'Award amount', 'Maximum value', 'Maximum contract value', 'Max value', 'Estimated maximum value', 'Total maximum value', 'Contract maximum value'])('label "%s" is pricing', (l) => {
    expect(isPricingLabel(l)).toBe(true);
  });
  it.each(['Award date', 'Award notice', 'Awardee name', 'Maximum pages', 'Max value length', 'Max pages'])('label "%s" is not pricing', (l) => {
    expect(isPricingLabel(l)).toBe(false);
  });
  it('label/value: an Award or Maximum value label hides its value from a non-approver; an Award date keeps it', () => {
    expect(stripPricing({ label: 'Award', value: 250000 })).toEqual({ label: 'Award' });
    expect(stripPricing({ label: 'Maximum value', value: '500000' })).toEqual({ label: 'Maximum value' });
    expect(stripPricing({ label: 'Award date', value: '2027-01-15' })).toEqual({ label: 'Award date', value: '2027-01-15' });
    expect(stripPricing({ award: 250000, awardDate: '2027-01-15' })).toEqual({ awardDate: '2027-01-15' });
  });
  it('GP4 nits attempt 3: every "maximum value" shape is hidden; size and slider limits stay visible', () => {
    expect(stripPricing({ estimatedMaximumValue: 9e5, totalMaximumValue: 1, contractMaximumValue: 2, awardMaximumValue: 3, maxValue: 4,
      maxValueLength: 200, sliderMaxValue: 10, maxPages: 30 })).toEqual({ maxValueLength: 200, sliderMaxValue: 10, maxPages: 30 });
    expect(stripPricing({ label: 'Estimated maximum value', value: '900000' })).toEqual({ label: 'Estimated maximum value' });
    expect(stripPricing({ label: 'Total maximum value', value: '900000' })).toEqual({ label: 'Total maximum value' });
    expect(stripPricing({ label: 'Max value', value: '5' })).toEqual({ label: 'Max value' });
    expect(stripPricing({ label: 'Max value length', value: '200' })).toEqual({ label: 'Max value length', value: '200' });
  });
});

describe('GP2d (2): a label/value SIZE limit keeps its value; an NTE label with a bare number stays pricing', () => {
  it('a size word in the label, or a size unit in the value, keeps the value', () => {
    expect(stripPricing({ label: 'Page limit not to exceed', value: 20 })).toEqual({ label: 'Page limit not to exceed', value: 20 });
    expect(stripPricing({ label: 'Proposal length not to exceed', value: '20 pages' })).toEqual({ label: 'Proposal length not to exceed', value: '20 pages' });
    expect(stripPricing({ label: 'Not to exceed', value: '30 minutes' })).toEqual({ label: 'Not to exceed', value: '30 minutes' });
    expect(stripPricing({ label: 'Proposal length not to exceed', value: 20 })).toEqual({ label: 'Proposal length not to exceed', value: 20 }); // length is a size word
    expect(isPricingKey('proposalLengthNotToExceed')).toBe(false);
  });
  it('an NTE label with a bare number and no size word drops the value', () => {
    expect(stripPricing({ label: 'Not to exceed', value: 500000 })).toEqual({ label: 'Not to exceed' });
    expect(stripPricing({ label: 'NTE', answer: '500000' })).toEqual({ label: 'NTE' });
    expect(stripPricing({ label: 'Not to exceed', value: '20 widgets' })).toEqual({ label: 'Not to exceed' });
  });
  it('a label that is pricing for another reason drops the value even with a size word', () => {
    expect(stripPricing({ label: 'Price per page not to exceed', value: 20 })).toEqual({ label: 'Price per page not to exceed' });
  });
});

describe('GP2d (3): label fields in any case; totals', () => {
  it.each([[{ Label: 'Total cost', Value: 48000 }, { Label: 'Total cost' }], [{ LABEL: 'Budget', VALUE: 9 }, { LABEL: 'Budget' }],
    [{ Name: 'Unit price', Amount: 5 }, { Name: 'Unit price' }], [{ label: 'Total', value: 48000 }, { label: 'Total' }],
    [{ Question: 'Grand total', Answer: '9000' }, { Question: 'Grand total' }]])('%j drops the value', (input, want) => {
    expect(stripPricing(input)).toEqual(want);
  });
  it.each(['total', 'Total', 'grandTotal', 'subtotal', 'sub_total', 'lineTotal', 'LINETOTAL', 'GRAND_TOTAL', 'totals'])('%s is a pricing key', (k) => {
    expect(isPricingKey(k)).toBe(true);
  });
  it.each(['totalPages', 'total_words', 'totalCount', 'pageTotalLimit'])('%s is not a pricing key', (k) => {
    expect(isPricingKey(k)).toBe(false);
  });
  it('a non-pricing label keeps its value in any case', () => {
    expect(stripPricing({ Label: 'Staff count', Value: 12 })).toEqual({ Label: 'Staff count', Value: 12 });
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
