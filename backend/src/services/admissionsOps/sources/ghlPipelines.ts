/**
 * GHL pipelines and opportunity stages, read only (AO10.1, M4 D6). Built on ghlClient's GET-only
 * v2 client, so the same timeout and failure classes apply (AuthError, UpstreamUnavailable,
 * ContractViolation; a 404 on a list is an outage). Nothing here writes.
 *
 *   readPipelines()            every pipeline with its stages, in GHL's order
 *   readOpportunityStage()     a contact's opportunities across all pipelines, latest first
 *   readStageCounts()          one pipeline's open-and-closed count per stage
 *
 * API v2 CHANGED THE ENDPOINTS, NOT JUST THE HOST:
 *   GET /pipelines/                            -> GET /opportunities/pipelines?locationId=
 *   GET /pipelines/{id}/opportunities?query=   -> GET /opportunities/search?locationId=
 *
 * AND IT REMOVED THE REASON THIS CODE WAS AWKWARD. v1 had no way to filter opportunities by
 * contact, so this module searched each pipeline by the contact's EMAIL and then discarded other
 * people's matches client-side - which needed a guard for the case where a full page of someone
 * else's matches might have hidden the one we wanted, reported as a ContractViolation. v2's
 * search takes `contactId` directly, and `pipelineId` is optional, so the whole thing is now ONE
 * request that can only return this contact's own opportunities. The email is no longer used,
 * the fuzzy-match hazard is gone, and so is the page-cutoff guard, because there is nothing left
 * for it to protect against.
 */
import { ghlGet } from './ghlClient';
import { SourceError } from './sourceTypes';

export interface GhlStage { id: string; name: string }
export interface GhlPipeline { id: string; name: string; stages: GhlStage[] }
export interface GhlOpportunity { pipeline: string; stage: string; status: string; changed_at: string | null }

interface RawOpp {
  id?: string;
  /** v2 names the contact flat. The nested v1 form is read as a fallback; see `contactIdOf`. */
  contactId?: string;
  contact?: { id?: string };
  pipelineId?: string;
  pipelineStageId?: string;
  status?: string;
  lastStatusChangeAt?: string;
  updatedAt?: string;
}

/** One page is plenty: a contact with more than 100 opportunities is not a case we have. */
const PAGE = 100;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * The contact an opportunity belongs to.
 *
 * v2's reference documents a flat `contactId`; v1 nested it under `contact.id`. Both are read,
 * flat first, because the shape could not be confirmed against the live API without a token and
 * reading the wrong one would silently drop every opportunity. The ORDER is the contract: the
 * documented v2 field wins, and the fallback exists only so a shape surprise degrades into
 * working rather than into an empty list.
 */
function contactIdOf(o: RawOpp): string | null {
  if (isStr(o.contactId)) return o.contactId;
  if (isStr(o.contact?.id)) return o.contact!.id!;
  return null;
}

export async function readPipelines(fetchImpl: typeof fetch = fetch): Promise<GhlPipeline[]> {
  const body = await ghlGet<{ pipelines?: unknown }>(
    (loc) => `/opportunities/pipelines?locationId=${encodeURIComponent(loc)}`,
    fetchImpl
  );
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

/** The contact's opportunities in every pipeline, latest status change first. An unknown stage id
 *  is named as such, never guessed. Empty when the contact has none. */
export async function readOpportunityStage(contactId: string, fetchImpl: typeof fetch = fetch): Promise<GhlOpportunity[]> {
  if (!isStr(contactId)) return [];
  const pipelines = await readPipelines(fetchImpl);
  const byId = new Map(pipelines.map((p) => [p.id, p]));

  const list = opportunities(await ghlGet(
    (loc) => `/opportunities/search?locationId=${encodeURIComponent(loc)}`
      + `&contactId=${encodeURIComponent(contactId)}&limit=${PAGE}`,
    fetchImpl
  ));

  const mine = list.filter((o) => contactIdOf(o) === contactId);
  const t = (v: string | null) => (v ? Date.parse(v) || 0 : 0);
  return mine
    .map((o) => {
      const p = isStr(o.pipelineId) ? byId.get(o.pipelineId) : undefined;
      return {
        pipeline: p?.name ?? 'a pipeline GHL did not name',
        stage: p?.stages.find((s) => s.id === o.pipelineStageId)?.name ?? 'a stage GHL did not name',
        status: isStr(o.status) ? o.status : 'unknown',
        changed_at: o.lastStatusChangeAt ?? o.updatedAt ?? null,
      };
    })
    .sort((a, b) => t(b.changed_at) - t(a.changed_at) || a.pipeline.localeCompare(b.pipeline));
}

/** Count per stage for one named pipeline. Null when that pipeline does not exist in the account. */
export async function readStageCounts(pipelineName: string, fetchImpl: typeof fetch = fetch): Promise<{ pipeline: string; total: number; stages: Array<{ stage: string; n: number }> } | null> {
  const p = (await readPipelines(fetchImpl)).find((x) => x.name === pipelineName);
  if (!p) return null;
  const total = async (q: string) => {
    const body = await ghlGet<{ meta?: { total?: unknown } }>(
      (loc) => `/opportunities/search?locationId=${encodeURIComponent(loc)}`
        + `&pipelineId=${encodeURIComponent(p.id)}&limit=1${q}`,
      fetchImpl
    );
    const n = body?.meta?.total;
    if (typeof n !== 'number' || n < 0) throw new SourceError('ContractViolation', 'GHL opportunities response has no meta.total', 'ghl');
    return n;
  };
  const [all, ...each] = await Promise.all([
    total(''),
    // v1 called this filter `stageId`; v2 calls it `pipelineStageId`.
    ...p.stages.map((s) => total(`&pipelineStageId=${encodeURIComponent(s.id)}`)),
  ]);
  return { pipeline: p.name, total: all, stages: p.stages.map((s, k) => ({ stage: s.name, n: each[k] })) };
}
