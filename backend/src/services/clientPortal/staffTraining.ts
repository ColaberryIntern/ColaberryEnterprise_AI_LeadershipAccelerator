/**
 * Staff side of AI training seats (EP3.2, M0 Q6): /api/admin/enterprise-clients/:id/portal/training.
 * Staff set the seat count (shown to the client from then on), see every invite, and approve or decline the ones
 * waiting. Approval flips pending -> sent in ONE conditional update, so approving twice (two staff, a double click, a
 * retry) sends once: only the call that flipped the row sends. A failed send puts it back to pending (503).
 */
import { z } from 'zod';
import { QueryTypes, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientTrainingInvite, Organization } from '../../models';
import { staffRead } from './clientPortalReads';
import { TrainingRefused, sendTrainingInvite, logTraining } from './trainingShared';

export const seatsBody = z.object({ seats: z.number().int().min(0).max(10_000) }).strict();

const v = (m: Model, k: string) => m.get(k) as never;

export async function staffTraining(orgId: string): Promise<{ seats: number; seatsUsed: number; invites: Array<{ id: string; email: string; status: string; requestedAt: string; sentAt: string | null }> }> {
  const { getRoster } = await import('../orgService');
  const [[seatRow], roster, invites] = await Promise.all([
    sequelize.query<{ seats: number }>('SELECT seats FROM client_training WHERE org_id = :orgId', { type: QueryTypes.SELECT, replacements: { orgId } }),
    getRoster(orgId),
    staffRead(ClientTrainingInvite, orgId, {}, { order: [['created_at', 'DESC']] }),
  ]);
  return {
    seats: Number(seatRow?.seats ?? 0), seatsUsed: roster.length,
    invites: invites.map((i) => ({ id: v(i, 'id'), email: v(i, 'email'), status: v(i, 'status'), requestedAt: new Date(v(i, 'created_at')).toISOString(), sentAt: i.get('sent_at') ? new Date(v(i, 'sent_at')).toISOString() : null })),
  };
}

/** Upsert the company's one seat row; visible to the client from now on. */
export async function setSeats(orgId: string, seats: number): Promise<{ seats: number }> {
  await sequelize.query(
    `INSERT INTO client_training (org_id, client_visible, seats) VALUES (:orgId, true, :seats)
     ON CONFLICT (org_id) DO UPDATE SET seats = EXCLUDED.seats, client_visible = true, updated_at = NOW()`,
    { replacements: { orgId, seats } },
  );
  return { seats };
}

export async function approveInvite(orgId: string, id: string, adminId: string | null): Promise<{ sent: boolean; status: string }> {
  const flipped = await sequelize.query<{ email: string; portal_role: 'contributor' | 'viewer' }>(
    `UPDATE client_training_invites SET status = 'sent', sent_at = NOW(), decided_by_admin_id = :adminId, updated_at = NOW()
     WHERE id = :id AND org_id = :orgId AND status = 'pending' RETURNING email, portal_role`,
    { type: QueryTypes.SELECT, replacements: { id, orgId, adminId } },
  );
  if (!flipped.length) {
    const row = await ClientTrainingInvite.findOne({ where: { id, org_id: orgId } });
    if (!row) throw new TrainingRefused('Invite not found', 404);
    return { sent: false, status: v(row, 'status') }; // already sent or declined: nothing more is sent
  }
  const org = await Organization.findByPk(orgId, { attributes: ['owner_enrollment_id'] });
  const inviter = (org?.get('owner_enrollment_id') as string | null) || null;
  try {
    if (!inviter) throw new Error('This client has no account owner to send the invite from');
    await sendTrainingInvite(orgId, inviter, flipped[0].email, flipped[0].portal_role);
    logTraining('client_training_invite_approved', 'success', { org_id: orgId, invite_id: id });
    return { sent: true, status: 'sent' };
  } catch (err) {
    await ClientTrainingInvite.update({ status: 'pending', sent_at: null, updated_at: new Date() }, { where: { id, org_id: orgId, status: 'sent' } });
    logTraining('client_training_invite_approve_failed', 'failure', { org_id: orgId, invite_id: id, message: String((err as Error)?.message || err).slice(0, 200) }, (err as Error)?.name || 'UpstreamUnavailable');
    throw new TrainingRefused('The invite could not be sent. It is still waiting; try again.', 503);
  }
}

export async function declineInvite(orgId: string, id: string, adminId: string | null): Promise<{ status: string }> {
  const [n] = await ClientTrainingInvite.update({ status: 'declined', decided_by_admin_id: adminId, updated_at: new Date() }, { where: { id, org_id: orgId, status: 'pending' } });
  if (n === 0) {
    const row = await ClientTrainingInvite.findOne({ where: { id, org_id: orgId } });
    if (!row) throw new TrainingRefused('Invite not found', 404);
    return { status: v(row, 'status') };
  }
  return { status: 'declined' };
}
