/**
 * The Revenue Command Center's screens, as data (RV1.2). One list feeds the section bar, the tab bars, the flow
 * strip, the routes, the where-the-old-tabs-went map and (RV5.1) the agent manifest, so they can never disagree.
 * Model: admissionsOps/screens.ts. Kit: REVENUE_COMMAND_CENTER_SPEC.md sections 1 and 2.
 *
 * Unlike Admissions & Ops, the workspace has no single base path: per M0 Q2 (A2) every old URL is kept, so each
 * screen carries an absolute path. Today takes /admin/revenue and the old Revenue dashboard moves to
 * /admin/revenue/cash. A path may carry one `?tab=` query (the Opportunities views, RV3.3).
 *
 * Access is by section (spec rule 3): `sections` lists the mgmt sections, any one of which shows the screen.
 * A section with tabs is visible when the viewer holds any of its visible tabs.
 */

export type SectionKey = 'revenue' | 'leads' | 'lead_queue';

export type RevenueScreenId =
  | 'today' | 'traffic'
  | 'leads' | 'leadsAll' | 'leadsQueue' | 'leadDetail'
  | 'pipeline' | 'pipelineBoard' | 'pipelineScores' | 'pipelineForecast' | 'pipelineAtRisk'
  | 'enterprise' | 'enterpriseClient'
  | 'cash' | 'cashSubscriptions' | 'cashPayments' | 'cashRefunds'
  | 'revenueRoom' | 'revenueRoomCard'
  | 'agent' | 'approvals';

export type FlowKey = 'visitors' | 'leads' | 'openPipeline' | 'enterprise' | 'collected' | 'bookedPerYear';

export interface RevenueScreen {
  id: RevenueScreenId;
  /** Absolute path; `:id` / `:cardKey` params allowed; at most one `?tab=` query. Section entries with tabs reuse their first tab's path. */
  path: string;
  title: string;
  /** work = section bar left; tool = section bar right; tab = inside a section; inner = opened from a screen. */
  place: 'work' | 'tool' | 'tab' | 'inner';
  /** The section-bar entry highlighted while this screen is open (itself for sections). */
  parent: RevenueScreenId;
  /** For inner screens opened from a tab: the tab highlighted. */
  tab?: RevenueScreenId;
  /** The viewer needs any one of these. Empty for a section with tabs: derived from its tabs. */
  sections: readonly SectionKey[];
  /** The old sidebar path this screen takes over, if any (the where-the-old-tabs-went map). */
  absorbs?: string;
  holds: string;
  /** When the screen stops being a placeholder or a bare old page. */
  release: 1 | 2 | 3;
}

const R: SectionKey[] = ['revenue'];
const ANY: SectionKey[] = ['revenue', 'leads', 'lead_queue'];

