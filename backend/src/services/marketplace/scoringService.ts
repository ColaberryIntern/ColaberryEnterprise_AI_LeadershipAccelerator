/**
 * scoringService - score marketplace opportunities and move them to scored or rejected (Marketplace Intake MK1.5,
 * CC-20261206-ab28). Reads the tenant's ACTIVE catalog (listServiceOfferings) and the CONFIRMED case-study links for
 * those services (only confirmed links count as proof, spec 3.3), runs the pure scoreOpportunity, writes the score
 * with opportunityRepo.saveScore, then moves status new -> scored | rejected as the 'scorer' system actor.
 *
 * Idempotent: the score is a pure function of its inputs, so a rerun writes the same numbers; a job already scored
 * or rejected keeps its status (rescoring by id refreshes the numbers only); jobs a person has opened are never
 * touched. Order is score-then-status: if the status move fails after the score is written, the row stays `new`
 * with a score and the next run finishes it.
 *
 * Failure modes: catalog or proof read fails -> the error propagates and nothing is written (the caller logs it);
 * one opportunity failing -> recorded in `failed` with its error class and the rest continue. No retries: a person
 * re-runs scoring, which is safe.
 */
import { scoreOpportunity, type ConfirmedProof, type ScoringService, type OpportunityScore } from './scoreOpportunity';
import { listOpportunities, getOpportunity, saveScore, transitionOpportunity, type Opportunity } from './opportunityRepo';

const SCORER = { kind: 'system' as const, name: 'scorer' };
/** Statuses the scorer may (re)score. Anything a person has acted on is left alone. */
const SCORABLE = new Set(['new', 'scored', 'rejected']);

export interface ScoringDeps {
  listActiveServices(tenantId: string): Promise<ScoringService[]>;
  confirmedProof(serviceIds: string[]): Promise<ConfirmedProof>;
  now(): Date;
}

/** Production dependencies: the catalog service and the case_study_service_links model (lazy, so tests need no DB). */
export const defaultDeps: ScoringDeps = {
  async listActiveServices(tenantId) {
    const { listServiceOfferings } = await import('../factory/serviceCatalog');
    const rows = await listServiceOfferings({ tenantId, status: 'active' });
    return rows.map((r: { id: string; name: string; category?: string | null; keywords?: string[]; naicsCodes?: string[]; demoUrl?: string | null }) => ({
      id: r.id, name: r.name, category: r.category ?? null, keywords: r.keywords ?? [], naicsCodes: r.naicsCodes ?? [], demoUrl: r.demoUrl ?? null,
    }));
  },
  async confirmedProof(serviceIds) {
    if (!serviceIds.length) return {};
    const { default: CaseStudyServiceLink } = await import('../../models/CaseStudyServiceLink');
    const links = await CaseStudyServiceLink.findAll({ where: { service_offering_id: serviceIds, state: 'confirmed' } });
    const out: Record<string, string[]> = {};
    for (const l of links) (out[l.service_offering_id] ??= []).push(l.case_study_id);
    return out;
  },
  now: () => new Date(),
};

export interface ScoringRun { scored: number; rejected: number; skipped: number; failed: Array<{ id: string; errorClass: string }> }

async function scoreOne(op: Opportunity, catalog: ScoringService[], proof: ConfirmedProof, now: Date, run: ScoringRun): Promise<OpportunityScore | null> {
  // MK1.4: a job whose text was deleted (or is past 24 hours) is never rescored from its masked placeholder.
  if (!SCORABLE.has(op.status) || op.contentExpired) { run.skipped += 1; return null; }
  try {
    const s = scoreOpportunity(op, catalog, proof, now);
    await saveScore(op.id, { score: s.score, band: s.band, breakdown: s.breakdown, matchedServiceIds: s.matchedServiceIds, matchedCaseStudyIds: s.matchedCaseStudyIds });
    if (op.status === 'new') await transitionOpportunity(op.id, s.rejected ? 'rejected' : 'scored', SCORER, `score ${s.score} (${s.band})`);
    if (s.rejected) run.rejected += 1; else run.scored += 1;
    return s;
  } catch (err) {
    const errorClass = err instanceof Error ? err.name : 'UnknownError';
    run.failed.push({ id: op.id, errorClass });
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'marketplace_score_failed', outcome: 'failure', error_class: errorClass, context: { opportunityId: op.id, message: err instanceof Error ? err.message : String(err) } }));
    return null;
  }
}

/** Score every status=new opportunity (up to 500 per call), or one opportunity by id. */
export async function scoreOpportunities(input: { tenantId: string; id?: string }, deps: ScoringDeps = defaultDeps): Promise<ScoringRun> {
  const catalog = await deps.listActiveServices(input.tenantId);
  const proof = await deps.confirmedProof(catalog.map((s) => s.id));
  const now = deps.now();
  const run: ScoringRun = { scored: 0, rejected: 0, skipped: 0, failed: [] };
  const ops = input.id
    ? [await getOpportunity(input.id)].filter((o): o is Opportunity => o !== null)
    : await listOpportunities({ statuses: ['new'], limit: 500 });
  for (const op of ops) await scoreOne(op, catalog, proof, now, run);
  return run;
}
