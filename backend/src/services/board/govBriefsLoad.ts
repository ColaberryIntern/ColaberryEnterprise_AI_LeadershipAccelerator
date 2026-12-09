/**
 * govBriefsLoad (GV3.1): reads the live data for the four Briefs and hands it to the pure builders in govBriefs.ts.
 * Session CC-20261205-sch1. Read only: nothing here writes.
 *
 * GP5 (A12): the board route GET /api/board/gov/brief?kind= is removed; the Brief PDF (govBasecampRunner) still uses this.
 * Access was the route's; the caller decides who reads now. The SCOPE is enforced here as well, so it cannot be widened by a caller:
 * the intern Brief reads only the caller's own contracts (listed through their membership-scoped contract list AND assigned
 * through a working role, govAssigned.ts), never anyone else's.
 *
 * Failure: each per-contract source (needs, work tabs, approvals) fails on its own, logged as `gov_brief_source_failed` with
 * its error class, and reads as null ("could not be read"), so one bad contract never blanks the page. The contract list
 * itself failing propagates (the route answers 500). No retry: pressing Brief again is the retry. Per-contract reads run
 * at most READ_LIMIT at a time so Ali's page (every live contract) never floods the database.
 *
 * Whose turn: GV2.3 merged; optionalApprovalReader() loads factory/govApprovalsService.whoseTurnFor and the
 * approval chain becomes the authority; until then whose turn is derived from the stage, needs and work tabs.
 */
import type { BoardIdentity } from './boardIdentity';
import type { GovContractLine } from './boardGovService';
import type { GovBrief, NeedLike } from './boardGovBrief';
import type { Decided } from './boardGovDecision';
import type { GovSectionOut, SectionPackage } from '../factory/govSharathSection';
import type { QueueVettedItem } from './boardVettedBids';
import {
  buildAliBrief, buildContractBrief, buildInternBrief, buildSharathBrief,
  type ApprovalTurn, type BriefKind, type GovBriefModel, type TabLite, type TurnInput,
} from './govBriefs';

export const READ_LIMIT = 4;
export type ApprovalReader = (projectId: string) => Promise<ApprovalTurn | null>;

export interface BriefDeps {
  /** The contract lines this person's board shows (govContractsFor). */
  contracts(who: BoardIdentity): Promise<GovContractLine[]>;
  /** The subset of ids this email is ASSIGNED to (a working role). */
  assigned(email: string, ids: readonly string[]): Promise<string[]>;
  /** Open needs on one contract: `all` = every need (approvals, pricing); else the ones this person may see. */
  needs(who: BoardIdentity, projectId: string, all: boolean): Promise<NeedLike[]>;
  /** A need only Ali answers (an approval or pricing). */
  isAliNeed(n: NeedLike): boolean;
  tabs(projectId: string): Promise<TabLite[] | null>;
  decided(ids: string[]): Promise<Map<string, Decided> | null>;
  approval: ApprovalReader | null;
  section(who: BoardIdentity): Promise<GovSectionOut | null>;
  goldPackages(lines: GovContractLine[], now: number): Promise<SectionPackage[]>;
  vetted(): Promise<QueueVettedItem[]>;
  contractBrief(who: BoardIdentity, projectId: string): Promise<GovBrief | null>;
  now(): number;
}

export type LoadResult = { status: 'ok'; model: GovBriefModel } | { status: 'not_found' } | { status: 'unavailable' };

const errorClass = (err: unknown): string => (err as { name?: string })?.name || (err as object)?.constructor?.name || 'UnknownError';

function log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, errClass?: string): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event,
    outcome: level === 'info' ? 'success' : 'failure', ...(errClass ? { error_class: errClass } : {}), context }));
}

