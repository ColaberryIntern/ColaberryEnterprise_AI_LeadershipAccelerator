import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { CostPanelBody, CostPanelRefused } from '../CostPanel';
import type { CostPanelData, CostPerson } from '../CostPanelView';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn() } }));

/**
 * R28: the cost panel, drawn for each tier.
 *
 * Ali, 2026-12-06: "make sure me and Ram are the only ones that can see". There is one tier
 * now, so the totals-only render tests went with the tier they covered.
 *
 * The access rule is enforced at the API and tested there. What these cover is the half that
 * lives here: that the payload renders an editable page with its roster, that the headline and
 * break-even still draw correctly when no roster is passed, and that a shortfall is never drawn
 * in the tone of a surplus.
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

/**
 * A full payload with the roster deliberately left out, to exercise the headline, composition
 * and break-even on their own. Not a tier: there is only one tier. The component draws the
 * roster on `access === 'full' && data.people`, so omitting people is how these tests reach the
 * aggregate rendering without a table in the way.
 */
const noRoster = (over: Partial<CostPanelData> = {}): CostPanelData => ({
  access: 'full', canEdit: false, totals: TOTALS, breakEven: BREAK_EVEN,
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

describe('a shortfall is never drawn as a surplus', () => {
  it('uses the danger tone and says shortfall when cost exceeds revenue', () => {
    const html = render(noRoster());
    expect(html).toContain('shortfall');
    expect(html).toContain('--status-danger');
  });

  it('switches tone and wording when revenue covers cost', () => {
    // The control: the tone follows the data, it is not painted on.
    const html = render(noRoster({ totals: { ...TOTALS, total: 10000, revenue: 19608, gap: -9608 } }));
    expect(html).toContain('to the good');
    expect(html).not.toContain('shortfall');
    expect(html).toContain('--status-success');
  });

  it('colors a positive break-even gap as danger and a covered one as success', () => {
    const covered = render(noRoster({
      breakEven: [{ label: 'Break even', revenueNeeded: 100, gapFromHere: -50, membershipsAt199: 1 }],
    }));
    expect(covered).toContain('--status-success');
  });
});

describe('counts are formatted for a reader', () => {
  it('puts separators in the membership count', () => {
    const html = render(noRoster({
      breakEven: [{ label: 'Break even', revenueNeeded: 1, gapFromHere: 1, membershipsAt199: 1234 }],
    }));
    expect(html).toContain('1,234');
  });
});

/**
 * ── THE REFUSED STATE IS A VIEW, NOT AN ABSENCE ──────────────────────────────────────────
 *
 * This used to render nothing, leaving the board carrying a card headed "What it costs to run
 * this" with an empty body. On 2026-12-06 Ali hit that on a second admin login of his own and
 * reported the panel missing; the 403 had carried the reason all along and the UI dropped it.
 */
describe('a refused viewer is told why', () => {
  const REASON = 'You are signed in as sohail@colaberry.com. The cost panel is limited to '
    + 'named accounts, and this is not one of them.';

  it('shows the server’s own sentence rather than an empty card', () => {
    const html = renderToStaticMarkup(<CostPanelRefused reason={REASON} />);
    expect(html).toContain('sohail@colaberry.com');
    expect(html).toContain('limited to named accounts');
  });

  it('renders something, which is the whole point', () => {
    // The regression guard. An empty string here is the bug this component exists to prevent.
    const html = renderToStaticMarkup(<CostPanelRefused reason={REASON} />);
    expect(html.replace(/<[^>]*>/g, '').trim().length).toBeGreaterThan(20);
  });

  it('carries no cost figure and no person, because the server sent none', () => {
    const html = renderToStaticMarkup(<CostPanelRefused reason={REASON} />);
    for (const leak of ['Ali Muwwakkil', 'Kes Delele', '$', 'Break even', 'headcount']) {
      expect(html).not.toContain(leak);
    }
  });

  it('does not reword the rule, so the client cannot go stale against the server', () => {
    // Whatever the server says is what appears. A client-side copy of the rule would be the
    // copy nobody updates.
    const odd = 'Scoped staff logins cannot reach the cost panel, whatever sections they hold.';
    expect(renderToStaticMarkup(<CostPanelRefused reason={odd} />)).toContain(odd);
  });
});

/**
 * The confidence control, added 2026-12-07 so a corrected salary can stop reading as a guess.
 *
 * WHY THE TAG IS ASSERTED BESIDE THE CONTROL. The first version of this change REPLACED the
 * colored tag with the dropdown. Everything still typechecked and the feature worked, but a
 * word sitting inside a form control does not read at a glance, and telling a measured figure
 * from a guess at a glance is the entire reason the column exists. CI caught it on the
 * `cost-conf-*` test ids above. These tests exist so that regression cannot come back quietly:
 * the tag is the signal, the select is only how you change it, and both must be present.
 */
describe('confidence is both shown and settable', () => {
  it('still draws the colored tag, which is what makes it readable at a glance', () => {
    const html = render(full());
    expect(html).toContain('data-testid="cost-conf-measured"');
    expect(html).toContain('data-testid="cost-conf-estimate"');
  });

  it('offers a confidence control for each person, labelled by name', () => {
    const html = render(full());
    expect(html).toContain('aria-label="Confidence for Kes Delele"');
    expect(html).toContain('aria-label="Confidence for Ali Muwwakkil"');
  });

  it('offers exactly the three labels the model defines, and no fourth', () => {
    const html = render(full());
    for (const c of ['measured', 'estimate', 'unknown']) {
      expect(html).toContain(`value="${c}"`);
    }
    expect(html).not.toContain('value="solid"');
  });

  it('preselects what the person currently carries, so the control is not a blank slate', () => {
    const html = render(full());
    const row = html.slice(html.indexOf('cost-person-kes'), html.indexOf('cost-person-ali'));
    expect(row).toContain('<option value="estimate" selected="">');
    expect(row).toContain('<option value="measured">'); // i.e. not selected
  });
});
