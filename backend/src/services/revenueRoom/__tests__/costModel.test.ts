import {
  CostAssumptions,
  CostInputs,
  PersonCost,
  breakEven,
  chargedAmountOf,
  computeTotals,
  fullView,
  monthlyCostOf,
} from '../costModel';

/**
 * R28 — the cost arithmetic, and the one property that is a security rule rather than a sum.
 *
 * Ali: "plug in the salary and choose between yearly, hourly, monthly and it can be converted
 * to one costs number... add an additional % due to cost to maintain." Who may READ the result
 * is a separate question, settled in `costPanelAccess.ts`: Ali and Ram, by name.
 *
 * So these cover the ways the panel could be wrong in a way somebody acts on:
 *
 *   - a unit conversion that quietly overstates or understates a person
 *   - a part-timer charged as full-time, or an hourly rate halved twice
 *   - the maintain-% applied to an offshore contractor who does not carry it
 *   - processing fees charged on cost instead of on revenue
 *   - and the big one: the full view really carrying pay, which is what makes the gate
 *     the only thing between a reader and the payroll
 */
const ASSUMPTIONS: CostAssumptions = {
  burdenUsPct: 22,
  burdenIntlPct: 8,
  processingPct: 2.9,
  hoursPerWeek: 40,
  commissionMonthly: 2750,
};

const person = (over: Partial<PersonCost> = {}): PersonCost => ({
  id: 'p1',
  name: 'Test Person',
  role: 'Role',
  region: 'US',
  amount: 8000,
  unit: 'mo',
  fullTime: true,
  active: true,
  confidence: 'estimate',
  ...over,
});

describe('pay converts from the unit it was entered in', () => {
  it('takes a monthly figure as given, plus the maintain %', () => {
    // Ali's real number: $8,000/mo base, US, 22% maintain.
    expect(monthlyCostOf(person({ amount: 8000, unit: 'mo' }), ASSUMPTIONS)).toBe(9760);
  });

  it('divides a yearly figure by twelve', () => {
    // Ali's 2025 1099 was $33,000 for the year.
    expect(monthlyCostOf(person({ amount: 33000, unit: 'yr' }), ASSUMPTIONS)).toBe(3355);
  });

  it('uses 52 weeks over 12 months for an hourly rate, not four-week months', () => {
    // $50/hr x 40hr x 52 / 12 = 8666.67, +22% = 10573.33.
    // A naive x4 would give 8000 and understate the year by a fortnight.
    expect(monthlyCostOf(person({ amount: 50, unit: 'hr' }), ASSUMPTIONS)).toBe(10573.33);
  });

  it('halves a salary for a part-timer', () => {
    expect(monthlyCostOf(person({ amount: 8000, unit: 'mo', fullTime: false }), ASSUMPTIONS)).toBe(4880);
  });

  it('does NOT halve an hourly rate, because the hours already say so', () => {
    const ft = monthlyCostOf(person({ amount: 50, unit: 'hr', fullTime: true }), ASSUMPTIONS);
    const pt = monthlyCostOf(person({ amount: 50, unit: 'hr', fullTime: false }), ASSUMPTIONS);
    expect(pt).toBe(ft);
  });

  it('returns zero for an unpaid person rather than a burden on nothing', () => {
    // The 13 interns are measured at zero: they buy their own tooling.
    expect(monthlyCostOf(person({ amount: 0 }), ASSUMPTIONS)).toBe(0);
  });
});

describe('cost to maintain follows the region', () => {
  it('applies the US rate to a US person', () => {
    expect(monthlyCostOf(person({ amount: 1000, region: 'US' }), ASSUMPTIONS)).toBe(1220);
  });

  it('applies the lower offshore rate to India', () => {
    expect(monthlyCostOf(person({ amount: 1000, region: 'India' }), ASSUMPTIONS)).toBe(1080);
  });

  it('treats Other as offshore, not as US', () => {
    // The safe direction: "Other" means unconfirmed, and charging it US burden would
    // overstate a cost base that is mostly offshore.
    expect(monthlyCostOf(person({ amount: 1000, region: 'Other' }), ASSUMPTIONS)).toBe(1080);
  });

  it('a zero maintain % charges exactly the gross', () => {
    const flat = { ...ASSUMPTIONS, burdenUsPct: 0, burdenIntlPct: 0 };
    expect(monthlyCostOf(person({ amount: 1000 }), flat)).toBe(1000);
  });
});

