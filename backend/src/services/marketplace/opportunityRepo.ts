/**
 * opportunityRepo - reads and writes for marketplace_opportunities (Marketplace Intake MK1.2, CC-20261206-ab28).
 *
 * Idempotency: upsertOpportunity inserts with ON CONFLICT (source, source_job_id) DO UPDATE that refreshes ONLY
 * proposals_count (when the new pull knows it) and updated_at, so pulling or pasting the same job twice leaves one row
 * and never overwrites a score, a status or a Basecamp link. Exception (MK1.4): once the job text has expired (purged,
 * or 24 hours old), a new paste is a new person-directed task, so it restores the text and restarts the 24-hour clock.
 * Retention (MK1.4): toOpportunity masks the job text on any row past retentionPolicy's 24 hours, purged or not, so
 * nothing older is ever returned to a caller. transitionOpportunity locks the row (SELECT ... FOR
 * UPDATE inside a transaction), checks the edge with opportunityStatus.checkTransition, updates the status and appends
 * one marketplace_opportunity_events row atomically; asking for the status it already has is a no-op.
 *
 * Failure modes: invalid input -> OpportunityValidationError (route 400); unknown id -> OpportunityNotFoundError
 * (404); illegal move -> IllegalTransitionError (409); a database error propagates (route 500, logged by the caller)
 * with the transaction rolled back, so a status never changes without its event row. No retries here: callers are
 * request handlers a person can re-run, and every write is safe to repeat.
 */
import { sequelize } from '../../config/database';
import { checkTransition, actorLabel, isStatus, type Actor, type OpportunityStatus } from './opportunityStatus';
import { isContentExpired, purgedTitle, RETENTION_HOURS } from './retentionPolicy';

export const SOURCES = ['upwork', 'freelancer', 'linkedin', 'manual'] as const;
export type OpportunitySource = (typeof SOURCES)[number];
export const BUDGET_TYPES = ['fixed', 'hourly', 'unknown'] as const;
export type BudgetType = (typeof BUDGET_TYPES)[number];

/** Spec 3.1: descriptions are capped; a longer one is truncated with a marker, never rejected. */
export const MAX_DESCRIPTION = 50_000;
export const MAX_TITLE = 500;

export class OpportunityValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'OpportunityValidationError'; }
}
export class OpportunityNotFoundError extends Error {
  constructor(public id: string) { super('marketplace opportunity not found'); this.name = 'OpportunityNotFoundError'; }
}

/**
 * Client signals a marketplace shows about the buyer (spec 3.1 `client` jsonb; keys stored as written here). Every
 * field optional: missing data scores 0, never errors. hire_rate is a percentage 0-100; reviews is the average rating.
 */
export interface ClientSignals {
  payment_verified?: boolean; country?: string; total_spent?: number; hire_rate?: number; jobs_posted?: number; reviews?: number;
}

export interface NewOpportunity {
  source: OpportunitySource;
  sourceJobId: string;
  url?: string | null;
  title: string;
  description?: string | null;
  budgetType?: BudgetType;
  budgetMin?: number | null;
  budgetMax?: number | null;
  client?: ClientSignals | null;
  skills?: string[];
  proposalsCount?: number | null;
  postedAt?: Date | null;
  raw?: unknown;
  pulledBy?: string | null;
}

/** A stored opportunity, camelCased, numbers normalized (pg NUMERIC arrives as a string). */
export interface Opportunity {
  id: string; source: string; sourceJobId: string; url: string | null; title: string; description: string | null;
  budgetType: string; budgetMin: number | null; budgetMax: number | null; client: ClientSignals | null; skills: string[];
  proposalsCount: number | null; postedAt: Date | null; status: string; score: number | null; band: string | null;
  scoreBreakdown: unknown; matchedServiceIds: string[]; matchedCaseStudyIds: string[];
  bcListId: string | null; bcListUrl: string | null; pulledBy: string | null; createdAt: Date; updatedAt: Date;
  /** MK1.4: when the job text arrived, when it was deleted, and whether it is now gone (masked or purged). */
  contentFetchedAt: Date | null; contentPurgedAt: Date | null; contentExpired: boolean;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);

/** Map a row. Past the retention window (MK1.4) the job text is masked here even if the purge has not run yet. */
export function toOpportunity(r: Record<string, any>, now: Date = new Date()): Opportunity { // eslint-disable-line @typescript-eslint/no-explicit-any
  const op: Opportunity = {
    id: r.id, source: r.source, sourceJobId: r.source_job_id, url: r.url ?? null, title: r.title,
    description: r.description ?? null, budgetType: r.budget_type ?? 'unknown', budgetMin: num(r.budget_min),
    budgetMax: num(r.budget_max), client: r.client ?? null, skills: r.skills ?? [], proposalsCount: num(r.proposals_count),
    postedAt: r.posted_at ? new Date(r.posted_at) : null, status: r.status, score: num(r.score), band: r.band ?? null,
    scoreBreakdown: r.score_breakdown ?? null, matchedServiceIds: r.matched_service_ids ?? [],
    matchedCaseStudyIds: r.matched_case_study_ids ?? [], bcListId: r.bc_list_id == null ? null : String(r.bc_list_id),
    bcListUrl: r.bc_list_url ?? null, pulledBy: r.pulled_by ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
    contentFetchedAt: toDate(r.content_fetched_at), contentPurgedAt: toDate(r.content_purged_at), contentExpired: false,
  };
  if (!isContentExpired(r, now)) return op;
  return {
    ...op, contentExpired: true, title: purgedTitle(op.source, op.sourceJobId), description: null, budgetMin: null,
    budgetMax: null, client: null, skills: [], proposalsCount: null, postedAt: null,
  };
}

