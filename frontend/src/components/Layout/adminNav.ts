/**
 * The campus HQ building is generated from this file (components/campus/hq/hqModel.ts). Nothing else needs editing when you add, move or rename a link.
 *
 * adminNav.ts — admin sidebar information architecture.
 * Pinned links always show; labeled groups are collapsible (see AdminLayout).
 * `icon` is a RemixIcon name without the `ri-` prefix (the brand icon set,
 * loaded via src/colaberry/tokens/fonts.css).
 */
// `section` is the management-portal RBAC section key (mirrors backend
// mgmtRoles.ts SECTION_KEYS). AdminLayout hides a link/group when the logged-in
// admin's role can't access its section; the backend enforces the same.
// `newTab` renders the link as a plain <a target="_blank"> instead of a router
// <Link> (mirrors the portal sidebar's identical NavItem.newTab pattern) — for
// external destinations (My Day) or internal bridge-landing pages (AI Training)
// where the current admin tab should stay put. `requiresMgmtBridge` hides the
// link unless AuthContext's `hasPortalAccount` is true — true for either a
// bridge-minted staff session OR a direct admin_users login whose email is
// linked to a staff CommunityMember (see mgmtBridgeService.loadStaffPortalLinkByEmail).
// A legacy admin with no staff link at all has no enrollment to send to, so the
// link would always 403 for them.
import { PROGRAM_NAV_GROUPS } from './adminNavProgramGroups';

export interface NavLink {
  path: string; label: string; icon: string; section?: string; newTab?: boolean; requiresMgmtBridge?: boolean;
  /** Career Prep v27: open in the same tab from the campus tower (default: a new admin tab). */ inPlace?: boolean;
  /** RV1.4: where the link goes for a viewer who lacks `section` but holds one of these (first held wins). See adminNavResolve.ts. */
  fallbacks?: ReadonlyArray<{ section: string; path: string }>;
  /** RV1.4: other words the Jump-to search matches (the old page names a consolidated entry replaced). */
  keywords?: readonly string[];
  /** RV1.4: other path prefixes on which this link is highlighted (the pages its workspace wraps). */
  alsoActiveOn?: readonly string[];
}
/**
 * C92: a LIVE sub-list under a group (its entries come from the server, row-scoped for the viewer), e.g. Interns -> Gov Contracts.
 * Declared here, not in the sidebar component, so the admin sidebar AND the Campus HQ building both render it from this one
 * place: add a sub-list here and both show it. `source` names the feed (adminSubNav.ts maps each feed to entries).
 */
export type NavSubListSource = 'gov' | 'agents';
export interface NavSubList {
  source: NavSubListSource; label: string; section: string; icon: string;
  /** The admin pages its entries open, as strict one-segment patterns: the Management Portal bridge accepts these (mgmtNext.ts). */
  paths: RegExp[];
}
export interface NavGroup { label: string | null; section: string; links: NavLink[]; subLists?: NavSubList[]; }

