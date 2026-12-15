import { Op } from 'sequelize';
import { env } from '../config/env';
import Lead from '../models/Lead';
import { syncNewLeadToGhl } from './ghlService';
import { redactForLogs } from '../utils/piiRedaction';
import { classifyError } from '../utils/errorClassifier';
import { claimApolloCall, APOLLO_GUARD_REASONS, type ApolloGuardDecision } from './apolloCreditGuard';
import {
  PROSPECT_UNAVAILABLE_REASONS, sourceOk, sourceUnavailable,
  type ProspectSourceStatus, type ProspectUnavailableReason,
} from './prospectSourceStatus';

// Lazy import (matches alertDeliveryService.ts's convention): avoids pulling
// the full Sequelize/model graph into every apolloService import — some
// callers (e.g. apolloKillSwitch.test.ts) deliberately import this module
// without a DB connection available.
async function emitFailureEvent(params: Parameters<typeof import('./aiEventService').emitAiEvent>[0]): Promise<void> {
  try {
    const { emitAiEvent } = await import('./aiEventService');
    await emitAiEvent(params);
  } catch (err: any) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'emit_failure_event_failed',
      outcome: 'failure', error_class: err?.constructor?.name ?? 'Error',
      context: { event_type: params.event_type, message: err?.message },
    }));
  }
}

// One place to record a guard refusal, so a refusal is never silent. A call that
// did not happen because of a ceiling is an operational event, not a no-op: the
// caller gets an empty result and would otherwise read it as "Apollo has nothing",
// which is the same confusion the kill switch itself can cause.
function logGuardRefusal(label: string, decision: ApolloGuardDecision): void {
  if (decision.allowed) return;
  console.warn(JSON.stringify({
    level: 'warn', service: 'backend', event: 'apollo_call_refused_by_guard',
    outcome: 'failure', error_class: 'ApolloCreditGuard',
    context: { label, reason: decision.reason, detail: decision.detail },
  }));
}

const APOLLO_BASE_URL = 'https://api.apollo.io';

// ---------------------------------------------------------------------------
// Credit kill switch
// ---------------------------------------------------------------------------
// Every Apollo endpoint (search / people-match enrich / phone-reveal) consumes
// paid credits. To stop unattended credit drain (the scheduled lead-gen agents
// call these every 6h and daily), all outbound Apollo calls are gated behind
// APOLLO_ENABLED. Default OFF: unless APOLLO_ENABLED=true is set in the env, each
// entry point short-circuits with a safe empty/null result and logs once, so
// schedulers and importers keep running without spending a single credit.
// See CC-20260710-a9f2 (Apollo credit-leak audit).

function apolloDisabled(label: string): boolean {
  if (env.apolloEnabled) return false;
  console.warn(`[Apollo] ${label} skipped — Apollo disabled (set APOLLO_ENABLED=true to enable). No credits spent.`);
  return true;
}

// ---------------------------------------------------------------------------
// Retry helper for external API calls
// ---------------------------------------------------------------------------

async function fetchWithRetry(
  url: string,
  options: RequestInit,
  { retries = 3, label = 'Apollo' }: { retries?: number; label?: string } = {},
): Promise<Response> {
  const delays = [500, 1500, 4000]; // exponential-ish backoff
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, options);
      // Retry on 429 (rate limit) and 5xx (server errors), not on 4xx client errors
      if (response.status === 429 || response.status >= 500) {
        if (attempt < retries) {
          const delay = delays[Math.min(attempt, delays.length - 1)];
          console.warn(`[${label}] HTTP ${response.status} on attempt ${attempt + 1}/${retries + 1}. Retrying in ${delay}ms...`);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
      }
      return response;
    } catch (err: any) {
      if (attempt < retries) {
        const delay = delays[Math.min(attempt, delays.length - 1)];
        console.warn(`[${label}] Network error on attempt ${attempt + 1}/${retries + 1}: ${err.message}. Retrying in ${delay}ms...`);
        await new Promise(r => setTimeout(r, delay));
      } else {
        emitFailureEvent({
          event_type: 'apollo_request_failed',
          outcome: 'failure',
          external_system: 'apollo',
          error_class: classifyError(err),
          metadata: { label, retries, message: String(err?.message || '').slice(0, 200) },
        });
        throw new Error(`[${label}] Failed after ${retries + 1} attempts: ${err.message}`);
      }
    }
  }
  throw new Error(`[${label}] Unreachable — all retry attempts exhausted`);
}