/** Cap a description at MAX_DESCRIPTION, ending with a marker that says how long the original was. */
export function capDescription(d: string | null | undefined): string | null {
  if (d === null || d === undefined) return null;
  if (d.length <= MAX_DESCRIPTION) return d;
  const marker = `\n\n[truncated: the original description was ${d.length} characters]`;
  return d.slice(0, MAX_DESCRIPTION - marker.length) + marker;
}

/** Validate + normalize a new opportunity. Throws OpportunityValidationError. Pure. */
export function normalizeNew(input: NewOpportunity): NewOpportunity {
  if (!(SOURCES as readonly string[]).includes(input.source)) throw new OpportunityValidationError(`source must be one of ${SOURCES.join(', ')}`);
  const sourceJobId = String(input.sourceJobId ?? '').trim();
  if (!sourceJobId || sourceJobId.length > 200) throw new OpportunityValidationError('sourceJobId is required (max 200 characters)');
  const title = String(input.title ?? '').trim().slice(0, MAX_TITLE);
  if (!title) throw new OpportunityValidationError('title is required');
  const budgetType = input.budgetType ?? 'unknown';
  if (!(BUDGET_TYPES as readonly string[]).includes(budgetType)) throw new OpportunityValidationError(`budgetType must be one of ${BUDGET_TYPES.join(', ')}`);
  for (const [k, v] of [['budgetMin', input.budgetMin], ['budgetMax', input.budgetMax], ['proposalsCount', input.proposalsCount]] as const) {
    if (v !== null && v !== undefined && (!Number.isFinite(v) || v < 0)) throw new OpportunityValidationError(`${k} must be a number of 0 or more`);
  }
  return {
    ...input, sourceJobId, title, budgetType, description: capDescription(input.description),
    skills: (input.skills ?? []).map((s) => String(s).trim()).filter(Boolean).slice(0, 50),
  };
}

/** True in SQL when the stored row's text has expired (MK1.4): purged, or RETENTION_HOURS since it arrived. */
const EXPIRED_SQL = `(m.content_purged_at IS NOT NULL
   OR COALESCE(m.content_fetched_at, m.created_at) <= now() - make_interval(hours => ${RETENTION_HOURS}))`;
/** On conflict: an expired row takes the new paste's text and restarts the clock; a live row keeps its text. */
const RESTORED_COLUMNS = ['title', 'description', 'budget_type', 'budget_min', 'budget_max', 'client', 'skills', 'posted_at', 'raw'];
const restore = (col: string) => `${col} = CASE WHEN ${EXPIRED_SQL} THEN EXCLUDED.${col} ELSE m.${col} END`;

const UPSERT_SQL = `
  INSERT INTO marketplace_opportunities AS m
    (source, source_job_id, url, title, description, budget_type, budget_min, budget_max, client, skills,
     proposals_count, posted_at, raw, pulled_by, content_fetched_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::text[], $11, $12, $13::jsonb, $14, now())
  ON CONFLICT (source, source_job_id) DO UPDATE
    SET ${RESTORED_COLUMNS.map(restore).join(', ')},
        proposals_count = CASE WHEN ${EXPIRED_SQL} THEN EXCLUDED.proposals_count
                               ELSE COALESCE(EXCLUDED.proposals_count, m.proposals_count) END,
        content_fetched_at = CASE WHEN ${EXPIRED_SQL} THEN now() ELSE m.content_fetched_at END,
        content_purged_at = CASE WHEN ${EXPIRED_SQL} THEN NULL ELSE m.content_purged_at END,
        updated_at = now()
  RETURNING *, (xmax = 0) AS inserted`;

/** Insert a job once; a repeat refreshes proposals_count + updated_at only, unless its text expired (then restores it). */
export async function upsertOpportunity(input: NewOpportunity): Promise<{ opportunity: Opportunity; inserted: boolean }> {
  const o = normalizeNew(input);
  const [rows] = await sequelize.query(UPSERT_SQL, {
    bind: [
      o.source, o.sourceJobId, o.url ?? null, o.title, o.description ?? null, o.budgetType, o.budgetMin ?? null,
      o.budgetMax ?? null, o.client ? JSON.stringify(o.client) : null, o.skills ?? [], o.proposalsCount ?? null,
      o.postedAt ?? null, o.raw === undefined ? null : JSON.stringify(o.raw), o.pulledBy ?? null,
    ],
  });
  const row = (rows as Array<Record<string, unknown>>)[0];
  return { opportunity: toOpportunity(row), inserted: row.inserted === true };
}

