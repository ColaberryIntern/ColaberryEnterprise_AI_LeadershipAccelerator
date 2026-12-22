/**
 * Ladder spec: Admin Navigation (design approved by Ali 2026-12-22: "yes move agents into AI Workforce, then build it").
 * One sidebar for the whole admin: Needs you on top, Home, then 12 hub entries in 4 groups, every old page kept as a tab.
 * Lands as a new list in Ali Personal (bucket 7463955).
 * Published with: node <kit-to-ladder>/scripts/publish_ladder.js admin-navigation.js --token-file <ali token>
 * Kit files are read from KIT_DIR (the kit/ folder) and KIT_ZIP. The kit's design names real staff in its access test,
 * so it lives on Basecamp only; nothing here repeats a name.
 */
const path = require('path');
const fs = require('fs');

const KIT_DIR = process.env.KIT_DIR || './admin-navigation-kit';
const KIT_ZIP = process.env.KIT_ZIP || './admin-navigation-kit.zip';
const kit = (p) => path.join(KIT_DIR, p);
const SHOTS = fs.existsSync(kit('shots')) ? fs.readdirSync(kit('shots')).filter((f) => f.endsWith('.png')).sort().map((f) => kit(`shots/${f}`)) : [];

const SPEC = 'ADMIN_NAVIGATION_SPEC.md';
const DESIGN = 'design/admin-navigation.html';
const KITREF = '01 - Build kit';
const MAIN = 'c01e19e1e';

const GATES = 'Real CI gates: backend `tsc --noEmit` with a planted control error, test-file typecheck, backend jest `jest.ci.config.ts --ci` (read the `Test Suites:` line), frontend typecheck and unit tests, `CI=true` frontend build, typography lint (no en/em dashes or emoji in frontend/src), the frontend copy ratchets, secret scan, Admin route-auth lint, and the Integration tier (Postgres) job';

const checkpoint = (id, pr, blockedBy, due, what) => ({
  id, kind: 'ai', pr, blockedBy, due,
  title: `Checkpoint (${pr}): full quality gate on the release branch; no PR, no deploy`,
  what: `${what} Then continue straight to the next group. Ali is not asked anything here.`,
  why: 'Ali approves, merges and deploys only at the two releases. Each group still leaves the branch green, so problems surface where they were made.',
  inputs: ['Every ticket in this group, closed with evidence', 'The run directory state-ledger.json'],
  facts: [GATES],
  inScope: ['Quality gate on the branch', 'Session-log entry'],
  outOfScope: ['Opening a PR, deploying, or asking Ali anything'],
  acceptance: ['Every gate green on the release branch head', 'Session-log entry names the head SHA'],
  tests: ['Covered by the group tickets; this ticket runs them all together'],
  verify: ['The gate outputs pasted in the comment'],
});

const ship = (id, pr, blockedBy, due, what, extraAcceptance = []) => ({
  id, kind: 'ai', pr, blockedBy, due,
  title: `Ship ${pr}: full quality gate, ONE PR, deploy, independent production verification`,
  what,
  why: 'One release = one PR = one deploy. Nothing in the release counts as done until the live release passes an independent check.',
  inputs: ['Every ticket in this release, closed with evidence', 'The run directory state-ledger.json'],
  facts: [
    GATES,
    'An independent pre-deploy review by the loop-task-verifier subagent (PASS 11 of 12, no zero) before the PR opens.',
    'The repo is PUBLIC: a grep of the whole diff (no path exclusions, `.claude/` included) finds no staff name and none of the design\'s sample counts.',
    'Deploy only via `./scripts/deploy-prod.sh` after "Build images" succeeds on the main tip; check running jobs first. Ali merges.',
  ],
  inScope: ['Quality gate', 'PR body: what changed, the BREAK list and how each was hardened, screenshots at 1440 and 390 from neutral data'],
  outOfScope: ['Any external write', 'Changing what an existing API returns'],
  acceptance: ['All CI checks green on the PR', 'Ali merged it', 'deploy-prod.sh exit 0 and prod HEAD contains the merge', 'loop-production-verifier PASS against the live hostname, signed in as Ali', ...extraAcceptance, 'Session-log entry with the PR URL and the deployed SHA'],
  tests: ['Covered by the group tickets; this ticket runs them all together'],
  verify: ['`gh pr checks <n>`', '`git rev-parse HEAD` on the VPS', 'The verifier report path'],
});

const t = (id, pr, blockedBy, due, title, o) => ({ id, kind: 'ai', pr, blockedBy, due, title, ...o });

