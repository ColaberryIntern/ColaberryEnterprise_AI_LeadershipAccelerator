import {
  SCREENS, OLD_PATHS, FLOW_BOXES, WORK_SECTIONS, TOOL_SECTIONS, screenById, tabsOf, visibleScreens, screenHref, canSee,
} from '../screens';
import { currentScreen } from '../currentScreen';

const ids = (xs: { id: string }[]) => xs.map((s) => s.id);

describe('Revenue screen registry (RV1.2)', () => {
  it('has unique ids and every parent and tab points at a real screen', () => {
    expect(new Set(ids([...SCREENS])).size).toBe(SCREENS.length);
    for (const s of SCREENS) {
      expect(() => screenById(s.parent)).not.toThrow();
      if (s.tab) expect(screenById(s.tab).place).toBe('tab');
      if (s.place === 'work' || s.place === 'tool') expect(s.parent).toBe(s.id);
      else expect(screenById(s.parent).place).toMatch(/work|tool/);
    }
  });

  it('maps each of the nine old sidebar paths to exactly one screen', () => {
    expect(OLD_PATHS).toHaveLength(9);
    for (const p of OLD_PATHS) expect(SCREENS.filter((s) => s.absorbs === p)).toHaveLength(1);
    const absorbed = SCREENS.filter((s) => s.absorbs).map((s) => s.absorbs);
    expect([...absorbed].sort()).toEqual([...OLD_PATHS].sort());
  });

  it('section bar holds the kit order: seven work sections, two tools', () => {
    expect(ids(WORK_SECTIONS)).toEqual(['today', 'traffic', 'leads', 'pipeline', 'enterprise', 'cash', 'revenueRoom']);
    expect(ids(TOOL_SECTIONS)).toEqual(['agent', 'approvals']);
    expect(ids(tabsOf('pipeline'))).toEqual(['pipelineBoard', 'pipelineScores', 'pipelineForecast', 'pipelineAtRisk']);
    expect(ids(tabsOf('cash'))).toEqual(['cashSubscriptions', 'cashPayments', 'cashRefunds']);
    expect(ids(tabsOf('leads'))).toEqual(['leadsAll', 'leadsQueue']);
  });

  it('flow strip boxes link to work sections', () => {
    expect(FLOW_BOXES.map((b) => b.label)).toEqual(['Visitors', 'Leads', 'Open pipeline', 'Enterprise', 'Collected', 'Booked per year']);
    for (const b of FLOW_BOXES) expect(screenById(b.screen).place).toBe('work');
  });

  it('screenById throws on an unknown id', () => {
    expect(() => screenById('nope' as never)).toThrow(/unknown revenue screen/);
  });
});

describe('currentScreen', () => {
  const cases: Array<[string, string, string, string]> = [
    // pathname, search, screen, parent (section highlighted)
    ['/admin/revenue', '', 'today', 'today'],
    ['/admin/revenue/', '', 'today', 'today'],
    ['/admin/revenue/cash', '', 'cashSubscriptions', 'cash'],
    ['/admin/revenue/cash/payments', '', 'cashPayments', 'cash'],
    ['/admin/refunds', '', 'cashRefunds', 'cash'],
    ['/admin/funnel', '', 'traffic', 'traffic'],
    ['/admin/leads', '', 'leadsAll', 'leads'],
    ['/admin/leads/17', '', 'leadDetail', 'leads'],
    ['/admin/lead-queue', '', 'leadsQueue', 'leads'],
    ['/admin/pipeline', '', 'pipelineBoard', 'pipeline'],
    ['/admin/opportunities', '', 'pipelineScores', 'pipeline'],
    ['/admin/opportunities', '?tab=forecast', 'pipelineForecast', 'pipeline'],
    ['/admin/opportunities', '?tab=at_risk', 'pipelineAtRisk', 'pipeline'],
    ['/admin/opportunities', '?tab=bogus', 'pipelineScores', 'pipeline'],
    ['/admin/enterprise-clients', '', 'enterprise', 'enterprise'],
    ['/admin/enterprise-clients/abc-1', '', 'enterpriseClient', 'enterprise'],
    ['/admin/revenue-room', '', 'revenueRoom', 'revenueRoom'],
    ['/admin/revenue-room/cash_collected', '', 'revenueRoomCard', 'revenueRoom'],
    ['/admin/revenue/agent', '', 'agent', 'agent'],
    ['/admin/revenue/approvals', '', 'approvals', 'approvals'],
  ];
  it.each(cases)('%s%s is %s under %s', (path, search, id, parent) => {
    const s = currentScreen(path, search);
    expect(s?.id).toBe(id);
    expect(s?.parent).toBe(parent);
  });

  it('is null for a path that is not a Revenue screen', () => {
    expect(currentScreen('/admin/revenue/nope')).toBeNull();
    expect(currentScreen('/admin/leads/17/extra')).toBeNull();
    expect(currentScreen('/admin/dashboard')).toBeNull();
    expect(currentScreen('')).toBeNull();
  });

  it('every non-section screen path resolves back to itself (idempotent round trip)', () => {
    for (const s of SCREENS.filter((x) => !(x.place === 'work' && x.sections.length === 0))) {
      const [p, q] = s.path.replace(/:[A-Za-z]+/, 'x1').split('?');
      expect(currentScreen(p, q ? `?${q}` : '')?.id).toBe(s.id);
      expect(currentScreen(p, q ? `?${q}` : '')?.id).toBe(s.id);
    }
  });
});

describe('visibleScreens and screenHref by section held', () => {
  it('revenue holders (owner, admin, revenue role: revenue+leads) see everything', () => {
    expect(visibleScreens(['dashboard', 'revenue', 'leads'])).toHaveLength(SCREENS.length - 1);
    expect(ids(visibleScreens(['revenue', 'leads', 'lead_queue']))).toEqual(ids([...SCREENS]));
  });

  it('a leads-only identity sees Today, Leads (All leads, lead detail), Pipeline (Board) and Ask Cory only', () => {
    expect(ids(visibleScreens(['leads']))).toEqual(['today', 'leads', 'leadsAll', 'leadDetail', 'pipeline', 'pipelineBoard', 'agent']);
    expect(screenHref('leads', ['leads'])).toBe('/admin/leads');
  });

  it('a lead_queue-only identity sees only the Review queue tab under Leads', () => {
    expect(ids(visibleScreens(['lead_queue']))).toEqual(['today', 'leads', 'leadsQueue', 'agent']);
    expect(screenHref('leads', ['lead_queue'])).toBe('/admin/lead-queue');
  });

  it('no Revenue section held: nothing', () => {
    expect(visibleScreens([])).toEqual([]);
    expect(visibleScreens(['students', 'program'])).toEqual([]);
    expect(canSee(screenById('cash'), ['leads'])).toBe(false);
  });

  it('screenHref fills params and falls back to the parent without one', () => {
    expect(screenHref('enterpriseClient', undefined, 'a b')).toBe('/admin/enterprise-clients/a%20b');
    expect(screenHref('enterpriseClient')).toBe('/admin/enterprise-clients');
    expect(screenHref('revenueRoomCard', undefined, 'cash_collected')).toBe('/admin/revenue-room/cash_collected');
    expect(screenHref('cash')).toBe('/admin/revenue/cash');
    expect(screenHref('pipelineForecast')).toBe('/admin/opportunities?tab=forecast');
    expect(screenHref('today')).toBe('/admin/revenue');
  });
});
