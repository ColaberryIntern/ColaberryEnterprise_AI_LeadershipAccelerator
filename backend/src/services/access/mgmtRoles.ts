/**
 * mgmtRoles — the single source of truth for the management-portal RBAC.
 *
 * A staff member (community role 'staff') can be given ONE management role. Each
 * role maps to the set of admin sidebar SECTIONS they may see AND reach. The
 * frontend hides nav/routes by these sections; the backend ENFORCES them per
 * router (hiding nav is not access control). Keep this list in step with the
 * frontend `adminNav.ts` section keys — the server is the authority (the admin
 * `/me` endpoint returns the caller's allowed sections from here).
 */

// Section keys — one per pinned link + one per nav group in adminNav.ts, plus
// 'students' (the Support-only read-only student-story surface, which is NOT a
// normal nav group).
export const SECTION_KEYS = [
  'dashboard', 'trust', 'war_room',        // pinned
  'revenue', 'campaigns', 'lead_ingestion', 'inbox_content',
  'program', 'intelligence', 'system',     // groups
  'students',                              // support-only surface
  'leads',                                 // lead-queue subset of the Revenue group
  'career_review',                         // portfolio publication review queue (admins + mentors)
  // AI Internship application review. Like 'students', this is a surface rather
  // than a normal nav group. It is its own key rather than folding into
  // 'program' because the queue carries an applicant's resume, phone number and
  // interview transcript — reviewing an internship application is a materially
  // wider grant than editing curriculum, and the two should not travel together.
  'internship',
  // Brand administration: the brands themselves, their domains, sender profiles and send
  // readiness. It WAS folded into 'campaigns', and that was the right call at the time — brand
  // admin governs the sending identity behind campaigns, so the two travelled together.
  //
  // Split out on 2026-10-16 (Ali, option 2) because the Agent Factory gave it a second, separate
  // reader: the product-experience intern checks the different websites, which is what a brand
  // IS here, and has no business in the campaign tooling that surrounds it.
  //
  // `mgmtSectionGate.brandPaths.test.ts` argued against exactly this, and its objection is
  // specific and answerable: "minting a new key would mean every scoped role that legitimately
  // reaches campaign tooling loses this surface until each role definition is edited — a
  // permissions change disguised as a routing change." Editing them in the same diff is the
  // condition it names. `owner` and `admin` pick the key up automatically because both are
  // derived from ALL_SECTIONS; `marketing` is granted it explicitly below. No role loses brands.
  'brands',
  // The Interns hub's two further tabs (mgmt-portal M0). The hub lives at /admin/internship
  // behind the 'internship' section, but these two surfaces carry their OWN keys rather than
  // folding into it — deliberately, for the same reason 'internship' is not folded into
  // 'program': the application queue holds an applicant's resume, phone and transcript, and the
  // agent build surfaces and government delivery projects are a different grant that should not
  // travel with it. `agents` is the per-agent dashboard + GitHub view; `gov_contracts` is the
  // per-project management view, proposal workspace and AI helper. owner and admin derive from
  // ALL_SECTIONS and pick both up automatically; NO scoped role is granted either here, so
  // Admissions (who holds 'internship') never reaches these tabs. The per-domain and per-project
  // grants, and the backend path->section rows for each tab's routes, land with those routes —
  // this gate is deny-by-default, so a prefix is classified the day it is mounted, not before.
  'agents',
  'gov_contracts',
  // Career Prep v27 (CP1.5): the Placement floor and each student's prep, read-only for staff.
  // owner and admin derive it from ALL_SECTIONS. Other staff get it per member through extra
  // sections (normalizeExtraSections).
  //
  // UPDATED 2026-12-01 (AF12.27). This comment used to read "NO scoped role is granted it here
  // (there is no recruiter role, and adding one would widen a DB check constraint)". Both halves
  // have now happened, deliberately and with the owner's approval: `recruiter` exists in
  // MGMT_ROLE_DEFS below and holds exactly this section plus `dashboard`, and the constraint in
  // server.ts was widened in the same change. The note is kept rather than deleted because it
  // correctly predicted the cost, and the next person adding a role pays the same one.
  'placement',
  // Communications Hub (CH1.1, Ali 2026-11-20): one admin page where the Community Organizer creates events, makes their
  // thumbnails, takes an event LIVE on the platform's Cloudflare stream, and drafts and approves member announcements.
  // Its own key rather than 'program' or 'campaigns': Jackie needs this page and nothing else in either group, and
  // `/api/admin/communications` (the lead-messaging log) stays 'campaigns'. owner and admin derive it from ALL_SECTIONS;
  // community_organizer is granted it below; anyone else (Taiwo) gets it per member through extra sections.
  'comms_hub',
  // AF12.29 (2026-12-01, Ali's decision). The event-registrant list and its CSV, SPLIT OUT of
  // `comms_hub`, for the same reason `brands` came out of `campaigns` and `internship` out of
  // `program`: a second role needed the Hub and should not inherit member contact details with it.
  //
  // AF12.27 gave Megan Dimiyo-Mbenoun the `communications` role so she could build the
  // communications agent on the Hub. The registrant routes sit inside that section, so she reached
  // registrants' names, emails and — in the CSV — phone numbers, as a consequence of the section
  // being the grant unit rather than any decision about registrants. `commsHubRegistrantRoutes`
  // states its role list rather than deriving it, so the widening failed a test instead of passing
  // silently, which is how this was noticed at all.
  //
  // WHO WAS CHECKED BEFORE SPLITTING, because the `brands` test's objection applies here too:
  // minting a key takes the surface away from everyone holding the old one until each role is
  // edited. Measured in production 2026-12-01: six people reach `comms_hub`, ALL of them by role
  // (Ali and Ram as owner, Dhee and Kes as admin, Jackie as community_organizer, Megan as
  // communications) and NOT ONE by `mgmt_extra_sections`. So nobody loses this surface except
  // Megan, which is the point. owner and admin derive it from ALL_SECTIONS; community_organizer is
  // granted it explicitly below, so Jackie keeps exactly what she has today.
  //
  // Not expressible in `mgmtSectionPaths`: `matchesPrefix` is a plain string prefix and the path is
  // `/api/admin/comms-hub/eventbrite-events/:id/registrants`, where the id varies and precedes the
  // segment that matters. The generic gate therefore still maps these paths to `comms_hub`, and the
  // explicit `requireSection` on the two routes adds this key on top. The effective requirement in
  // production is BOTH, which is strictly narrower than before and is what was intended.
  'comms_hub_registrants',
  // Admissions & Ops Command Center (AO1.3, kit SPEC section 3): Taiwo's workspace shows payment history, contract
  // status and workforce compliance documents together, a wider grant than 'students', 'leads' or 'revenue' alone, so
  // it is its own key (the 'internship' reasoning above). owner and admin derive it from ALL_SECTIONS. The 'admissions'
  // role (Dhee: dashboard, lead_ingestion, internship) deliberately does NOT get it (M0 Q2 default); Taiwo gets it as
  // an extra section (scripts/grantAdmissionsOpsAccess.ts). API prefix /api/admin/admissions-ops, never
  // /api/admin/admissions/ops, which would fall under the lead_ingestion row.
  'admissions_ops',
  // Orchestration health, read-only (Ali 2026-11-24, option A). Three GET endpoints: the health
  // report, the latest health snapshot, and the monitoring agent list.
  //
  // Its own key rather than 'program' for the reason the `brands` split above records. Quincy
  // Nkwain Ninying owns the platform domain and step 2 of his capability asks him to read the
  // curriculum health output in the product. The only key that reached it was 'program', which
  // also carries accelerator, community roles, the whole curriculum composer, AI org, brain and
  // projects — curriculum's entire department, handed over to read three numbers.
  //
  // DELIBERATELY NOT the whole `/api/admin/orchestration` prefix. The matcher is `/`-delimited
  // and `pathToSection` returns the FIRST match, so the three reads are declared as their own
  // rows ahead of the broad one. In particular the prefix `/api/admin/orchestration/monitoring`
  // is NOT used, because it would also capture `POST /monitoring/scan`, an on-demand run that
  // the request this key exists to serve explicitly excluded.
  //
  // No role loses anything: `owner` and `admin` derive from ALL_SECTIONS, and `curriculum` — the
  // one role definition holding 'program' as a literal — is granted it below in the same diff.
  // Checked in production on 2026-11-24: nobody holds 'program' as an extra section, so the
  // role literals are the whole regression surface.
  'orchestration_health',
  // The pending Lead Intelligence queue, read-only (change request 6f942dff, approved 2026-12-15).
  // One GET. Its own key because 'campaigns' carries live campaign controls, and because no scoped
  // role should gain prospect names as a side effect: owner and admin derive it from ALL_SECTIONS,
  // and everyone else gets it per member through extra sections.
  'lead_queue',
  // Synapse Connect (docs/synapse-connect, SC1.3): Ali's two-way business card, private notes and contacts. owner and
  // admin derive it from ALL_SECTIONS like every other section, so admin stays a full admin (requireFullAdmin's BROAD
  // set and AF2.3 "admin lacks exactly inbox_content" both depend on that), and no scoped role gets it. What keeps the
  // routes private is the operator email allowlist in services/synapseConnect/connectAccess.ts, not this key.
  'synapse_connect',
] as const;
export type SectionKey = typeof SECTION_KEYS[number];

