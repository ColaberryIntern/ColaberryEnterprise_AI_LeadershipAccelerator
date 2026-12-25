import { z } from 'zod';
import { Op, literal, col, fn, type Order } from 'sequelize';
import Lead from '../models/Lead';
import { requiredPhone } from '../schemas/phone';
import { AdminUser, AutomationLog, Campaign, FollowUpSequence } from '../models';
import { Parser } from 'json2csv';
import { enrollLeadInSequence } from './sequenceService';
import {
  LEAD_SOURCE_GROUPS,
  UNGROUPED_KEY,
  sourcesForGroup,
  allKnownSources,
  sourcePriorityPairs,
  type LeadSourceGroupSummary,
} from './leads/leadSourceGroups';

/* ── Phone normalization ─────────────────────────────────────────── */

export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  // US numbers: strip leading country code 1 if 11 digits
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

// Exported for services/synapseConnect/connectLeadBridge.ts (look up a person before createLead). No behavior change.
export async function findLeadByNormalizedPhone(phone: string | undefined, excludeId?: number): Promise<any | null> {
  if (!phone) return null;
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  const where: any = {
    phone: { [Op.not]: null as any, [Op.ne]: '' },
  };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  const leads = await Lead.findAll({ where, attributes: ['id', 'phone', 'name', 'email'] });
  return leads.find(l => normalizePhone(l.phone) === normalized) || null;
}

/* ── Warm campaign auto-enrollment ──────────────────────────────── */

/**
 * Phones that skip the duplicate-lead POLICY checks so a tester can re-run the full
 * lead flow. Read from LEAD_TEST_BYPASS_PHONES (comma-separated, any formatting) at
 * call time and normalized with `normalizePhone`, the same function applied to the
 * incoming phone. Unset or empty means nothing bypasses.
 */
export function getTestBypassPhones(): string[] {
  return (process.env.LEAD_TEST_BYPASS_PHONES || '')
    .split(',')
    .map(p => normalizePhone(p.trim()))
    .filter((p): p is string => !!p);
}

// Sources that should NOT auto-enroll in campaigns — external sites
// with their own marketing flows. Only enterprise.colaberry.ai leads
// get auto-enrolled. Add source slugs here to exclude.
// synapse_connect: people Ali meets in person via his card are followed up by him, never by the warm-nurture sequence.
const EXTERNAL_SOURCES = ['colaberry', 'trustbeforeintelligence', 'synapse_connect'];

async function tryEnrollInWarmCampaign(lead: any) {
  if (!lead.phone || !lead.phone.trim()) return;

  // Don't auto-enroll leads from external website sources
  const leadSource = (lead.source || '').toLowerCase();
  if (EXTERNAL_SOURCES.some(s => leadSource.includes(s))) {
    console.log(`[LeadService] Skipping auto-enrollment for external source lead ${lead.id} (${leadSource})`);
    return;
  }

  try {
    const { CampaignLead } = require('../models');
    const warmCampaign = await Campaign.findOne({
      where: { name: 'Inbound Warm Lead Nurture', status: 'active' },
    });
    if (!warmCampaign || !(warmCampaign as any).sequence_id) return;

    // Skip if already enrolled
    const existing = await CampaignLead.findOne({
      where: { campaign_id: (warmCampaign as any).id, lead_id: lead.id },
    });
    if (existing) {
      console.log(`[LeadService] Lead ${lead.id} already enrolled in warm campaign`);
      return;
    }

    await enrollLeadInSequence(lead.id, (warmCampaign as any).sequence_id, (warmCampaign as any).id);
    console.log(`[LeadService] Auto-enrolled lead ${lead.id} in Inbound Warm Lead Nurture`);
  } catch (err) {
    console.error('[LeadService] Warm campaign auto-enrollment failed:', err);
  }
}