describe('totals', () => {
  const inputs = (over: Partial<CostInputs> = {}): CostInputs => ({
    people: [
      person({ id: 'a', name: 'Ali', amount: 8000, region: 'US' }),
      person({ id: 'b', name: 'Kes', amount: 4000, region: 'India' }),
      person({ id: 'c', name: 'Boston rep', amount: 9000, region: 'US', active: false }),
    ],
    lines: [
      { key: 'meta', label: 'Meta advertising', monthly: 2710, sharePct: 100, confidence: 'measured', evidence: '' },
      { key: 'ms', label: 'Microsoft 365', monthly: 451, sharePct: 50, confidence: 'measured', evidence: '' },
    ],
    revenue: [
      { key: 'da', label: 'Legacy DA book', monthly: 13877, note: '' },
      { key: 'ai', label: 'AI membership', monthly: 3581, note: '' },
    ],
    assumptions: ASSUMPTIONS,
    ...over,
  });

  it('excludes an inactive person from payroll and from headcount', () => {
    const t = computeTotals(inputs());
    // 9760 + 4320, with the Boston rep left out entirely.
    expect(t.payroll).toBe(14080);
    expect(t.headcount).toBe(2);
  });

  it('applies the training share to a shared line', () => {
    expect(chargedAmountOf({ monthly: 451, sharePct: 50 })).toBe(225.5);
    expect(computeTotals(inputs()).other).toBe(2935.5);
  });

  it('charges processing on REVENUE, not on cost', () => {
    const t = computeTotals(inputs());
    // 17458 revenue x 2.9%
    expect(t.processingFees).toBe(506.28);
    expect(t.revenue).toBe(17458);
  });

  it('adds payroll, commission, other and fees into the total', () => {
    const t = computeTotals(inputs());
    expect(t.total).toBe(14080 + 2750 + 2935.5 + 506.28);
  });

  it('reports the gap as a shortfall when cost exceeds revenue', () => {
    const t = computeTotals(inputs());
    expect(t.gap).toBeGreaterThan(0);
    expect(t.gap).toBe(Math.round((t.total - t.revenue) * 100) / 100);
  });

  it('splits payroll by region so the US/India difference is visible', () => {
    const t = computeTotals(inputs());
    expect(t.byRegion.US).toBe(9760);
    expect(t.byRegion.India).toBe(4320);
    expect(t.byRegion.Other).toBe(0);
  });

  it('does not divide by zero when there is no cost at all', () => {
    const t = computeTotals({ people: [], lines: [], revenue: [], assumptions: ASSUMPTIONS });
    expect(t.total).toBe(2750);
    expect(t.payrollSharePct).toBe(0);
  });

  it('clamps a nonsense share rather than inventing money', () => {
    expect(chargedAmountOf({ monthly: 100, sharePct: 500 })).toBe(100);
    expect(chargedAmountOf({ monthly: 100, sharePct: -50 })).toBe(0);
  });
});

describe('break-even', () => {
  const totals = computeTotals({
    people: [person({ amount: 10000, region: 'US' })],
    lines: [], revenue: [{ key: 'r', label: 'r', monthly: 5000, note: '' }],
    assumptions: { ...ASSUMPTIONS, commissionMonthly: 0, processingPct: 0 },
  });

  it('break even is the cost itself', () => {
    expect(breakEven(totals)[0].revenueNeeded).toBe(totals.total);
  });

  it('a margin target needs MORE than cost, divided not multiplied', () => {
    const rows = breakEven(totals);
    // 10% margin means cost is 90% of revenue, so revenue = cost / 0.9.
    expect(rows[1].revenueNeeded).toBe(Math.round((totals.total / 0.9) * 100) / 100);
    expect(rows[1].revenueNeeded).toBeGreaterThan(rows[0].revenueNeeded);
    expect(rows[2].revenueNeeded).toBeGreaterThan(rows[1].revenueNeeded);
  });

  it('states the gap from where revenue actually is', () => {
    expect(breakEven(totals)[0].gapFromHere).toBe(totals.total - 5000);
  });

  it('rounds memberships UP, because a part member does not pay', () => {
    expect(breakEven(totals)[0].membershipsAt199).toBe(Math.ceil(totals.total / 199));
  });
});

/**
 * There is one view now. Ali narrowed the panel to himself and Ram on 2026-12-06, so the
 * totals-only `summaryView` and its four leak-proof tests are gone with it.
 *
 * The control below is KEPT on purpose. It asserts the full view really does carry names and
 * per-person cost, which is the fact that makes the gate the only thing standing between a
 * reader and the payroll - and therefore the reason `costPanelAccess.test.ts` is worth its
 * length. The property those deleted tests protected now lives at the controller, which
 * answers 403 before it reads anything, so there is no second payload shape to get wrong.
 */
describe('the full view is the only view, and it does carry pay', () => {
  const NAMES = ['Ali Muwwakkil', 'Kes Delele', 'Jackie Chalk', 'Taiwo Oludimimu', 'Dheeraj Garg'];
  const inputs: CostInputs = {
    people: NAMES.map((name, i) => person({ id: `p${i}`, name, amount: 1000 + i * 500 })),
    lines: [{ key: 'a', label: 'Anthropic', monthly: 213, sharePct: 100, confidence: 'measured', evidence: '' }],
    revenue: [{ key: 'm', label: 'Membership', monthly: 3581, note: '' }],
    assumptions: ASSUMPTIONS,
  };

  it('the full view DOES carry names and per-person cost', () => {
    // The control for the whole gate: if the full view did NOT carry pay, every access
    // test in costPanelAccess.test.ts would be guarding an empty payload.
    const serialized = JSON.stringify(fullView(inputs));
    for (const n of NAMES) expect(serialized).toContain(n);
    expect(fullView(inputs).people[0].monthlyCost).toBeGreaterThan(0);
  });
});
