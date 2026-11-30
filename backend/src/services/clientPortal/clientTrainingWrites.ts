/**
 * The ONE way a client brings a colleague in (EP3.2, M0 Q6): both the AI training invite and the Team and access invite
 * (EP1.7) go through `inviteThroughSeats`, because every person invited joins the training roster and takes a seat
 * (EP3.2 verifier: the Team invite used to skip the seat check entirely).
 *
 * Under a per-company advisory lock (so two admins inviting at the last seat cannot both take it), inside one
 * transaction: someone already on the team is a 409; a free seat makes the invite 'sent', otherwise it waits as
 * 'pending' for Colaberry's approval and NO email goes out. Keyed (a double click is one invite) and unique per email.
 * The invited portal role is stored, so an approval later sends the role that was asked for.
 *
 * Sending happens after the transaction commits. If it throws (account or roster creation failed) the invite goes back
 * to 'pending' and the caller is told why (`reason: 'send_failed'`). A mail-server failure is NOT seen here:
 * orgService.inviteMembers logs it as non-fatal and the invite stays 'sent' (its sign-in link can be re-sent from the
 * Enterprise Client page). No automatic retry anywhere.
 */
import { z } from 'zod';
import { QueryTypes, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientTrainingInvite } from '../../models';
import { TrainingRefused, normEmail, hasFreeSeat, sendTrainingInvite, logTraining, type InviteRole } from './trainingShared';

export const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), clientKey: z.string().trim().min(1).max(64) }).strict();

export type SeatDecision = { id: string; status: 'sent' | 'pending' | 'declined'; created: boolean };
export type InviteOutcome = { status: 'sent' | 'pending'; created: boolean; reason?: 'no_seat' | 'send_failed' };

/** The locked decision alone (exported for the Postgres race test): sent if a seat is free, else pending. */
export async function decideSeat(orgId: string, me: string, email: string, clientKey: string, role: InviteRole): Promise<SeatDecision> {
  return sequelize.transaction(async (t) => {
    const q = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements, transaction: t });
    await q('SELECT pg_advisory_xact_lock(hashtext(:orgId)) AS locked', { orgId });
    const [replay] = await q<{ id: string; status: 'sent' | 'pending' | 'declined' }>('SELECT id, status FROM client_training_invites WHERE org_id = :orgId AND client_key = :clientKey', { orgId, clientKey });
    if (replay) return { ...replay, created: false };
    const roster = (await q<{ email: string }>('SELECT lower(email) AS email FROM org_members WHERE org_id = :orgId', { orgId })).map((r) => r.email);
    if (roster.includes(email)) throw new TrainingRefused('That colleague is already on your team', 409);
    const [seatRow] = await q<{ seats: number }>('SELECT seats FROM client_training WHERE org_id = :orgId', { orgId });
    // Sent invites whose person is already on the roster are counted once (as a learner), never twice.
    const [{ n }] = await q<{ n: string }>(
      `SELECT COUNT(*) AS n FROM client_training_invites WHERE org_id = :orgId AND status = 'sent'
         AND lower(email) NOT IN (SELECT lower(email) FROM org_members WHERE org_id = :orgId)`, { orgId },
    );
    const status = hasFreeSeat(Number(seatRow?.seats ?? 0), roster.length, Number(n)) ? 'sent' : 'pending';
    const [row] = await q<{ id: string }>(
      `INSERT INTO client_training_invites (org_id, client_visible, client_key, email, portal_role, status, requested_by_enrollment_id, sent_at)
       VALUES (:orgId, true, :clientKey, :email, :role, :status, :me, ${status === 'sent' ? 'NOW()' : 'NULL'}) RETURNING id`,
      { orgId, clientKey, email, role, status, me },
    );
    return { id: row.id, status, created: true };
  });
}

export async function inviteThroughSeats(orgId: string, me: string, input: { email: string; role: InviteRole; clientKey: string }): Promise<InviteOutcome> {
  const email = normEmail(input.email);
  let d: SeatDecision;
  try {
    d = await decideSeat(orgId, me, email, input.clientKey, input.role);
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new TrainingRefused('That colleague has already been invited', 409);
    throw err;
  }
  // A replay of an invite Colaberry declined must not read as sent (EP3.2 verifier): say what happened instead.
  if (d.status === 'declined') throw new TrainingRefused('Colaberry declined a seat for that colleague. Ask your Colaberry team.', 409);
  if (!d.created) return { status: d.status, created: false };
  if (d.status === 'pending') return { status: 'pending', created: true, reason: 'no_seat' };
  try {
    await sendTrainingInvite(orgId, me, email, input.role);
    logTraining('client_invite_sent', 'success', { org_id: orgId, invite_id: d.id });
    return { status: 'sent', created: true };
  } catch (err) {
    // Put it back in Colaberry's queue rather than claim it was sent; no automatic retry.
    await ClientTrainingInvite.update({ status: 'pending', sent_at: null, updated_at: new Date() }, { where: { id: d.id, org_id: orgId, status: 'sent' } });
    logTraining('client_invite_send_failed', 'failure', { org_id: orgId, invite_id: d.id, message: String((err as Error)?.message || err).slice(0, 200) }, (err as Error)?.name || 'UpstreamUnavailable');
    return { status: 'pending', created: true, reason: 'send_failed' };
  }
}

/** AI training screen invite: a training learner who can read the portal (viewer). */
export function requestTrainingInvite(orgId: string, me: string, input: z.infer<typeof inviteSchema>): Promise<InviteOutcome> {
  return inviteThroughSeats(orgId, me, { email: input.email, role: 'viewer', clientKey: input.clientKey });
}