export const leadSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  email: z.string().email('Invalid email address').max(255),
  company: z.string().max(255).optional().default(''),
  role: z.string().max(100).optional().default(''),
  phone: z.string().max(50).optional().default(''),
  title: z.string().max(255).optional().default(''),
  company_size: z.string().max(50).optional().default(''),
  evaluating_90_days: z.boolean().optional().default(false),
  interest_area: z.string().max(100).optional().default(''),
  message: z.string().max(5000).optional().default(''),
  source: z.string().max(50).optional().default('website'),
  form_type: z.string().max(100).optional().default('contact'),
  consent_contact: z.boolean().optional().default(false),
  /**
   * Permission to call or text, which `consent_contact` above does NOT grant.
   *
   * `consent_contact` is the generic "I agree to be contacted by Colaberry" tick
   * that every form here has shown for years. It is channel-blind: it is stored on
   * `leads.consent_contact` and read without distinguishing email from telephone,
   * so treating it as phone permission would let one sentence about being
   * "contacted" authorise an autodialled call. This field is the explicit grant,
   * recorded per channel and keyed on the number.
   *
   * Optional and absent-means-nothing, like every other consent input here.
   */
  phone_consent: z.boolean().optional().default(false),
  utm_source: z.string().max(255).optional().default(''),
  /**
   * R22: paid / organic / email. THE CHOKEPOINT for this whole change.
   *
   * `LeadInput` is `z.infer<typeof leadSchema>`, and `createLead` writes an explicit field list
   * to `Lead.create`. A key absent from either one is dropped in silence, so every caller that
   * now passes a medium — ingest, the sponsor form, POST /api/leads — depended on this line and
   * the matching one in `createLead` existing before any of it could land.
   */
  utm_medium: z.string().max(255).optional().default(''),
  utm_campaign: z.string().max(255).optional().default(''),
  page_url: z.string().max(500).optional().default(''),
  corporate_sponsorship_interest: z.boolean().optional().default(false),
  timeline: z.string().max(50).optional().default(''),
});

export type LeadInput = z.infer<typeof leadSchema>;

/**
 * The body POST /api/leads validates against (PH1, Ali 2026-11-19: every public signup/lead
 * form requires a phone number).
 *
 * A separate schema rather than a change to `leadSchema`, because `LeadInput` (inferred from
 * `leadSchema`) is the type every internal `createLead` caller writes through - the sponsor
 * inquiry, ingest, scripts - and none of those is a public form that can be made to ask. The
 * public route is, and every form in this repo that posts to it now sends a number.
 *
 * The number is REQUIRED; `phone_consent` stays optional and absent records nothing.
 */
export const publicLeadSchema = leadSchema.extend({ phone: requiredPhone });

const FREE_EMAIL_DOMAINS = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'aol.com', 'icloud.com'];
const EXECUTIVE_TITLE_PATTERN = /\b(director|vp|vice\s*president|cto|cio|cdo|chief|head\s+of|svp|evp)\b/i;

export function calculateLeadScore(lead: LeadInput): number {
  let score = 0;

  // Corporate email (+20)
  const emailDomain = lead.email.split('@')[1]?.toLowerCase() || '';
  if (emailDomain && !FREE_EMAIL_DOMAINS.includes(emailDomain)) {
    score += 20;
  }

  // Executive title (+20)
  const titleStr = lead.title || lead.role || '';
  if (EXECUTIVE_TITLE_PATTERN.test(titleStr)) {
    score += 20;
  }

  // Phone provided (+30)
  if (lead.phone && lead.phone.trim().length > 0) {
    score += 30;
  }

  // Evaluating within 90 days (+15)
  if (lead.evaluating_90_days) {
    score += 15;
  }

  // Company size 51+ employees (+10)
  const size = lead.company_size || '';
  if (size && size !== '1-10' && size !== '11-50') {
    score += 10;
  }

  // UTM source contains pricing (+10)
  if (lead.utm_source && lead.utm_source.toLowerCase().includes('pricing')) {
    score += 10;
  }

  return score;
}

