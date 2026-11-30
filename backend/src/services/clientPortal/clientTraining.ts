/**
 * The client's AI training screen (EP3.2): the seat count staff set, who on their team is learning (from the existing
 * training roster: rung, readiness, streak), invites waiting for Colaberry's approval, and the link into the training.
 * Seats and invites are read through the wall; learners come from the company's own roster (the company comes from the
 * session). "Seats used" is exactly the number of learners listed.
 */
import type { Model } from 'sequelize';
import { ClientTraining, ClientTrainingInvite } from '../../models';
import { clientRead, clientFindOne } from './clientPortalReads';
import type { PortalRole } from './clientPortalAccess';
import { TRAINING_URL } from './trainingShared';

export interface ClientTrainingScreen {
  seats: number; seatsUsed: number;
  learners: Array<{ name: string; rung: string; readiness: number; streak: number }>;
  waiting: Array<{ id: string; email: string; requestedAt: string }>;
  canInvite: boolean; trainingUrl: string;
}

const v = (m: Model, k: string) => m.get(k) as never;

export async function clientTrainingScreen(orgId: string, role: PortalRole): Promise<ClientTrainingScreen> {
  const { getRoster } = await import('../orgService');
  const [row, roster, waiting] = await Promise.all([
    clientFindOne(ClientTraining, orgId),
    getRoster(orgId),
    clientRead(ClientTrainingInvite, orgId, { status: 'pending' }, { order: [['created_at', 'ASC']] }),
  ]);
  const learners = roster.map((r) => ({ name: r.name, rung: r.band_rung, readiness: r.readiness, streak: r.streak }));
  return {
    seats: row ? Number(v(row, 'seats')) : 0,
    seatsUsed: learners.length,
    learners,
    waiting: waiting.map((w) => ({ id: v(w, 'id'), email: v(w, 'email'), requestedAt: new Date(v(w, 'created_at')).toISOString() })),
    canInvite: role === 'admin',
    trainingUrl: TRAINING_URL,
  };
}
