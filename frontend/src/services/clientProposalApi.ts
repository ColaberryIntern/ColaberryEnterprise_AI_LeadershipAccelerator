import portalApi from '../utils/portalApi';

/**
 * EP2.2 Proposal room, client side. The company and the person always come from the signed-in session on the
 * server; nothing here sends a company id. A question carries a key so a double click asks once; accepting sends the
 * version the page showed, so a version published meanwhile is never accepted by mistake.
 */
export interface ProposalThread {
  id: string; section: string; body: string; author: string; at: string; version?: number;
  replies: Array<{ id: string; body: string; author: string; byClient: boolean; at: string }>;
}
export interface ClientProposalView {
  id: string; version: number; title: string; summary: string | null; sections: string[];
  documents: Array<{ fileId: string; label: string; name: string }>;
  comments: ProposalThread[];
  acceptance: { signerName: string; signerTitle: string; acceptedAt: string } | null;
}
export interface ClientProposalScreen { proposal: ClientProposalView | null; history: Array<{ version: number; at: string }>; canComment: boolean; canAccept: boolean }

const P = '/api/portal/client/proposal';

export async function getProposal(): Promise<ClientProposalScreen> {
  const { data } = await portalApi.get<ClientProposalScreen>(P);
  return { proposal: data?.proposal ?? null, history: Array.isArray(data?.history) ? data.history : [], canComment: data?.canComment === true, canAccept: data?.canAccept === true };
}

export async function askAboutSection(proposalId: string, section: string, body: string, clientKey: string): Promise<void> {
  await portalApi.post(`${P}/${encodeURIComponent(proposalId)}/comments`, { section, body, clientKey });
}

export async function acceptProposal(proposalId: string, signerName: string, signerTitle: string, version: number): Promise<void> {
  await portalApi.post(`${P}/${encodeURIComponent(proposalId)}/accept`, { signerName, signerTitle, version });
}