export async function createLead(data: LeadInput) {
  // Skip duplicate checks for test bypass phones so full flow can be re-tested
  const isBypassPhone = data.phone && getTestBypassPhones().includes(normalizePhone(data.phone) || '');

  if (!isBypassPhone) {
    // Duplicate check: same email within 24 hours
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentDuplicate = await Lead.findOne({
      where: {
        email: data.email,
        created_at: { [Op.gte]: oneDayAgo },
      },
      order: [['created_at', 'DESC']],
    });

    if (recentDuplicate) {
      await tryEnrollInWarmCampaign(recentDuplicate);
      return { lead: recentDuplicate, isDuplicate: true };
    }
  }

  // Existing email — checked even for bypass phones, deliberately.
  //
  // This is not a dedup POLICY, it is a database INVARIANT: `leads_email_unique` is a
  // unique index on lower(email). Skipping it does not create a second lead, it throws
  // SequelizeUniqueConstraintError — whose default `.message` is the famously unhelpful
  // string "Validation error" — which the ingest service turns into a 500.
  //
  // That is exactly how it failed: the bypass exists so a tester can re-run the full flow,
  // but by also skipping this check it made the second run impossible for any email that
  // already existed. The bypass worked once, then 500'd forever.
  //
  // Nothing is lost by deduping here. Ingest dispatches routing rules on the returned lead
  // regardless of `isDuplicate` (leadIngestionService step 11), so the callback still
  // places, the alert still sends, and the flow is still re-testable end to end.
  const existingByEmail = await Lead.findOne({
    where: { email: data.email },
    order: [['created_at', 'DESC']],
  });
  if (existingByEmail) {
    await tryEnrollInWarmCampaign(existingByEmail);
    return { lead: existingByEmail, isDuplicate: true };
  }

  if (!isBypassPhone) {
    // Duplicate check: same phone (normalized)
    if (data.phone) {
      const phoneMatch = await findLeadByNormalizedPhone(data.phone);
      if (phoneMatch) {
        await tryEnrollInWarmCampaign(phoneMatch);
        return { lead: phoneMatch, isDuplicate: true };
      }
    }
  }

  const leadScore = calculateLeadScore(data);

  const lead = await Lead.create({
    name: data.name,
    email: data.email,
    company: data.company,
    role: data.role,
    phone: data.phone,
    title: data.title,
    company_size: data.company_size,
    evaluating_90_days: data.evaluating_90_days,
    lead_score: leadScore,
    interest_area: data.interest_area,
    message: data.message,
    source: data.source,
    form_type: data.form_type,
    consent_contact: data.consent_contact,
    utm_source: data.utm_source,
    utm_medium: data.utm_medium,
    utm_campaign: data.utm_campaign,
    page_url: data.page_url,
    corporate_sponsorship_interest: data.corporate_sponsorship_interest,
    status: 'new',
  });

  await tryEnrollInWarmCampaign(lead);

  return { lead, isDuplicate: false };
}

/**
 * Filters shared by the Leads table and the CSV export.
 *
 * Split out from ListLeadsParams so the two paths cannot drift again: before
 * 2026-08-25 the export ignored every filter and dumped the whole table, because
 * it had no params argument at all and the controller read none.
 */
export interface LeadFilterParams {
  status?: string;
  search?: string;
  source?: string;
  /**
   * Website filter: one or more `leadSourceGroups` keys, comma-separated.
   * Distinct from `source`, which (confusingly, for historical reasons) filters
   * `form_type`. This one filters the real origin.
   *
   * The controller resolves this before calling: an explicit request parameter
   * wins, then the caller's saved+locked preference, then the role default
   * (sales opens on enterprise sources only). See leadViewPreferenceService.
   */
  website?: string;
  /**
   * SC2.3: one Synapse Connect field source by slug (where Ali met them). Matches
   * `source = 'synapse_connect' AND utm_campaign = slug` (connectLeadBridge writes both),
   * ANDed with every other filter. An unknown slug matches nothing.
   */
  field_source?: string;
  /**
   * Declared rather than read through `as any`, which is how it used to be
   * accessed here. An undeclared field silently disappears the moment another
   * caller spreads a typed object into this one.
   */
  temperature?: string;
  scoreMin?: number;
  scoreMax?: number;
  dateFrom?: string;
  dateTo?: string;
}