/** Always-visible quick set above the collapsible groups. */
export const PINNED_LINKS: NavLink[] = [
  { path: '/admin/dashboard', label: 'Dashboard', icon: 'dashboard-line', section: 'dashboard' },
  // Admin OS executive home. On 'dashboard' and NOT 'war_room': every scoped
  // role holds the former and none holds the latter, so building it on the War
  // Room's section would have stripped the landing page from five of eight
  // roles. Pinned rather than grouped because it is the destination the other
  // domains hang off.
  { path: '/admin/war-room', label: 'War Room', icon: 'radar-line', section: 'war_room' },
  { path: '/admin/trust', label: 'Trust Center', icon: 'shield-check-line', section: 'trust' },
  // Admissions & Ops Command Center (AO1.3): Taiwo's workspace. One entry; its 16 screens are reached from the
  // page's own section bar (the Marketing consolidation pattern), so the child paths resolve here by prefix.
  { path: '/admin/admissions-ops', label: 'Admissions & Ops', icon: 'graduation-cap-line', section: 'admissions_ops' },
  // Revenue Command Center (RV1.4): one entry replaces the nine REVENUE links (M0 Q1); its sections, tabs and the old
  // pages are reached from the workspace's own section bar. A sales rep (leads) or a Lead Queue reviewer (lead_queue)
  // gets the same entry, opening on the section they hold. The old paths keep their sections in UNLISTED below.
  { path: '/admin/revenue', label: 'Revenue', icon: 'money-dollar-circle-line', section: 'revenue',
    fallbacks: [{ section: 'leads', path: '/admin/leads' }, { section: 'lead_queue', path: '/admin/lead-queue' }],
    keywords: ['Revenue Room', 'Refunds', 'Leads', 'Pipeline', 'Enterprise Clients', 'Opportunities', 'Funnel', 'Lead Queue', 'Cash'],
    alsoActiveOn: ['/admin/revenue-room', '/admin/refunds', '/admin/leads', '/admin/pipeline', '/admin/enterprise-clients',
      '/admin/opportunities', '/admin/funnel', '/admin/lead-queue'] },
  // Support role's sole surface (also visible to owner/admin who hold 'students').
  { path: '/admin/students', label: 'Student Story', icon: 'file-user-line', section: 'students' },
  // Portfolio review. Its own section so a Mentor can be granted THIS and nothing
  // else; mgmtRoles gives them ['dashboard','career_review'].
  { path: '/admin/career-review', label: 'Portfolio Review', icon: 'award-line', section: 'career_review' },
  // advisor.colaberry.ai's own "My Day" queue — a separate app with its own
  // Google SSO, so this is a plain external link, no session bridge needed.
  { path: 'https://advisor.colaberry.ai/my-day/', label: 'My Day', icon: 'calendar-check-line', section: 'students', newTab: true },
  // Reverse of "Management Portal": a staff member jumps back into their OWN
  // connected student portal account with no separate login. Lands on
  // /admin/ai-training-enter, which mints a portal token and redirects.
  { path: '/admin/ai-training-enter', label: 'AI Training', icon: 'book-open-line', section: 'students', newTab: true, requiresMgmtBridge: true },
];