export interface ApolloSearchParams {
  q_person_title?: string[];
  person_seniorities?: string[];
  q_organization_industries?: string[];
  organization_num_employees_ranges?: string[];
  person_locations?: string[];
  q_keywords?: string;
  per_page?: number;
  page?: number;
  has_direct_phone?: boolean;
  contact_email_status?: string[];
}

export interface ApolloPersonResult {
  id: string;
  first_name: string;
  last_name: string;
  name: string;
  title: string;
  email: string;
  phone_numbers?: { raw_number: string }[];
  linkedin_url?: string;
  organization?: {
    name: string;
    industry: string;
    estimated_num_employees?: number;
    annual_revenue_printed?: string;
    technology_names?: string[];
  };
}

export interface ApolloSearchResult extends ProspectSourceStatus {
  people: ApolloPersonResult[];
  total: number;
  page: number;
  per_page: number;
}

// Nothing was searched, so say so. The empty list stays for callers that only read `people`.
function notSearched(params: ApolloSearchParams, reason: ProspectUnavailableReason): ApolloSearchResult {
  return {
    people: [], total: 0, page: params.page || 1, per_page: params.per_page || 25,
    ...sourceUnavailable(reason),
  };
}

export async function searchPeople(params: ApolloSearchParams): Promise<ApolloSearchResult> {
  if (apolloDisabled('searchPeople')) {
    return notSearched(params, PROSPECT_UNAVAILABLE_REASONS.LIST_IMPORT_OFF);
  }

  const claim = await claimApolloCall('searchPeople');
  if (!claim.allowed) {
    logGuardRefusal('searchPeople', claim);
    return notSearched(params, claim.reason === APOLLO_GUARD_REASONS.COUNTER_UNAVAILABLE
      ? PROSPECT_UNAVAILABLE_REASONS.CREDIT_COUNTER
      : PROSPECT_UNAVAILABLE_REASONS.CREDIT_LIMIT);
  }

  const apiKey = env.apolloApiKey;
  if (!apiKey) throw new Error('Apollo API key not configured');

  const body: Record<string, any> = {
    per_page: params.per_page || 25,
    page: params.page || 1,
  };

  // New API uses person_titles (array) instead of q_person_title
  if (params.q_person_title?.length) body.person_titles = params.q_person_title;
  if (params.person_seniorities?.length) body.person_seniorities = params.person_seniorities;
  if (params.q_organization_industries?.length) body.q_organization_industries = params.q_organization_industries;
  if (params.organization_num_employees_ranges?.length) body.organization_num_employees_ranges = params.organization_num_employees_ranges;
  if (params.person_locations?.length) body.person_locations = params.person_locations;
  if (params.q_keywords) body.q_keywords = params.q_keywords;
  if (params.has_direct_phone) body.contact_has_direct_phone = true;
  if (params.contact_email_status?.length) body.contact_email_status = params.contact_email_status;

  console.log(`[Apollo] Search request body:`, JSON.stringify(body));

  const response = await fetchWithRetry(`${APOLLO_BASE_URL}/v1/mixed_people/api_search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
    body: JSON.stringify(body),
  }, { label: 'Apollo Search' });

  console.log(`[Apollo] Search response status: ${response.status}`);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Apollo API error ${response.status}: ${errorText}`);
  }

  const data: any = await response.json();
  const total = data.total_entries || data.pagination?.total_entries || 0;
  const searchResults = data.people || [];

  console.log(`[Apollo] Search returned ${searchResults.length} results (total: ${total})`);

  // Map raw search results directly — no enrichment at search time.
  // Enrichment (to get emails, full names) happens at import time to avoid
  // rate limiting and wasted credits on leads that won't be imported.
  const people: ApolloPersonResult[] = searchResults.map((r: any) => ({
    id: r.id,
    first_name: r.first_name || '',
    last_name: r.last_name || r.last_name_obfuscated || '',
    name: r.name || r.first_name || '',
    title: r.title || '',
    email: r.email || '',
    phone_numbers: r.phone_numbers,
    linkedin_url: r.linkedin_url,
    organization: r.organization ? {
      name: r.organization.name || '',
      industry: r.organization.industry || '',
      estimated_num_employees: r.organization.estimated_num_employees,
      annual_revenue_printed: r.organization.annual_revenue_printed,
      technology_names: r.organization.technology_names,
    } : undefined,
  }));

  return {
    people,
    total,
    page: params.page || 1,
    per_page: params.per_page || 25,
    ...sourceOk(),
  };
}