interface ListLeadsParams extends LeadFilterParams {
  page?: number;
  limit?: number;
  sort?: string;
  order?: 'ASC' | 'DESC';
}

/**
 * SQL that maps `leads.source` to its priority tier, so "website signups
 * first" is done by the database and survives pagination. Built from
 * leadSourceGroups, escaped here because raw source strings reach SQL.
 */
function priorityCaseSql(): string {
  const escape = (v: string) => `'${v.replace(/'/g, "''")}'`;
  const byTier = new Map<number, string[]>();
  for (const { source, tier } of sourcePriorityPairs()) {
    if (!byTier.has(tier)) byTier.set(tier, []);
    byTier.get(tier)!.push(source);
  }
  const whens = [...byTier.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([tier, sources]) => `WHEN "Lead"."source" IN (${sources.map(escape).join(', ')}) THEN ${tier}`);
  // Unrecognised sources fall to 5 — after internal (4), before test (9) —
  // matching priorityForSource() so the SQL and the TS agree.
  return `CASE ${whens.join(' ')} ELSE 5 END`;
}

/**
 * Every website/origin group with its current lead count, for the filter
 * dropdown. Groups with zero leads are still returned so a rep can see that a
 * site is wired but quiet, rather than wondering where it went. The catch-all
 * 'other' group is appended only when something actually landed in it.
 */
export async function getLeadSourceGroups(): Promise<LeadSourceGroupSummary[]> {
  const rows = (await Lead.findAll({
    attributes: ['source', [fn('COUNT', col('id')), 'count']],
    group: ['source'],
    raw: true,
  })) as unknown as Array<{ source: string | null; count: string }>;

  const countBySource = new Map<string, number>();
  for (const r of rows) {
    countBySource.set((r.source ?? '').toLowerCase(), Number(r.count) || 0);
  }

  const groups: LeadSourceGroupSummary[] = LEAD_SOURCE_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    domain: g.domain,
    kind: g.kind,
    count: g.sources.reduce((n, s) => n + (countBySource.get(s.toLowerCase()) ?? 0), 0),
  }));

  const known = new Set(allKnownSources().map((s) => s.toLowerCase()));
  const ungrouped = rows
    .filter((r) => !known.has((r.source ?? '').toLowerCase()))
    .reduce((n, r) => n + (Number(r.count) || 0), 0);

  if (ungrouped > 0) {
    groups.push({
      key: UNGROUPED_KEY,
      label: 'Other',
      domain: 'source not recognised yet',
      kind: 'internal',
      count: ungrouped,
    });
  }

  return groups;
}

/**
 * Translates the Leads-page filter set into a Sequelize `where`.
 *
 * Exported so `listLeads` and `generateLeadCsv` share one definition. They used
 * to disagree completely: the table filtered and the export did not, so "Export
 * CSV" on a filtered view handed back all ~24k rows (reported by Kes,
 * 2026-08-25). Any new filter added here reaches both surfaces at once.
 */
