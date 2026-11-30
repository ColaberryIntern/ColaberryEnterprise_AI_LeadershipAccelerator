/**
 * AI training, the client's one write (EP3.2, M0 Q6): a portal admin invites a colleague to the training.
 *
 * Under a per-company advisory lock (so two admins inviting at the last seat cannot both take it), inside one
 * transaction: someone already learning is a 409; a free seat makes the invite 'sent', otherwise it waits as 'pending'
 * for Colaberry's approval and NO email goes out. Keyed (a double click is one invite) and unique per email. The email
 * is sent after the transaction commits; if sending fails the invite goes back to 'pending' (staff can approve it again).
 */
import { z } from 'zod';
import { QueryTypes, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientTrainingInvite } from '../../models';
import { TrainingRefused, normEmail, hasFreeSeat, sendTrainingInvite, logTraining } from './trainingShared';

export const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), clientKey: z.string().trim().min(1).max(64) }).strict();

type Decision = { id: string; status: 'sent' | 'pending'; created: boolean };

async function decide(orgId: string, me: string, email: string, clientKey: string): Promise<Decision> {
  return sequelize.transaction(async (t) => {
    const q = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements, transaction: t });
    await q('SELECT pg_advisory_xact_lock(hashtext(:orgId)) AS locked', { orgId });
    const [replay] = await q<{ id: string; status: 'sent' | 'pending' }>('SELECT id, status FROM client_training_invites WHERE org_id = :orgId AND client_key = :clientKey', { orgId, clientKey });
    if (replay) return { ...replay, created: false };
    const roster = (await q<{ email: string }>('SELECT lower(email) AS email FROM org_members WHERE org_id = :orgId', { orgId })).map((r) => r.email);
    if (roster.includes(email)) throw new TrainingRefused('That colleague is already learning', 409);
    const [seatRow] = await q<{ seats: number }>('SELECT seats FROM client_training WHERE org_id = :orgId', { orgId });
    const [{ n }] = await q<{ n: string }>(
      `SELECT COUNT(*) AS n FROM client_training_invites WHERE org_id = :orgId AND status = 'sent'
         AND lower(email) NOT IN (SELECT lower(email) FROM org_members WHERE org_id = :orgId)`, { orgId },
    );
    const status = hasFreeSeat(Number(seatRow?.seats ?? 0), roster.length, Number(n)) ? 'sent' : 'pending';
    const [row] = await q<{ id: string }>(
      `INSERT INTO client_training_invites (org_id, client_visible, client_key, email, status, requested_by_enrollment_id, sent_at)
       VALUES (:orgId, true, :clientKey, :email, :status, :me, ${status === 'sent' ? 'NOW()' : 'NULL'}) RETURNING id`,
      { orgId, clientKey, email, status, me },
    );
    return { id: row.id, status, created: true };
  });
}

export async function requestTrainingInvite(orgId: string, me: string, input: z.infer<typeof inviteSchema>): Promise<{ status: 'sent' | 'pending'; created: boolean }> {
  const email = normEmail(input.email);
  let d: Decision;
  try {
    d = await decide(orgId, me, email, input.clientKey);
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new TrainingRefused('That colleague has already been invited', 409);
    throw err;
  }
  if (!d.created || d.status !== 'sent') return { status: d.status, created: d.created };
  try {
    await sendTrainingInvite(orgId, me, email);
    logTraining('client_training_invite_sent', 'success', { org_id: orgId, invite_id: d.id });
    return { status: 'sent', created: true };
  } catch (err) {
    // Put it back in Colaberry's queue rather than claim it was sent; no automatic retry.
    await ClientTrainingInvite.update({ status: 'pending', sent_at: null, updated_at: new Date() }, { where: { id: d.id, org_id: orgId, status: 'sent' } });
    logTraining('client_training_invite_send_failed', 'failure', { org_id: orgId, invite_id: d.id, message: String((err as Error)?.message || err).slice(0, 200) }, (err as Error)?.name || 'UpstreamUnavailable');
    return { status: 'pending', created: true };
  }
}
