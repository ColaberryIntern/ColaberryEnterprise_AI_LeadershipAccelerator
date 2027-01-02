import type { Hub, HubTab } from './hubs';

/**
 * The hub table (Admin Navigation spec section 1), as data. Read `hubs.ts` for what each field means and why
 * every tab keeps its old link's section. The order here IS the sidebar order.
 *
 * `alsoActiveOn` places each page that has no sidebar link of its own (adminNav.ts UNLISTED_PATH_SECTIONS, the
 * People roster) inside the hub it belongs to, so the right hub lights up on it. It is highlighting only.
 */

type Extra = Partial<Omit<HubTab, 'key' | 'label' | 'path' | 'section' | 'old'>>;
const tab = (key: string, label: string, path: string | undefined, section: string | undefined,
  old: string, from: string | undefined = path, extra: Extra = {}): HubTab =>
  ({ key, label, ...(path ? { path } : {}), ...(section ? { section } : {}), old: { label: old, from: from as string }, ...extra });

export const HUBS: readonly Hub[] = [
  { key: 'home', label: 'Home', icon: 'home-4-line', group: 'home', tabs: [
    tab('dashboard', 'Dashboard', '/admin/dashboard', 'dashboard', 'Dashboard', undefined, { alsoActiveOn: ['/admin/executive-narrative'] }),
    tab('war-room', 'War Room', '/admin/war-room', 'war_room', 'War Room'),
    tab('ceo', 'CEO view', '/admin/ceo', 'intelligence', 'CEO Command'),
    tab('trust', 'Trust Center', '/admin/trust', 'trust', 'Trust Center'),
  ]},
  { key: 'revenue', label: 'Revenue', icon: 'money-dollar-circle-line', group: 'grow', registry: 'revenue', tabs: [
    tab('revenue', 'Revenue', '/admin/revenue', 'revenue', 'Revenue', undefined, { needsYou: { key: 'lead_queue', label: 'Lead review', href: '/admin/lead-queue' },
      fallbacks: [{ section: 'leads', path: '/admin/leads' }, { section: 'lead_queue', path: '/admin/lead-queue' }],
      keywords: ['Revenue Room', 'Refunds', 'Leads', 'Pipeline', 'Enterprise Clients', 'Opportunities', 'Funnel', 'Lead Queue', 'Cash'],
      alsoActiveOn: ['/admin/revenue-room', '/admin/refunds', '/admin/leads', '/admin/pipeline', '/admin/enterprise-clients',
        '/admin/opportunities', '/admin/funnel', '/admin/lead-queue', '/admin/business-accounts'] }),
  ]},
  { key: 'marketing', label: 'Marketing', icon: 'broadcast-line', group: 'grow', tabs: [
    tab('overview', 'Overview', '/admin/marketing', 'campaigns', 'Marketing'),
    tab('campaigns', 'Campaigns', '/admin/campaigns', 'campaigns', 'Campaigns'),
    tab('growth-journey', 'Growth Journey', '/admin/growth-journey', 'campaigns', 'Growth Journey', undefined,
      { alsoActiveOn: ['/admin/explorer-growth'], keywords: ['Explorer Growth'] }),
    tab('visitors', 'Visitors', '/admin/visitors', 'campaigns', 'Visitors', undefined, { alsoActiveOn: ['/admin/tracking-estate'] }),
    tab('card-performance', 'Card performance', '/admin/card-performance', 'synapse_connect', 'Card performance'),
    tab('flyer-jobs', 'Flyer jobs', '/admin/flyer-jobs', 'synapse_connect', 'Flyer jobs'),
    tab('brands', 'Brands', '/admin/marketing/brands', 'brands', 'Brands', undefined,
      { alsoActiveOn: ['/admin/brands', '/admin/marketing/brand-engine'] }),
    tab('sources', 'Lead sources', '/admin/sources', 'lead_ingestion', 'Sources', undefined,
      { alsoActiveOn: ['/admin/apollo', '/admin/import'], keywords: ['Apollo', 'Import'] }),
    tab('ingest-logs', 'Ingest logs', '/admin/ingest-logs', 'lead_ingestion', 'Ingest Logs'),
    tab('routing-rules', 'Routing rules', '/admin/routing-rules', 'lead_ingestion', 'Routing Rules'),
    tab('autonomous', 'Autonomous', '/admin/autonomous', 'lead_ingestion', 'Autonomous'),
  ]},
  { key: 'communications', label: 'Communications', icon: 'chat-3-line', group: 'grow', tabs: [
    tab('calendar', 'Calendar', '/admin/comms-hub', 'comms_hub', 'Communications Hub'),
    tab('messages', 'Messages', '/admin/communications', 'campaigns', 'Communications'),
    tab('outbound', 'Outbound approvals', '/admin/outbound-approvals', undefined, 'Outbound approvals', undefined, { fullAdmin: true, needsYou: { key: 'maya_outbound', label: 'Outbound messages' } }),
    tab('content-queue', 'Content queue', '/admin/content-queue', 'inbox_content', 'Content Queue', undefined, { needsYou: { key: 'content_queue', label: 'Content to publish' } }),
    tab('inbox', 'Inbox', '/admin/inbox', 'inbox_content', 'Inbox COS'),
    tab('missed', 'Missed opportunities', '/admin/missed-opportunities', 'inbox_content', 'Missed Opportunities'),
    tab('voice-studio', 'Voice Studio', '/admin/voice-studio', undefined, 'Voice Studio', undefined, { fullAdmin: true }),
  ]},
  { key: 'gov', label: 'Gov Contracts', icon: 'government-line', group: 'grow', tabs: [
    tab('opportunities', 'Opportunities', '/admin/gov-opportunities', 'program', 'Gov Opportunities', undefined,
      { alsoActiveOn: ['/admin/gov-services'], keywords: ['Our Services'] }),
    tab('waiting', 'Waiting on me', '/admin/my-gov-contracts', 'gov_contracts', 'Waiting on me', undefined, { needsYou: { key: 'gov_waiting', label: 'Gov: waiting on me' } }),
    tab('contracts', 'Contracts', undefined, 'gov_contracts', 'Contracts', 'live:gov',
      { live: 'gov', livePaths: [/^\/admin\/internship\/gov-contract\/[A-Za-z0-9-]{1,64}$/] }),
  ]},
  { key: 'admissions-ops', label: 'Admissions & Ops', icon: 'graduation-cap-line', group: 'students', registry: 'admissions_ops', tabs: [
    tab('overview', 'Admissions & Ops', '/admin/admissions-ops', 'admissions_ops', 'Admissions & Ops', undefined, { needsYou: { key: 'admissions_approvals', label: 'Admissions approvals', href: '/admin/admissions-ops/approvals' } }),
  ]},
  { key: 'students', label: 'Students', icon: 'file-user-line', group: 'students', tabs: [
    tab('story', 'Student Story', '/admin/students', 'students', 'Student Story', undefined, { alsoActiveOn: ['/admin/people'] }),
    tab('portfolio', 'Portfolio Review', '/admin/career-review', 'career_review', 'Portfolio Review', undefined, { needsYou: { key: 'portfolio_reviews', label: 'Portfolio reviews' } }),
    tab('my-day', 'My Day', 'https://advisor.colaberry.ai/my-day/', 'students', 'My Day', undefined, { newTab: true }),
    tab('ai-training', 'AI Training', '/admin/ai-training-enter', 'students', 'AI Training', undefined,
      { newTab: true, requiresMgmtBridge: true }),
  ]},
  { key: 'placement', label: 'Placement', icon: 'user-star-line', group: 'students', tabs: [
    tab('students', 'Student prep', '/admin/placement/students', 'placement', 'Student prep'),
    tab('queue', 'Review queue', '/admin/placement/queue', 'placement', 'Review queue', undefined, { needsYou: { key: 'placement_reviews', label: 'Placement reviews' } }),
    tab('inboxes', 'Inbox health', '/admin/placement/inboxes', 'placement', 'Inbox health'),
    tab('bookings', 'Bookings', '/admin/placement/bookings', 'placement', 'Bookings'),
    tab('fees', 'Placements and fees', '/admin/placement/fees', 'placement', 'Placements and fees'),
  ]},
  { key: 'program', label: 'Program', icon: 'book-2-line', group: 'students', tabs: [
    tab('accelerator', 'Accelerator', '/admin/accelerator', 'program', 'Accelerator', undefined, {
      alsoActiveOn: ['/admin/community-roles', '/admin/cert-prep', '/admin/case-studies', '/admin/projects', '/admin/feed-control-governance'] }),
    tab('curriculum', 'Curriculum', '/admin/orchestration', 'program', 'Curriculum', undefined, { alsoActiveOn: ['/admin/cape-settings'] }),
    tab('live-studio', 'Live Studio setup', '/admin/live/studio', 'program', 'Live Studio setup', undefined, { newTab: true }),
  ]},
  { key: 'interns', label: 'Interns', icon: 'user-follow-line', group: 'team', tabs: [
    tab('applications', 'Applications', '/admin/internship', 'internship', 'Interns'),
  ]},
  { key: 'ai-workforce', label: 'AI Workforce', icon: 'robot-2-line', group: 'team', tabs: [
    tab('agents', 'Agents', undefined, 'agents', 'Agents', 'live:agents', { live: 'agents',
      livePaths: [/^\/admin\/agents\/[A-Za-z0-9_-]{1,64}$/, /^\/admin\/internship\/agent\/[A-Za-z0-9_-]{1,64}$/] }),
    tab('organization', 'Organization', '/admin/workforce', 'program', 'AI Organization', undefined, { alsoActiveOn: ['/admin/agent-orphans'] }),
    tab('agent-dashboard', 'Agent dashboard', '/admin/agent-dashboard', 'dashboard', 'Agents', undefined,
      { alsoActiveOn: ['/admin/all-domains', '/admin/builder-path'] }),
    tab('tools', 'Tools', '/admin/tools', 'program', 'Tools'),
    tab('factory', 'Project Factory', '/admin/factory', 'program', 'Project Factory'),
    tab('cb-system', 'CB System', '/admin/cb-system', 'intelligence', 'CB System'),
  ]},
  { key: 'intelligence', label: 'Intelligence', icon: 'cpu-line', group: 'team', tabs: [
    tab('os', 'Intelligence OS', '/admin/intelligence', 'intelligence', 'Intelligence OS', undefined, { alsoActiveOn: ['/admin/knowledge-ops'] }),
    tab('enterprise', 'Enterprise Intelligence', '/admin/brain', 'program', 'Enterprise Intelligence'),
    tab('insights', 'Insights', '/admin/insights', 'intelligence', 'Insights'),
  ]},
  { key: 'system', label: 'System', icon: 'settings-3-line', group: 'settings', tabs: [
    tab('operations', 'Platform Operations', '/admin/system/operations', 'system', 'Platform Operations', undefined,
      { alsoActiveOn: ['/admin/events', '/admin/work-ledger-health', '/admin/automation'] }),
    tab('orchestration-health', 'Orchestration Health', '/admin/orchestration-health', 'orchestration_health', 'Orchestration Health'),
    tab('tickets', 'Tickets', '/admin/tickets', 'system', 'Tickets'),
    tab('reports', 'Automated Reports', '/admin/reports', 'system', 'Automated Reports'),
    tab('governance', 'Governance', '/admin/governance', 'intelligence', 'Governance'),
    tab('governance-policy', 'Governance Policies', '/admin/governance-policy', 'intelligence', 'Governance Policies'),
    tab('settings', 'Settings', '/admin/settings', 'system', 'Settings'),
  ]},
];