export const ALL_SECTIONS: SectionKey[] = [...SECTION_KEYS];

// The management roles. 'owner' sees everything; the rest are scoped.
// The last five are the Agent Factory domain roles (AF2.3, Ali approved 2026-10-15). Each exists
// because an intern owns exactly one department and the only roles that reached their surface were
// Admin (13 of 14 sections) and Owner. See MGMT_ROLE_DEFS below for why the admissions split needed
// two roles rather than one.
// AF12.27 (2026-12-01, Ali approved): + `recruiter` and `communications`, the two newest Agent
// Factory domain roles, for the recruiting and communications domains. Both are strict subsets of
// `admin` and neither widens an existing definition, which is AF2.3's fourth acceptance criterion.
export const MGMT_ROLES = ['owner', 'admin', 'curriculum', 'revenue', 'admissions', 'support', 'community_organizer', 'mentor', 'marketing', 'platform', 'executive', 'lead_intake', 'internship_review', 'product_experience', 'recruiter', 'communications', 'gov_proposals'] as const;
export type MgmtRole = typeof MGMT_ROLES[number];

export interface MgmtRoleDef {
  role: MgmtRole;
  label: string;
  sections: SectionKey[];   // sections this role may see AND reach
}

const ADMIN_EXCEPT_INBOX: SectionKey[] = ALL_SECTIONS.filter((s) => s !== 'inbox_content');

