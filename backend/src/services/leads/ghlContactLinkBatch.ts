/**
 * GoHighLevel contact deep links for a whole page of leads, in a fixed number of queries.
 *
 * WHY A BATCH MODULE EXISTS AT ALL. `ghlContactLink.ts` answers one lead and costs two to four
 * queries doing it. The admin screens that show these links ask for 25, 500 and 1,000 leads at a
 * time, so resolving per row turned a page into thousands of `system_settings` reads for an answer
 * with at most a handful of distinct values. This module reads what it needs once and then decides
 * per lead in memory. The cost is the same for one lead as for a thousand.
 *
 * WHAT DECIDES THE LOCATION, AND WHY THAT ORDER.
 *
 *   1. `leads.ghl_account_key`, where it is recorded. This is a FACT about where the contact was
 *      written, captured at write time.
 *   2. Otherwise the lead's current ROUTE: brand first, then source group, exactly as the sync
 *      resolves it. This is a GUESS, and it is the best one available for a contact created
 *      before the column existed.
 *
 * The fact has to win, because routing policy moves and a contact does not. On 2026-12-08 the
 * `alumni` source group was repointed from the default account to School of Data Analytics, while
 * the 5,481 alumni contacts already written stayed in Agent Cory AI. A link derived from the route
 * would send an operator to School, where GoHighLevel answers with an EMPTY record rather than an
 * error. That reads as missing data, not as a wrong link, which is the failure this whole module
 * exists to prevent.
 *
 * A LINK NEEDS A LOCATION, NOT A TOKEN. `resolveGhlAccountForLead` resolves a full credential and
 * reports `unconfigured` when no v2 Private Integration Token is on file. That is right for a
 * WRITE and wrong for a read-only URL: between the v2 deploy on 2026-12-07 and the tokens being
 * created, every server-resolved CRM link in the product silently disappeared, because the link
 * path demanded a write credential it never uses. This module resolves the account key and then
 * asks for that account's LOCATION directly, so links work whenever we know where someone is.
 *
 * NULL IS A REAL ANSWER. No contact id, a malformed one, an account whose location cannot be
 * established, or a brand read that failed - each of those means "we cannot say where this person
 * is", and the UI is expected to show no link rather than one that goes nowhere.
 */
import { getSettingsByKeys } from '../settingsService';
import { groupForSource } from './leadSourceGroups';
import { parseRoutes, routeForGroup, ROUTES_SETTING, BRAND_ROUTES_SETTING } from './ghlAccountRouting';
import { DEFAULT_ACCOUNT, resolveGhlLocationsFor } from '../ghl/ghlCredentials';
import { brandsForLeads } from '../ghl/brandForLead';

const GHL_APP_BASE = 'https://app.gohighlevel.com/v2/location';

/** A GHL contact id, as stored on `leads.ghl_contact_id`. */
const CONTACT_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The least a lead has to expose for its link to be resolved. */
export interface LinkableLead {
  id: number;
  source?: string | null;
  ghl_contact_id?: string | null;
  ghl_account_key?: string | null;
}

function urlFor(location: string, contactId: string): string {
  return `${GHL_APP_BASE}/${location}/contacts/detail/${contactId}`;
}

/**
 * Contact URLs for these leads, keyed by lead id. Every lead asked about gets an entry.
 *
 * Query cost, whatever the number of leads:
 *   0  when no lead has a usable contact id (the common case on a list of fresh leads)
 *   1  settings read for the two route maps
 *   1  settings read for the candidate accounts' locations
 *   1  brand read, and ONLY when `ghl_brand_routes` is non-empty
 *
 * Never throws. A failure to resolve is reported as `null` for the affected leads, because a
 * broken CRM link must not take out the lead list it is attached to.
 */
export async function ghlContactUrlsForLeads(
  leads: readonly LinkableLead[],
): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>();
  for (const lead of leads) out.set(lead.id, null);

  const linkable = leads.filter(
    (l) => typeof l.ghl_contact_id === 'string' && CONTACT_ID.test(l.ghl_contact_id),
  );
  if (linkable.length === 0) return out;

  try {
    const settings = await getSettingsByKeys([BRAND_ROUTES_SETTING, ROUTES_SETTING]);
    const brandRoutes = parseRoutes(settings[BRAND_ROUTES_SETTING]);
    const sourceRoutes = parseRoutes(settings[ROUTES_SETTING]);

    /**
     * A route map that is PRESENT but unreadable means we do not know where anyone belongs, so
     * nothing gets a guessed link. Leads whose account was RECORDED are unaffected, because they
     * never consult a map - which is the point of recording it.
     */
    const routesUnreadable = brandRoutes === null || sourceRoutes === null;

    // The brand read is skipped entirely when the brand layer is switched off, which is both the
    // current production state and the cheap path.
    const needBrands = !routesUnreadable && Object.keys(brandRoutes as Record<string, string>).length > 0;
    const brandLookup = needBrands
      ? await brandsForLeads(linkable.filter((l) => !l.ghl_account_key).map((l) => l.id))
      : ({ status: 'ok', brands: new Map<number, string>() } as const);

    const accountFor = (lead: LinkableLead): string | null => {
      // 1. recorded fact
      const recorded = typeof lead.ghl_account_key === 'string' ? lead.ghl_account_key.trim() : '';
      if (recorded) return recorded;
      // 2. current route, which we only have if the maps read
      if (routesUnreadable) return null;
      if (brandLookup.status === 'unreadable') return null;
      const slug = brandLookup.brands.get(lead.id);
      if (slug) {
        const routed = (brandRoutes as Record<string, string>)[slug];
        if (routed) return routed;
        // A known brand that is not named in the map falls through to the source layer, which is
        // the same convention `parseRoutes` documents for an absent group.
      }
      return routeForGroup(sourceRoutes as Record<string, string>, groupForSource(lead.source)) || DEFAULT_ACCOUNT;
    };

    const accounts = new Map<number, string>();
    for (const lead of linkable) {
      const account = accountFor(lead);
      if (account) accounts.set(lead.id, account);
    }

    const locations = await resolveGhlLocationsFor([...new Set(accounts.values())]);
    for (const lead of linkable) {
      const account = accounts.get(lead.id);
      const location = account ? locations.get(account) : null;
      if (location) out.set(lead.id, urlFor(location, lead.ghl_contact_id as string));
    }
    return out;
  } catch (error: any) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'ghl_contact_links_failed',
      outcome: 'failure', error_class: error?.constructor?.name ?? 'Error',
      context: { lead_count: leads.length, message: String(error?.message || '').slice(0, 200) },
    }));
    return out;
  }
}

/**
 * The same answer for a single lead, so a detail screen does not have to build an array.
 *
 * Deliberately implemented ON the batch path rather than beside it: one decision table means a
 * list and a detail page can never disagree about where the same person is.
 */
export async function ghlContactUrlForOneLead(lead: LinkableLead): Promise<string | null> {
  return (await ghlContactUrlsForLeads([lead])).get(lead.id) ?? null;
}