export const NAV_GROUPS: NavGroup[] = [
  // Marketing — the social publishing workflow, in the order the work happens.
  //
  // Every one of these pages was built and routed, and until 2026-09-17 not one of them
  // appeared here: the sidebar advertised a single "Marketing" link to the analytics
  // dashboard, and the Composer, Content queue, Calendar, Publishing queue and Brands were
  // reachable only by typing a URL. The pages were shipped against a spec that listed
  // fifteen destinations, the nav was written for the ones that did not exist yet, and a
  // test (adminNavMarketing.test.ts) forbade the built ones from the sidebar - so each page
  // became an orphan on the day it landed and a green suite kept it there.
  //
  // `section: 'campaigns'` is deliberate and must not become 'marketing': it is the section
  // the BACKEND gate already maps these APIs to (mgmtSectionGate PATH_SECTION covers
  // /api/admin/brands and /api/admin/content), and a link whose section the API does not
  // recognise renders for someone the API will then 403.
  { label: 'Marketing', section: 'campaigns', links: [
    // LABELS AND ORDER COME FROM ALI'S PROTOTYPE (2026-10-07, artifact "Colaberry Marketing
    // Prototype"). Every path is unchanged, so no link, bookmark or test that names a route
    // breaks - this renames what the operator reads and reorders it to match the work:
    // write something, see everything, see when, build where it points, watch it go out,
    // read the result, and set the thing up.
    //
    // "Composer" and "Content" were the system's words for itself. "New post" and "All posts"
    // are what somebody is actually trying to do, which is the whole point of the redesign.
    // ONE ENTRY, on purpose. Ali, 2026-10-08: "Delete the link on the left side navigation so we
    // can just have one button for Marketing." Eight sidebar rows for one section made the rail
    // the navigation and the Overview a page nobody needed; now the Overview IS the navigation.
    //
    // THE PAGES ARE NOT DELETED - explicitly: "Don't delete the page." Every route still exists
    // and is reachable from the Overview, from a breadcrumb and from a bookmark. Deleting them
    // would delete the composer, which is where a post is written. See MarketingHub for the
    // entry points this replaced.
    { path: '/admin/marketing', label: 'Marketing', icon: 'broadcast-line' },
  ]},
  // Brands — its own group as of 2026-10-16, because brand admin became its own section key.
  //
  // This is a SECOND sidebar row next to Marketing, which narrows the 8 Oct instruction ("just
  // have one button for Marketing"). That instruction collapsed eight rows belonging to ONE
  // owner into one; this row belongs to a DIFFERENT owner. The product-experience intern holds
  // `brands` and nothing else, and without an entry here she signs in to a dashboard with no way
  // to reach the only page she has been granted — nav is gated by section, not by role, so there
  // is no way to show her a link inside a group she cannot see.
  //
  // Marketing keeps brands too (the role lists it), so Sarbjit sees this row as well. That is the
  // cost of the split and it is one row.
  { label: 'Brands', section: 'brands', links: [
    { path: '/admin/marketing/brands', label: 'Brands', icon: 'global-line' },
  ]},
  { label: 'Campaigns', section: 'campaigns', links: [
    { path: '/admin/campaigns', label: 'Campaigns', icon: 'megaphone-line' },
    { path: '/admin/communications', label: 'Communications', icon: 'chat-3-line' },
    { path: '/admin/visitors', label: 'Visitors', icon: 'eye-line' },
    // Card performance reads Synapse Connect data, so it carries that section (the API gates on it too), not campaigns.
    { path: '/admin/card-performance', label: 'Card performance', icon: 'qr-code-line', section: 'synapse_connect' },
    // Flyer jobs (FJ1): the tasker links behind the flyer QR cards. Synapse Connect data, so the same section.
    { path: '/admin/flyer-jobs', label: 'Flyer jobs', icon: 'map-pin-line', section: 'synapse_connect' },
    // Explorer Growth's own nav entry was REMOVED here (Ali, 2026-12-01: "Explorer
    // growth and growth journey should be 1 and broken down by brand"). The two pages
    // had already been merged - `/admin/explorer-growth` renders
    // `ExplorerGrowthRedirect`, which forwards to this workspace whenever the master
    // flag is on - so the entry was a second link onto the same page.
    //
    // THE ROUTE STAYS, and it is classified in UNLISTED_PATH_SECTIONS below rather
    // than deleted outright. That is load-bearing: `sectionForPath` reads ALL_LINKS,
    // so removing the link alone would return null for the path, and ProtectedRoute's
    // `allowed = section ? canSection(section) : !isScopedRep` would then bounce every
    // scoped identity following an old bookmark - off a path the API would have
    // served, and away from the flag-off fallback to Explorer's own page.
    //
    // Growth Journey OS workspace (Phase 6, T613). Same group, same section, and for
    // the same reason the row above gives: `campaigns` is what the BACKEND gate
    // classifies `/api/admin/growth-journey` under (`mgmtSectionGate.ts`), so nav
    // visibility and API access agree by construction. The detail page at
    // `/admin/growth-journey/handoffs/:id` needs NO UNLISTED_PATH_SECTIONS row:
    // `sectionForPath` matches by longest prefix, so this entry already resolves it.
    // `adminNavGrowthJourney.test.ts` asserts that rather than leaving it to be assumed.
    { path: '/admin/growth-journey', label: 'Growth Journey', icon: 'route-line' },
  ]},
  { label: 'Lead Ingestion', section: 'lead_ingestion', links: [
    { path: '/admin/sources', label: 'Sources', icon: 'upload-cloud-2-line' },
    { path: '/admin/ingest-logs', label: 'Ingest Logs', icon: 'file-list-3-line' },
    { path: '/admin/routing-rules', label: 'Routing Rules', icon: 'node-tree' },
    { path: '/admin/autonomous', label: 'Autonomous', icon: 'lightbulb-flash-line' },
  ]},
  // AI Internship applications. Its own group because it has its own section
  // key: the queue carries an applicant's resume, phone number and interview
  // transcript, which is a wider grant than the Program group's curriculum work.
  // The section matches what mgmtSectionGate classifies /api/admin/internship
  // under, so nav visibility and API access agree by construction — a link that
  // renders for someone the API will then 403 is the failure this file keeps
  // warning about. Admissions (Dhee) holds this section, so she sees it here.
  //
  // The "Interns" group. Its link opens the Interns hub (the application queue + the Agents tab,
  // which stays gated INSIDE the page by `agents` so Admissions — who holds only `internship` —
  // never sees it). The Agents sub-list is a nested, expandable node rendered dynamically under this
  // group by AdminLayout (one per agent domain, gated `agents`, so Admissions never sees it).
  // Gov Contracts USED to be a second sub-list here; as of 2026-11-17 it is its own top-level group
  // (see "Gov Contracts" below), per Ali: "remove Gov Contracts from under the interns section into
  // its own group ... Gov Contracts should be its own group separated from everything else."
  { label: 'Interns', section: 'internship', links: [
    { path: '/admin/internship', label: 'Interns', icon: 'user-follow-line' },
  ], subLists: [
    // C92: each agent domain (the sidebar and the building read these)
    { source: 'agents', label: 'Agents', section: 'agents', icon: 'robot-2-line',
      paths: [/^\/admin\/agents\/[A-Za-z0-9_-]{1,64}$/, /^\/admin\/internship\/agent\/[A-Za-z0-9_-]{1,64}$/] },
  ]},
  // Gov Contracts — its own top-level group as of 2026-11-17 (Ali: "remove Gov Contracts from under
  // the interns section into its own group ... Gov Contracts should be its own group separated from
  // everything else"). It leads with Gov Opportunities (the Opportunity Pulse pipeline), from which
  // "Our Services" is now reached — that link was removed from the sidebar and lives on the Gov
  // Opportunities page — then the live per-contract sub-list of pursuits being worked.
  //
  // SECTION is 'program' to match the backend: Gov Opportunities is served by /api/admin/factory/*,
  // which mgmtSectionGate maps to 'program', so nav visibility and API access agree by construction
  // (the same reason this link carried 'program' when it sat in the Program group). The Contracts
  // sub-list keeps its OWN 'gov_contracts' section (owner/Kes), gated independently of the group: a
  // holder of 'gov_contracts' but not 'program' still sees the group, kept alive by the sub-list
  // alone (visibleNavGroups), with the contracts and no Gov Opportunities link.
  //
  // Gov Qualification stays INTAKE-ONLY with no sidebar item (reached from the Opportunities "Qualify"
  // flow + the gov-pursuit-morning ZIP routine); its /admin/gov-qualification route stays registered.
  { label: 'Gov Contracts', section: 'program', links: [
    { path: '/admin/gov-opportunities', label: 'Gov Opportunities', icon: 'government-line', section: 'program' },
    // GV2.2: the gov proposals lead's section (needs, packages, filings, results). Its own 'gov_contracts' gate, like the API.
    { path: '/admin/my-gov-contracts', label: 'Waiting on me', icon: 'inbox-line', section: 'gov_contracts' },
  ], subLists: [
    // C92: each pursuit with a build and an active intern (the sidebar and the Campus HQ building read these).
    { source: 'gov', label: 'Contracts', section: 'gov_contracts', icon: 'government-line',
      paths: [/^\/admin\/internship\/gov-contract\/[A-Za-z0-9-]{1,64}$/] },
  ]},
  // CH1.3 Communications Hub: events, thumbnails, going live and member announcements, for the Community Organizer
  // (and Taiwo, through an extra section). One link: its tabs (/events, /compose, /schedule) are child paths, which
  // sectionForPath resolves by prefix, so they need no UNLISTED_PATH_SECTIONS rows. It sits BEFORE Placement on
  // purpose: the campus tower numbers floors top-down, so a group after Placement would move Career Prep's floor.
  { label: 'Communications Hub', section: 'comms_hub', links: [
    { path: '/admin/comms-hub', label: 'Communications Hub', icon: 'calendar-event-line' },
  ]},
  // Career Prep v27 (CP2.1): one floor, three names in the campus tower (students: Career Prep; partners: Hiring; staff:
  // Placement). Release 1 shipped each student's prep, read-only; Releases 2 and 3 add the kit's interview desk (F9):
  // review queue, inbox health, bookings, placements and fees. Staff doors open in place (M1 Q5 default).
  { label: 'Placement', section: 'placement', links: [
    { path: '/admin/placement/students', label: 'Student prep', icon: 'user-star-line', inPlace: true },
    { path: '/admin/placement/queue', label: 'Review queue', icon: 'inbox-unarchive-line', inPlace: true },
    { path: '/admin/placement/inboxes', label: 'Inbox health', icon: 'mail-check-line', inPlace: true },
    { path: '/admin/placement/bookings', label: 'Bookings', icon: 'calendar-check-line', inPlace: true },
    { path: '/admin/placement/fees', label: 'Placements and fees', icon: 'hand-coin-line', inPlace: true },
  ]},
  { label: 'Inbox & Content', section: 'inbox_content', links: [
    { path: '/admin/inbox', label: 'Inbox COS', icon: 'inbox-2-line' },
    { path: '/admin/missed-opportunities', label: 'Missed Opportunities', icon: 'mail-close-line' },
    { path: '/admin/content-queue', label: 'Content Queue', icon: 'article-line' },
  ]},
  ...PROGRAM_NAV_GROUPS,
];

