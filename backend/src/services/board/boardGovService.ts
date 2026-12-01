import { listGovContractsFor } from '../factory/govContractsList';
import type { GovPipelineCard } from '../factory/govPipeline';
import type { BoardIdentity } from './boardIdentity';

/**
 * The Gov Contracts section of the Tab Board's Enterprise tab: one line per contract the person may see.
 *
 * Scope comes from listGovContractsFor, the same function the admin list uses: holders of 'program' (Ali, admins) see
 * every pursuit; everyone else sees only the delivery projects they are an ACTIVE member of (an intern, Sharath). It is
 * NOT the admin cockpit, which is not row-scoped and carries pricing: this returns a fixed set of fields, none of them
 * money, and interns' emails only to approvers. Read only.
 */
export interface GovContractLine {
  key: string;
  title: string;
  agency: string | null;
  stage: GovPipelineCard['stage'];
  closeDate: string | null;
  daysLeft: number | null;
  buildPct: number | null;
  verified: number | null;
  total: number | null;
  interns: Array<{ name: string; email?: string }>;
  deliveryProjectId: string | null;
  updatedAt: string | null;
}

const DAY = 86400e3;

export function lineFor(c: GovPipelineCard, showEmails: boolean, now = Date.now()): GovContractLine {
  const close = c.closeDate ? Date.parse(c.closeDate) : NaN;
  return {
    key: c.key,
    title: c.title || c.build?.studentProjectName || 'Untitled pursuit',
    agency: c.agency,
    stage: c.stage,
    closeDate: c.closeDate,
    daysLeft: Number.isFinite(close) ? Math.ceil((close - now) / DAY) : null,
    buildPct: c.build ? c.build.pct : null,
    verified: c.build ? c.build.verified : null,
    total: c.build ? c.build.total : null,
    interns: c.assignedInterns.map((i) => (showEmails && i.email ? { name: i.name, email: i.email } : { name: i.name })),
    deliveryProjectId: c.deliveryProjectId,
    updatedAt: c.updatedAt,
  };
}

export async function govContractsFor(who: BoardIdentity, list = listGovContractsFor, now = Date.now()):
  Promise<{ scope: 'all' | 'member' | 'none'; contracts: GovContractLine[] }> {
  if (!who.known || (!who.sections.includes('gov_contracts') && !who.govMember)) return { scope: 'none', contracts: [] };
  const res = await list({ email: who.email, sections: who.sections });
  if (!res) return { scope: 'none', contracts: [] };
  const cards = res.projects as GovPipelineCard[];
  const contracts = cards.filter((c) => c.stage !== 'passed').map((c) => lineFor(c, who.isApprover, now))
    .sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
  return { scope: res.scope, contracts };
}