export function buildLeadWhere(params: LeadFilterParams): any {
  const where: any = {};

  if (params.status) {
    where.status = params.status;
  }

  if (params.source === 'sponsorship_pipeline') {
    where.sponsorship_kit_requested = true;
  } else if (params.source) {
    where.form_type = params.source;
  }

  // Website filter. Each key expands to the raw `source` values it covers;
  // 'other' is the complement of everything we know about, so it cannot be an
  // IN list. An unknown key yields an empty list and therefore matches nothing,
  // which is the safe direction for a bad query string.
  if (params.website) {
    const keys = params.website.split(',').map((k) => k.trim()).filter(Boolean);
    const inList: string[] = [];
    let includeUngrouped = false;

    for (const key of keys) {
      if (key === UNGROUPED_KEY) { includeUngrouped = true; continue; }
      inList.push(...(sourcesForGroup(key) ?? []));
    }

    const clauses: any[] = [];
    if (inList.length) clauses.push({ source: { [Op.in]: inList } });
    if (includeUngrouped) {
      clauses.push({
        [Op.or]: [
          { source: null },
          { source: { [Op.notIn]: allKnownSources() } },
        ],
      });
    }

    if (!clauses.length) {
      // Every key was unrecognised — match nothing rather than everything.
      where.id = { [Op.is]: null };
    } else if (clauses.length === 1) {
      Object.assign(where, clauses[0]);
    } else {
      where[Op.and] = [...(where[Op.and] || []), { [Op.or]: clauses }];
    }
  }

  if (params.field_source) {
    where[Op.and] = [...(where[Op.and] || []), { source: 'synapse_connect' }, { utm_campaign: params.field_source }];
  }

  if (params.scoreMin !== undefined || params.scoreMax !== undefined) {
    where.lead_score = {};
    if (params.scoreMin !== undefined) {
      where.lead_score[Op.gte] = params.scoreMin;
    }
    if (params.scoreMax !== undefined) {
      where.lead_score[Op.lte] = params.scoreMax;
    }
  }

  if (params.dateFrom || params.dateTo) {
    where.created_at = {};
    if (params.dateFrom) {
      where.created_at[Op.gte] = new Date(params.dateFrom);
    }
    if (params.dateTo) {
      where.created_at[Op.lte] = new Date(params.dateTo + 'T23:59:59.999Z');
    }
  }

  if (params.temperature) {
    where.lead_temperature = params.temperature;
  }

  if (params.search) {
    where[Op.or] = [
      { name: { [Op.iLike]: `%${params.search}%` } },
      { email: { [Op.iLike]: `%${params.search}%` } },
      { company: { [Op.iLike]: `%${params.search}%` } },
    ];
  }

  return where;
}

export async function listLeads(params: ListLeadsParams) {
  const page = params.page || 1;
  const limit = params.limit || 25;
  const offset = (page - 1) * limit;
  const sort = params.sort || 'created_at';
  const order = params.order || 'DESC';

  const where = buildLeadWhere(params);

  // 'priority' is the sales-facing default: website signups above pulled-list
  // names, then newest first inside each tier. Every other sort is unchanged.
  const orderBy: Order =
    sort === 'priority'
      ? [[literal(priorityCaseSql()), 'ASC'], ['created_at', 'DESC']]
      : [[sort, order]];

  const { rows: leads, count: total } = await Lead.findAndCountAll({
    where,
    include: [{ model: AdminUser, as: 'assignedAdmin', attributes: ['id', 'email'] }],
    order: orderBy,
    limit,
    offset,
  });

  return {
    leads,
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getLeadDetail(id: number) {
  const lead = await Lead.findByPk(id, {
    include: [{ model: AdminUser, as: 'assignedAdmin', attributes: ['id', 'email'] }],
  });

  if (!lead) return null;

  const automationHistory = await AutomationLog.findAll({
    where: { related_type: 'lead', related_id: String(id) },
    order: [['created_at', 'DESC']],
  });

  return { lead, automationHistory };
}

export async function updateLead(id: number, updates: Record<string, any>) {
  const lead = await Lead.findByPk(id);
  if (!lead) return null;

  const allowedFields = ['status', 'interest_level', 'notes', 'assigned_admin', 'pipeline_stage'];
  const filteredUpdates: Record<string, any> = {};
  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      filteredUpdates[key] = updates[key];
    }
  }
  filteredUpdates.updated_at = new Date();

  await lead.update(filteredUpdates);
  return lead.reload({
    include: [{ model: AdminUser, as: 'assignedAdmin', attributes: ['id', 'email'] }],
  });
}

