/**
 * Which GoHighLevel sub-account a lead belongs in.
 *
 * Background (Kes, 2026-08-25): open-house and training-site leads were not reachable by Cora
 * Voice or admissions. Two things were wrong. The sync was never called on those paths, and -
 * the reason wiring it up was not enough - the one stored credential is scoped to the **Agent
 * Cory AI** sub-account, not "Colaberry School of Data Analytics". A GHL credential is per
 * sub-account, so a single global one can only ever write to one place.
 *
 * This module makes the destination a per-lead decision, in TWO LAYERS:
 *
 *   1. BRAND (authoritative where present). `ghl/brandForLead.ts` reads the lead's brand from
 *      `lead_tenant_contexts`, and `ghl_brand_routes` maps a brand SLUG to an account.
 *   2. SOURCE GROUP (fallback). `leadSourceGroups.ts` buckets the free-text source, and
 *      `ghl_account_routes` maps a GROUP to an account. This is the pre-existing layer and its
 *      semantics are unchanged.
 *
 * WHY TWO LAYERS RATHER THAN A REPLACEMENT. Only 5.8% of leads have a brand context today, so
 * routing on brand alone would withhold almost everybody. An ABSENT `ghl_brand_routes` setting
 * reproduces the previous behaviour exactly, which makes the brand layer additive and
 * reversible: delete the setting and nothing about routing changes.
 *
 * THE IMPORTANT PROPERTY, UNCHANGED: a lead routed to an account that is not provisioned
 * resolves to a non-ready status, and callers MUST NOT sync. That is deliberately different
 * from "fall back to the default account". Falling back would put those leads in Agent Cory AI,
 * the wrong CRM, in front of an outbound dialer - exactly the outcome the routing exists to
 * prevent. Withholding leaves them where they already are: visible in /admin/leads, absent from
 * GHL, and logged with a reason.
 *
 * API v2 NOTE: a credential is now a token AND a location, because a v2 Private Integration
 * Token is not a JWT and declares no sub-account. See `ghl/ghlCredentials.ts`.
 */
import { getSetting } from '../settingsService';
import { groupForSource } from './leadSourceGroups';
import { brandForLead } from '../ghl/brandForLead';
import {
  DEFAULT_ACCOUNT,
  resolveGhlCredential,
  type GhlCredential,
} from '../ghl/ghlCredentials';

export { DEFAULT_ACCOUNT };
export type { GhlCredential };

/** Retained name for the credential a route resolves to. */
export type GhlAccount = GhlCredential;

/** How the destination was decided, for logs and for explaining a withhold to an operator. */
export type RoutedBy = 'brand' | 'source_group' | 'default';

export type GhlRouteOutcome =
  | { status: 'ready'; account: GhlCredential; routedBy: RoutedBy }
  /** Routed somewhere real, but that account is not provisioned yet. Do not sync. */
  | { status: 'unconfigured'; accountKey: string; settingKey: string }
  /** Nothing provisioned at all, not even the default. Nothing can sync. */
  | { status: 'no_credentials' }
  /**
   * T214: a routes setting EXISTS but cannot be read, so we do not know where this lead
   * belongs. Do not sync. See `parseRoutes`.
   */
  | { status: 'routes_unreadable'; settingKey: string }
  /**
   * The lead's brand could not be read. Distinct from "has no brand": a failed read must not
   * be allowed to look like an absent relationship, because that would quietly hand the lead
   * to the source-group fallback and, for a training lead, to the dialer account.
   */
  | { status: 'brand_unreadable' };

/**
 * Settings key holding the source-GROUP to account map, e.g.
 * `{"open_house": "school_of_data_analytics"}`. A group absent from this map uses the default
 * account, which is what every source did before routing existed.
 */
export const ROUTES_SETTING = 'ghl_account_routes';

/**
 * Settings key holding the BRAND-SLUG to account map, e.g.
 * `{"colaberry-training": "school_of_data_analytics", "colaberry-enterprise": "cora"}`.
 *
 * Slugs come from the `brands` table, not from source groups. A brand absent from this map
 * falls through to the source-group layer, matching this module's established convention that
 * "no route configured" defaults while "a route IS configured and unreadable" withholds. The
 * remedy for a brand landing in the wrong CRM is therefore to NAME it here.
 */
export const BRAND_ROUTES_SETTING = 'ghl_brand_routes';