export const MGMT_ROLE_DEFS: Record<MgmtRole, MgmtRoleDef> = {
  owner: { role: 'owner', label: 'Owner', sections: ALL_SECTIONS },
  // Everything except Inbox & Content (per Ali).
  admin: { role: 'admin', label: 'Admin', sections: ADMIN_EXCEPT_INBOX },
  // Curriculum → the Program group (accelerator, community-roles, orchestration,
  // AI org, enterprise intelligence, projects) + a Dashboard landing.
  // 'orchestration_health' is listed because the three health reads were split OUT of 'program'
  // on 2026-11-24. Without it Swati Raman and Ruth Kumera would silently lose the Curriculum
  // Health tab they have today — a permissions change disguised as a routing change, which is
  // the exact objection `brandPaths.test.ts` raises and the exact condition it says to meet.
  curriculum: {
    role: 'curriculum',
    label: 'Curriculum',
    sections: ['dashboard', 'program', 'orchestration_health'],
  },
  // Revenue → the Revenue group, including its lead-queue links ('leads' is a
  // narrower slice of that same group, carved out for the sales rep role).
  revenue: { role: 'revenue', label: 'Revenue', sections: ['dashboard', 'revenue', 'leads'] },
  // Admissions → the Lead Ingestion group (placeholder scope until assigned).
  // Admissions → lead intake, plus the AI Internship application queue. Dhee
  // manages the internship end to end (AI_INTERNSHIP_SPEC.md: "the portal
  // REPLACES the email intake entirely … managed by Dhee"), and 'admissions' is
  // the narrowest existing role that fits, so she does not need 'admin' to do it.
  admissions: { role: 'admissions', label: 'Admissions', sections: ['dashboard', 'lead_ingestion', 'internship'] },
  // Support → NO normal admin nav; only the read-only student-story surface.
  support: { role: 'support', label: 'Support', sections: ['students'] },
  // Community Organizer → no management-portal data section of its own (v1).
  // Its actual grant — delete-any post/comment in the Belong feed — is
  // enforced directly against mgmt_role in the community moderation surface
  // (see COMMUNITY_MODERATOR_ROLES below / staffAccess.isCommunityModerator),
  // not via this admin-section gate. 'dashboard' just gives a landing page.
  // Mentor -> the portfolio review queue ONLY, and within it only the learners they
  // are actually over. The section grant here is the coarse gate (may they open the
  // surface at all); WHICH learners they see is a second, per-mentor scope enforced
  // in careerMentorScopeService. A section key alone would let any mentor review
  // every learner on the platform, which is not what was asked for.
  mentor: { role: 'mentor', label: 'Mentor', sections: ['dashboard', 'career_review'] },
  // CH1.1 (2026-11-20): + 'comms_hub', the Communications Hub, which is this role's job (events, announcements, going live).
  // AF12.29: + 'comms_hub_registrants'. Jackie has reached the registrant list since CH9.3 and this
  // split must not take it from her — the key is new, her access is not.
  community_organizer: { role: 'community_organizer', label: 'Community Organizer', sections: ['dashboard', 'comms_hub', 'comms_hub_registrants'] },

  // ---------------------------------------------------------------------------------------------
  // Agent Factory domain roles (AF2.3). Ali approved option A on 2026-10-15.
  //
  // Each intern owns exactly ONE department and must be able to READ AND UPDATE it, because that
  // is link 2 of the capability-transfer chain: they prove the surface by hand, then hand the
  // capability to their agent. Before these, the narrowest role that reached `campaigns`,
  // `system` or `war_room` was `admin` — 13 of the 14 sections — so scoping an intern to their own
  // department was not expressible at all, and the quick path was to call Admin "scoped".
  //
  // Every role below is a STRICT SUBSET of `admin`. None widens an existing definition; the seven
  // roles above are untouched, which is AF2.3's fourth acceptance criterion.
  //
  // `dashboard` rides along with each so the holder has a landing page rather than a 403 on sign-in
  // — the same reason `curriculum` and `revenue` carry it.

  // Marketing → the Campaigns group: brands, content, campaigns, communications, landing pages,
  // publishing, visitors, explorer growth, growth journey, tracking estate. Eleven route prefixes,
  // the widest single-section grant of the five, and the surface demonstrated on the 14 Oct call.
  // `brands` is listed explicitly, and that is the whole reason splitting the key was safe.
  // Before the split, brand admin arrived free with `campaigns`; the moment it became its own
  // key, every role holding campaigns would have silently lost it. Sarbjit keeps brands.
  marketing: {
    role: 'marketing',
    label: 'Marketing',
    sections: ['dashboard', 'campaigns', 'brands'],
  },

  // Platform → the System group: tickets, reports, settings, events, work-ledger health,
  // automation. This is the widest-CONSEQUENCE section on the platform even though it is not the
  // widest by route count, because `/api/admin/settings` is in it.
  platform: { role: 'platform', label: 'Platform', sections: ['dashboard', 'system'] },

  // Executive → the three pinned executive surfaces. `executive-narrative` maps to `dashboard`,
  // which this role already holds, so the three keys here cover the whole domain.
  executive: { role: 'executive', label: 'Executive', sections: ['dashboard', 'trust', 'war_room'] },

  // ---- the admissions split, which needed TWO roles and not one ----
  //
  // `admissions` grants `lead_ingestion` AND `internship` together, so it cannot separate the two
  // interns who own those domains: give it to either and they also get the other's department. The
  // obvious fix — narrowing `admissions` — is the wrong one. Dhee holds that role and runs the
  // internship end to end (AI_INTERNSHIP_SPEC.md), so narrowing it would quietly take a working
  // surface away from someone who is not part of this change.
  //
  // So `admissions` is left exactly as it is, and the two narrow halves are added beside it.
  // Separating them matters more than the usual tidiness argument: the internship queue carries an
  // applicant's resume, phone number and interview transcript, which the comment on that section
  // key already calls "a materially wider grant than editing curriculum".
  lead_intake: { role: 'lead_intake', label: 'Lead Intake', sections: ['dashboard', 'lead_ingestion'] },
  internship_review: {
    role: 'internship_review',
    label: 'Internship Review',
    sections: ['dashboard', 'internship'],
  },

  // Product Experience (Mihret). Ali, 16 Oct: "Mihret should get access to the brands page
  // because the checks she will be doing will be based on the different websites."
  //
  // Brands and NOTHING else. The alternative on the table was handing her the `marketing` role,
  // which would have given her campaigns, communications, visitors, publishing, landing pages,
  // content and growth journey as well — another intern's entire domain, dressed up as scoping.
  // That is the exact trap AF2.3 was written to close, so the section was split instead.
  product_experience: {
    role: 'product_experience',
    label: 'Product Experience',
    sections: ['dashboard', 'brands'],
  },

  // ---------------------------------------------------------------------------------------------
  // AF12.27 (2026-12-01). Two more domain roles, for the two domains added the same day:
  // `recruiting` (manager Vivek Kumar Burra, builder Harpreet Kaur) and `communications`
  // (manager Jackie Chalk, builder Megan Dimiyo-Mbenoun).
  //
  // Both follow the precedent set by `lead_intake`, `internship_review` and `product_experience`:
  // when the narrowest existing role still carries somebody else's whole department, split the
  // narrow half out rather than handing over the wider role. Neither definition below edits an
  // existing role, so nobody loses a surface they have today.

  // Recruiter (Harpreet). `placement` is the Placement floor and each student's prep, which is
  // where her agent's work — placing hire.refactored.ai applicants — is actually visible. The
  // comment on the `placement` SECTION KEY above used to read "there is no recruiter role, and
  // adding one would widen a DB check constraint"; this is that role, and the constraint was
  // widened in the same change (server.ts, plus the one-off ALTER for `ck_agent_domain_key`).
  //
  // `placement` and nothing else. The alternative was `admin`, which is 13 of the 14 sections.
  recruiter: { role: 'recruiter', label: 'Recruiter', sections: ['dashboard', 'placement'] },

  // Communications (Megan). The same surface her manager Jackie works on, and only that surface.
  //
  // Handing Megan `community_organizer` would have been one line and was the wrong line: that
  // role also carries delete-any-post-or-comment in the Belong feed, enforced against mgmt_role
  // in COMMUNITY_MODERATOR_ROLES rather than through this section gate, so the moderation power
  // would have arrived invisibly with the page. This role is `community_organizer` minus that.
  communications: { role: 'communications', label: 'Communications', sections: ['dashboard', 'comms_hub'] },

  // GV2.2 (M0 decision 5A, Ali 2026-12-08): the gov proposals lead (Sharath). His "Gov Contracts" section: needs waiting on
  // him, packages to review, filings due this week, results to record (routes/admin/govSharathSectionRoutes.ts). The first
  // scoped role to hold `gov_contracts`, deliberately; internsHubSections.test.ts names it as the one exception.
  gov_proposals: { role: 'gov_proposals', label: 'Gov Proposals', sections: ['dashboard', 'gov_contracts'] },
};

