import { QueryTypes } from 'sequelize';

/**
 * govRetired (GP5.5, CC-20261205-sch1): which gov contracts are RETIRED, so Work, Active projects, the gov section's
 * deadline and results lists, and the Needs summary stop showing them (Ali: Online Learning Management System is gone).
 *
 * Rule: only the project's OWN chain counts. A delivery project is retired when the CURRENT head of its own qualification
 * chain (the gov_qualifications rows that carry its delivery_project_id, keyed by canonical_opportunity_id +
 * bidding_entity, head = superseded_by_id IS NULL) has decision 'no_bid'. A sibling bidding entity's head for the same
 * opportunity is ignored: another entity passing does not retire this one. A superseded no_bid under a current bid head is
 * not retired. A project with no qualification row is not retired.
 *
 * One SQL read per request (bounded to the ids asked about, 10 s timeout). Failure: NOTHING is filtered and one
 * 'gov_retired_read_failed' warn is logged, so a live contract never vanishes because a read failed (fail visible).
 */
export type RetiredReader = (projectIds: string[]) => Promise<string[]>;
export type Warn = (event: string, err: unknown) => void;

const READ_TIMEOUT_MS = 10_000;

/** The SQL: the retired ids among `projectIds`. Each id's own chain's head, by (tenant, opportunity, bidding entity). */
export const RETIRED_SQL = `SELECT DISTINCT o.delivery_project_id::text AS pid
  FROM gov_qualifications o
  JOIN gov_qualifications h ON h.tenant_id = o.tenant_id AND h.canonical_opportunity_id = o.canonical_opportunity_id
    AND h.bidding_entity = o.bidding_entity AND h.superseded_by_id IS NULL
 WHERE o.delivery_project_id IN (:ids) AND h.decision = 'no_bid'`;

/** The default reader (database). Rejects on a DB error or after READ_TIMEOUT_MS. */
export async function sqlRetiredIds(projectIds: string[]): Promise<string[]> {
  if (!projectIds.length) return [];
  const { sequelize } = await import('../../config/database');
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('retired read timed out'), { name: 'TimeoutError' })), READ_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    const rows = (await Promise.race([sequelize.query(RETIRED_SQL, { replacements: { ids: projectIds }, type: QueryTypes.SELECT }), timeout])) as Array<{ pid: string }>;
    return rows.map((r) => String(r.pid).toLowerCase());
  } finally { if (timer) clearTimeout(timer); }
}

/** The retired ids among `projectIds` (lower-case). An empty list makes no read. A failed read → empty set + one warn. */
export async function retiredProjectIds(projectIds: readonly string[], read: RetiredReader = sqlRetiredIds,
  warn: Warn = defaultWarn): Promise<Set<string>> {
  const ids = [...new Set(projectIds.filter(Boolean).map((id) => String(id).toLowerCase()))];
  if (!ids.length) return new Set();
  try { return new Set((await read(ids)).map((id) => String(id).toLowerCase())); } catch (err) {
    warn('gov_retired_read_failed', err);
    return new Set();
  }
}

/** `items` without the retired ones (one read for the whole list). `idOf` names an item's delivery project (null = keep). */
export async function withoutRetired<T>(items: readonly T[], idOf: (item: T) => string | null | undefined,
  read: RetiredReader = sqlRetiredIds, warn: Warn = defaultWarn): Promise<T[]> {
  const ids = items.map(idOf).filter((id): id is string => !!id);
  const retired = await retiredProjectIds(ids, read, warn);
  if (!retired.size) return [...items];
  return items.filter((i) => { const id = idOf(i); return !id || !retired.has(String(id).toLowerCase()); });
}

function defaultWarn(event: string, err: unknown): void {
  // One structured warn line (stdout JSON), the repo's logging shape.
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'partial',
    error_class: (err as Error)?.name ?? 'UnknownError' }));
}
