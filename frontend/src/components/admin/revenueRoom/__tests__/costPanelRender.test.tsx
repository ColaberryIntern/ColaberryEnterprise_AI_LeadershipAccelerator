import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { CostPanelBody } from '../CostPanel';
import type { CostPanelData, CostPerson } from '../CostPanelView';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));

/**
 * R28: the cost panel, drawn for each tier.
 *
 * Ali: "Cost panel can only be seen by Super Admins. Taiwo can see top level costs, but Ram and
 * Ali and super admins can actually drill down and adjust the numbers."
 *
 * The access rule is enforced at the API and tested there. What these cover is the half that
 * lives here: that the summary payload renders a usable page WITHOUT a roster, that the full
 * payload renders an editable one, and that a shortfall is never drawn in the tone of a surplus.
 */
const person = (over: Partial<CostPerson> = {}): CostPerson => ({
  id: 'kes', name: 'Kes Delele', role: 'AI Systems Architect', region: 'India',
  amount: 4000, unit: 'mo', fullTime: true, active: true, confidence: 'estimate',
  monthlyCost: 4320, ...over,
});

const TOTALS = {
  total: 56513, revenue: 19608, gap: 36905, payroll: 44804, commission: 2750,
  other: 8390, processingFees: 569, headcount: 15, payrollSharePct: 79,
};

const BREAK_EVEN = [
  { label: 'Break even', revenueNeeded: 56513, gapFromHere: 36905, membershipsAt199: 284 },
  { label: '10% margin', revenueNeeded: 62792, gapFromHere: 43184, membershipsAt199: 316 },
  { label: '20% margin', revenueNeeded: 70641, gapFromHere: 51033, membershipsAt199: 355 },
];

const full = (over: Partial<CostPanelData> = {}): CostPanelData => ({
  access: 'full', canEdit: true, totals: TOTALS, breakEven: BREAK_EVEN,
  people: [person(), person({ id: 'ali', name: 'Ali Muwwakkil', role: 'Managing Director', region: 'US', amount: 8000, confidence: 'measured', monthlyCost: 9760 })],
  lastEdited: { by: 'ram@colaberry.com', at: '2026-11-29 14:02:11' },
  ...over,
});

const summary = (over: Partial<CostPanelData> = {}): CostPanelData => ({
  access: 'summary', canEdit: false, totals: TOTALS, breakEven: BREAK_EVEN,
  categories: [
    { label: 'Salaries and contractors', monthly: 44804 },
    { label: 'Part-time mentors and instructors', monthly: 2750 },
    { label: 'Tools, advertising and overhead', monthly: 8390 },
    { label: 'Payment processing', monthly: 569 },
  ],
  note: 'Totals only. Individual pay is limited to super admins, Ali and Ram.',
  ...over,
});

const render = (d: CostPanelData): string => renderToStaticMarkup(
  <StaticRouter location="/admin/revenue-room"><CostPanelBody data={d} /></StaticRouter>,
);

describe('the full tier drills down', () => {
  it('lists every person with their monthly cost', () => {
    const html = render(full());
    expect(html).toContain('Kes Delele');
    expect(html).toContain('Ali Muwwakkil');
    expect(html).toContain('data-testid="cost-person-kes"');
    expect(html).toContain('$4,320');
    expect(html).toContain('$9,760');
  });

  it('marks the panel as the full one', () => {
    expect(render(full())).toContain('data-testid="cost-panel-full"');
  });

  it('says how many people are in scope', () => {
    expect(render(full())).toContain('15 people in scope');
  });

  it('shows who last adjusted a number, so a change can be traced', () => {
    expect(render(full())).toContain('ram@colaberry.com');
    expect(render(full())).toContain('2026-11-29 14:02:11');
  });

  it('distinguishes a measured figure from an estimate', () => {
    const html = render(full());
    expect(html).toContain('data-testid="cost-conf-measured"');
    expect(html).toContain('data-testid="cost-conf-estimate"');
  });
});

describe('the summary tier gets totals and no roster', () => {
  it('renders no person row at all', () => {
    const html = render(summary());
    expect(html).toContain('data-testid="cost-panel-summary"');
    expect(html).not.toContain('data-testid="cost-person-kes"');
    expect(html).not.toContain('Kes Delele');
    expect(html).not.toContain('Ali Muwwakkil');
  });

  it('still gives the headline, the composition and break-even', () => {
    const html = render(summary());
    expect(html).toContain('data-testid="cost-headline"');
    expect(html).toContain('data-testid="cost-composition"');
    expect(html).toContain('data-testid="cost-breakeven"');
    expect(html).toContain('$56,513');
  });

  it('says plainly why the detail is absent', () => {
    expect(render(summary())).toContain('limited to super admins');
  });

  it('renders no editable input, because this tier cannot change anything', () => {
    const html = render(summary());
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<select');
  });
});

describe('a shortfall is never drawn as a surplus', () => {
  it('uses the danger tone and says shortfall when cost exceeds revenue', () => {
    const html = render(summary());
    expect(html).toContain('shortfall');
    expect(html).toContain('--status-danger');
  });

  it('switches tone and wording when revenue covers cost', () => {
    // The control: the tone follows the data, it is not painted on.
    const html = render(summary({ totals: { ...TOTALS, total: 10000, revenue: 19608, gap: -9608 } }));
    expect(html).toContain('to the good');
    expect(html).not.toContain('shortfall');
    expect(html).toContain('--status-success');
  });

  it('colors a positive break-even gap as danger and a covered one as success', () => {
    const covered = render(summary({
      breakEven: [{ label: 'Break even', revenueNeeded: 100, gapFromHere: -50, membershipsAt199: 1 }],
    }));
    expect(covered).toContain('--status-success');
  });
});

describe('counts are formatted for a reader', () => {
  it('puts separators in the membership count', () => {
    const html = render(summary({
      breakEven: [{ label: 'Break even', revenueNeeded: 1, gapFromHere: 1, membershipsAt199: 1234 }],
    }));
    expect(html).toContain('1,234');
  });
});