const PHONE_REVEAL_WEBHOOK_URL = 'https://enterprise.colaberry.ai/api/webhook/apollo/phone-reveal';

async function enrichPersonById(apiKey: string, personId: string, revealPhone = true): Promise<ApolloPersonResult | null> {
  if (apolloDisabled('enrichPersonById')) return null;

  const claim = await claimApolloCall('enrichPersonById');
  if (!claim.allowed) { logGuardRefusal('enrichPersonById', claim); return null; }

  const payload: any = { id: personId };
  if (revealPhone) {
    payload.reveal_phone_number = true;
    payload.webhook_url = PHONE_REVEAL_WEBHOOK_URL;
  }

  const response = await fetchWithRetry(`${APOLLO_BASE_URL}/v1/people/match`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
    body: JSON.stringify(payload),
  }, { label: 'Apollo Enrich' });

  if (!response.ok) return null;

  const data: any = await response.json();
  const person = data.person;
  if (!person) return null;

  return {
    id: person.id,
    first_name: person.first_name || '',
    last_name: person.last_name || '',
    name: person.name || `${person.first_name || ''} ${person.last_name || ''}`.trim(),
    title: person.title || '',
    email: person.email || '',
    phone_numbers: person.phone_numbers,
    linkedin_url: person.linkedin_url,
    organization: person.organization ? {
      name: person.organization.name || '',
      industry: person.organization.industry || '',
      estimated_num_employees: person.organization.estimated_num_employees,
      annual_revenue_printed: person.organization.annual_revenue_printed,
      technology_names: person.organization.technology_names,
    } : undefined,
  };
}

