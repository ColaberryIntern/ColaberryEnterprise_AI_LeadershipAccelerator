/**
 * leadSourceGroups — the map from raw `leads.source` strings to the websites a
 * human would recognise.
 *
 * `leads.source` is free text written by whatever wired each intake point, and
 * it has drifted badly: 20 distinct values for ~8 real origins, including three
 * spellings of training.colaberry.com and three leftover test rows. A sales rep
 * filtering on the raw column sees noise, so every surface that offers a
 * "Website" filter resolves through here instead.
 *
 * This is a presentation grouping, NOT an access boundary. It decides what a
 * dropdown says; `requireSalesOrAdmin` decides who may read the rows.
 *
 * Adding a new intake point: register it in the `lead_sources` table (that is
 * what the ingest endpoints authenticate against) AND add its raw source string
 * here, or its leads land in the catch-all "Other" bucket. `UNGROUPED_KEY`
 * exists precisely so nothing is ever silently dropped from a filtered view.
 */

import { FLAGS } from '../../config/featureFlags';

export type LeadSourceGroupKind = 'website' | 'event' | 'list' | 'internal' | 'test';

/**
 * Who the lead is for. The sales team sells the enterprise offering, so their
 * queue defaults to `enterprise` only.
 *
 * Ali, 2026-08-20: "Default the Sales team to Business accounts on the
 * enterprise.ai side. Don't put people signing up for the training on their
 * list." Open House is classified `training` on that instruction: it is the
 * Eventbrite session for the bootcamp/Explorer funnel, so despite being the
 * largest live inbound (458) it is not a business-account lead. It stays
 * selectable in the filter, it is just not in the default.
 */
export type LeadAudience = 'enterprise' | 'training' | 'internal';

export interface LeadSourceGroup {
  key: string;
  label: string;
  /** Shown under the label so "Colaberry" vs "Colaberry alumni" is unambiguous. */
  domain?: string;
  kind: LeadSourceGroupKind;
  /** Which side of the business this source feeds. Drives the sales default. */
  audience: LeadAudience;
  /** Raw `leads.source` values that roll up into this group. */
  sources: string[];
}

export const UNGROUPED_KEY = 'other';

/**
 * Ordered for the dropdown: live websites first (what reps work daily), then
 * events, then bulk lists, then internal/test at the bottom.
 */
export const LEAD_SOURCE_GROUPS: LeadSourceGroup[] = [
  {
    key: 'colaberry_ai',
    label: 'Colaberry',
    domain: 'colaberry.ai',
    kind: 'website',
    audience: 'enterprise',
    // 'website' carries the enterprise briefing + inquiry forms, which are
    // colaberry.ai surfaces; it predates the per-site source convention.
    sources: ['colaberry', 'website'],
  },
  {
    key: 'worldoftaxonomy',
    label: 'World of Taxonomy',
    domain: 'worldoftaxonomy.com',
    kind: 'website',
    audience: 'enterprise',
    sources: ['worldoftaxonomy'],
  },
  {
    key: 'trustbeforeintelligence',
    label: 'Trust Before Intelligence',
    domain: 'trustbeforeintelligence.ai',
    kind: 'website',
    audience: 'enterprise',
    sources: ['trustbeforeintelligence'],
  },
  {
    key: 'training_colaberry',
    label: 'Training site',
    domain: 'training.colaberry.com',
    kind: 'website',
    audience: 'training',
    // Three spellings of the same site, the on-page popup form, and the two
    // no-card signup forms.
    //
    // `free_signup` IS A TRAINING SOURCE and was sitting in `other`, which is how
    // 112 leads from the October ad campaign came to be pointed at the Agent Cory
    // dialer instead of the school. Every step of that path is the training brand:
    // the ads land on /lp/colaberry-training/..., its CTA goes to /portal/signup,
    // and that form writes `source: 'free_signup'`. The group has to say so.
    // Ali, 2026-10-23: "use the School account for Colaberry training and Agent
    // Cory for everything else."
    // The /enroll page's own source string is deliberately NOT here. It reads as
    // advertising copy and trips the banned-word guard, and more importantly that
    // page belongs to the Enterprise app - whether its signups are a training
    // brand is Ali's call, not an assumption worth smuggling in beside a fix for
    // the ad traffic, which is `free_signup` only.
    sources: [
      'training.colaberry.com', 'training.colaberry.com/thank-you', 'popup',
      'free_signup',
    ],
  },
  {
    key: 'advisor',
    label: 'AI Workforce Designer',
    domain: 'advisor.colaberry.ai',
    kind: 'website',
    audience: 'enterprise',
    sources: ['advisory'],
  },
  {
    key: 'open_house',
    label: 'Open House',
    kind: 'event',
    audience: 'training',
    sources: ['open_house'],
  },
  {
    key: 'monday_build',
    label: 'Monday build',
    kind: 'event',
    audience: 'training',
    sources: ['monday_build'],
  },
  {
    // SC2.3: people Ali meets in person through his card (R0_DESIGN_NOTE.md section 3). Business contacts, so the
    // sales default includes them; tier 2 with the other events.
    key: 'synapse_connect',
    label: 'Synapse Connect',
    domain: "Ali's card and events",
    kind: 'event',
    audience: 'enterprise',
    sources: ['synapse_connect'],
  },
  {
    key: 'ai_pilot',
    label: 'AI Pilot campaign',
    kind: 'list',
    audience: 'enterprise',
    sources: ['ai-pilot', 'ai-pilot-cold'],
  },
  {
    key: 'apollo',
    label: 'Apollo (cold list)',
    kind: 'list',
    audience: 'enterprise',
    // 'apollo'          - the 2,102 the scheduled agents imported Mar-Jul 2026
    //                     before they were switched off on 2026-07-10.
    // 'apollo_contacts' - contacts pulled from the saved contacts already in
    //                     our Apollo account (apolloContactImport). Separate
    //                     string so the two intakes stay tellable apart.
    sources: ['apollo', 'apollo_contacts'],
  },
  {
    key: 'alumni',
    label: 'Colaberry alumni',
    domain: 'from the school database, not a website',
    kind: 'internal',
    audience: 'training',
    sources: ['ccpp_winback', 'ccpp_alumni', 'alumni'],
  },
  {
    key: 'test',
    label: 'Test data',
    kind: 'test',
    audience: 'internal',
    sources: ['manual_test', 'campaign_test', 'training.colaberry.com-smoke'],
  },
];