/**
 * Tolerates the map arriving as an object or as a JSON string.
 *
 * Returns `{}` for an ABSENT setting - no routes configured is the legitimate pre-existing
 * state, and every source then uses the default account.
 *
 * Returns **`null`** for a setting that is PRESENT but unreadable, and that distinction is the
 * whole T214 fix. This function used to return `{}` for both, after which
 * `resolveGhlAccountForSource`'s `routes[group] || DEFAULT_ACCOUNT` sent every lead to the
 * default - Agent Cory AI, the wrong CRM, in front of an outbound dialer. The comment that
 * stood here claimed "a malformed map must not silently route everything to the default
 * account" while the code did exactly that, and a passing test pinned the behaviour as
 * intended.
 *
 * The old test's argument was that a broken map must not withhold every lead. That has force,
 * but a corrupt map means we do not KNOW where a lead belongs, and choosing the dialer account
 * on no evidence is not a safe default. The withholding is logged per lead and writes a
 * `status: 'withheld'` activity row, so it is observable rather than silent - which is what
 * makes failing closed the better trade, and it is what this module's own header already
 * demanded.
 */
export function parseRoutes(raw: unknown): Record<string, string> | null {
  if (!raw) return {};
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;

  // A PRESENT-but-unusable ENTRY makes the whole map unreadable, exactly as a
  // present-but-unparseable setting does.
  //
  // This used to drop such entries silently and return the rest, which read as "this group has
  // no route configured" - and `routes[group] || DEFAULT_ACCOUNT` then sent that brand's lead
  // into the DEFAULT account, the Agent Cory AI dialer. So `{"open_house": ""}` routed
  // open-house leads to the dialer CRM and reported `ready`: the same fail-OPEN this function
  // exists to close, one level down. It was found by probing the real function rather than by
  // reading it, and `ghlAccountRouting.test.ts` had pinned the permissive behaviour as intended
  // - the same shape of mistake this docblock already describes above, which is why it is
  // spelled out again rather than fixed quietly.
  //
  // An ABSENT group still defaults, which is correct and separately tested: every source
  // behaved that way before routing existed. The distinction is between "no route configured
  // for this group" and "a route IS configured and we cannot read it". The second is "we do not
  // know", and the only safe answer to that is to withhold and name the setting so an operator
  // can fix it.
  const out: Record<string, string> = {};
  for (const [group, account] of Object.entries(value as Record<string, unknown>)) {
    if (typeof account !== 'string' || !account.trim()) return null;
    out[group] = account.trim();
  }
  return out;
}

/**
 * Groups that go where another group goes until the map names them.
 *
 * A group that is not in the map uses the default account, the Agent Cory AI dialer. The Monday build is a training door
 * whose people were `open_house` leads until they got their own name (2026-12-15), and the production map was written before
 * that. Without this line the new name alone would have moved them into the dialer. Naming `monday_build` in the map wins.
 */
const ROUTES_LIKE: Readonly<Record<string, string>> = { monday_build: 'open_house' };

/** The account a source group is routed to, or undefined when nothing routes it. */
export function routeForGroup(routes: Readonly<Record<string, string>>, group: string): string | undefined {
  return routes[group] ?? (Object.hasOwn(ROUTES_LIKE, group) ? routes[ROUTES_LIKE[group]] : undefined);
}

/** Turn a resolved account name into a ready-or-withheld outcome. */
async function outcomeForAccount(accountKey: string, routedBy: RoutedBy): Promise<GhlRouteOutcome> {
  const credential = await resolveGhlCredential(accountKey);
  if (credential.status === 'ready') {
    return { status: 'ready', account: credential.credential, routedBy };
  }

  // Explicitly routed somewhere but not provisioned: withhold. A missing token and a location
  // we cannot establish are both "we cannot write there safely", and both name the setting an
  // operator has to fill in.
  if (accountKey !== DEFAULT_ACCOUNT) {
    return { status: 'unconfigured', accountKey, settingKey: credential.settingKey };
  }
  return { status: 'no_credentials' };
}

/**
 * Resolve the sub-account from a lead SOURCE alone.
 *
 * Kept for callers that genuinely only hold a source. Prefer `resolveGhlAccountForLead`, which
 * can consult the lead's brand and is the authoritative path.
 *
 * Callers must branch on `status` and sync only on `'ready'`.
 */
