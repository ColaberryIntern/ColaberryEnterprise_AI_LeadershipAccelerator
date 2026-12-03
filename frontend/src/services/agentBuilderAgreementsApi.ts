import api from '../utils/api';

// Agent workspace R4 (2026-12-03). The Overview's builder strip.
//
// Every field is a real row from agent_domain_projects or agent_domain_change_requests. Nothing is
// derived, generated or inferred, and the intern's own email (requested_by_identity on a change
// request) is never sent to the browser at all. See the backend service header for why the builder
// NAME is gated separately from the rest of this payload.

export type BuilderNameVisibility = 'none' | 'withheld' | 'shown';
export type DomainLinkState = 'linked' | 'not_linked' | 'ambiguous';

export interface AgreementCounts {
  submitted: number;
  approved: number;
  declined: number;
  withdrawn: number;
}

export interface ApprovedAgreement {
  title: string;
  approvedBy: string;
  approvedAt: string;
}

export interface OpenRequest {
  title: string;
  requestedAt: string;
}

export interface AgentBuilderAgreements {
  agentId: string;
  linkState: DomainLinkState;
  domainKey: string | null;
  builderState: string | null;
  builderName: string | null;
  builderNameVisibility: BuilderNameVisibility;
  counts: AgreementCounts;
  latestApproved: ApprovedAgreement | null;
  openRequests: OpenRequest[];
}

export async function getAgentBuilderAgreements(agentId: string): Promise<AgentBuilderAgreements> {
  const res = await api.get<AgentBuilderAgreements>(`/api/admin/agents/${agentId}/builder-agreements`);
  return res.data;
}
