/**
 * marketplaceBoard - what the SYNAPSE Marketplace tab reads and does (Marketplace Intake MK2.1, CC-20261206-ab28).
 * The router (routes/board/boardMarketplaceRoutes.ts) only validates and gates; every read and write is here.
 *
 *   workList(all)          the tab's list: go + look by default, every band with all=true (sorted by the repo)
 *   listQueries()          the active saved searches (marketplace_queries)
 *   pasteAndScore(...)     MK1.3 intake, then MK1.5 scoring of that one row
 *   setStatus(...)         a person moves an opportunity through the MK1.2 status machine
 *   briefView(id)          the opportunity and its one-page Brief (MK2.2)
 *
 * Pull: the Upwork adapter is not built. Ali decided on 2026-12-06 that nothing reads Upwork until Upwork gives written
 * consent (milestone M1), so PULL_DISABLED is the whole answer and points the person to Paste.
 *
 * Failure modes: a parse or validation problem surfaces as PasteParseError / OpportunityValidationError (400 at the
 * route); OpportunityNotFoundError (404); IllegalTransitionError (409). Scoring after a paste never fails the paste: the
 * job is stored either way, and the reply says whether it was scored (pasting again retries the score).
 */
import { getOpportunity, listOpportunities, transitionOpportunity, type Opportunity } from './opportunityRepo';
import { intakePaste } from './pasteIntake';
import type { PasteInput } from './pasteParser';
import { sequelize } from '../../config/database';

/** The statuses a person sets from the tab. opened/drafting/draft_ready belong to MK2.3/MK2.4; building to MK3.2. */
export const PERSON_STATUSES = ['submitted', 'interview', 'won', 'lost', 'expired', 'delivered'] as const;
export type PersonStatus = (typeof PERSON_STATUSES)[number];

export const PULL_DISABLED = {
  disabled: true as const,
  message: 'Pulling from Upwork is off until Upwork gives written consent. Use Paste: copy the job page and paste it here.',
};

export interface OpportunityCard {
  id: string; source: string; sourceJobId: string; url: string | null; title: string;
  budgetType: string; budgetMin: number | null; budgetMax: number | null; proposalsCount: number | null;
  status: string; score: number | null; band: string | null; bcListUrl: string | null; pulledBy: string | null;
  postedAt: string | null; createdAt: string; contentExpired: boolean;
  /** MK3.1: how far its Basecamp list is behind (work list only; absent when it has no list). */
  bcSync?: { pending: number; failures: number; outOfSync: boolean };
}

export interface OpportunityDetail extends OpportunityCard {
  description: string | null; skills: string[]; client: Record<string, unknown> | null; scoreBreakdown: unknown;
  matchedServiceIds: string[]; matchedCaseStudyIds: string[]; updatedAt: string;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function toCard(o: Opportunity): OpportunityCard {
  return {
    id: o.id, source: o.source, sourceJobId: o.sourceJobId, url: o.url, title: o.title,
    budgetType: o.budgetType, budgetMin: o.budgetMin, budgetMax: o.budgetMax, proposalsCount: o.proposalsCount,
    status: o.status, score: o.score, band: o.band, bcListUrl: o.bcListUrl, pulledBy: o.pulledBy,
    postedAt: iso(o.postedAt), createdAt: o.createdAt.toISOString(), contentExpired: o.contentExpired,
  };
}

export function toDetail(o: Opportunity): OpportunityDetail {
  return {
    ...toCard(o), description: o.description, skills: o.skills, client: (o.client as Record<string, unknown> | null) ?? null,
    scoreBreakdown: o.scoreBreakdown ?? null, matchedServiceIds: o.matchedServiceIds, matchedCaseStudyIds: o.matchedCaseStudyIds,
    updatedAt: o.updatedAt.toISOString(),
  };
}

/** go + look; all=true adds pass, rejected and unscored. Sorting is the repo's (band, score, newest). */
export async function workList(all: boolean): Promise<OpportunityCard[]> {
  const rows = await listOpportunities(all ? {} : { bands: ['go', 'look'] });
  // MK3.1 indicator: a problem reading it drops the indicator, never the list (logged).
  let states = new Map<string, { pending: number; failures: number; outOfSync: boolean }>();
  try {
    const { syncStates } = await import('./marketplaceSyncIo');
    states = await syncStates(rows.filter((o) => o.bcListId));
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'marketplace_sync_state_failed', outcome: 'failure',
      error_class: (err as Error)?.name ?? 'UnknownError', context: { rows: rows.length } }));
  }
  return rows.map((o) => { const s = states.get(o.id); return s ? { ...toCard(o), bcSync: s } : toCard(o); });
}