/** Flat list for the "jump to" search — each link carries its section (a group's
 *  links inherit the group's section) so search results can be RBAC-filtered too. */
export const ALL_LINKS: NavLink[] = [
  ...PINNED_LINKS,
  ...NAV_GROUPS.flatMap((g) => g.links.map((l) => ({ ...l, section: l.section ?? g.section }))),
];

/**
 * Admin routes every authenticated admin identity may reach regardless of
 * section, because they are about the account itself rather than any data
 * surface. Kept tiny on purpose.
 */
export const UNIVERSAL_ADMIN_PATHS: readonly string[] = ['/admin/change-password'];

/**
 * Paths whose access the API decides, because one section key cannot express it.
 *
 * The nav's model is one section per path, and ProtectedRoute inherits it. The
 * People roster breaks that model: it legitimately serves five sections (leads,
 * revenue, students, program, career_review), so ANY single key here would bounce
 * roles the API authorises - pick 'students' and a revenue identity is refused a
 * page the backend would happily serve.
 *
 * Listing it here lets an authenticated admin reach the page, where the API makes
 * the real decision. That is not a loosening: /api/admin/people re-checks with
 * hasAnyPersonScope() - stricter than any single section, since it denies
 * community_organizer, who holds 'dashboard' - and applies the row-level
 * lifecycle scope inside the SQL. The page renders the 403 plainly when it comes.
 *
 * This mirrors the AGNOSTIC list in the backend's mgmtSectionGate deliberately,
 * so the two gates cannot drift into disagreeing about this one path.
 *
 * Keep this list tiny. A path belongs here only when it genuinely serves several
 * sections AND its API enforces scope itself.
 */