export const SCREENS: readonly RevenueScreen[] = [
  // A6 (amended at RV1.3): Today and Ask Cory sit under /admin/revenue, which the route gate maps to 'revenue'
  // (sectionForPath, unchanged by RV1.4), so they need 'revenue' until a release changes that gate on purpose.
  { id: 'today', path: '/admin/revenue', title: 'Today', place: 'work', parent: 'today', sections: R, release: 1,
    holds: 'The morning briefing, the monthly cash target, the money flow, KPI tiles and one Needs-attention queue, each item with its source.' },
  { id: 'traffic', path: '/admin/funnel', title: 'Traffic', place: 'work', parent: 'traffic', sections: R, release: 2, absorbs: '/admin/funnel',
    holds: 'The page funnel with a window toggle, linked forward to the leads it produced.' },

  { id: 'leads', path: '/admin/leads', title: 'Leads', place: 'work', parent: 'leads', sections: [], release: 2,
    holds: 'Every lead, and the review queue of leads waiting on a person.' },
  { id: 'leadsAll', path: '/admin/leads', title: 'All leads', place: 'tab', parent: 'leads', sections: ['leads'], release: 2, absorbs: '/admin/leads',
    holds: 'Every lead with its source, status and owner.' },
  { id: 'leadsQueue', path: '/admin/lead-queue', title: 'Review queue', place: 'tab', parent: 'leads', sections: ['lead_queue'], release: 2, absorbs: '/admin/lead-queue',
    holds: 'Leads waiting on a reviewer.' },
  { id: 'leadDetail', path: '/admin/leads/:id', title: 'Lead', place: 'inner', parent: 'leads', tab: 'leadsAll', sections: ['leads'], release: 1,
    holds: 'One lead, opened in People 360.' },

  { id: 'pipeline', path: '/admin/pipeline', title: 'Pipeline', place: 'work', parent: 'pipeline', sections: [], release: 2,
    holds: 'The deal board, opportunity scores, the forecast and the deals at risk.' },
  { id: 'pipelineBoard', path: '/admin/pipeline', title: 'Board', place: 'tab', parent: 'pipeline', sections: ['leads'], release: 2, absorbs: '/admin/pipeline',
    holds: 'Leads by pipeline stage.' },
  { id: 'pipelineScores', path: '/admin/opportunities', title: 'Scores', place: 'tab', parent: 'pipeline', sections: R, release: 2, absorbs: '/admin/opportunities',
    holds: 'Opportunity scores, with Recompute.' },
  { id: 'pipelineForecast', path: '/admin/opportunities?tab=forecast', title: 'Forecast', place: 'tab', parent: 'pipeline', sections: R, release: 2,
    holds: 'The weighted forecast.' },
  { id: 'pipelineAtRisk', path: '/admin/opportunities?tab=at_risk', title: 'At risk', place: 'tab', parent: 'pipeline', sections: R, release: 2,
    holds: 'Opportunities at risk and why.' },

  { id: 'enterprise', path: '/admin/enterprise-clients', title: 'Enterprise', place: 'work', parent: 'enterprise', sections: R, release: 2, absorbs: '/admin/enterprise-clients',
    holds: 'Enterprise clients by stage; the selected client\'s steps open beside the list.' },
  { id: 'enterpriseClient', path: '/admin/enterprise-clients/:id', title: 'Client', place: 'inner', parent: 'enterprise', sections: R, release: 1,
    holds: 'One enterprise client\'s full file.' },

  { id: 'cash', path: '/admin/revenue/cash', title: 'Cash', place: 'work', parent: 'cash', sections: [], release: 1,
    holds: 'Subscriptions, payments and refunds.' },
  { id: 'cashSubscriptions', path: '/admin/revenue/cash', title: 'Subscriptions', place: 'tab', parent: 'cash', sections: R, release: 1, absorbs: '/admin/revenue',
    holds: 'Subscription attention, KPIs, plan mix, tenure and upcoming renewals.' },
  { id: 'cashPayments', path: '/admin/revenue/cash/payments', title: 'Payments', place: 'tab', parent: 'cash', sections: R, release: 2,
    holds: 'Cash collected, reconciliation, collections by type, deposits in flight and the ledger.' },
  { id: 'cashRefunds', path: '/admin/refunds', title: 'Refunds', place: 'tab', parent: 'cash', sections: R, release: 2, absorbs: '/admin/refunds',
    holds: 'Refund and void through the existing confirmation.' },

  { id: 'revenueRoom', path: '/admin/revenue-room', title: 'Revenue Room', place: 'work', parent: 'revenueRoom', sections: R, release: 1, absorbs: '/admin/revenue-room',
    holds: 'The Revenue Room, unchanged.' },
  { id: 'revenueRoomCard', path: '/admin/revenue-room/:cardKey', title: 'Revenue Room card', place: 'inner', parent: 'revenueRoom', sections: R, release: 1,
    holds: 'One Revenue Room card, drilled down.' },

  { id: 'agent', path: '/admin/revenue/agent', title: 'Ask Cory', place: 'tool', parent: 'agent', sections: R, release: 3,
    holds: 'Answers over the hub\'s own data, with sources. Answer mode only.' },
  { id: 'approvals', path: '/admin/revenue/approvals', title: 'Approvals', place: 'tool', parent: 'approvals', sections: R, release: 3,
    holds: 'Everything waiting on a decision, each linking to the screen where it is made.' },
];