export async function getLeadStats() {
  const total = await Lead.count();
  const byStatus: Record<string, number> = {};
  const statuses = ['new', 'contacted', 'qualified', 'enrolled', 'lost'];

  for (const status of statuses) {
    byStatus[status] = await Lead.count({ where: { status } });
  }

  // Conversion = leads who booked a strategy call / contacted leads
  const contacted = await Lead.count({
    where: { pipeline_stage: { [Op.in]: ['contacted', 'meeting_scheduled', 'enrolled'] } },
  });
  const bookedCalls = await Lead.count({
    where: { pipeline_stage: { [Op.in]: ['meeting_scheduled', 'enrolled'] } },
  });
  const conversionRate = contacted > 0 ? ((bookedCalls / contacted) * 100).toFixed(1) : '0.0';

  // High-intent leads (score > 60)
  const highIntent = await Lead.count({
    where: { lead_score: { [Op.gt]: 60 } },
  });

  // This month
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);
  const thisMonth = await Lead.count({
    where: { created_at: { [Op.gte]: startOfMonth } },
  });

  return { total, byStatus, conversionRate, highIntent, thisMonth, bookedCalls };
}

/**
 * Ceiling on a single CSV export.
 *
 * The whole result set is materialised in memory and then serialised in one
 * pass, so an unfiltered export of the full table (~24k rows plus an admin join
 * per row) is a real memory event on a shared box. Anything above this is
 * reported rather than silently trimmed - see the `truncated` flag.
 */
export const LEAD_EXPORT_MAX_ROWS = 25000;

/**
 * Column order of the export, declared rather than inferred from the first row.
 *
 * json2csv derives headers from the data and throws outright on an empty array
 * ('Data should not be empty or the "fields" option should be included'). Once
 * the export started honouring filters, "no lead matches" became an ordinary
 * outcome, so an inferred header would turn an empty result into a 500. With
 * the fields pinned, that case returns a header-only CSV.
 */
export const LEAD_CSV_FIELDS = [
  'id', 'name', 'email', 'company', 'role', 'title', 'phone', 'company_size',
  'lead_score', 'status', 'interest_area', 'interest_level', 'evaluating_90_days',
  'source', 'form_type', 'utm_source', 'utm_campaign', 'page_url',
  'consent_contact', 'assigned_admin', 'notes', 'created_at', 'updated_at',
];

/**
 * CSV of the leads matching `params`, using the same filters as the table.
 *
 * Passing no params exports everything, which is what the Export CSV button did
 * unconditionally until 2026-08-25.
 */
export async function generateLeadCsv(
  params: LeadFilterParams = {}
): Promise<{ csv: string; rowCount: number; truncated: boolean }> {
  const where = buildLeadWhere(params);

  // One row over the cap, so "there was more" is distinguishable from
  // "it landed exactly on the limit" without a second COUNT query.
  const rows = await Lead.findAll({
    where,
    include: [{ model: AdminUser, as: 'assignedAdmin', attributes: ['id', 'email'] }],
    order: [['created_at', 'DESC']],
    limit: LEAD_EXPORT_MAX_ROWS + 1,
  });

  const truncated = rows.length > LEAD_EXPORT_MAX_ROWS;
  const leads = truncated ? rows.slice(0, LEAD_EXPORT_MAX_ROWS) : rows;

  const data = leads.map((l) => ({
    id: l.id,
    name: l.name,
    email: l.email,
    company: l.company || '',
    role: l.role || '',
    title: l.title || '',
    phone: l.phone || '',
    company_size: l.company_size || '',
    lead_score: l.lead_score || 0,
    status: l.status,
    interest_area: l.interest_area || '',
    interest_level: l.interest_level || '',
    evaluating_90_days: l.evaluating_90_days ? 'Yes' : 'No',
    source: l.source || '',
    form_type: l.form_type || '',
    utm_source: l.utm_source || '',
    utm_campaign: l.utm_campaign || '',
    page_url: l.page_url || '',
    consent_contact: l.consent_contact ? 'Yes' : 'No',
    assigned_admin: (l as any).assignedAdmin?.email || '',
    notes: l.notes || '',
    created_at: l.created_at?.toISOString() || '',
    updated_at: l.updated_at?.toISOString() || '',
  }));

  const parser = new Parser({ fields: LEAD_CSV_FIELDS });
  return { csv: parser.parse(data), rowCount: leads.length, truncated };
}