export const API_ENFORCED_PATHS: readonly string[] = ['/admin/people'];

/**
 * Admin routes that have a SECTION but deliberately no sidebar entry.
 *
 * Discovery for the Admin OS consolidation found 74 admin routes against 44 nav
 * paths. Twelve live surfaces had no nav entry at all, and the two gates then
 * disagreed about them: `sectionForPath()` returned null, so ProtectedRoute's
 * `allowed = section ? canSection(section) : !isScopedRep` ADMITTED every
 * mgmt-role identity, while the backend's `mgmtSectionGate` is deny-by-default
 * and 403d them. Not a data leak — the API is the gate that holds — but a
 * mentor could reach /admin/apollo and get a shell that failed every call with
 * nothing explaining why. That is the latent 403 the mgmtSectionGate comments
 * already warn about twice.
 *
 * Classifying them here fixes the disagreement without adding nine items to a
 * sidebar that is about to be reorganised into six domains. Each row must have
 * a matching prefix in the backend's PATH_SECTION, or the two gates drift
 * apart again — which is the whole failure this closes.
 *
 * Three further orphans were retired outright rather than classified
 * (/admin/refactored/builder, /admin/refactored/client, /admin/va-erp): each
 * documented itself as a prototype or demo-scope surface.
 */
export const UNLISTED_PATH_SECTIONS: ReadonlyArray<readonly [string, string]> = [
  // W41: off the menu, still reached from each Enterprise Client. Same section it had as a Revenue link.
  ['/admin/business-accounts', 'revenue'],
  // RV1.4: the eight Revenue pages that left the sidebar for the Revenue workspace's section bar, each with the
  // section it had as a sidebar link, so sectionForPath and ProtectedRoute answer exactly as before.
  ['/admin/revenue-room', 'revenue'],
  ['/admin/refunds', 'revenue'],
  ['/admin/enterprise-clients', 'revenue'],
  ['/admin/opportunities', 'revenue'],
  ['/admin/funnel', 'revenue'],
  ['/admin/leads', 'leads'],
  ['/admin/pipeline', 'leads'],
  ['/admin/lead-queue', 'lead_queue'],
  // Acquisition tooling — sits with the lead-ingestion surfaces it feeds.
  ['/admin/apollo', 'lead_ingestion'],
  ['/admin/import', 'lead_ingestion'],
  // Tracking estate across the properties — the same section as Visitors.
  ['/admin/tracking-estate', 'campaigns'],
  // Explorer Growth: off the menu since 2026-12-01, still a live route. It renders
  // `ExplorerGrowthRedirect`, which forwards to /admin/growth-journey while the master flag
  // is on and falls back to Explorer's own page when it is off. `campaigns` is not a choice
  // here: it must match the backend's PATH_SECTION row for `/api/admin/explorer-growth`
  // (mgmtSectionPaths.ts), or the two gates drift and a bookmark lands on a shell whose every
  // call 403s. Same reason as the /admin/brands row below, which is also a redirect.
  ['/admin/explorer-growth', 'campaigns'],
  // Executive summary — the Command Center's own job, so the landing section.
  ['/admin/executive-narrative', 'dashboard'],
  // Brand administration. The page lives at /admin/marketing/brands; this entry keeps the OLD
  // path classified, because /admin/brands still resolves (it redirects, preserving the query
  // string the LinkedIn OAuth callback returns with). Without it a scoped identity following a
  // bookmark is bounced off a path the API would have served: ProtectedRoute computes
  // `allowed = section ? canSection(section) : !isScopedRep`, so a null here and a real section
  // there disagree. Caught by adminNavMarketing.test.ts asserting the two sides agree.
  //
  // 'brands' as of 2026-10-16, matching the backend's PATH_SECTION remap. Only the LEGACY path
  // is listed here: /admin/marketing/brands is now a real nav link in the Brands group, and
  // sectionForPath searches both lists on the same longest-prefix rule, so listing it twice
  // would be duplication rather than belt and braces. Being a child of /admin/marketing does
  // not pull it back to 'campaigns' — the longer path wins.
  ['/admin/brands', 'brands'],
  // Brand engine approval page (BE2.2): a brands surface, matching the backend's
  // /api/admin/marketing/brand-content -> brands row in mgmtSectionPaths. Without it the longest
  // prefix would be /admin/marketing and a brands-only identity would be bounced.
  ['/admin/marketing/brand-engine', 'brands'],
  // Audit ledger. Classified from what it QUERIES (event_type, actor,
  // entity_type, entity_id, payload) rather than from its name — it is a
  // system audit trail, not a marketing events page.
  ['/admin/events', 'system'],
  ['/admin/work-ledger-health', 'system'],
  ['/admin/automation', 'system'],
  // AI workforce and knowledge operations.
  ['/admin/agent-orphans', 'intelligence'],
  ['/admin/knowledge-ops', 'intelligence'],
  // Folded into the Accelerator page's tabs on 2026-09-08 and removed from the
  // Program nav group. Every one of these keeps a live route and a working
  // page, so each MUST keep its section: the backend's mgmtSectionGate maps
  // /api/admin/community, /api/admin/cert-prep, /api/admin/case-studies,
  // /api/admin/projects and /api/admin/feed-control all to 'program', and this
  // list is the frontend half of that contract. Without these rows
  // sectionForPath() returns null for the routes and ProtectedRoute bounces
  // every scoped identity off pages the API would happily serve — while a
  // legacy admin typing the URL still gets a working page, which is the
  // silent, role-dependent breakage this file warns about twice above.
  ['/admin/community-roles', 'program'],
  ['/admin/cert-prep', 'program'],
  ['/admin/case-studies', 'program'],
  ['/admin/projects', 'program'],
  ['/admin/feed-control-governance', 'program'],
  // Architecture Skills (the CAPE rubric) became a tab on the Curriculum page
  // in the same pass — curriculum configuration, authored by the people who
  // author the curriculum. Its route stays live and its section is unchanged.
  ['/admin/cape-settings', 'program'],
  // Our Services (Colaberry's offering catalog, matched advisory against opportunities) left the sidebar
  // on 2026-11-17 and is now reached only from a link on the Gov Opportunities page. Its route stays live;
  // classified here so sectionForPath still returns 'program' (backend mgmtSectionGate covers
  // /api/admin/factory/services) and ProtectedRoute does not bounce a scoped identity off it. The Gov
  // Company Dossier sits under it at /admin/gov-services#dossier (/admin/gov-dossier redirects there).
  ['/admin/gov-services', 'program'],
  // AF12.2. The two programme-wide agent reads left the sidebar on 2026-11-20 and are reached from
  // the Agents hub's "Across everyone" group instead. 'program' is the section they already had,
  // inherited from the Program group, so removing the nav entry changes WHERE they are reached
  // from and nothing at all about WHO may open them. See the Program group above for why these two
  // rows are load-bearing rather than tidy.
  ['/admin/all-domains', 'program'],
  ['/admin/builder-path', 'program'],
];

