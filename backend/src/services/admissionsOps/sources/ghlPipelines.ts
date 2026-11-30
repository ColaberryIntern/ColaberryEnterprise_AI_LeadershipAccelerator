/**
 * GHL pipelines and opportunity stages, read only (AO10.1, M4 D6). Built on ghlAdapter's GET-only client, so the same
 * timeout and failure classes apply (AuthError, UpstreamUnavailable, ContractViolation; a 404 on a list is an outage).
 *
 *   readPipelines()            every pipeline with its stages, in GHL's order
 *   readOpportunityStage()     a contact's opportunities across all pipelines, matched by its email AND contact id
 *                              (GHL's query is fuzzy; only the contact's own opportunities count), the latest first
 *   readStageCounts()          one pipeline's open-and-closed count per stage (stageId filter, meta.total)
 *
 * Verified against the School of Data Analytics account on 2026-11-30 (read only): the query parameter finds an
 * opportunity by its contact's email exactly, and the stageId filter narrows meta.total. Nothing here writes.
 */
import { ghlGet } from './ghlClient';
import { SourceError } from './sourceTypes';

export interface GhlStage { id: string; name: string }
export interface GhlPipeline { id: string; name: string; stages: GhlStage[] }
export interface GhlOpportunity { pipeline: string; stage: string; status: string; changed_at: string | null }

interface RawOpp { id?: string; contact?: { id?: string }; pipelineStageId?: string; status?: string; lastStatusChangeAt?: string; updatedAt?: string }

const PAGE = 20;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

export async function readPipelines(fetchImpl: typeof fetch = fetch): Promise<GhlPipeline[]> {
  const body = await ghlGet<{ pipelines?: unknown }>('/pipelines/', fetchImpl);
  if (!Array.isArray(body?.pipelines)) throw new SourceError('ContractViolation', 'GHL pipelines response has no pipelines array', 'ghl');
  return (body.pipelines as Array<{ id?: unknown; name?: unknown; stages?: unknown }>).map((p) => {
    if (!isStr(p.id) || !isStr(p.name) || !Array.isArray(p.stages)) throw new SourceError('ContractViolation', 'GHL pipeline without id, name or stages', 'ghl');
    return { id: p.id, name: p.name, stages: (p.stages as Array<{ id?: unknown; name?: unknown }>).filter((s) => isStr(s.id) && isStr(s.name)).map((s) => ({ id: s.id as string, name: s.name as string })) };
  });
}

function opportunities(body: unknown): RawOpp[] {
  const list = (body as { opportunities?: unknown })?.opportunities;
  if (!Array.isArray(list)) throw new SourceError('ContractViolation', 'GHL opportunities response has no opportunities array', 'ghl');
  return list as RawOpp[];
}

/** The contact's opportunities in every pipeline, latest status change first. An unknown stage id is named as such,
 *  never guessed. Empty when the contact has none. */
export async function readOpportunityStage(email: string, contactId: string, fetchImpl: typeof fetch = fetch): Promise<GhlOpportunity[]> {
  if (!email.includes('@')) return [];
  const pipelines = await readPipelines(fetchImpl);
  const per = await Promise.all(pipelines.map(async (p) => {
    const list = opportunities(await ghlGet(`/pipelines/${encodeURIComponent(p.id)}/opportunities?query=${encodeURIComponent(email)}&limit=${PAGE}`, fetchImpl));
    // A full page that does not hold the contact may have cut it off: say the stage is unknown rather than "none".
    if (list.length >= PAGE && !list.some((o) => o.contact?.id === contactId)) throw new SourceError('ContractViolation', 'GHL returned a full page of other matches for this email', 'ghl');
    return list.filter((o) => o.contact?.id === contactId).map((o) => ({
      pipeline: p.name,
      stage: p.stages.find((s) => s.id === o.pipelineStageId)?.name ?? 'a stage GHL did not name',
      status: isStr(o.status) ? o.status : 'unknown',
      changed_at: o.lastStatusChangeAt ?? o.updatedAt ?? null,
    }));
  }));
  const t = (v: string | null) => (v ? Date.parse(v) || 0 : 0);
  return per.flat().sort((a, b) => t(b.changed_at) - t(a.changed_at) || a.pipeline.localeCompare(b.pipeline));
}

/** Count per stage for one named pipeline. Null when that pipeline does not exist in the account. */
export async function readStageCounts(pipelineName: string, fetchImpl: typeof fetch = fetch): Promise<{ pipeline: string; total: number; stages: Array<{ stage: string; n: number }> } | null> {
  const p = (await readPipelines(fetchImpl)).find((x) => x.name === pipelineName);
  if (!p) return null;
  const total = async (q: string) => {
    const n = (await ghlGet<{ meta?: { total?: unknown } }>(`/pipelines/${encodeURIComponent(p.id)}/opportunities?limit=1${q}`, fetchImpl))?.meta?.total;
    if (typeof n !== 'number' || n < 0) throw new SourceError('ContractViolation', 'GHL opportunities response has no meta.total', 'ghl');
    return n;
  };
  const [all, ...each] = await Promise.all([total(''), ...p.stages.map((s) => total(`&stageId=${encodeURIComponent(s.id)}`))]);
  return { pipeline: p.name, total: all, stages: p.stages.map((s, k) => ({ stage: s.name, n: each[k] })) };
}
