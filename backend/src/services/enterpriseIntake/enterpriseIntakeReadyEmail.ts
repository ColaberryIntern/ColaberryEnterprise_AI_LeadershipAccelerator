/**
 * enterpriseIntakeReadyEmail - tell the client once when their demo is ready (W50.2).
 *
 * Until now the build finished silently: the client saw it only if they happened to open /ai-project.
 * The 5-minute sweep now checks each recent build and, the first time it reads `ready`, emails the
 * client a sign-in link to their own account, where the live links are shown.
 *
 * WHAT IS EMAILED. A sign-in link (the owner enrollment's portal token, lands on /ai-project), never
 * the Command Center or demo link: those expire after 12 hours and are never stored or emailed
 * (enterpriseIntakeDemo). The token is reused when it has at least TOKEN_TTL_MS left, so the welcome
 * email's link keeps working; otherwise a fresh 7-day one is written, exactly like registerManager.
 *
 * WHO. Only intakes with a business account (org_id, W38) and a build started in the last
 * LOOKBACK_MS, so switching this on never writes to anyone whose build is old. Lost intakes are skipped.
 *
 * ONCE. An atomic claim on demo_ready_email_sent_at that also counts the attempt. Two sweeps, or a
 * sweep and a re-run, cannot both send.
 *
 * FAILURE.
 *   - Status lookup fails or is not `ready`: nothing is claimed; the next sweep looks again.
 *   - No owner enrollment: claimed and logged as a dead letter (`no_sign_in`); there is no one to sign in.
 *   - Send fails (SMTP, kill switch, dev guard): the claim is released, the attempt stays counted, and
 *     the next sweep retries. After MAX_READY_ATTEMPTS it is a dead letter, logged, never tried again.
 *     Recovery: clear demo_ready_email_sent_at and demo_ready_email_attempts on the row.
 *   - Not handled: a build that is ready but whose client already opened /ai-project still gets the email.
 */
import crypto from 'crypto';
import { Op } from 'sequelize';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import Organization from '../../models/Organization';
import Enrollment from '../../models/Enrollment';
import { env } from '../../config/env';
import { clientDemoView } from './enterpriseIntakeDemo';
import { sendDemoReady } from './enterpriseIntakeEmails';
import { isAutomatedSendBlocked, readAutomatedSendStop } from '../automatedSendStop';

export const MAX_READY_ATTEMPTS = 3;
export const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
export const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const READY_PER_SWEEP = 10;

export type ReadyResult = 'sent' | 'not_ready' | 'not_due' | 'claimed_elsewhere' | 'no_sign_in' | 'held' | 'failed';

const log = (event: string, outcome: 'success' | 'failure', context: Record<string, unknown>, error_class?: string) =>
  (outcome === 'failure' ? console.error : console.log)(JSON.stringify({
    timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'error' : 'info', service: 'enterprise-intake-ready-email',
    event, outcome, ...(error_class ? { error_class } : {}), context,
  }));

const messageOf = (err: unknown) => String((err as Error)?.message || err).slice(0, 200);

/** The sign-in link for the org's owner, reusing a live token with at least TOKEN_TTL_MS left. Null if there is no owner. */
export async function signInLinkFor(orgId: string, now = new Date()): Promise<string | null> {
  const org = await Organization.findByPk(orgId);
  if (!org?.owner_enrollment_id) return null;
  const enr = await Enrollment.findByPk(org.owner_enrollment_id);
  if (!enr) return null;
  // any: the Enrollment model's attribute type does not declare the portal_token columns (same cast as orgService).
  const row = enr as any;
  const expires = row.portal_token_expires_at ? new Date(row.portal_token_expires_at).getTime() : 0;
  let token: string = row.portal_token || '';
  if (!token || expires - now.getTime() < TOKEN_TTL_MS) {
    token = crypto.randomUUID();
    await row.update({ portal_token: token, portal_token_expires_at: new Date(now.getTime() + TOKEN_TTL_MS) });
  }
  const base = (env.frontendUrl || 'https://enterprise.colaberry.ai').replace(/\/$/, '');
  return `${base}/portal/verify?token=${token}&next=${encodeURIComponent('/portal/client')}`;
}

/** Due = a recent build, a business account, not lost, never emailed, attempts left. */
export function readyEmailDue(i: EnterpriseIntake, now: Date): boolean {
  return Boolean(i.demo_started_at && i.org_id && !i.lost_at && !i.demo_ready_email_sent_at
    && (i.demo_ready_email_attempts || 0) < MAX_READY_ATTEMPTS
    && now.getTime() - new Date(i.demo_started_at).getTime() <= LOOKBACK_MS);
}