export function isMgmtRole(role: string | undefined | null): role is MgmtRole {
  return !!role && (MGMT_ROLES as readonly string[]).includes(role);
}

/** The sections a role may access. Unknown roles get nothing (deny by default). */
export function sectionsForRole(role: string | undefined | null): SectionKey[] {
  return isMgmtRole(role) ? MGMT_ROLE_DEFS[role].sections : [];
}

/** True for a real admin section key. */
export function isSectionKey(s: unknown): s is SectionKey {
  return typeof s === 'string' && (SECTION_KEYS as readonly string[]).includes(s);
}

/**
 * C82 (Campus HQ H4, option A, Ali's pick): a person may hold EXTRA sections on top of their one management role (Sarbjit:
 * Marketing plus AI Internship). Their EFFECTIVE sections are the role's sections plus the extras, deduplicated and limited to
 * real section keys. This is the ONE function every reader uses (the admin token's sections, mgmtSectionGate, the sidebar via
 * /api/admin/me, /api/portal/mgmt/status and the campus building). An invalid or missing role gets nothing, extras or not
 * (deny by default), so extras can never turn a non-staff account into a management login.
 */
export function effectiveSections(role: string | undefined | null, extras: readonly unknown[] | null | undefined): SectionKey[] {
  if (!isMgmtRole(role)) return [];
  const out = [...MGMT_ROLE_DEFS[role].sections];
  for (const x of extras ?? []) if (isSectionKey(x) && !out.includes(x)) out.push(x);
  return out;
}

