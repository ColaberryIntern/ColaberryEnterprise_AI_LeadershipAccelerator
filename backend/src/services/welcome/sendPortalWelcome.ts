import crypto from 'crypto';
import { col, fn, Op, where as sequelizeWhere } from 'sequelize';
import { CommunicationLog } from '../../models';
import { env } from '../../config/env';
import { safeNextPath } from '../../utils/safeNextPath';
import { PROGRAM_VIDEO_ID } from '../../data/week0ProgramVideoFirst';
// A constant, not the builder: this module needs the subject for the
// CommunicationLog row and must not pull an email template into its graph.
import { EXPLORER_WELCOME_SUBJECT } from './explorerWelcomeEmail';
import { screenWelcomeCopy } from './welcomeCopyGovernance';

/**
 * Where the sign-in link in this email lands (OH-4).
 *
 * Ali, 2026-11-10: "a link to login which would take them to their 1st
 * assignment which is my AI video." Until now this email dropped people on
 * `/portal/today` and left them to find it.
 *
 * WHY THE CARD ROUTE AND NOT `/portal/today?stay=1&first=1`, which is the link
 * the portal itself uses to auto-open the first lesson. Two reasons, and the
 * first is the deciding one:
 *
 *  1. `safeNextPath` REJECTS query strings, by design and on both sides of the
 *     round trip - its own comment says rejecting them "removes a whole class of
 *     parameter-smuggling bugs". Using that link would mean widening a sanitizer
 *     that guards an emailed, attacker-reachable redirect, to deliver a
 *     convenience. The card route is path-only and passes unchanged.
 *  2. `?first=1` is only ever attached by `useCampusLanding`, and only when the
 *     campus flags are ready AND active. A direct card link does not depend on
 *     a feature flag being in the right state to reach the video.
 *
 * The id is imported rather than written out, so the video has one definition
 * (`week0ProgramVideoFirst.ts`, C118: Ali's AI-avatar welcome, 1 min 49 s). If
 * that card is ever replaced, this follows it.
 *
 * It is passed through `safeNextPath` like any other destination rather than
 * trusted for being ours, which also makes the failure safe: a malformed value
 * is dropped and the recipient lands on `/portal/today`, exactly as before.
 */
export const FIRST_ASSIGNMENT_PATH = `/portal/runtime/${PROGRAM_VIDEO_ID}`;

/**
 * Send a portal welcome carrying a one-click sign-in link, idempotently.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * There are two near-identical free-account doors, and only one of them emailed
 * anybody:
 *
 *   /api/create-free-account  -> enrollmentService.createExplorerEnrollment  SENDS
 *   /api/portal/free-signup   -> freeSignupService.createFreeAccount         SENT NOTHING
 *
 * The paid-ad funnel points at the second one. Measured in production on
 * 2026-10-23: 113 signups over three days, every one with an enrollment row, and
 * `communication_logs` rows for **zero** of them. The strings `sendTrainingWelcome`,
 * `welcome` and `consent` each appeared zero times in `freeSignupService.ts`.
 *
 * `createFreeAccount` returns a participant JWT, so those people were signed in at
 * the moment they signed up and were NOT locked out. What they never got was any
 * email: no sign-in link for a second device, no record in their inbox that the
 * account exists. One missing block caused that and the missing consent record
 * both.
 *
 * ── WHY A SHARED MODULE RATHER THAN A COPY ──────────────────────────────────
 *
 * The working block in `enrollmentService` is ~45 lines of token-minting, sending
 * and logging. Duplicating safety-critical code is how the two doors drifted apart
 * in the first place. This module is deliberately NOT yet wired into
 * `enrollmentService`: that is the one path that currently works, and widening the
 * blast radius of an incident fix to include the only healthy code is a bad trade.
 * Migrating it here is a follow-up, and `WELCOME_EVENTS` below already spans both
 * event names so the two cannot double-send across the transition.
 *
 * ── IDEMPOTENCY IS THE POINT, NOT A GARNISH ─────────────────────────────────
 *
 * CLAUDE.md makes idempotency non-negotiable, and this module has two callers that
 * make it load-bearing rather than theoretical: the signup path (which may be
 * retried) and the recovery script for the 110 already-stranded people (which must
 * be safe to re-run after a partial failure). The key is a `sent` CommunicationLog
 * row for the address under any welcome event name. Checked BEFORE the send, so a
 * second run reports `skipped` instead of mailing twice.
 */