export async function createLeadAdmin(data: {
  name: string;
  email: string;
  company?: string;
  title?: string;
  phone?: string;
  role?: string;
  source?: string;
  notes?: string;
}) {
  const existing = await Lead.findOne({
    where: { email: { [Op.iLike]: data.email.trim() } },
  });

  if (existing) {
    return { lead: existing, isDuplicate: true };
  }

  // Duplicate check: same phone (normalized)
  if (data.phone) {
    const phoneMatch = await findLeadByNormalizedPhone(data.phone);
    if (phoneMatch) {
      return { lead: phoneMatch, isDuplicate: true, duplicateField: 'phone' };
    }
  }

  const leadInput: LeadInput = {
    name: data.name.trim(),
    email: data.email.trim().toLowerCase(),
    company: data.company?.trim() || '',
    title: data.title?.trim() || '',
    phone: data.phone?.trim() || '',
    role: data.role?.trim() || '',
    company_size: '',
    evaluating_90_days: false,
    interest_area: '',
    message: '',
    source: data.source?.trim() || 'admin_manual',
    form_type: 'admin_manual',
    consent_contact: false,
    // An admin typing somebody into the CRM is not that person granting anything.
    // The only thing that can create a phone grant is an affirmative act by its
    // owner, recorded with the words they were shown.
    phone_consent: false,
    // No UTM of any kind: an admin typing somebody in by hand is not a click, and an invented
    // channel here would show up as acquisition the marketing reports never earned.
    utm_source: '',
    utm_medium: '',
    utm_campaign: '',
    page_url: '',
    corporate_sponsorship_interest: false,
    timeline: '',
  };

  const leadScore = calculateLeadScore(leadInput);

  const lead = await Lead.create({
    ...leadInput,
    lead_score: leadScore,
    pipeline_stage: 'new_lead',
    status: 'new',
    notes: data.notes?.trim() || '',
  });

  return { lead, isDuplicate: false };
}

export async function batchUpdateLeads(ids: number[], updates: { pipeline_stage?: string; status?: string }) {
  const allowedUpdates: Record<string, any> = {};
  if (updates.pipeline_stage) allowedUpdates.pipeline_stage = updates.pipeline_stage;
  if (updates.status) allowedUpdates.status = updates.status;
  allowedUpdates.updated_at = new Date();

  const [affectedCount] = await Lead.update(allowedUpdates, {
    where: { id: { [Op.in]: ids } },
  });

  return { updated: affectedCount };
}

const PIPELINE_STAGES = [
  'new_lead', 'contacted', 'meeting_scheduled', 'proposal_sent', 'negotiation', 'enrolled', 'lost',
];

export async function getPipelineStats() {
  const byStage: Record<string, number> = {};
  for (const stage of PIPELINE_STAGES) {
    byStage[stage] = await Lead.count({ where: { pipeline_stage: stage } });
  }

  // Count leads with NULL/empty/invalid pipeline_stage and include in 'new_lead'
  const uncategorized = await Lead.count({
    where: {
      [Op.or]: [
        { pipeline_stage: null as any },
        { pipeline_stage: '' },
        { pipeline_stage: { [Op.notIn]: PIPELINE_STAGES } },
      ],
    },
  });
  if (uncategorized > 0) {
    byStage['new_lead'] = (byStage['new_lead'] || 0) + uncategorized;
  }

  return byStage;
}

export async function getLeadsByPipelineStage() {
  const leads = await Lead.findAll({
    include: [{ model: AdminUser, as: 'assignedAdmin', attributes: ['id', 'email'] }],
    order: [['lead_score', 'DESC'], ['created_at', 'ASC']],
  });

  const grouped: Record<string, any[]> = {};
  for (const stage of PIPELINE_STAGES) {
    grouped[stage] = [];
  }

  for (const lead of leads) {
    const stage = lead.pipeline_stage || 'new_lead';
    if (grouped[stage]) {
      grouped[stage].push(lead);
    } else {
      grouped['new_lead'].push(lead);
    }
  }

  return grouped;
}