/** The extras worth storing: real section keys, deduplicated, without the ones the role already gives. */
export function normalizeExtraSections(role: string | undefined | null, extras: readonly unknown[] | null | undefined): SectionKey[] {
  const base = sectionsForRole(role);
  const out: SectionKey[] = [];
  for (const x of extras ?? []) if (isSectionKey(x) && !base.includes(x) && !out.includes(x)) out.push(x);
  return out;
}

/** Authoritative access check — may this role reach this section? */
export function roleCanAccessSection(role: string | undefined | null, section: SectionKey): boolean {
  return sectionsForRole(role).includes(section);
}

// Roles allowed to remove ANY member's post/comment in the community feed
// (not just their own — self-delete isn't built yet). Owner/Admin get this
// implicitly (per Ali); Community Organizer is the dedicated, narrow role for
// staff like Jackie whose job is moderating the feed, without the broader
// Program-section access Curriculum/Admin/Owner have.
export const COMMUNITY_MODERATOR_ROLES: readonly MgmtRole[] = ['owner', 'admin', 'community_organizer'];

/** Deny-by-default — may this mgmt_role delete other members' posts/comments? */
export function isCommunityModeratorRole(role: string | undefined | null): boolean {
  return isMgmtRole(role) && COMMUNITY_MODERATOR_ROLES.includes(role);
}