module.exports = {
  bucket: 7463955,
  assigneeId: 17454835,
  repoName: 'Colaberry Enterprise AI Leadership Accelerator (ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator, PUBLIC)',
  folder: 'Admin Navigation',
  subfolders: [
    { key: 'kit', title: KITREF, files: [KIT_ZIP, kit(SPEC), kit('README.md'), kit(DESIGN)] },
    { key: 'shots', title: '02 - Screenshots (the design at 1440)', files: SHOTS },
    { key: 'artifacts', title: '03 - Ticket artifacts', files: [] },
  ],
  list: {
    name: 'Admin Navigation (2026-12-22): Needs you on top, 13 entries in 4 groups, every page kept',
    intro: [
      'What this list is. The build plan and the record for the admin sidebar redesign. 54 links (11 pinned, 12 groups) become Needs you (every queue waiting on a person, with counts) on top, Home, then 12 hub entries in four groups: Grow (Revenue, Marketing, Communications, Gov Contracts), Students (Admissions & Ops, Students, Placement, Program), Team & AI (Interns, AI Workforce, Intelligence) and Settings (System). Each hub keeps every old page as a tab, the way Revenue already does.',
      `The spec. ${SPEC} (Docs & Files > Admin Navigation > ${KITREF}) is the source of truth. Open ${DESIGN} first: it is clickable, and its Access test shows every real access profile's new sidebar. The design names real staff and uses sample counts: neither ever goes into the repo.`,
      'Ground rules (do not re-litigate): nobody gains or loses a page (section keys stay the only authorization truth); every old URL keeps working; one hub registry feeds everything; a count is real or shows "?", never a made-up 0; purple means waiting on a person and nothing else.',
      'How to work it. Ali approves, merges and deploys only at TWO releases. Release 1 = AN1 and AN2: the new sidebar and every hub wrapping its old pages. Release 2 = AN3: Needs you with live counts and badges. Inside a release every group ends in a checkpoint. Run each ticket with `/loop-architect`; each closes only with two visual PDFs and verification evidence. M0 questions carry defaults that apply automatically; Ali answers only to override.',
    ],
  },
  contract: {
    title: 'Admin Navigation: Build Contract',
    short: 'Admin Navigation contract',
    body: [
      ['What we are building', 'A hub registry (adminOs/hubs.ts) and a sidebar renderer driven by it; a generic hub layout with a tab bar that wraps each old page in place; a Needs you group fed by one read-only counts endpoint filtered by section.'],
      [`Facts (verified against origin/main ${MAIN} on 2026-12-22)`, [
        'Sidebar data: `frontend/src/components/Layout/adminNav.ts` (477 lines: PINNED_LINKS, NAV_GROUPS, ALL_LINKS, UNLISTED_PATH_SECTIONS, visibleNavGroups), `adminNavProgramGroups.ts` (166: Program, Intelligence, System), `fullAdminNav.ts` (47: Voice Studio and Outbound approvals, shown only to isFullAdmin).',
        '`frontend/src/components/Layout/AdminLayout.tsx` is 497 lines, 3 under the hard ceiling: AN1.1 splits the sidebar out of it before anything else touches it. It keeps group collapse in localStorage `admin.nav.collapsed.v1` and rail prefs separately.',
        '`frontend/src/adminOs/domains.ts` (305 lines, six domains) is imported by nothing but its own test: the hub registry replaces it, and its test is retired or rewritten in AN1.2.',
        'Other readers of the nav data, which must keep working: campus/hq/hqModel.ts (253 lines, builds the Campus HQ floors), careerPrep/careerPrepFloorNum.ts, campus/StaffPop.tsx, pages/admin/live/StudioRail.tsx, pages/portal/mgmtNext.ts, portal/viewAsAccess.ts, portal/today/PortalShell.tsx.',
        '24 test files read the nav data (adminNav*.test.ts, fullAdminNav.test.tsx, oneDoorIntoRevenue, the campus hq tests, careerPrepFloor, adminSectionAccess, viewAsAccess, splitNavGroup and others): each is kept or rewritten to its intent in the same commit as the change it guards.',
        'Roles: `backend/src/services/access/mgmtRoles.ts` (17 roles) plus per-person `community_members.mgmt_extra_sections`. On 2026-12-22 production held 17 distinct (role, extras) combinations across 25 staff; the access-parity test carries those combinations (no names) as fixtures.',
        '`frontend/src/routes/adminRoutes.tsx` is 437 lines; hub route modules follow the revenueRoutes.tsx pattern so it shrinks rather than grows.',
      ]],
      [`Needs you sources (verified against origin/main ${MAIN} on 2026-12-22)`, [
        'Only two queues have a cheap count today: Maya outbound (countPendingOutbound in services/maya/mayaOutboundQueue.ts, status pending_approval, indexed) and Admissions & Ops approvals (countOpenApprovals in services/admissionsOps/intentService.ts, served at GET /api/admin/admissions-ops/approvals/count). Every other list returns items capped at 50 to 200, so list length undercounts: AN3.1 writes one COUNT query per queue that copies the list\'s own filter.',
        'Lead Queue: lead_recommendations status pending (services/leadQueueView.ts), section lead_queue.',
        'Portfolio reviews: capstone_review_approvals decision IS NULL plus career_portfolio_pages review_requested_at IS NOT NULL (services/career/capstoneReviewService.ts, careerPortfolioPageWriteService.ts). /api/admin/career has no PATH_SECTION entry today (requireCareerReviewer admits admins and mentors): the count follows the same rule, and the gap is recorded for M2, not fixed here.',
        'Content queue: openclaw_responses with post_status ready_to_post or approved and a manual execution type or a LinkedIn or Medium platform (routes/admin/contentQueueRoutes.ts), section inbox_content.',
        'Placement reviews: the union of four queries in services/placement/careerDeskStore.ts (open review items, interviews in review, unconfirmed bookings past max attempts, held booking replies), section placement.',
        'Gov waiting on me: needs computed per contract by collectProjectNeeds and needsForViewer (services/factory/govSharathSectionData.ts), a costly fan-out that 503s when the workspace is not configured: counted with a longer timeout and a short cache, and shown as "?" when unavailable.',
        'Missed opportunities has no waiting status, and its report rescores email (it writes): it is NOT counted unless Ali picks M0 Q6 B, which reads existing scores only.',
        'Maya outbound sits under /api/admin/maya, which has no section mapping (requireAdmin only): its row is full-admin only, as its sidebar link is today.',
        'No cross-queue count exists today. Revenue Hub attention and Marketing needs-attention are single-domain and stay as they are.',
      ]],
      ['Other readers (verified)', [
        'Campus HQ numbers floors from NAV_GROUPS order (hqModel.ts buildHq: the first group gets the highest floor; floor keys are positional), and careerPrepFloorNum.ts uses the same formula. Needs you must NOT be a NAV_GROUPS entry, or every floor renumbers.',
        'mgmtNext.ts builds the portal bridge allowlist from ALL_LINKS and NAV_GROUPS subList patterns; viewAsAccess.ts mirrors {pinned, groups} and a test asserts it matches the live sidebar. PortalShell.tsx does not read the admin nav; mgmtBridgeGate.ts does (mgmtNavGroupsFor).',
        'Marketing has its own layout route (MarketingShell: brand bar, no tab bar) and a card grid hub: the hub tab bar sits above it and the shell stays.',
        'The Interns page already has tabs in ?view= (Applications, Intern Console, Projects, Manage, Agents); the sidebar live agent list is separate from that tab.',
      ]],
      ['Escalations', ['None open. Changing who can open what (the access oddities) is outside this list (M2).']],
    ],
    rules: [
      `Source of truth: ${SPEC}. Where it and CLAUDE.md disagree, CLAUDE.md wins, except Ali's M0 answers.`,
      'No access change: grants, mgmtSectionGate and ProtectedRoute behave exactly as today. A hub shows when the viewer holds any of its tabs; each tab is filtered on its own section. The access-parity test over every real (role, extras) combination must pass in every PR.',
      'Add and wrap: every old URL renders its existing page inside its hub with the right hub and tab active. Old page components are not rewritten.',
      'One hub registry feeds the sidebar, tab bars, the old-path map, Jump to, Needs you and the Campus HQ data; a test proves they agree. Revenue and Admissions & Ops keep their own registries and are referenced, not copied.',
      'Needs you: every count comes from an existing queue, per-source timeout, filtered by section on the server; a failed source shows "?", never 0; nothing is acted on from a count.',
      'Every inbound route: Zod on query and params, response contract checked. Every new reader: explicit timeout, error_class, no silent catch.',
      'UI: tokens only, no hex; no en/em dashes or emoji in UI copy; files at most 300 lines (hard 500); groups are buttons with aria-expanded; badges have an accessible label.',
      'One release = one branch = one PR = one deploy (2 releases). Do not ask Ali anything between releases: apply the M0 defaults and log each as an assumption.',
      'Session log in `docs/sessions/` (PROGRESS.md is sealed); every commit subject carries the ticket id; commit explicit paths only; never `git stash`; never `npm install` in a worktree.',
    ],
  },
  closeOut: [
    'Grade with the `loop-task-verifier` subagent on fresh evidence: PASS is 11 of 12 with no zero. Never grade your own work.',
    'Maximum 3 attempts. On the third failure mark it BLOCKED in the ledger, write /tmp/escalation.json, comment here, and stop.',
    'On PASS: commit with the ticket id in the subject, add a session-log entry, then close with `node .claude/skills/kit-to-ladder/scripts/closeout.js` (a one-page visual PDF and a document PDF, TAKEAWAY comment first, through the close gate). Never tick the box by hand.',
  ],
  groups: [
    {
      name: 'AN0 - Control: stage the kit, contract, plan audit',
      tickets: [
        t('AN0.1', 'none', [], '2026-12-23', 'Stage the kit, open the run directory, re-verify the repo facts', {
          what: 'Download admin-navigation-kit.zip from this list\'s folder and unzip it outside the repo. Open `.loop-architect/runs/<date>-admin-navigation/`. Re-check every path, line count and symbol in the Build Contract against origin/main and record the result.',
          why: `The facts were checked at ${MAIN} on 2026-12-22; main moves daily and other sessions edit the nav.`,
          inputs: [`${KITREF}: ${SPEC}`, 'The Build Contract'],
          facts: ['Read origin/main, not a local branch', 'Use `git show "rev:./path"` in Git Bash'],
          inScope: ['`repo-facts.md` in the run directory: each fact OK, MOVED or MISSING, with line counts'],
          outOfScope: ['Any code change'],
          acceptance: ['repo-facts.md lists every fact in the Build Contract with a status', 'Any new discrepancy is added as a comment here and to the Build Contract'],
          tests: ['None (read only)'],
          verify: ['`git rev-parse origin/main`', 'The repo-facts.md table'],
        }),
        t('AN0.2', 'none', ['AN0.1'], '2026-12-23', 'Execution contract and plan.md (one plan task per ticket), audited by loop-plan-auditor', {
          what: 'Write execution-contract.md and plan.md in the run directory: one task per AI ticket, in dependency order, acceptance copied from each ticket, M0 defaults applied and logged as assumptions. Get it graded by the loop-plan-auditor subagent.',
          why: 'The loop needs a plan it did not grade itself.',
          inputs: ['This list', 'repo-facts.md', 'M0 answers (defaults until given)'],
          facts: ['loop-architect references: plan-rubric.md, execution-contract.md'],
          inScope: ['plan.md, execution-contract.md, state-ledger.json'],
          outOfScope: ['Implementation'],
          acceptance: ['loop-plan-auditor PASS at 18 of 20 or better with no zero, within 3 cycles'],
          tests: ['None'],
          verify: ['The auditor verdict file in the run directory'],
        }),
        t('AN0.3', 'none', [], '2026-12-23', 'Standing: session log, ticket comments, the ladder spec in the repo, and the old-link inventory kept current', {
          what: 'For the life of the build: every commit names its ticket id; every closed ticket has a session-log entry with evidence; this ladder spec is committed next to the kit-to-ladder examples in the Release 1 PR; `old-links.md` in the run directory lists all 54 sidebar links today with their path, section and new hub and tab, updated as each lands.',
          why: 'Several Claude tabs work this repo at once, and several of them edit adminNav.ts. The old-link list is what proves nothing broke.',
          inputs: ['docs/sessions/', 'adminNav.ts, adminNavProgramGroups.ts, fullAdminNav.ts on origin/main'],
          facts: ['PROGRESS.md is sealed; log to docs/sessions'],
          inScope: ['Bookkeeping only'],
          outOfScope: ['Code'],
          acceptance: ['Every closed ticket has a matching session-log entry and commit', 'old-links.md has 54 rows, each with its new hub and tab'],
          tests: ['None'],
          verify: ['`git log origin/main --grep "AN[0-9]" --oneline`'],
        }),
      ],
    },
    {
      name: 'AN1 - Release 1 (part 1 of 2): split the layout, the hub registry, the new sidebar',
      tickets: [
        t('AN1.1', 'Release 1', ['AN0.2'], '2026-12-23', 'Split the sidebar out of AdminLayout.tsx (497 lines) into its own components, no behavior change', {
          what: 'Move the sidebar rendering (pinned links, groups, sub-lists, rail, collapse state) out of AdminLayout.tsx into `components/Layout/sidebar/` (AdminSidebar.tsx, SidebarGroup.tsx, SidebarRail.tsx, useSidebarPrefs.ts). AdminLayout renders `<AdminSidebar/>`. Pure move.',
          why: 'AdminLayout.tsx is 3 lines under the hard ceiling; every later ticket changes the sidebar.',
          inputs: [`${KITREF}: ${SPEC} section 2 rule 7`],
          facts: ['Collapse key `admin.nav.collapsed.v1` and the rail prefs key keep their names and formats', 'fullAdminNav.test.tsx and the AdminLayout tests must stay green unchanged'],
          inScope: ['The move', 'Tests for the new components'],
          outOfScope: ['Any visible change'],
          acceptance: ['AdminLayout.tsx under 300 lines; no new file over 300', 'Every existing nav and layout test green without edits', 'A 1440 capture before and after is pixel-identical in the sidebar region'],
          tests: ['Render as owner, a scoped role and a support role; collapse persists; rail toggles'],
          verify: ['frontend jest Layout', '`npx tsc --noEmit` (frontend)'],
        }),
        t('AN1.2', 'Release 1', ['AN1.1'], '2026-12-24', 'Hub registry adminOs/hubs.ts: hubs, tabs, sections, old paths, groups; access-parity test over every real role combination', {
          what: 'Create `frontend/src/adminOs/hubs.ts` holding the table in spec section 1: Home plus 12 hubs in 4 groups, each tab with its path, section(s) and the old sidebar link it replaces, Revenue and Admissions & Ops as references to their own registries, Voice Studio and Outbound approvals as full-admin tabs, and the live agent list under AI Workforce. Export `visibleHubs(canSection, isFullAdmin)`, `hubForPath(pathname)`, `oldLinkHome(label)`. Retire adminOs/domains.ts (no importers) or reduce it to a re-export.',
          why: 'One list feeds the sidebar, tab bars, Jump to, Needs you and Campus, so they cannot disagree.',
          inputs: [`${KITREF}: ${SPEC} section 1`, `${KITREF}: ${DESIGN} (HUBS and GROUPS constants)`],
          facts: ['ALL_LINKS in adminNav.ts is the list of today\'s links to cover', 'mgmtRoles.ts MGMT_ROLE_DEFS is the role table; the 17 production (role, extras) combinations go in a fixture without names'],
          inScope: ['hubs.ts, its tests, the parity fixture'],
          outOfScope: ['Rendering'],
          acceptance: ['Every link in ALL_LINKS plus FULL_ADMIN_LINKS maps to exactly one hub tab (54 of 54)', 'Access parity: for every role in MGMT_ROLE_DEFS and every fixture combination, the set of reachable old links through hubs equals the set reachable through today\'s nav (no gain, no loss)', 'hubForPath returns the right hub and tab for every old path, including :id paths'],
          tests: ['Coverage, parity per role and combination, unknown path, full-admin tabs hidden for scoped roles'],
          verify: ['frontend jest adminOs'],
        }),
        t('AN1.3', 'Release 1', ['AN1.2'], '2026-12-28', 'Render the new sidebar from the registry: Home, four collapsible groups, rail, Jump to with old names', {
          what: 'AdminSidebar renders Home and the four groups from hubs.ts for the viewer, Settings collapsed by default, each group remembered per browser under a new key (old key read once and ignored after). Rail shows one icon per entry. Jump to searches tab names and old link names ("Refunds", "Inbox COS") and lands on the hub tab. Clicking an entry opens its first visible tab.',
          why: 'This is the change Ali sees: 13 entries in 4 groups instead of 54 links.',
          inputs: [`${KITREF}: ${DESIGN}`, '02 - Screenshots: 01_new_sidebar_owner, 05_collapsed_rail, 07_jump_to_old_name'],
          facts: ['Revenue keeps its alsoActiveOn behavior; Admissions & Ops keeps its own screens'],
          inScope: ['AdminSidebar and its parts, CSS (tokens only), tests'],
          outOfScope: ['Needs you (AN3), hub tab bars (AN2)'],
          acceptance: ['Owner sees Home plus 12 entries in 4 groups; a support role sees only Students; a mentor sees Home, Students, AI Workforce (as today\'s grants give)', 'Active entry is right on every one of the 54 old paths', 'Keyboard: Tab reaches every group and entry, Enter toggles a group, aria-expanded correct', 'Captures at 1440 and 390 beside the design shots'],
          tests: ['Per-role render for 5 roles, active state table, collapse persistence, rail, Jump to by old name'],
          verify: ['frontend jest sidebar', '`CI=true npm run build`'],
        }),
        t('AN1.4', 'Release 1', ['AN1.3'], '2026-12-29', 'Keep every reader of the nav working: Campus HQ, Career Prep floor, the portal management view, StudioRail; rewrite nav tests to their intent', {
          what: 'Point hqModel.ts, careerPrepFloorNum.ts, StaffPop.tsx, StudioRail.tsx, mgmtNext.ts, viewAsAccess.ts and PortalShell.tsx at the registry (or keep them on today\'s data through a compatibility export) per M0 Q2, so the Campus building, the Career Prep floor number and the staff portal behave as before. Rewrite each of the 24 nav-reading tests that asserted the old shape to assert its intent against the registry.',
          why: 'Seven other surfaces read the sidebar data; a regroup must not silently move a Campus floor or break the staff portal.',
          inputs: ['M0 Q2 answer (default until given)'],
          facts: ['The Campus HQ floors and the Career Prep floor number come from the order of NAV_GROUPS today'],
          inScope: ['Those seven files, the 24 tests'],
          outOfScope: ['Changing what Campus or the portal shows'],
          acceptance: ['Campus HQ renders the same floors as before (a before/after floor table test)', 'Career Prep floor number unchanged', 'viewAsAccess gives each role the same pages as before', 'Every rewritten test fails if its guarded property is broken (one mutation each, recorded)'],
          tests: ['Floor table, portal view per role, the mutation per rewritten test'],
          verify: ['frontend jest campus portal Layout'],
        }),
        checkpoint('AN1.5', 'Release 1', ['AN1.1', 'AN1.2', 'AN1.3', 'AN1.4'], '2026-12-29', 'Run the full gate on the branch with the new sidebar in place.'),
      ],
    },
    {
      name: 'AN2 - Release 1 (part 2 of 2): every hub wraps its old pages with a tab bar',
      tickets: [
        t('AN2.1', 'Release 1', ['AN1.5'], '2026-12-30', 'Generic HubLayout: breadcrumb, title and tab bar from the registry, around any old page', {
          what: 'Create `pages/admin/hubs/HubLayout.tsx`: hub title, breadcrumb, tab bar of the viewer\'s tabs (new-tab tabs open in a new tab), then the page. Old pages render inside it with their own header suppressed by the same context flag the Revenue shell uses. A route helper wraps a hub\'s old routes as children of a pathless layout route.',
          why: 'Every hub needs the same frame; writing it once keeps them identical.',
          inputs: [`${KITREF}: ${DESIGN} (03_hub_communications_tabs)`],
          facts: ['Model: pages/admin/revenue/RevenueLayout.tsx and routes/revenueRoutes.tsx'],
          inScope: ['HubLayout, the route helper, tests'],
          outOfScope: ['Wiring the hubs (AN2.2, AN2.3)'],
          acceptance: ['A test hub renders an old page inside the frame with the right tab active', 'Tabs filtered by section', 'Refresh keeps the tab'],
          tests: ['Active tab per path, section filtering, new-tab tab, unknown child path'],
          verify: ['frontend jest hubs'],
        }),
        t('AN2.2', 'Release 1', ['AN2.1'], '2026-12-31', 'Wire Home, Marketing, Communications, Gov Contracts, Students, Placement and Program', {
          what: 'Wrap each hub\'s old routes in HubLayout via one route module per group (routes/hubRoutes/*.tsx), moving them out of adminRoutes.tsx. Marketing keeps its own shell inside the Overview tab if it already has one.',
          why: 'This is where 54 links become tabs.',
          inputs: [`${KITREF}: ${SPEC} section 1`],
          facts: ['adminRoutes.tsx is 437 lines: it must shrink'],
          inScope: ['Route modules, hub wiring, tests'],
          outOfScope: ['Page changes'],
          acceptance: ['Every old path of these hubs renders inside its hub with the right tab active', 'adminRoutes.tsx shorter than before', 'A route table before and after resolves every old path to the same page component'],
          tests: ['Route table, active tab per path, per-role tab filtering'],
          verify: ['frontend jest routes hubs', '`CI=true npm run build`'],
        }),
        t('AN2.3', 'Release 1', ['AN2.2'], '2027-01-04', 'Wire Interns, AI Workforce (with the live agent list moved in), Intelligence and System', {
          what: 'Same as AN2.2 for the Team & AI and Settings hubs. The live agent sub-list moves from the Interns group to the AI Workforce Agents tab, keeping its own `agents` section and its live, row-scoped data.',
          why: 'Ali, 2026-12-22: "yes move agents into AI Workforce". 11 staff stop seeing an Interns entry that held only their agents.',
          inputs: [`${KITREF}: ${DESIGN} (04_hub_ai_workforce)`],
          facts: ['The live agent list is the Interns group subList (source agents, section agents) in adminNav.ts'],
          inScope: ['Route modules, hub wiring, the sub-list move, tests'],
          outOfScope: ['Changing who can see an agent'],
          acceptance: ['Every old path of these hubs renders inside its hub', 'An agents-only identity sees AI Workforce > Agents and no Interns entry; an internship holder still sees Interns', 'The agent detail pages still highlight AI Workforce'],
          tests: ['Route table, the agents-only and internship-only identities'],
          verify: ['frontend jest routes hubs'],
        }),
        ship('AN2.4', 'Release 1', ['AN2.1', 'AN2.2', 'AN2.3'], '2027-01-05', 'Release 1: the new sidebar and every hub. One PR, deploy nginx (frontend only unless a backend file changed), verify signed in as Ali.', ['Live, as Ali: 13 entries in 4 groups; every one of the 54 old paths opens inside its hub', 'Live: a scoped staff login (Ali picks one in View as) sees exactly its old pages']),
      ],
    },
    {
      name: 'AN3 - Release 2: Needs you, with live counts and badges',
      tickets: [
        t('AN3.1', 'Release 2', ['AN2.4'], '2027-01-06', 'Read-only GET /api/admin/needs-you: one counter per queue, per-source timeout, filtered by section', {
          what: 'A backend service with one small counter per Needs you row (spec section 3), each reading the queue\'s existing model with its own "waiting" filter, wrapped in a timeout, returning `{ rows: [{ key, count | null, unavailable?, errorClass? }] }` only for rows the caller holds. Route behind requireAdmin with an AGNOSTIC gate entry and a per-row section check, Zod on the query, response contract checked.',
          why: 'The counts must be real, cheap and never leak a queue a viewer cannot open.',
          inputs: [`${KITREF}: ${SPEC} section 3`, 'The Build Contract: queue sources'],
          facts: ['Pattern: backend/src/services/revenueHub/ (summary per-source timeout, AGNOSTIC entry plus route-level check)', 'Count with COUNT queries that copy each list\'s filter (Build Contract: Needs you sources); never a list length, which is capped', 'Missed opportunities only per M0 Q6; never call the report endpoint (it writes)'],
          inScope: ['Service, counters, route, tests'],
          outOfScope: ['Any write; any new queue'],
          acceptance: ['Each counter matches a direct query on its table in a test, including a queue larger than its list cap', 'A scoped token gets only its rows; a token holding none gets an empty list (not 403)', 'A failing or slow counter returns count null with unavailable and an error class, the others still answer', 'Unauthenticated 401'],
          tests: ['Each counter, per-role filtering through mgmtSectionGate, timeout, failure alone, same call twice'],
          verify: ['backend jest needsYou', 'Admin route-auth lint'],
        }),
        t('AN3.2', 'Release 2', ['AN3.1'], '2027-01-07', 'Needs you group and badges: top of the sidebar, entry, tab, collapsed group and rail; "All clear"; "?" for unavailable', {
          what: 'Render the Needs you group above Home from the endpoint: rows by count, top 5 then "Show N more", each linking to its hub tab. Purple badges on the hub entry, its tab, a collapsed group header and the rail (one hand icon with the total; clicking it opens the sidebar). Nothing waiting: "All clear". Unavailable: "?" with a tooltip. Refresh every 60 s while the tab is visible, per M0 Q3.',
          why: 'Ali: "When something needs a human, it should be evident."',
          inputs: [`${KITREF}: ${DESIGN}`, '02 - Screenshots: 01, 02, 05, 06'],
          facts: ['Purple is reserved for waiting on a person; reuse an existing token or add one in tokens.css'],
          inScope: ['The group, badges, polling hook, tests'],
          outOfScope: ['Acting on a row'],
          acceptance: ['Badges equal the endpoint counts in every place they appear', 'A row with count 0 is hidden; all 0 shows "All clear"; null shows "?"', 'Polling stops when the tab is hidden', 'Screen reader reads "12 need you"'],
          tests: ['Ordering, more/less, all clear, unavailable, rail total, polling start and stop'],
          verify: ['frontend jest needsYou sidebar'],
        }),
        t('AN3.3', 'Release 2', ['AN3.2'], '2027-01-07', 'Local E2E script over the new sidebar and handoff notes', {
          what: 'A local-only node script in tests/systemV2/admin-navigation/ (the admissions-ops e2e pattern) that signs in as owner and a scoped role, opens every entry and tab, checks no page is blank, and checks the Needs you counts against the endpoint. Handoff: what changed for staff, how to find an old page, the three access oddities for M2.',
          why: 'A whole-navigation change needs one walk through every door.',
          inputs: ['tests/systemV2/admissions-ops/admissionsOps.e2e.js'],
          facts: ['There is no CI job for tests/systemV2; the script is guarded by lib/localOnly'],
          inScope: ['The script, the handoff doc'],
          outOfScope: ['CI wiring'],
          acceptance: ['The script passes locally against a local build with stubbed data', 'Handoff lists the 54 old links and their new homes'],
          tests: ['The script itself'],
          verify: ['Script output pasted'],
        }),
        ship('AN3.4', 'Release 2', ['AN3.1', 'AN3.2', 'AN3.3'], '2027-01-08', 'Release 2: Needs you. One PR, deploy backend and nginx, verify signed in as Ali.', ['Live, as Ali: each Needs you count equals the endpoint and a read-only count on its table (pasted)', 'Live: unauthenticated /api/admin/needs-you returns 401']),
      ],
    },
    {
      name: 'MILESTONE APPROVALS (Ali)',
      tickets: [
        {
          id: 'M0', kind: 'human', blockedBy: [], due: '2026-12-23',
          title: 'Up-front decisions: rollout, Campus floors, refresh, War Room, Revenue approvals, Missed opportunities',
          what: 'Every decision the build needs, asked once. The build proceeds on the defaults (logged as assumptions) without waiting; answer only to override.',
          why: 'Ali\'s rule: questions up front, then no questions until a release review.',
          prepares: ['The clickable design and 02 - Screenshots'],
          questions: [
            { q: 'Who gets the new sidebar, and when', options: ['Everyone, at the Release 1 deploy; nobody gains or loses a page, only the layout changes (recommended)', 'You only, behind a switch, until Release 2'], default: 'A' },
            { q: 'Campus HQ builds its floors from the sidebar groups', options: ['Keep the Campus building exactly as it is (its floors keep reading today\'s grouping through a compatibility map) (recommended)', 'Let Campus follow the new four groups (floors renumber)'], default: 'A' },
            { q: 'Needs you counts', options: ['Refresh every 60 seconds while the page is open (recommended)', 'Only when a page loads'], default: 'A' },
            { q: 'War Room', options: ['A tab inside Home, next to Dashboard (as in the design) (recommended)', 'Keep it as its own sidebar entry'], default: 'A' },
            { q: 'Revenue approvals row', options: ['Appears in Needs you once the Revenue Approvals list ships (Revenue Release 3) (recommended)', 'Leave it out'], default: 'A' },
            { q: 'Missed opportunities has no "waiting" state, and reading its report rescores email', options: ['Leave it out of Needs you; it stays a Communications tab (recommended)', 'Count emails already scored as potentially valuable in the last 24 hours, read-only'], default: 'A' },
          ],
        },
        {
          id: 'M1', kind: 'human', blockedBy: ['AN2.4'], due: '2027-01-06',
          title: 'Release 1 review: the new sidebar and hubs on production (does not block Release 2)',
          what: 'Click through the sidebar and a few old pages inside their hubs.',
          why: 'The shape is cheapest to change now. Changes you list become tickets.',
          prepares: ['The review HTML with production screenshots next to the design'],
          questions: [{ q: 'Release 1', options: ['Approved', 'Changes needed (list them); Claude adds tickets to Release 2'], default: 'A' }],
        },
        {
          id: 'M2', kind: 'human', blockedBy: ['AN3.3'], due: '2027-01-11',
          title: 'After the build: four access oddities found while building (each changes who sees what)',
          what: 'Each is true today and the build keeps it; deciding to change one is a separate, access-changing ticket.',
          why: 'Changing access is a security decision, not a layout one.',
          prepares: ['AN3.3 handoff with who is affected by each'],
          questions: [
            { q: 'AI Workforce shows for everyone with the dashboard section (the Agent dashboard link is gated on dashboard)', options: ['Keep as is', 'Gate the Agent dashboard on program or agents'], default: 'A' },
            { q: 'Curriculum sees Gov Contracts (Gov Opportunities is gated on program)', options: ['Keep as is', 'Gate Gov Opportunities on gov_contracts'], default: 'A' },
            { q: 'Portfolio Review reads /api/admin/career, which has no section mapping: a scoped career_review holder other than a mentor may get 403 today', options: ['Keep as is', 'Map /api/admin/career to career_review'], default: 'A' },
            { q: 'Support staff without the dashboard section have no Home', options: ['Keep as is', 'Give support the dashboard section'], default: 'A' },
          ],
        },
      ],
    },
  ],
};