export async function resolveGhlAccountForSource(
  source: string | null | undefined
): Promise<GhlRouteOutcome> {
  const group = groupForSource(source);
  const routes = parseRoutes(await getSetting(ROUTES_SETTING));
  // Present but unreadable: we do not know this lead's destination, so we do not pick one.
  // Checked BEFORE the credential lookup, because having a usable default is exactly what made
  // this fail open.
  if (routes === null) return { status: 'routes_unreadable', settingKey: ROUTES_SETTING };

  const routed = routeForGroup(routes, group);
  return outcomeForAccount(routed || DEFAULT_ACCOUNT, routed ? 'source_group' : 'default');
}

/**
 * Resolve the sub-account for a lead, brand first.
 *
 * Order, and the reason for it:
 *   1. The brand map, when the lead has a brand and that brand is NAMED in the map. A brand
 *      relationship is a fact about who the person belongs to; a source string is a guess.
 *   2. Otherwise the source-group map, unchanged, which carries the 94% of leads that have no
 *      brand context yet.
 *
 * A brand read that FAILS withholds rather than falling through, because a failed read is not
 * evidence of an absent relationship.
 */
export async function resolveGhlAccountForLead(
  lead: { id: number; source?: string | null }
): Promise<GhlRouteOutcome> {
  const brandRoutesRaw = await getSetting(BRAND_ROUTES_SETTING);
  const brandRoutes = parseRoutes(brandRoutesRaw);
  if (brandRoutes === null) {
    return { status: 'routes_unreadable', settingKey: BRAND_ROUTES_SETTING };
  }

  // No brand map configured at all: the brand layer is switched off and routing is exactly what
  // it was before this layer existed. Skip the brand read entirely rather than spend a query.
  if (Object.keys(brandRoutes).length > 0) {
    const brand = await brandForLead(lead.id);
    if (brand.status === 'unreadable') return { status: 'brand_unreadable' };
    if (brand.status === 'brand') {
      const routed = brandRoutes[brand.slug];
      if (routed) return outcomeForAccount(routed, 'brand');
      // Known brand, not named in the map. Falls through to the source layer by the same
      // convention `parseRoutes` documents for an absent group. Logged, because this is how a
      // brand ends up in the wrong CRM and the fix is to add it to the map.
      console.log(JSON.stringify({
        level: 'info', service: 'backend', event: 'brand_has_no_ghl_route',
        outcome: 'partial',
        context: { lead_id: lead.id, brand: brand.slug, setting: BRAND_ROUTES_SETTING },
      }));
    }
  }

  return resolveGhlAccountForSource(lead.source);
}

/**
 * OH1p: the credential for the sub-account a lead of this source was synced into, or null when
 * the destination is unknown or unprovisioned. Writes to an existing contact (a text, a note)
 * must use the same account the contact was created in; the default credential cannot see a
 * School contact.
 */
export async function ghlCredentialForSource(
  source: string | null | undefined
): Promise<GhlCredential | null> {
  const route = await resolveGhlAccountForSource(source);
  return route.status === 'ready' ? route.account : null;
}

/**
 * OH1r: each sub-account's send-SMS workflow watches its own custom field. The default (Agent
 * Cory AI) account's "Cory - Send Scheduled SMS" fires on `cory_sms_composed`; the School
 * account's "AI Agent - Send SMS" fires on `support_issue_ticket_4` (Ali, 2026-11-19). Writing
 * a field no workflow watches saves the text on the contact and sends nothing, while the row is
 * still recorded as sent.
 *
 * The field lives in `ghl_sms_field_<account>` (`ghl_sms_field_default` for the default).
 * ABSENT means the historical `cory_sms_composed`. PRESENT but not a plain field key means we do
 * not know which field the workflow watches, so the target is null and nothing is written.
 */
export const DEFAULT_SMS_FIELD = 'cory_sms_composed';

export function smsFieldSettingFor(accountKey: string): string {
  return `ghl_sms_field_${accountKey}`;
}

const FIELD_KEY = /^[a-z0-9_]{1,64}$/;

export function parseSmsField(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return DEFAULT_SMS_FIELD;
  if (typeof raw !== 'string') return null;
  const key = raw.trim().replace(/^contact\./, '');
  return FIELD_KEY.test(key) ? key : null;
}

export interface GhlSmsTarget {
  credential: GhlCredential;
  accountKey: string;
  smsField: string;
}

export async function ghlSmsTargetForSource(
  source: string | null | undefined
): Promise<GhlSmsTarget | null> {
  const route = await resolveGhlAccountForSource(source);
  if (route.status !== 'ready') return null;
  const smsField = parseSmsField(await getSetting(smsFieldSettingFor(route.account.accountKey)));
  if (!smsField) return null;
  return { credential: route.account, accountKey: route.account.accountKey, smsField };
}