async function orNull<T>(source: string, projectId: string, read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch (err) {
    log('warn', 'gov_brief_source_failed', { source, project: projectId, message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass(err));
    return null;
  }
}

/** Map with at most `limit` reads in flight, results in input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const at = i++; out[at] = await fn(items[at]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** The turn inputs for one contract: needs split into Ali's and the team's, the work tabs, and the approval chain if present. */
async function turnInput(who: BoardIdentity, line: GovContractLine, deps: BriefDeps, decided: Map<string, Decided> | null): Promise<TurnInput> {
  const id = line.deliveryProjectId!;
  const [all, tabs, approval] = await Promise.all([
    orNull('needs_all', id, () => deps.needs(who, id, true)),
    orNull('work_tabs', id, () => deps.tabs(id)),
    deps.approval ? orNull('approvals', id, () => deps.approval!(id)) : Promise.resolve(null),
  ]);
  const ali = all ? all.filter((n) => deps.isAliNeed(n)).length : null;
  return { stage: line.stage, interns: line.interns.map((x) => x.name), deciding: decided ? line.stage !== 'passed' && !decided.get(id) : null,
    approval, aliNeeds: ali, teamNeeds: all && ali != null ? all.length - ali : null, tabs };
}

/** The intern Brief: ONLY the caller's own assigned contracts. */
async function internBrief(who: BoardIdentity, deps: BriefDeps): Promise<GovBriefModel> {
  const lines = (await deps.contracts(who)).filter((l) => l.deliveryProjectId && who.govProjects.includes(l.deliveryProjectId));
  const mine = new Set(await deps.assigned(who.email, lines.map((l) => l.deliveryProjectId!)));
  const own = lines.filter((l) => mine.has(l.deliveryProjectId!));
  const decided = own.length ? await deps.decided(own.map((l) => l.deliveryProjectId!)) : new Map<string, Decided>();
  const rows = await mapLimit(own, READ_LIMIT, async (line) => ({
    line, turn: await turnInput(who, line, deps, decided),
    openNeeds: await orNull('needs_visible', line.deliveryProjectId!, async () => (await deps.needs(who, line.deliveryProjectId!, false)).length),
  }));
  return buildInternBrief(who.name || who.email, rows, deps.now());
}

async function aliBrief(who: BoardIdentity, deps: BriefDeps): Promise<GovBriefModel> {
  const now = deps.now();
  const lines = (await deps.contracts(who)).filter((l) => l.deliveryProjectId && l.stage !== 'passed');
  const ids = lines.map((l) => l.deliveryProjectId!);
  const [decided, packages, bids] = await Promise.all([
    ids.length ? deps.decided(ids) : Promise.resolve(new Map<string, Decided>()),
    orNull('gold_packages', 'all', () => deps.goldPackages(lines, now)),
    orNull('vetted_bids', 'all', () => deps.vetted()),
  ]);
  const contracts = await mapLimit(lines, READ_LIMIT, async (line) => {
    const all = await orNull('needs_all', line.deliveryProjectId!, () => deps.needs(who, line.deliveryProjectId!, true));
    return { line, deciding: decided ? !decided.get(line.deliveryProjectId!) : null, aliNeeds: all ? all.filter((n) => deps.isAliNeed(n)).length : null };
  });
  return buildAliBrief({ contracts, packages: packages ?? [], bids: bids ?? [] }, now);
}

async function contractBrief(who: BoardIdentity, projectId: string, deps: BriefDeps): Promise<LoadResult> {
  const brief = await deps.contractBrief(who, projectId);
  if (!brief) return { status: 'not_found' };
  const line = (await deps.contracts(who)).find((l) => l.deliveryProjectId === projectId);
  const decided = await deps.decided([projectId]);
  const base: GovContractLine = line ?? { key: '', title: brief.title, agency: brief.agency, stage: brief.stage as GovContractLine['stage'], closeDate: brief.closeDate,
    daysLeft: brief.daysLeft, buildPct: null, verified: null, total: null, interns: brief.interns.map((name) => ({ name })), deliveryProjectId: projectId, updatedAt: null };
  return { status: 'ok', model: buildContractBrief(brief, await turnInput(who, base, deps, decided), deps.now()) };
}

/** The brief of this kind for this person. Access was checked by the route; scope is enforced here. */
export async function loadGovBriefModel(kind: BriefKind, who: BoardIdentity, projectId: string | null, deps?: BriefDeps): Promise<LoadResult> {
  const d = deps ?? await defaultBriefDeps();
  const started = Date.now();
  let out: LoadResult;
  if (kind === 'intern') out = { status: 'ok', model: await internBrief(who, d) };
  else if (kind === 'ali') out = { status: 'ok', model: await aliBrief(who, d) };
  else if (kind === 'sharath') {
    const s = await d.section(who);
    out = s ? { status: 'ok', model: buildSharathBrief(s, d.now()) } : { status: 'unavailable' };
  } else out = await contractBrief(who, String(projectId), d);
  log('info', 'gov_brief_built', { kind, status: out.status, duration_ms: Date.now() - started });
  return out;
}

// ---------------------------------------------------------------- the GV2.3 approval chain, if present

let approvalReader: Promise<ApprovalReader | null> | null = null;

/**
 * GV2.3 merge point (done): factory/govApprovalsService.ts
 * exporting `whoseTurnFor(projectId): Promise<{ who: 'intern' | 'sharath' | 'ali'; what: string } | null>`. When that module
 * is present it is used; when it is absent (MODULE_NOT_FOUND) whose turn is derived. Any other load error is logged, not hidden.
 */
export async function optionalApprovalReader(load: (m: string) => Promise<unknown> = (m) => import(m)): Promise<ApprovalReader | null> {
  try {
    const mod = (await load('../factory/govApprovalsService')) as { whoseTurnFor?: unknown };
    if (typeof mod?.whoseTurnFor === 'function') return mod.whoseTurnFor as ApprovalReader;
    log('warn', 'gov_brief_approvals_reader_shape', { reason: 'govApprovals has no whoseTurnFor; deriving whose turn' }, 'ContractViolation');
    return null;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'MODULE_NOT_FOUND' || /Cannot find module/.test(String((err as Error)?.message))) {
      log('info', 'gov_brief_approvals_reader_absent', { reason: 'GV2.3 not merged; deriving whose turn from work tabs and needs' });
    } else {
      log('error', 'gov_brief_approvals_reader_failed', { message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass(err));
    }
    return null;
  }
}

/** Production deps (dynamic imports keep the model graph out of unit tests). */
export async function defaultBriefDeps(): Promise<BriefDeps> {
  if (!approvalReader) approvalReader = optionalApprovalReader();
  const { isPricingNeed } = await import('../factory/proposal/aggregateNeeds');
  const { isApproverNeed } = await import('./boardGovBrief');
  return {
    contracts: async (who) => (await (await import('./boardGovService')).govContractsFor(who)).contracts,
    assigned: async (email, ids) => (await import('./govAssigned')).assignedGovProjects(email, ids),
    needs: async (who, projectId, all) => (await (await import('./boardGovWork')).needsFor(all ? { isApprover: true } : who, projectId)).needs as unknown as NeedLike[],
    isAliNeed: (n) => isApproverNeed(n, (x) => isPricingNeed(x as never)),
    tabs: async (projectId) => {
      const { contractSteps, openedTabs } = await import('./govWorkTabStore');
      const { computeWorkTabs } = await import('./govWorkTabs');
      const c = await contractSteps(projectId);
      return c ? computeWorkTabs({ projectId, title: c.title }, c.steps, await openedTabs(projectId)) : null;
    },
    decided: async (ids) => (await import('./boardGovDecision')).decidedSet(ids),
    approval: await approvalReader,
    section: async (who) => {
      const { buildGovSection } = await import('../factory/govSharathSection');
      const { sectionDeps } = await import('../factory/govSharathSectionData');
      return buildGovSection(sectionDeps({ email: who.email, sections: who.sections }));
    },
    goldPackages: async (lines, now) => {
      const { packagesAtReview, centralWeek } = await import('../factory/govSharathSection');
      const { sectionDeps } = await import('../factory/govSharathSectionData');
      const contracts = lines.map((l) => ({ deliveryProjectId: l.deliveryProjectId!, title: l.title, agency: l.agency, closeDate: l.closeDate, updatedAt: l.updatedAt }));
      if (!contracts.length) return [];
      const rows = await sectionDeps({ email: '', sections: [] }).packageDocs(contracts.map((c) => c.deliveryProjectId));
      return packagesAtReview(contracts, rows, centralWeek(now).from);
    },
    vetted: async () => (await import('./boardVettedBids')).vettedBids(),
    contractBrief: async (who, projectId) => (await import('./boardGovBrief')).loadGovBrief(who, projectId),
    now: () => Date.now(),
  };
}

/** Tests only. */
export function resetApprovalReader(): void { approvalReader = null; }
