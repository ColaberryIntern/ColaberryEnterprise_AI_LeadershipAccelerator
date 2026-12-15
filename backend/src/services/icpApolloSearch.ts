/**
 * Prospect searches driven by an ICP profile. Split out of icpProfileService, which
 * re-exports these so existing imports keep working.
 */
import { ICPProfile } from '../models';
import { searchPeople, type ApolloPersonResult, type ApolloSearchParams } from './apolloService';
import { pickSourceStatus, sourceOk, type ProspectSourceStatus } from './prospectSourceStatus';

async function loadProfile(id: string): Promise<ICPProfile> {
  const profile = await ICPProfile.findByPk(id);
  if (!profile) throw new Error(`ICP Profile ${id} not found`);
  return profile;
}

// ── Apollo Filter Mapping ───────────────────────────────────────────────

export function buildApolloFilters(profile: ICPProfile): ApolloSearchParams {
  const filters: ApolloSearchParams = {};

  if (profile.person_titles?.length) {
    filters.q_person_title = profile.person_titles;
  }

  if (profile.person_seniorities?.length) {
    filters.person_seniorities = profile.person_seniorities;
  }

  if (profile.industries?.length) {
    filters.q_organization_industries = profile.industries;
  }

  if (profile.company_size_min != null || profile.company_size_max != null) {
    const min = profile.company_size_min || 1;
    const max = profile.company_size_max || 10000;
    filters.organization_num_employees_ranges = [`${min},${max}`];
  }

  if (profile.person_locations?.length) {
    filters.person_locations = profile.person_locations;
  }

  // NOTE: q_keywords is intentionally NOT sent to Apollo — it drastically reduces
  // results (e.g. 19,043 → 2). The other filters (titles, seniorities, industries,
  // company size, locations) provide sufficient targeting. Keywords are retained in
  // the ICP profile for AI personalization of outreach messages.

  // Merge any raw apollo_filters passthrough
  if (profile.apollo_filters && Object.keys(profile.apollo_filters).length) {
    Object.assign(filters, profile.apollo_filters);
  }

  return filters;
}

// ── Search ──────────────────────────────────────────────────────────────

export async function searchApolloFromProfile(profileId: string, page = 1, perPage = 25) {
  const filters = buildApolloFilters(await loadProfile(profileId));
  return searchPeople({ ...filters, page, per_page: perPage });
}

export interface BulkProspectSearchResult extends ProspectSourceStatus {
  people: ApolloPersonResult[];
}

/**
 * Paginated search: collects up to maxLeads results across multiple pages and says
 * whether the source answered. If the source becomes unavailable part way through,
 * the people already found are returned with status `unavailable`, meaning the list
 * is incomplete.
 */
export async function searchApolloFromProfileBulkWithStatus(
  profileId: string,
  maxLeads = 100,
  extraFilters?: { has_direct_phone?: boolean },
): Promise<BulkProspectSearchResult> {
  const filters = buildApolloFilters(await loadProfile(profileId));
  const perPage = Math.min(maxLeads, 100); // Apollo max per page
  const maxPages = 30; // Safety: 3000 results for cold scoring pools

  let people: ApolloPersonResult[] = [];
  let status: ProspectSourceStatus = sourceOk();

  for (let page = 1; page <= maxPages && people.length < maxLeads; page++) {
    const result = await searchPeople({ ...filters, ...extraFilters, page, per_page: perPage });
    people = people.concat(result.people);
    status = pickSourceStatus(result);

    if (status.source_status === 'unavailable') break;
    if (result.people.length < perPage || people.length >= result.total) break; // no more results
  }

  return { people: people.slice(0, maxLeads), ...status };
}

/**
 * The people only. An empty array from here cannot tell "no matches" from "not
 * searched", so anything that reports a result should call the WithStatus version.
 */
export async function searchApolloFromProfileBulk(
  profileId: string,
  maxLeads = 100,
  extraFilters?: { has_direct_phone?: boolean },
): Promise<ApolloPersonResult[]> {
  return (await searchApolloFromProfileBulkWithStatus(profileId, maxLeads, extraFilters)).people;
}