/**
 * The RBAC section governing an admin route, or null when the path has no nav
 * entry (detail routes under a nav path resolve to their parent's section).
 *
 * Longest-prefix wins so a more specific entry beats a shorter one, and the
 * match is `/`-delimited so '/admin/leads' never claims '/admin/leadsomething'.
 * `newTab` entries are external or bridge destinations, not routes in this app,
 * so they are skipped.
 */
export function sectionForPath(pathname: string): string | null {
  let bestPath = '';
  let bestSection: string | null = null;

  for (const link of ALL_LINKS) {
    if (link.newTab || !link.section) continue;
    if (pathname === link.path || pathname.startsWith(link.path + '/')) {
      if (link.path.length > bestPath.length) {
        bestPath = link.path;
        bestSection = link.section;
      }
    }
  }

  // Routes with a section but no sidebar entry. Same longest-prefix rule, so a
  // nav entry and an unlisted entry compete on specificity rather than on which
  // list they happen to live in.
  for (const [path, section] of UNLISTED_PATH_SECTIONS) {
    if (pathname === path || pathname.startsWith(path + '/')) {
      if (path.length > bestPath.length) {
        bestPath = path;
        bestSection = section;
      }
    }
  }

  return bestSection;
}

// Where a role would rather land, in order, before falling back to whatever it
// can reach. Keeps a sales rep on Leads instead of Pipeline purely because
// Pipeline sorts earlier in some future nav edit.
// '/admin/lead-queue' (RV1.4): a Lead Queue reviewer used to land there through ALL_LINKS; it is unlisted now.
const LANDING_PREFERENCE = ['/admin/dashboard', '/admin/leads', '/admin/students', '/admin/lead-queue'];

