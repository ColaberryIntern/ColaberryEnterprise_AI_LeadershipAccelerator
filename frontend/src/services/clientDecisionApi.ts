import portalApi from '../utils/portalApi';

/**
 * EP2.4 Decision log, client side. The company and the person always come from the signed-in session on the server.
 * The first answer stands: answering a decision someone already answered comes back as a 409.
 */
export interface ClientDecisionView { id: string; question: string; context: string | null; askedAt: string | null; answer: 'yes' | 'no' | null; answeredBy: string | null; answeredAt: string | null }
export interface ClientDecisionScreen { waiting: ClientDecisionView[]; log: ClientDecisionView[]; canAnswer: boolean }

const D = '/api/portal/client/decisions';

export async function getDecisions(): Promise<ClientDecisionScreen> {
  const { data } = await portalApi.get<ClientDecisionScreen>(D);
  return { waiting: Array.isArray(data?.waiting) ? data.waiting : [], log: Array.isArray(data?.log) ? data.log : [], canAnswer: data?.canAnswer === true };
}

export async function answerDecision(id: string, answer: 'yes' | 'no'): Promise<void> {
  await portalApi.post(`${D}/${encodeURIComponent(id)}/answer`, { answer });
}