export async function notifyReadyOne(intake: EnterpriseIntake, now = new Date()): Promise<ReadyResult> {
  if (!readyEmailDue(intake, now)) return 'not_due';

  const view = await clientDemoView(intake, now);
  // The email is about the demo only (Ali, 2026-12-10): a build with no demo yet keeps waiting.
  if (view.state !== 'ready' || !view.demoUrl) return 'not_ready';

  // Stop guard stop A: before the claim, so a stop costs no attempt.
  const stop = await readAutomatedSendStop('enterprise_demo_ready');
  if (stop.stopped) {
    log('enterprise_demo_ready_held', 'failure', { intake_id: intake.id, cause: stop.cause, reason: 'kill_switch' }, 'AutomatedSendBlocked');
    return 'held';
  }

  const attempts = intake.demo_ready_email_attempts || 0;
  const [n] = await EnterpriseIntake.update(
    { demo_ready_email_sent_at: now, demo_ready_email_attempts: attempts + 1 } as Partial<EnterpriseIntake>,
    { where: { id: intake.id, demo_ready_email_sent_at: null, demo_ready_email_attempts: attempts } as Record<string, unknown> },
  );
  if (n !== 1) return 'claimed_elsewhere';

  try {
    const link = await signInLinkFor(String(intake.org_id), now);
    if (!link) {
      log('enterprise_intake_dead_letter', 'failure', { intake_id: intake.id, step: 'demo_ready_email', reason: 'no_owner_enrollment' }, 'ContractViolation');
      return 'no_sign_in';
    }
    await sendDemoReady({ to: intake.email, fullName: intake.full_name, company: intake.company, signInLink: link });
    log('enterprise_demo_ready_email_sent', 'success', { intake_id: intake.id, attempt: attempts + 1 });
    return 'sent';
  } catch (err) {
    if (isAutomatedSendBlocked(err)) {
      // Stop B fired after the claim: release it AND give the attempt back, so a stop is never a failure.
      await EnterpriseIntake.update(
        { demo_ready_email_sent_at: null, demo_ready_email_attempts: attempts } as Partial<EnterpriseIntake>,
        { where: { id: intake.id } as Record<string, unknown> },
      ).catch((e) => log('enterprise_demo_ready_release_failed', 'failure', { intake_id: intake.id, message: messageOf(e) }, 'UpstreamUnavailable'));
      log('enterprise_demo_ready_held', 'failure', { intake_id: intake.id, reason: 'kill_switch' }, 'AutomatedSendBlocked');
      return 'held';
    }
    await EnterpriseIntake.update({ demo_ready_email_sent_at: null } as Partial<EnterpriseIntake>, { where: { id: intake.id } as Record<string, unknown> })
      .catch((e) => log('enterprise_demo_ready_release_failed', 'failure', { intake_id: intake.id, message: messageOf(e) }, 'UpstreamUnavailable'));
    const dead = attempts + 1 >= MAX_READY_ATTEMPTS;
    log(dead ? 'enterprise_intake_dead_letter' : 'enterprise_demo_ready_email_failed', 'failure',
      { intake_id: intake.id, step: 'demo_ready_email', attempt: attempts + 1, message: messageOf(err) },
      (err as { error_class?: string })?.error_class || 'UpstreamUnavailable');
    return 'failed';
  }
}

/** Sweep: every recent build whose client has not been told yet. */
export async function syncDemoReadyEmails(limit = READY_PER_SWEEP, now = new Date()): Promise<{ sent: number; failed: number; waiting: number }> {
  const rows = await EnterpriseIntake.findAll({
    where: {
      demo_started_at: { [Op.gte]: new Date(now.getTime() - LOOKBACK_MS) },
      demo_ready_email_sent_at: null,
      demo_ready_email_attempts: { [Op.lt]: MAX_READY_ATTEMPTS },
      org_id: { [Op.ne]: null },
      lost_at: null,
    } as Record<string, unknown>,
    order: [['demo_started_at', 'ASC']],
    limit,
  });
  const out = { sent: 0, failed: 0, waiting: 0 };
  for (const r of rows) {
    try {
      const s = await notifyReadyOne(r, now);
      if (s === 'sent') out.sent++;
      else if (s === 'failed' || s === 'no_sign_in') out.failed++;
      else if (s === 'not_ready') out.waiting++;
    } catch (err) {
      // clientDemoView or the claim threw: nothing was claimed, so the next sweep looks again.
      out.failed++;
      log('enterprise_demo_ready_check_failed', 'failure', { intake_id: r.id, message: messageOf(err) }, (err as Error)?.name || 'UpstreamUnavailable');
    }
  }
  return out;
}