/**
 * Event names that mean "this person already has their sign-in link".
 *
 * Spans both doors on purpose. `open_house_welcome` is what the working path has
 * written since it was built, so a person welcomed there must not be welcomed
 * again from here.
 */
export const WELCOME_EVENTS: ReadonlyArray<string> = ['portal_welcome', 'open_house_welcome'];

/** What this module writes. */
export const PORTAL_WELCOME_EVENT = 'portal_welcome';

/**
 * The minimum this module needs of an enrollment.
 *
 * A structural type rather than the Sequelize model, so a test can drive it with a
 * plain object and assert the token actually got written. The model satisfies it.
 */
export interface WelcomeEnrollment {
  id: string;
  full_name: string;
  email: string;
  update(values: Record<string, unknown>): Promise<unknown>;
}

export interface SendPortalWelcomeInput {
  enrollment: WelcomeEnrollment;
  /** For the CommunicationLog row. Null is honest when the lead is not resolved. */
  leadId?: number | null;
  /** Recovery copy. Absent means the standard welcome, unchanged. */
  subjectOverride?: string;
  /** Replaces the opening paragraph. Used to acknowledge a delay. */
  intro?: string;
  /** Drop the new-registrant highlights block, which reads wrong above an apology. */
  hideHighlights?: boolean;
  /** An extra paragraph after the sign-in link. */
  closing?: string;
  /**
   * Which welcome to render. Defaults to `standard`, so every caller that does not
   * ask is unchanged.
   *
   * `explorer` is for the landing-page / Open House door, whose reader never
   * enrolled in anything and needs a different message rather than a restyled one.
   * The template owns its own subject, so a caller passing this usually passes no
   * subjectOverride. `monday_build` is the same welcome for a Monday build sign-up (BE7.2), which must not say Open House.
   */
  template?: 'standard' | 'explorer' | 'monday_build';
  /**
   * Which event name to WRITE. Defaults to `portal_welcome`.
   *
   * It exists so the open-house door can adopt this module without renaming the
   * event it has been writing since it was built. Anything downstream reading
   * `open_house_welcome` keeps working, and the migration changes behavior in
   * exactly one way: that door gains the idempotency guard it never had.
   *
   * Note the asymmetry, which is deliberate. What this writes is per-caller; what
   * it READS when deciding whether to send is always the full `WELCOME_EVENTS`
   * set. A per-caller read would let two doors welcome the same person once each,
   * which is the bug being fixed rather than a feature.
   */
  event?: string;
  /**
   * Where the sign-in link lands, as a `/portal/...` path.
   *
   * Defaults to `FIRST_ASSIGNMENT_PATH` (see above): a new account's first
   * assignment, not the dashboard. Pass `null` to send them to `/portal/today`
   * deliberately - a recovery mail to someone who has been using the product for
   * weeks should not reopen the welcome video.
   *
   * Sanitized through `safeNextPath`, so an unsafe or malformed value is ignored
   * rather than rejected: the link still works and lands on the default page.
   */
  next?: string | null;
  /**
   * Release 5 (stop guard). `login` for a person who just signed up or enrolled: the
   * email carries their sign-in link, so it keeps working during an emergency stop.
   * `automated` for a sweep or recovery batch: a stop holds it. Required.
   */
  purpose: 'login' | 'automated';
}

export interface SendPortalWelcomeResult {
  sent: boolean;
  /** True when an earlier welcome already reached this address. */
  skipped: boolean;
  reason: string | null;
  messageId: string | null;
}

