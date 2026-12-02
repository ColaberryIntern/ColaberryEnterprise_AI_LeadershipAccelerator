import { listGovContractsFor } from '../factory/govContractsList';
import type { GovPipelineCard } from '../factory/govPipeline';
import type { BoardIdentity } from './boardIdentity';

/**
 * The Gov Contracts section of the Tab Board's Enterprise tab: one line per contract the person may see.
 *
 * Scope comes from listGovContractsFor, the same function the admin list uses: holders of 'program' (Ali, admins) see
 * every pursuit, and so does the gov team (v1.40.0, govTeam.ts: broad scope for this read); everyone else sees only the delivery
 * projects they are an ACTIVE member of (an intern). It is
 * NOT the admin cockpit, which is not row-scoped and carries pricing: this returns a fixed set of fields, none of them
 * money, and interns' emails only to approvers and the gov team (who share the contract's Basecamp list with them). Read only.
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
  // v1.40.0: the gov team sees EVERY live contract, as an approver does. The list's broad scope is keyed on `program`, so it is
  // passed for this read only (the person's own sections are unchanged).
  const team = who.isApprover || !!who.govTeam;
  const res = await list({ email: who.email, sections: team && !who.sections.includes('program') ? [...who.sections, 'program'] : who.sections });
  if (!res) return { scope: 'none', contracts: [] };
  const cards = res.projects as GovPipelineCard[];
  const contracts = cards.filter((c) => c.stage !== 'passed').map((c) => lineFor(c, team, now))
    .sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
  return { scope: res.scope, contracts };
}
