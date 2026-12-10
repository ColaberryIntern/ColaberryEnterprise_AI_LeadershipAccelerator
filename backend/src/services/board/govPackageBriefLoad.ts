import { QueryTypes } from 'sequelize';
import { centralStamp, type BriefRender } from './boardBriefHtml';
import type { GovProjectRecord } from './govProjectRecord';
import { packageBriefPage, packageModel, splitSectionOrder, unavailablePage, type PackageOrderHints } from './govPackageBrief';

/**
 * The I/O around govPackageBrief (GP5.3). The record is GP2's loadGovProjectRecord with the TEAM view
 * ({ isApprover: false }: no pricing), because this page is what Post Brief puts on the interns' Basecamp to-do.
 *
 * Failure:
 *   - the record read fails (DB error / timeout)  → status 'unavailable' with a readable page ("This contract's record could
 *     not be read just now"); the route answers 200 with it, never a 500. One 'gov_package_brief_record_failed' warn.
 *   - the order hints read fails                   → the documents' own order (tier 3) + one 'gov_package_order_failed' warn.
 *   - no qualification names the project            → status 'not_found' (the route's 404).
 *   - GP5b: the contract is RETIRED (govRetired)      → status 'retired' before any record read (route 404 "This contract is
 *     retired."; Post Brief treats it as not found, so it is never posted). The retired read failing = not retired + one warn
 *     (govRetired's fail-visible rule).
 */
export interface PackageDeps {
  record(projectId: string): Promise<GovProjectRecord | null>;
  retired(projectId: string): Promise<boolean>;
  hints(projectId: string, record: GovProjectRecord): Promise<PackageOrderHints>;
  portalUrl(projectId: string): string;
  now(): Date;
  warn(event: string, err: unknown): void;
}
export type PackageLoad = { status: 'ok' | 'unavailable'; render: BriefRender } | { status: 'not_found' } | { status: 'retired' };

const NO_HINTS: PackageOrderHints = { sectionOrder: null, requirementOrder: [], docRequirements: new Map() };

export async function loadPackageBrief(projectId: string, deps: PackageDeps): Promise<PackageLoad> {
  const asOf = centralStamp(deps.now());
  if (await deps.retired(projectId)) return { status: 'retired' };
  let record: GovProjectRecord | null;
  try { record = await deps.record(projectId); } catch (err) {
    deps.warn('gov_package_brief_record_failed', err);
    return { status: 'unavailable', render: unavailablePage(asOf) };
  }
  if (!record) return { status: 'not_found' };
  let hints = NO_HINTS;
  try { hints = await deps.hints(projectId, record); } catch (err) { deps.warn('gov_package_order_failed', err); }
  return { status: 'ok', render: packageBriefPage(packageModel(record, hints, deps.portalUrl(projectId)), asOf) };
}

/** Requirement ids in the qualification's own order (requirements_json.requirements[*].canonical_req_id / canonicalReqId / id). */
export function requirementOrderOf(requirements: unknown): string[] {
  const list = requirements && typeof requirements === 'object' ? (requirements as { requirements?: unknown }).requirements : null;
  if (!Array.isArray(list)) return [];
  return list.map((r) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    return String(o.canonical_req_id ?? o.canonicalReqId ?? o.id ?? '').trim();
  }).filter(Boolean);
}

/** The blueprint's section_order rule value from its rules list, or null. */
export function sectionOrderRule(rules: unknown): string | null {
  if (!Array.isArray(rules)) return null;
  const r = rules.find((x) => x && typeof x === 'object' && (x as { key?: unknown }).key === 'section_order') as { value?: unknown } | undefined;
  return r && typeof r.value === 'string' && r.value.trim() ? r.value : null;
}

const HINT_TIMEOUT_MS = 10_000;

/** The database defaults: GP2's record source + feed, and two bounded reads for the order hints. */
export function defaultPackageDeps(): PackageDeps {
  return {
    async record(projectId) {
      const { loadGovProjectRecord } = await import('./govProjectRecord');
      const { sqlRecordSource } = await import('./govProjectRecordSql');
      const { govBcFeed } = await import('./govBcFeed');
      return loadGovProjectRecord(projectId, { isApprover: false }, sqlRecordSource(), (id) => govBcFeed().feed(id));
    },
    async retired(projectId) {
      const { retiredProjectIds, sqlRetiredIds } = await import('./govRetired');
      return (await retiredProjectIds([projectId], (ids) => sqlRetiredIds(ids))).has(projectId.toLowerCase());
    },
    async hints(projectId, record) {
      const { sequelize } = await import('../../config/database');
      const q = <T>(sql: string): Promise<T[]> => sequelize.query(sql, { replacements: { projectId }, type: QueryTypes.SELECT }) as Promise<T[]>;
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('package order read timed out'), { name: 'TimeoutError' })), HINT_TIMEOUT_MS);
        timer.unref?.();
      });
      try {
        const [bp, docs] = await Promise.race([Promise.all([
          q<{ rules: unknown }>(`SELECT blueprint_json->'rules' AS rules FROM gov_proposal_blueprints
            WHERE delivery_project_id = :projectId ORDER BY version DESC LIMIT 1`),
          q<{ doc_key: string; requirement_ids: unknown }>(`SELECT doc_key, requirement_ids FROM gov_proposal_documents
            WHERE delivery_project_id = :projectId AND superseded = false LIMIT 200`),
        ]), timeout]);
        return {
          sectionOrder: splitSectionOrder(sectionOrderRule(bp[0]?.rules)),
          requirementOrder: requirementOrderOf(record.requirements),
          docRequirements: new Map(docs.map((d) => [d.doc_key, Array.isArray(d.requirement_ids) ? d.requirement_ids.map(String) : []])),
        };
      } finally { if (timer) clearTimeout(timer); }
    },
    portalUrl: (projectId) => `${process.env.FRONTEND_URL || 'https://enterprise.colaberry.ai'}/portal/gov-projects/${projectId}`,
    now: () => new Date(),
    warn: (event, err) => console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event,
      outcome: 'partial', error_class: (err as Error)?.name ?? 'UnknownError' })),
  };
}