/**
 * Has this address already been sent one of `blockingEvents`?
 *
 * Reads `status: 'sent'` rows for the address and checks the event in JS rather
 * than in SQL. The per-address row count here is single digits, and a jsonb
 * predicate in a Sequelize `where` is the kind of thing that silently matches
 * nothing when the operator is wrong - which would turn this guard into a
 * rubber stamp and double-mail everybody.
 *
 * ── WHY `blockingEvents` IS A PARAMETER (C10.18) ──
 *
 * It defaults to {@link WELCOME_EVENTS}, so both free doors behave exactly as
 * before. The default is what makes the asymmetry noted above still hold: what a
 * caller WRITES is per-caller, and what the sign-in-link doors READ is the whole
 * set, so two doors cannot hand the same person a sign-in link twice.
 *
 * A caller passes its own set when it is sending something that is NOT a sign-in
 * link. The paid-member welcome (C10.18) is the first: it names the batch the
 * payment bought, the batch's own room and the orientation date. Someone who
 * joined as a free Explorer and later paid has, by definition, already received
 * `open_house_welcome` - so deduping a paid welcome against the sign-in-link set
 * would silently skip the paying customer, which is the opposite of the bug the
 * shared set prevents. Those two mails are not two copies of one greeting; they
 * are two different things said at two different times.
 *
 * So: do not add a paid event to `WELCOME_EVENTS`. Pass it here instead.
 *
 * The address is matched case-insensitively, through `lower()` on both sides
 * rather than `iLike`, because an address containing `_` or `%` is a perfectly
 * ordinary address and a LIKE wildcard. Two doors storing the same person under
 * different casing is the one way this guard could be bypassed, and a guard that
 * can be bypassed by a capital letter is not one.
 */
export async function alreadyWelcomed(
  email: string,
  blockingEvents: ReadonlyArray<string> = WELCOME_EVENTS,
): Promise<boolean> {
  const address = String(email ?? '').trim().toLowerCase();
  // An empty address cannot have been mailed, and must not match every row with a
  // NULL to_address either.
  if (!address) return false;
  const rows = await CommunicationLog.findAll({
    where: {
      [Op.and]: [
        sequelizeWhere(fn('lower', col('to_address')), address),
        { status: 'sent' },
      ],
    } as any,
    attributes: ['id', 'metadata'],
  });
  return rows.some((r) => {
    const meta = (r as unknown as { metadata?: unknown }).metadata;
    const event = meta && typeof meta === 'object'
      ? (meta as Record<string, unknown>).event
      : null;
    return typeof event === 'string' && blockingEvents.includes(event);
  });
}

/**
 * Mint a fresh portal token on THIS enrollment and email the sign-in link.
 *
 * The token is generated against the row passed in, never by an email-keyed
 * lookup. `enrollmentService` carries a comment about why: a lookup could land the
 * token on a stale enrollment when one person has several, signing them in to the
 * wrong account.
 *
 * Never throws. A signup must not fail because mail failed, and a recovery run
 * must not abort on one bad address. Every outcome is returned AND written to
 * CommunicationLog, so a failure is visible rather than swallowed.
 */
