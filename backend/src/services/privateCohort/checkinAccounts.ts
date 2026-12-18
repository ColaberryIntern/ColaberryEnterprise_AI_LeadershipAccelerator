/**
 * checkinAccounts.ts: a cohort that opts in gives everyone who checks in to a class a real account.
 *
 * Opt-in lives on the cohort, in `settings_json.checkin_accounts`. Every other class keeps today's
 * check-in: name and email, no account, no message.
 *
 * What a check-in does in an opted-in cohort:
 *  1. one active, full-access enrollment in the class's cohort (seat funded by the organization, so
 *     amount_paid stays 0 and it is never counted as money received);
 *  2. one email per class with a link back to the class page and how to start the training.
 *
 * Failure modes handled:
 *  - the same person twice, or twice at once (the page re-posts every minute before class): an
 *    advisory lock per (cohort, email) plus a lookup, and the send-once ledger for the email;
 *  - someone who already has full access elsewhere (staff, an existing student): no second account,
 *    the email points at the one they have;
 *  - a withdrawn or suspended member of this cohort: stays that way, no account and no email;
 *  - the link being passed around: `max_seats` caps how many accounts can be made;
 *  - the database or mail failing: logged, and the person is still let into the class.
 * Not handled: a mistyped address. The email goes nowhere and they check in again.
 *
 * Typing an address never signs anybody in. The sign-in link goes only to that mailbox.
 */
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { log } from './log';

const SettingsSchema = z.object({
  enabled: z.literal(true),
  /** Goes on the enrollment, which requires a company. */
  company: z.string().trim().min(1).max(255),
});
export type CheckinAccountSettings = z.infer<typeof SettingsSchema>;

/** The cohort's check-in account settings, or null when it has not opted in. */
export function readCheckinAccountSettings(settingsJson: unknown): CheckinAccountSettings | null {
  const raw = (settingsJson as { checkin_accounts?: unknown } | null | undefined)?.checkin_accounts;
  const parsed = SettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export type CheckinAccountOutcome = 'created' | 'member' | 'elsewhere' | 'inactive' | 'full';
export interface CheckinAccount { outcome: CheckinAccountOutcome; enrollmentId: string | null }

/** Find or create this person's account for the cohort. Safe to call any number of times. */
export async function ensureCheckinAccount(
  cohort: { id: string; max_seats?: number | null }, settings: CheckinAccountSettings, name: string, rawEmail: string,
): Promise<CheckinAccount> {
  const email = rawEmail.trim().toLowerCase();
  const { sequelize } = await import('../../config/database');
  const { Enrollment, CommunityMember } = await import('../../models');
  const { recountCohortSeats } = await import('../cohortSeatCounter');

  const result = await sequelize.transaction(async (t): Promise<CheckinAccount> => {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', {
      replacements: { k: `checkin-account:${cohort.id}:${email}` }, type: QueryTypes.SELECT, transaction: t,
    });
    const { where, fn, col } = await import('sequelize');
    const rows = await Enrollment.findAll({
      where: where(fn('LOWER', col('Enrollment.email')), email),
      include: [{ model: CommunityMember, as: 'communityMember', attributes: ['mgmt_role'], required: false }],
      transaction: t,
    });
    const here = rows.find((e) => e.cohort_id === cohort.id);
    if (here) {
      if (here.status !== 'active') return { outcome: 'inactive', enrollmentId: null };
      if (here.portal_enabled !== true || here.payment_status !== 'paid') {
        await here.update({ portal_enabled: true, payment_status: 'paid' }, { transaction: t });
      }
      return { outcome: 'member', enrollmentId: here.id };
    }
    const elsewhere = rows.find((e) => e.status === 'active' && e.portal_enabled === true
      && (e.payment_status === 'paid' || !!(e as { communityMember?: { mgmt_role?: string | null } }).communityMember?.mgmt_role));
    if (elsewhere) return { outcome: 'elsewhere', enrollmentId: elsewhere.id };

    const taken = await Enrollment.count({ where: { cohort_id: cohort.id, status: 'active' }, transaction: t });
    if (taken >= Number(cohort.max_seats ?? 0)) return { outcome: 'full', enrollmentId: null };

    const created = await Enrollment.create({
      full_name: name.trim().slice(0, 255), email, company: settings.company, cohort_id: cohort.id,
      payment_status: 'paid', payment_method: 'invoice', amount_paid: 0, status: 'active', tier: 'member',
      enrollment_type: 'standard', portal_enabled: true, enrolled_at: new Date(),
      notes: 'Account made automatically at class check-in. Seat funded by the organization; no payment was taken.',
    }, { transaction: t });
    return { outcome: 'created', enrollmentId: created.id };
  });

  if (result.outcome === 'created') await recountCohortSeats([cohort.id]);
  if (result.outcome !== 'member') {
    log(result.outcome === 'full' ? 'warn' : 'info', 'checkin_account', result.outcome, { cohort_id: cohort.id, enrollment_id: result.enrollmentId });
  }
  return result;
}

/**
 * The whole step for one check-in. Returns true when this person has, or is being sent, the email,
 * so the page can tell them to look for it. Never throws: a class check-in must not fail because of it.
 */
export async function provisionOnCheckin(
  session: { id: string; title: string; cohortId: string | null }, name: string, email: string,
): Promise<boolean> {
  if (!session.cohortId) return false;
  try {
    const { Cohort } = await import('../../models');
    const cohort = await Cohort.findByPk(session.cohortId, { attributes: ['id', 'name', 'max_seats', 'settings_json'] });
    const settings = readCheckinAccountSettings(cohort?.settings_json);
    if (!cohort || !settings) return false;
    const account = await ensureCheckinAccount(cohort, settings, name, email);
    if (!account.enrollmentId) return false;
    const { sendCheckinAccountEmail } = await import('./checkinAccountEmail');
    // Not awaited: the person is standing at the door. It logs its own failures.
    void sendCheckinAccountEmail({ enrollmentId: account.enrollmentId, sessionId: session.id, sessionTitle: session.title });
    return true;
  } catch (err) {
    log('error', 'checkin_account_failed', 'failure', { session_id: session.id, cohort_id: session.cohortId }, err);
    return false;
  }
}