/**
 * The best landing route for an identity, given its section predicate. Used for
 * the post-login destination and as the bounce target when someone reaches a
 * route outside their scope, so the redirect always terminates somewhere real.
 */
export function firstAccessiblePath(canSection: (section: string) => boolean): string {
  for (const path of LANDING_PREFERENCE) {
    const section = sectionForPath(path);
    if (section && canSection(section)) return path;
  }
  const link = ALL_LINKS.find((l) => !l.newTab && canSection(l.section as string));
  return link ? link.path : UNIVERSAL_ADMIN_PATHS[0];
}

/**
 * The groups this viewer should see, with each group's links already filtered to their sections.
 *
 * ## The bug this fixes, reported from the outside
 *
 * Quincy Ninying, 2 Nov 2026: *"The Agents tab is still not in my sidebar. I signed out and back
 * in, and tried again in a private window. My menu shows only Dashboard, My Domain, Change
 * Requests, Tickets, Automated Reports and Settings. There is no refusal message, the tab is
 * simply not listed."*
 *
 * He was right, and his grants were never the problem: he holds `agents`
 * (`mgmt_role: platform` plus the extra), and the agent-factory feed returns his `platform` domain.
 *
 * The group survived or died on its LINKS alone. "Agents" is a sub-list of the Interns group, whose
 * one link needs `internship`. A viewer holding `agents` but not `internship` lost the whole group
 * before its sub-lists were ever looked at — so a node he was entitled to vanished with no refusal
 * to explain it, which is the worst version of this failure: nothing to search for and nothing to
 * report but an absence.
 *
 * Six of the seven agent builders are in that position (platform, marketing, curriculum,
 * product_experience, lead_intake, revenue). The seventh, Tashima Diah, holds `internship_review`
 * and therefore `internship` — and she is the one builder who did not report a missing tab, which
 * is the confirmation rather than the coincidence.
 *
 * ## What stays true
 *
 * A sub-list is still gated by its OWN section and still hidden when its feed is empty, so this
 * widens nothing: `hasSubListEntries` is the same row-scoped, server-side feed the node renders
 * from. Admissions, who holds `internship` and not `agents`, still never sees Agents — the case
 * `adminNav.ts`'s Interns comment is written to protect. A group kept by this rule alone renders
 * its header and its sub-list with no links under it, which is the honest picture: the viewer may
 * reach those agents and may not reach the Interns hub.
 */
export function visibleNavGroups(
  canSection: (section: string) => boolean,
  hasSubListEntries: (sl: NavSubList) => boolean,
): NavGroup[] {
  return NAV_GROUPS
    .map((g) => ({ ...g, links: g.links.filter((l) => canSection(l.section ?? g.section)) }))
    .filter((g) => g.links.length > 0
      || (g.subLists ?? []).some((sl) => canSection(sl.section) && hasSubListEntries(sl)));
}