export async function sendPortalWelcome(
  input: SendPortalWelcomeInput,
): Promise<SendPortalWelcomeResult> {
  const {
    enrollment, leadId = null, subjectOverride, intro, hideHighlights, closing, template, purpose,
    event = PORTAL_WELCOME_EVENT,
    // `undefined` means "use the default"; an explicit `null` means "the
    // dashboard, on purpose". `?? FIRST_ASSIGNMENT_PATH` would conflate them.
    next = FIRST_ASSIGNMENT_PATH,
  } = input;
  const email = enrollment.email;

  try {
    if (await alreadyWelcomed(email)) {
      return { sent: false, skipped: true, reason: 'already_welcomed', messageId: null };
    }
  } catch (err) {
    // A failed guard must not become a send. Refusing here is the safe direction:
    // a missed welcome is recoverable by re-running, a double-send is not.
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'portal_welcome_idempotency_check_failed',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
      outcome: 'failure',
      message: err instanceof Error ? err.message : String(err),
    }));
    return { sent: false, skipped: true, reason: 'idempotency_check_failed', messageId: null };
  }

  // Mirrors emailService: an override wins, else the template brings its own. This
  // value is what lands on the CommunicationLog row, so it has to match what was
  // actually sent - a log saying one subject while the inbox shows another is worse
  // than no log.
  const subject = subjectOverride
    || (template && template !== 'standard' ? EXPLORER_WELCOME_SUBJECT : 'Welcome to Colaberry: your AI journey starts now');

  // COPY SCREEN, REPORT-ONLY. This email carries the recipient's sign-in link, so
  // nothing here may refuse to send it: a person locked out of an account they
  // just created over a word choice is a worse outcome than a bad word.
  //
  // The rendered BODY is gated in CI instead, by
  // `__tests__/explorerWelcomeCopyIsClean.test.ts`, because it is a fixed template
  // and re-rendering it here to screen it would mean inspecting a private copy
  // while a different render goes to the recipient. Only the subject is screened
  // here, and it is screened because this function already holds it.
  //
  // The whole thing is wrapped: `screenWelcomeCopy` throws when the rule set is
  // empty, deliberately, so a wiring bug is loud in tests - but a signup must not
  // fail for it, so in production it degrades to a logged warning.
  try {
    const screen = screenWelcomeCopy({ subject });
    if (!screen.clean) {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        service: 'backend',
        event: 'portal_welcome_copy_issue',
        outcome: 'partial',
        // Sent anyway, and the log says so, so this is never read as a block.
        context: { template: template ?? 'standard', issues: screen.issues, sent_anyway: true },
      }));
    }
  } catch (err) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'portal_welcome_copy_screen_failed',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
      outcome: 'partial',
      message: err instanceof Error ? err.message : String(err),
    }));
  }

  let sent = false;
  let messageId: string | null = null;
  let errorMessage: string | null = null;

  try {
    const { sendTrainingWelcome } = await import('../emailService');
    const ttlDays = Math.max(1, env.trainingWelcomeTokenTtlDays || 30);
    const token = crypto.randomUUID();
    await enrollment.update({
      portal_token: token,
      portal_token_expires_at: new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000),
    });
    const base = (env.frontendUrl || 'https://enterprise.colaberry.ai').replace(/\/$/, '');
    // Sanitized, then encoded. `safeNextPath` returning null is the normal answer
    // for "no destination requested" and leaves the link exactly as it was before
    // OH-4, so the recipient lands on /portal/today.
    const safeNext = safeNextPath(next);
    const nextParam = safeNext ? `&next=${encodeURIComponent(safeNext)}` : '';
    const result = await sendTrainingWelcome({
      to: email,
      fullName: enrollment.full_name,
      portalLink: `${base}/portal/verify?token=${token}${nextParam}`,
      subjectOverride,
      intro,
      hideHighlights,
      closing,
      template,
      purpose,
    });
    sent = result.sent;
    messageId = result.messageId || null;
    if (!sent) errorMessage = 'welcome email not sent (kill switch active or SMTP unconfigured)';
  } catch (err: unknown) {
    errorMessage = err instanceof Error ? err.message : String(err);
  }

  try {
    const { logCommunication } = await import('../communicationLogService');
    await logCommunication({
      lead_id: leadId,
      channel: 'email',
      direction: 'outbound',
      delivery_mode: 'live',
      status: sent ? 'sent' : 'failed',
      to_address: email,
      from_address: env.trainingWelcomeFromEmail,
      subject,
      provider: 'mandrill',
      provider_message_id: messageId,
      error_message: errorMessage,
      metadata: { event, enrollment_id: enrollment.id },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- log params are loose
    } as any);
  } catch (err: unknown) {
    // Non-fatal, but it costs the idempotency guard its memory for this address,
    // so it is logged loudly rather than ignored.
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'portal_welcome_comm_log_failed',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
      outcome: 'failure',
      message: err instanceof Error ? err.message : String(err),
    }));
  }

  return { sent, skipped: false, reason: errorMessage, messageId };
}

export default sendPortalWelcome;