export interface BriefView { opportunity: OpportunityDetail; brief: { title: string; headline: string; html: string } }

/** MK2.2: the opportunity plus its rendered Brief page (the same HTML MK2.3 posts to Basecamp). null for an unknown id. */
export async function briefView(id: string, now: Date = new Date()): Promise<BriefView | null> {
  const { loadBriefData } = await import('./marketplaceBriefData');
  const { marketplaceBriefPage } = await import('./marketplaceBrief');
  const data = await loadBriefData(id);
  if (!data) return null;
  return { opportunity: toDetail(data.opportunity), brief: marketplaceBriefPage(data, now) };
}

export interface SavedQuery { id: string; name: string; keywords: string[]; category: string | null; minBudget: number | null }

export async function listQueries(): Promise<SavedQuery[]> {
  const [rows] = await sequelize.query(
    'SELECT id, name, keywords, category, min_budget FROM marketplace_queries WHERE active = true ORDER BY name',
  );
  return (rows as Array<{ id: string; name: string; keywords: string[] | null; category: string | null; min_budget: unknown }>).map((r) => ({
    id: r.id, name: r.name, keywords: r.keywords ?? [], category: r.category,
    minBudget: r.min_budget === null || r.min_budget === undefined ? null : Number(r.min_budget),
  }));
}

export async function queryExists(id: string): Promise<boolean> {
  const [rows] = await sequelize.query('SELECT 1 FROM marketplace_queries WHERE id = $1', { bind: [id] });
  return (rows as unknown[]).length > 0;
}

export interface PasteDeps {
  /** The catalog's tenant (the services live under the Government Contracts container). null = not configured. */
  catalogTenantId(): Promise<string | null>;
  /** Score one row; true only if the scorer actually scored or rejected it (it skips acted-on or expired rows). */
  score(tenantId: string, id: string): Promise<boolean>;
}

export const defaultPasteDeps: PasteDeps = {
  async catalogTenantId() {
    const { lookupGovContractsContainer } = await import('../../scripts/lib/factoryDemoContainer');
    return (await lookupGovContractsContainer())?.tenant.id ?? null;
  },
  async score(tenantId, id) {
    const { scoreOpportunities } = await import('./scoringService');
    const run = await scoreOpportunities({ tenantId, id });
    if (run.failed.length) throw Object.assign(new Error('scoring failed'), { name: run.failed[0].errorClass });
    return run.scored + run.rejected > 0;
  },
};

export interface PasteResult { opportunity: OpportunityDetail; inserted: boolean; scored: boolean; scoreNote: string | null }

/** Store the paste (idempotent: same job, same row), then score just that row. A scoring problem never loses the paste. */
export async function pasteAndScore(input: PasteInput, email: string, deps: PasteDeps = defaultPasteDeps): Promise<PasteResult> {
  const { opportunity, inserted } = await intakePaste(input, email);
  let scored = false; let scoreNote: string | null = null;
  try {
    const tenantId = await deps.catalogTenantId();
    if (!tenantId) scoreNote = 'Stored, not scored: the service catalog is not configured.';
    else {
      scored = await deps.score(tenantId, opportunity.id);
      if (!scored) scoreNote = 'Stored, not rescored: a person has already acted on it, or its job text has expired.';
    }
  } catch (err) {
    const e = err as { name?: string; message?: string };
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'marketplace_paste_score_failed',
      outcome: 'partial', error_class: e?.name ?? 'UnknownError', context: { opportunityId: opportunity.id, message: String(e?.message ?? '').slice(0, 200) } }));
    scoreNote = 'Stored, not scored: scoring failed and was logged. Paste it again to retry.';
  }
  const fresh = (await getOpportunity(opportunity.id)) ?? opportunity;
  return { opportunity: toDetail(fresh), inserted, scored, scoreNote };
}

/** A person moves the opportunity. Same status twice is a no-op (same: true). Errors: NotFound 404, IllegalTransition 409. */
export async function setStatus(id: string, to: PersonStatus, email: string, note?: string | null): Promise<{ from: string; to: string; same: boolean }> {
  return transitionOpportunity(id, to, { kind: 'person', email }, note ?? null);
}