export async function getOpportunity(id: string): Promise<Opportunity | null> {
  const [rows] = await sequelize.query('SELECT * FROM marketplace_opportunities WHERE id = $1', { bind: [id] });
  const row = (rows as Array<Record<string, unknown>>)[0];
  return row ? toOpportunity(row) : null;
}

export interface ListFilters { statuses?: OpportunityStatus[]; bands?: string[]; limit?: number }

/** Sorted the way the tab shows them: band (go, look, pass, unscored), then score, then newest. */
export async function listOpportunities(f: ListFilters = {}): Promise<Opportunity[]> {
  const where: string[] = []; const bind: unknown[] = [];
  if (f.statuses?.length) { bind.push(f.statuses); where.push(`status = ANY($${bind.length}::text[])`); }
  if (f.bands?.length) { bind.push(f.bands); where.push(`band = ANY($${bind.length}::text[])`); }
  bind.push(Math.min(Math.max(f.limit ?? 200, 1), 500));
  const sql = `SELECT * FROM marketplace_opportunities ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY CASE band WHEN 'go' THEN 0 WHEN 'look' THEN 1 WHEN 'pass' THEN 2 ELSE 3 END, score DESC NULLS LAST, created_at DESC
    LIMIT $${bind.length}`;
  const [rows] = await sequelize.query(sql, { bind });
  return (rows as Array<Record<string, unknown>>).map((r) => toOpportunity(r));
}

/** MK2.3: remember the opportunity's own Basecamp list. Idempotent (same values twice change nothing but updated_at). */
export async function saveBcList(id: string, listId: string, url: string): Promise<void> {
  const [rows] = await sequelize.query(
    'UPDATE marketplace_opportunities SET bc_list_id = $2::bigint, bc_list_url = $3, updated_at = now() WHERE id = $1 RETURNING id',
    { bind: [id, listId, url] },
  );
  if (!(rows as unknown[]).length) throw new OpportunityNotFoundError(id);
}

/** The score fields the scorer (MK1.5) writes. Status is NOT written here: it moves only via transitionOpportunity. */
export interface ScoreFields {
  score: number; band: string; breakdown: unknown; matchedServiceIds: string[]; matchedCaseStudyIds: string[];
}

/** Write a score onto an opportunity. Idempotent: writing the same score twice leaves the same row. */
export async function saveScore(id: string, s: ScoreFields): Promise<void> {
  const [rows] = await sequelize.query(
    `UPDATE marketplace_opportunities
        SET score = $2, band = $3, score_breakdown = $4::jsonb, matched_service_ids = $5::uuid[],
            matched_case_study_ids = $6::uuid[], updated_at = now()
      WHERE id = $1
      RETURNING id`,
    { bind: [id, s.score, s.band, JSON.stringify(s.breakdown), s.matchedServiceIds, s.matchedCaseStudyIds] },
  );
  if (!(rows as unknown[]).length) throw new OpportunityNotFoundError(id);
}

/** Spec 3.2 event key: '<from>-><to>#<n>', n = how many times this edge has now been taken (1-based). Pure. */
export function transitionKey(from: string, to: string, n: number): string {
  return `${from}->${to}#${n}`;
}

/**
 * Move an opportunity to a new status, atomically with its event row. A no-op when already there.
 * Throws OpportunityNotFoundError, IllegalTransitionError, or the database error (transaction rolled back).
 */
export async function transitionOpportunity(id: string, to: string, actor: Actor, note?: string | null): Promise<{ from: string; to: string; same: boolean }> {
  if (!isStatus(to)) checkTransition('new', to, actor); // throws the precise IllegalTransitionError for an unknown target
  return sequelize.transaction(async (transaction) => {
    const [rows] = await sequelize.query('SELECT status FROM marketplace_opportunities WHERE id = $1 FOR UPDATE', { bind: [id], transaction });
    const row = (rows as Array<{ status: string }>)[0];
    if (!row) throw new OpportunityNotFoundError(id);
    const { same } = checkTransition(row.status, to, actor);
    if (same) return { from: row.status, to, same: true };
    // Spec 3.2 key: the n-th time this edge is taken. Counted under the row lock, so two writers cannot pick the same n.
    const [counted] = await sequelize.query(
      'SELECT count(*)::int AS n FROM marketplace_opportunity_events WHERE opportunity_id = $1 AND from_status = $2 AND to_status = $3',
      { bind: [id, row.status, to], transaction },
    );
    const key = transitionKey(row.status, to, Number((counted as Array<{ n: number }>)[0]?.n ?? 0) + 1);
    await sequelize.query('UPDATE marketplace_opportunities SET status = $2, updated_at = now() WHERE id = $1', { bind: [id, to], transaction });
    await sequelize.query(
      `INSERT INTO marketplace_opportunity_events (opportunity_id, from_status, to_status, actor_kind, actor, note, transition_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (opportunity_id, transition_key) DO NOTHING`,
      { bind: [id, row.status, to, actor.kind, actorLabel(actor), note ? String(note).slice(0, 2000) : null, key], transaction },
    );
    return { from: row.status, to, same: false };
  });
}
