import portalApi from '../utils/portalApi';

/**
 * EP3.2 AI training, client side. The company and the person come from the signed-in session on the server. An invite
 * carries a key (a double click is one invite); past the seat count it waits for Colaberry's approval.
 */
export interface ClientTrainingScreen {
  seats: number; seatsUsed: number;
  learners: Array<{ name: string; rung: string; readiness: number; streak: number }>;
  waiting: Array<{ id: string; email: string; requestedAt: string }>;
  canInvite: boolean; trainingUrl: string;
}

const T = '/api/portal/client/training';

export async function getTraining(): Promise<ClientTrainingScreen> {
  const { data } = await portalApi.get<ClientTrainingScreen>(T);
  return {
    seats: Number(data?.seats ?? 0), seatsUsed: Number(data?.seatsUsed ?? 0),
    learners: Array.isArray(data?.learners) ? data.learners : [], waiting: Array.isArray(data?.waiting) ? data.waiting : [],
    canInvite: data?.canInvite === true, trainingUrl: typeof data?.trainingUrl === 'string' && data.trainingUrl.startsWith('/') ? data.trainingUrl : '/portal/today',
  };
}

export async function inviteToTraining(email: string, clientKey: string): Promise<{ status: 'sent' | 'pending'; reason?: 'no_seat' | 'send_failed' }> {
  const { data } = await portalApi.post<{ status: 'sent' | 'pending'; reason?: 'no_seat' | 'send_failed' }>(`${T}/invites`, { email, clientKey });
  return { status: data.status, ...(data.reason ? { reason: data.reason } : {}) };
}