export async function enrichPerson(email: string): Promise<ApolloPersonResult | null> {
  if (apolloDisabled('enrichPerson')) return null;

  const claim = await claimApolloCall('enrichPerson');
  if (!claim.allowed) { logGuardRefusal('enrichPerson', claim); return null; }

  const apiKey = env.apolloApiKey;
  if (!apiKey) throw new Error('Apollo API key not configured');

  const response = await fetchWithRetry(`${APOLLO_BASE_URL}/v1/people/match`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
    body: JSON.stringify({ email }),
  }, { label: 'Apollo Enrich' });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Apollo enrichment error ${response.status}: ${errorText}`);
  }

  const data: any = await response.json();
  return data.person || null;
}

export interface ColdLeadScoringCriteria {
  target_industries?: string[];
  target_titles_pattern?: RegExp;
  company_size_min?: number;
  company_size_max?: number;
  target_technologies?: string[];
}

export async function importApolloResults(
  people: ApolloPersonResult[],
  options?: { campaign_id?: string; scoring_criteria?: ColdLeadScoringCriteria; requirePhone?: boolean },
): Promise<{ imported: number; duplicates: number; errors: number; skippedNoPhone: number; leads: any[] }> {
  let imported = 0;
  let duplicates = 0;
  let errors = 0;
  let skippedNoPhone = 0;
  const leads: any[] = [];
  const requirePhone = options?.requirePhone === true; // default false — Apollo API rarely returns phone data

  const apiKey = env.apolloApiKey;

  for (const person of people) {
    try {
      // Enrich leads missing email or phone (search results are obfuscated in new Apollo API)
      const needsEnrichment = !person.email || (requirePhone && !person.phone_numbers?.some((p) => p.raw_number?.trim()));
      if (needsEnrichment && person.id && apiKey) {
        try {
          const enriched = await enrichPersonById(apiKey, person.id);
          if (enriched) Object.assign(person, enriched);
        } catch (enrichErr: any) {
          console.warn(`[Apollo] Enrichment failed for ${person.id}: ${enrichErr.message}`);
        }
      }

      if (!person.email) {
        errors++;
        continue;
      }

      // Skip leads without phone numbers (required for voice outreach)
      const hasPhone = person.phone_numbers?.some((p) => p.raw_number?.trim());
      if (requirePhone && !hasPhone) {
        console.log(`[Apollo] Skipping ${redactForLogs(person.email)} — no phone number`);
        skippedNoPhone++;
        continue;
      }

      // Dedup by email or apollo_id
      const existing = await Lead.findOne({
        where: {
          [Op.or]: [
            { email: { [Op.iLike]: person.email.trim() } },
            ...(person.id ? [{ apollo_id: person.id }] : []),
          ],
        },
      });

      if (existing) {
        duplicates++;
        leads.push(existing);
        continue;
      }

      const phone = person.phone_numbers?.[0]?.raw_number || '';
      const org = person.organization;

      const leadScore = calculateColdLeadScore(
        {
          title: person.title,
          email: person.email,
          phone,
          industry: org?.industry,
          employee_count: org?.estimated_num_employees,
          annual_revenue: org?.annual_revenue_printed,
          technology_stack: org?.technology_names,
        },
        options?.scoring_criteria,
      );

      const lead = await Lead.create({
        name: person.name || `${person.first_name} ${person.last_name}`.trim(),
        email: person.email.trim().toLowerCase(),
        company: org?.name || '',
        title: person.title || '',
        phone,
        lead_source_type: 'cold',
        source: 'apollo',
        form_type: 'apollo_import',
        industry: org?.industry || '',
        annual_revenue: org?.annual_revenue_printed || '',
        employee_count: org?.estimated_num_employees || null,
        technology_stack: org?.technology_names || null,
        linkedin_url: person.linkedin_url || '',
        apollo_id: person.id || '',
        lead_score: leadScore,
        status: 'new',
        pipeline_stage: 'new_lead',
      } as any);

      // Auto-sync to GHL (fire-and-forget)
      syncNewLeadToGhl(lead).catch((err) =>
        console.error(`[Apollo] GHL sync error ${redactForLogs(person.email)}: ${err.message}`)
      );

      // Request async phone reveal if lead has no phone and has apollo_id
      if (!phone && person.id && apiKey) {
        requestPhoneReveal(apiKey, person.id).catch((err) =>
          console.warn(`[Apollo] Phone reveal request failed for ${redactForLogs(person.email)}: ${err.message}`)
        );
      }

      imported++;
      leads.push(lead);
    } catch (err: any) {
      console.error(`[Apollo] Failed to import ${redactForLogs(person.email)}:`, err.message);
      errors++;
    }
  }

  return { imported, duplicates, errors, skippedNoPhone, leads };
}

/** Cold lead scoring algorithm — accepts optional ICP criteria to override defaults */
export function calculateColdLeadScore(
  lead: {
    title?: string;
    email?: string;
    phone?: string;
    industry?: string;
    employee_count?: number;
    annual_revenue?: string;
    technology_stack?: string[];
  },
  criteria?: ColdLeadScoringCriteria,
): number {
  let score = 0;

  // Industry match to ICP target list (+15)
  const icpIndustries = criteria?.target_industries || [
    'saas', 'software', 'technology', 'financial services', 'fintech',
    'healthcare', 'manufacturing', 'professional services', 'consulting',
  ];
  if (lead.industry) {
    const lower = lead.industry.toLowerCase();
    if (icpIndustries.some((i) => lower.includes(i))) score += 15;
  }

  // Executive title — C-suite/VP/Director (+20)
  const execPattern = criteria?.target_titles_pattern ||
    /\b(chief|ceo|cto|cio|cdo|cfo|coo|vp|vice\s*president|svp|evp|director|head\s+of)\b/i;
  if (lead.title && execPattern.test(lead.title)) score += 20;

  // Company size in sweet spot (+15)
  if (lead.employee_count) {
    const min = criteria?.company_size_min ?? 51;
    const max = criteria?.company_size_max ?? 500;
    if (lead.employee_count >= min && lead.employee_count <= max) score += 15;
    else if (lead.employee_count > max) score += 10;
  }

  // Revenue bracket match (+10)
  if (lead.annual_revenue) {
    const rev = lead.annual_revenue.toLowerCase();
    if (rev.includes('million') || rev.includes('m') || rev.includes('billion') || rev.includes('b')) {
      score += 10;
    }
  }

  // Corporate email (+10)
  if (lead.email) {
    const domain = lead.email.split('@')[1]?.toLowerCase() || '';
    const freeProviders = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'aol.com', 'icloud.com'];
    if (domain && !freeProviders.includes(domain)) score += 10;
  }

  // Phone provided (+15)
  if (lead.phone && lead.phone.trim().length > 0) score += 15;

  // Technology stack overlap (+15)
  const icpTech = criteria?.target_technologies ||
    ['salesforce', 'aws', 'azure', 'gcp', 'snowflake', 'databricks', 'python', 'tensorflow'];
  if (lead.technology_stack?.length) {
    const overlap = lead.technology_stack.filter((t) =>
      icpTech.some((icp) => t.toLowerCase().includes(icp))
    );
    if (overlap.length > 0) score += 15;
  }

  return Math.min(score, 100);
}

/** Request async phone number reveal from Apollo — result delivered via webhook */
export async function requestPhoneReveal(apiKey: string, personId: string): Promise<void> {
  if (apolloDisabled('requestPhoneReveal')) return;

  const claim = await claimApolloCall('requestPhoneReveal');
  if (!claim.allowed) { logGuardRefusal('requestPhoneReveal', claim); return; }

  const response = await fetchWithRetry(`${APOLLO_BASE_URL}/v1/people/match`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
    body: JSON.stringify({
      id: personId,
      reveal_phone_number: true,
      webhook_url: PHONE_REVEAL_WEBHOOK_URL,
    }),
  }, { label: 'Apollo PhoneReveal' });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Apollo phone reveal failed ${response.status}: ${text}`);
  }

  console.log(`[Apollo] Phone reveal requested for person ${personId}`);
}

export async function getApolloQuota(): Promise<{ available: boolean; message: string }> {
  if (!env.apolloEnabled) {
    return { available: false, message: 'Apollo disabled (APOLLO_ENABLED not set)' };
  }

  const apiKey = env.apolloApiKey;
  if (!apiKey) return { available: false, message: 'Apollo API key not configured' };

  try {
    // Simple check — try a minimal search
    const response = await fetchWithRetry(`${APOLLO_BASE_URL}/v1/mixed_people/api_search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
      body: JSON.stringify({ per_page: 1, page: 1, person_titles: ['CEO'] }),
    }, { retries: 1, label: 'Apollo Quota' });

    if (response.ok) {
      return { available: true, message: 'Apollo API is available' };
    }

    const errorText = await response.text();
    return { available: false, message: `Apollo API error: ${errorText}` };
  } catch (err: any) {
    return { available: false, message: `Apollo API unreachable: ${err.message}` };
  }
}