/** Lowercased raw source -> group key, built once. */
const SOURCE_TO_GROUP: ReadonlyMap<string, string> = new Map(
  LEAD_SOURCE_GROUPS.flatMap((g) => g.sources.map((s) => [s.toLowerCase(), g.key] as const))
);

/**
 * Groups that exist only while their release flag is on. Ali (2026-12-25): with ENABLE_SYNAPSE_CONNECT off, Admin
 * leads must look exactly as it did before Synapse Connect, so its Website group, its place in the sales default and
 * its saved-preference key all disappear, and buildLeadWhere treats its key like an unknown one. The group stays in
 * LEAD_SOURCE_GROUPS (and in allKnownSources) so a card lead left over after a flag-off rollback is still recognised
 * and never counted under "Other".
 */
const FLAG_GATED_GROUPS: Record<string, () => boolean> = {
  synapse_connect: () => FLAGS.synapseConnect,
};

/** True unless the group belongs to a release whose flag is off. Read per call, never cached. */
export function isGroupLive(key: string): boolean {
  const gate = FLAG_GATED_GROUPS[key];
  return gate ? gate() : true;
}

/** The groups a person can see and pick right now (LEAD_SOURCE_GROUPS minus flag-off releases), in dropdown order. */
export function liveLeadSourceGroups(): LeadSourceGroup[] {
  return LEAD_SOURCE_GROUPS.filter((g) => isGroupLive(g.key));
}

/**
 * The group a raw source belongs to. Anything unrecognised (including null,
 * from rows written before `source` was populated) lands in 'other' rather
 * than disappearing.
 */
export function groupForSource(source: string | null | undefined): string {
  if (!source) return UNGROUPED_KEY;
  return SOURCE_TO_GROUP.get(source.trim().toLowerCase()) ?? UNGROUPED_KEY;
}

/**
 * The raw `leads.source` values a group covers, for building a WHERE clause.
 * Returns null for 'other', which cannot be expressed as an IN list — callers
 * must express it as NOT IN (every known source) instead. Returns an empty
 * array for an unknown key so a bad filter matches nothing rather than
 * silently matching everything.
 */
export function sourcesForGroup(key: string): string[] | null {
  if (key === UNGROUPED_KEY) return null;
  return LEAD_SOURCE_GROUPS.find((g) => g.key === key)?.sources ?? [];
}

/**
 * The group keys for one audience, in dropdown order. This is what a sales
 * login gets when it has expressed no preference of its own.
 */
export function groupKeysForAudience(audience: LeadAudience): string[] {
  return liveLeadSourceGroups().filter((g) => g.audience === audience).map((g) => g.key);
}

/**
 * The default website selection for an admin_users role.
 *
 * Sales sells the enterprise offering, so their queue opens on business-account
 * sources and leaves the training funnel out. Every other role gets null,
 * meaning no default filter at all: an admin still sees everything.
 *
 * A rep can widen or narrow this at any time, and can save their own choice
 * (see leadViewPreferenceService), which takes precedence over this.
 */
export function defaultWebsiteKeysForRole(role: string | null | undefined): string[] | null {
  return role === 'sales' ? groupKeysForAudience('enterprise') : null;
}

/** Every raw source string this module knows about. */
export function allKnownSources(): string[] {
  return LEAD_SOURCE_GROUPS.flatMap((g) => g.sources);
}

/**
 * Work-order priority by origin kind. Lower sorts first.
 *
 * Ali's rule (2026-08-11): someone who filled in a form on one of our sites is
 * worth more than a name pulled off a bought list, so website and event leads
 * outrank pulled lists no matter how recent the list is. Within a tier the
 * usual recency sort still applies.
 */
export const ORIGIN_PRIORITY: Record<LeadSourceGroupKind, number> = {
  website: 1,
  event: 2,
  list: 3,
  internal: 4,
  test: 9,
};

/** Priority tier for a raw source. Unknown sources sort just after pulled lists. */
export function priorityForSource(source: string | null | undefined): number {
  const key = groupForSource(source);
  const group = LEAD_SOURCE_GROUPS.find((g) => g.key === key);
  return group ? ORIGIN_PRIORITY[group.kind] : 5;
}

/**
 * `source -> tier` pairs for building a SQL CASE, so the database does the
 * ordering rather than us paginating in memory. Sources sharing a tier are
 * emitted together by the caller.
 */
export function sourcePriorityPairs(): Array<{ source: string; tier: number }> {
  return LEAD_SOURCE_GROUPS.flatMap((g) =>
    g.sources.map((source) => ({ source, tier: ORIGIN_PRIORITY[g.kind] }))
  );
}

/** Public shape of a group, without the raw plumbing the UI does not need. */
export interface LeadSourceGroupSummary {
  key: string;
  label: string;
  domain?: string;
  kind: LeadSourceGroupKind;
  count: number;
}