/** The nine links of today's REVENUE sidebar group; each is absorbed by exactly one screen. */
export const OLD_PATHS: readonly string[] = [
  '/admin/revenue', '/admin/revenue-room', '/admin/refunds', '/admin/leads', '/admin/pipeline',
  '/admin/enterprise-clients', '/admin/opportunities', '/admin/funnel', '/admin/lead-queue',
];

/** The flow strip, in the order the money moves; each box links to its section. */
export const FLOW_BOXES: ReadonlyArray<{ key: FlowKey; label: string; screen: RevenueScreenId }> = [
  { key: 'visitors', label: 'Visitors', screen: 'traffic' },
  { key: 'leads', label: 'Leads', screen: 'leads' },
  { key: 'openPipeline', label: 'Open pipeline', screen: 'pipeline' },
  { key: 'enterprise', label: 'Enterprise', screen: 'enterprise' },
  { key: 'collected', label: 'Collected', screen: 'cash' },
  { key: 'bookedPerYear', label: 'Booked per year', screen: 'revenueRoom' },
];

export function screenById(id: RevenueScreenId): RevenueScreen {
  const s = SCREENS.find((x) => x.id === id);
  if (!s) throw new Error(`unknown revenue screen ${id}`);
  return s;
}

export function tabsOf(id: RevenueScreenId): RevenueScreen[] {
  return SCREENS.filter((s) => s.place === 'tab' && s.parent === id);
}

/** Whether a viewer holding `held` sees the screen. A section with tabs is seen if any of its tabs is. */
export function canSee(s: RevenueScreen, held: readonly string[]): boolean {
  if (s.sections.length === 0) return tabsOf(s.id).some((t) => canSee(t, held));
  return s.sections.some((k) => held.includes(k));
}

/** Every screen the viewer may see, in registry order. */
export function visibleScreens(held: readonly string[]): RevenueScreen[] {
  return SCREENS.filter((s) => canSee(s, held));
}

/**
 * The URL a screen opens. A section opens its first tab the viewer holds (a lead_queue-only viewer's Leads opens the
 * Review queue). Inner screens need their param; without one they fall back to their parent.
 */
export function screenHref(id: RevenueScreenId, held: readonly string[] = ANY, param?: string): string {
  const s = screenById(id);
  if (s.place === 'work' && s.sections.length === 0) {
    const first = tabsOf(id).find((t) => canSee(t, held));
    return first ? first.path : s.path;
  }
  if (/:[A-Za-z]+/.test(s.path)) {
    return param ? s.path.replace(/:[A-Za-z]+/, encodeURIComponent(param)) : screenHref(s.parent, held);
  }
  return s.path;
}

/** The release now being built; bump it when a release ships. */
export const CURRENT_RELEASE: 1 | 2 | 3 = 1;

/**
 * Whether a tab appears in its section's tab bar yet. A tab that is an existing page (it absorbs an old link) is
 * live from Release 1; a new tab (Forecast, At risk, Payments) appears in its own release, so no tab ever opens a
 * page that does not yet do what its name says.
 */
export function isTabLive(s: RevenueScreen): boolean {
  return Boolean(s.absorbs) || s.release <= CURRENT_RELEASE;
}

/** The breadcrumb for a screen: Revenue, its section, then the tab or inner screen when it is not the section. */
export function breadcrumbFor(s: RevenueScreen, held: readonly string[] = ANY): Array<{ label: string; to?: string }> {
  const section = screenById(s.parent);
  const crumbs: Array<{ label: string; to?: string }> = [{ label: 'Revenue', to: screenHref('today', held) }];
  if (section.id === 'today') return [{ label: 'Revenue' }, { label: 'Today' }];
  crumbs.push({ label: section.title, to: screenHref(section.id, held) });
  if (s.id !== section.id) {
    if (s.tab) crumbs.push({ label: screenById(s.tab).title, to: screenHref(s.tab, held) });
    crumbs.push({ label: s.title });
  }
  delete crumbs[crumbs.length - 1].to;
  return crumbs;
}

/** Section-bar entries: work sections left, tools right, in registry order. */
export const WORK_SECTIONS = SCREENS.filter((s) => s.place === 'work');
export const TOOL_SECTIONS = SCREENS.filter((s) => s.place === 'tool');
