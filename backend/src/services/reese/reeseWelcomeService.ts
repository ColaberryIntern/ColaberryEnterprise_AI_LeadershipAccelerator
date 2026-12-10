/**
 * Reese's introductions — the proactive messages every person gets once.
 *
 * There are TWO, because there are two distinct moments worth marking and a
 * person passing through both deserves to hear from Reese at each:
 *
 *   'account'  — they now have a login on the platform.
 *   'student'  — they have joined a real class.
 *
 * Someone who signs up and later enrols therefore receives two intros, in that
 * order. Someone who only ever browses on a free account receives one.
 *
 * Someone whose FIRST contact is already as an enrolled student receives the
 * student intro ONLY — two DMs in the same second is not a welcome, it is
 * noise. The account intro is retired unsent rather than left pending, so it
 * cannot surface later out of order.
 *
 * FIVE DESIGN DECISIONS WORTH KNOWING, because each is a place this could have
 * gone wrong:
 *
 * 1. BOTH MESSAGES LEAD WITH MENTOR. Reese's locked persona is the student's
 *    Forward Deployed AI Engineer mentor, and that is what the intros say. Admissions
 *    is mentioned in the account intro only as something Reese can also help
 *    with, so a new arrival with a billing or cohort question knows to ask —
 *    without the greeting contradicting the persona a student meets later.
 *
 * 2. THE MESSAGES ARE DETERMINISTIC, NOT GENERATED. Every other Reese send
 *    runs through an LLM. These do not. They are the first thing a person ever
 *    hears from Colaberry, identical for everyone, and generating them buys
 *    nothing while risking a bad first impression, latency on the login path,
 *    and a per-person cost for a fixed string.
 *
 * 3. NOT GATED ON THE PILOT COHORT. reeseEligibilityService gates AUTONOMOUS
 *    OUTREACH — Reese deciding on its own to chase someone about inactivity.
 *    Greeting someone who just walked through the door is a different act, and
 *    Ali asked for everyone. REESE_WELCOME_ENABLED=false is the kill switch.
 *
 * 4. THE LEDGER ROW IS CLAIMED BEFORE THE SEND. The unique index on
 *    (enrollment_id, kind) is what makes "each intro exactly once, ever" true
 *    under concurrent logins (two tabs, phone and laptop). Insert-first means
 *    the loser of that race is rejected by the database before it can send a
 *    duplicate. Writing the row afterwards would leave a window where both
 *    requests send.
 *
 * 5. NOTHING HERE CAN BREAK A LOGIN. Every path returns a result object;
 *    nothing throws. A person must reach the portal even if Reese's identity
 *    is unseeded, the DM room fails to open, or the database is unwell.
 *
 * 6. AN EMPTY LEDGER DOES NOT MEAN EVERYONE IS NEW. This is the bug that
 *    reached production on 2026-08-18: "first login" was defined as "no row in
 *    reese_welcomes", which is true of a genuinely new person AND of every
 *    existing student on the day the table is created. Six students of 7-62
 *    days' standing were introduced to a mentor they had already been talking
 *    to, and 340 more were queued to get the same on their next login.
 *    REESE_WELCOME_EPOCH is the guard: nobody whose enrollment predates the
 *    feature is ever greeted, however empty the ledger looks.
 */
import crypto from 'crypto';
import ReeseWelcome, { type ReeseWelcomeKind } from '../../models/ReeseWelcome';
import Enrollment from '../../models/Enrollment';
import Cohort from '../../models/Cohort';
import { getReeseEnrollmentId, getReeseAdminUserId, isReeseEnabled } from './reeseIdentitySeed';
import { emitReeseLedgerEvent } from './reeseWorkLedgerEvents';
import { authorizeTicketDispatch } from '../workLedger/agentActionAuthorizationBridge';
import { recordHeldAction, recordSentAction } from './reeseGovernedActionLog';
import { belongsToEnterpriseClient } from '../enterpriseIntake/enterpriseClientMembership';
import { readAutomatedSendStop } from '../automatedSendStop';
import { logAutomatedSendHeld } from '../automatedSendHeldLog';
import { classifyError } from '../../utils/errorClassifier';

// C126 (Ali 2026-11-07, option "A"): welcomes borrowed outreach's R3, and R3
// always requires approval (agentAutonomy.ts high_risk_tier). Production had
// 608 welcome requests and not one was approved by a person; every decided one
// timed out, and the replay service refuses timeout approvals by design, so none of
// those welcomes was ever delivered. A welcome is now R2, like C116's replies: it
// goes through authorizeTicketDispatch and every other approval rule, but the
// tier alone no longer holds it. Unprompted outreach keeps its own R3.
const WELCOME_RISK_TIER = 'R2';

export type WelcomeOutcome =
  | 'sent'
  | 'superseded'
  | 'already_sent'
  | 'not_applicable'
  | 'predates_feature'
  | 'disabled'
  | 'reese_not_seeded'
  | 'is_reese'
  | 'enrollment_not_found'
  /** W47: the person belongs to an Enterprise Client's company and is not a student. No greeting, no row. */
  | 'enterprise_client'
  | 'send_failed'
  /** Real-enforcement scoping, Phase 3 (R211, 2026-10-01) — the real ABAC
   * check denied this send. Never retried later, per `ReeseWelcome.ts`'s
   * own 'held' outcome doc comment. */
  | 'held_for_approval'
  /** Stop guard R4: the kill switch is on or unreadable. At stop A nothing is written; at stop B the claim is
   * set to the existing terminal outcome 'held' with detail 'kill_switch' and is never retried. */
  | 'held_kill_switch';

export interface WelcomeResult {
  kind: ReeseWelcomeKind;
  outcome: WelcomeOutcome;
  roomId?: string;
  messageId?: string;
}

/** Kill switch. Read per call, so flipping it takes effect without a restart. */
function enabled(): boolean {
  return String(process.env.REESE_WELCOME_ENABLED ?? 'true').toLowerCase() !== 'false';
}

/**
 * Nobody enrolled before this instant is ever greeted.
 *
 * Without it, the day this feature reaches a new environment every existing
 * member looks "new" — the ledger is empty for all of them — and each gets
 * introduced to a mentor they may have been working with for weeks. That is
 * not a hypothetical: it happened on production on 2026-08-18 (see the header).
 *
 * Default is the production go-live instant, so any environment that deploys
 * this without setting the variable is still safe rather than still broken.
 * Set REESE_WELCOME_EPOCH to that environment's own go-live time.
 */
function epoch(): Date {
  const raw = process.env.REESE_WELCOME_EPOCH || '2026-08-18T21:47:00Z';
  const d = new Date(raw);
  // An unparseable override must fail CLOSED — greeting nobody is a far
  // cheaper mistake than greeting an entire existing cohort.
  return isNaN(d.getTime()) ? new Date('2026-08-18T21:47:00Z') : d;
}

/** PURE — is this enrollment new enough to be greeted at all? */
export function isGreetable(createdAt: Date | string | null | undefined, cutoff: Date): boolean {
  if (!createdAt) return false; // unknown age fails closed
  const t = new Date(createdAt).getTime();
  if (isNaN(t)) return false;
  return t >= cutoff.getTime();
}

/** PURE — first name from a full name, or '' when unknown. */
export function firstNameOf(fullName: string | null | undefined): string {
  return (fullName || '').trim().split(/\s+/)[0] || '';
}

function opener(firstName: string): string {
  const name = (firstName || '').trim();
  return name ? `Hi ${name} — I'm Reese` : "Hi — I'm Reese";
}

/**
 * PURE — the intro for a brand-new account.
 *
 * Leads with mentor. Admissions appears as a second, practical line: someone
 * who just made an account is far more likely to have a "what is this / what
 * does it cost / which class" question than an architecture one, and they
 * should know Reese can take it.
 */
export function accountWelcomeMessage(firstName: string): string {
  return (
    `${opener(firstName)}, your Forward Deployed AI Engineer mentor at Colaberry.\n\n` +
    'This thread is yours. Ask me anything as you look around — what to try ' +
    "first, whether a class is the right fit, how enrolment and admissions " +
    'work, or anything technical you get stuck on.\n\n' +
    "I'm AI-operated, and I'm here whenever you need — just reply. Have a " +
    'look around, and tell me what you are trying to build.'
  );
}

/**
 * PURE — the intro for someone who has just joined a real class.
 *
 * A different message, not a louder version of the first: by now they know
 * what the platform is, so this one is about the class and the work.
 */
export function studentWelcomeMessage(firstName: string, cohortName: string | null): string {
  const cohort = (cohortName || '').trim();
  const line = cohort ? `You're in — ${cohort}.` : "You're in.";
  return (
    `${opener(firstName)} again, and now properly: ${line}\n\n` +
    "I'm your mentor for the whole build, not just one lesson — I keep the " +
    'thread, so you never have to re-explain your project to me.\n\n' +
    'Bring me the thing you are stuck on, however small. A screenshot of an ' +
    "error works too — paste it straight in and I'll read it. First move: " +
    'open Classroom and start the next card.'
  );
}

/** Deliberately internal: the two builders are the public surface. */
function messageFor(kind: ReeseWelcomeKind, firstName: string, cohortName: string | null): string {
  return kind === 'student' ? studentWelcomeMessage(firstName, cohortName) : accountWelcomeMessage(firstName);
}

/**
 * PURE — is this cohort a real class, as opposed to the Explorer/prospect/demo
 * bucket or a private business workspace? Mirrors portalEnrollmentService's own
 * `isRealClassCohort`; duplicated rather than exported from there because that
 * module is a portal read-model and this is a messaging decision — coupling the
 * two would mean a change to one silently retargets the other.
 */
export function isRealClassCohort(cohort: { name?: string | null; cohort_type?: string | null } | null): boolean {
  if (!cohort) return false;
  const name = String(cohort.name || '').toLowerCase();
  if (/explorer|prospect|demo|open house|waitlist/.test(name)) return false;
  return String(cohort.cohort_type ?? '').toLowerCase() !== 'business';
}

/**
 * Claim an intro WITHOUT sending it, so it can never fire later.
 *
 * Used for the account intro when someone's first contact is already as an
 * enrolled student: that message would be stale on arrival, and leaving the
 * slot unclaimed would mean it turns up on some future login, out of order and
 * out of context.
 */
async function retireUnsent(enrollmentId: string, kind: ReeseWelcomeKind): Promise<WelcomeResult> {
  try {
    await ReeseWelcome.create({ enrollment_id: enrollmentId, kind, outcome: 'superseded' });
  } catch {
    // Lost the race to a concurrent request — the slot is claimed either way,
    // which is the only thing that matters here.
  }
  return { kind, outcome: 'superseded' };
}

/** Send one intro if it has never been sent. Never throws. */
async function sendOnce(
  enrollmentId: string,
  kind: ReeseWelcomeKind,
  firstName: string,
  cohortName: string | null,
): Promise<WelcomeResult> {
  // Fast path: skip the write attempt for the overwhelming majority of calls,
  // which are repeat logins by people already introduced.
  const existing = await ReeseWelcome.findOne({ where: { enrollment_id: enrollmentId, kind } });
  if (existing) return { kind, outcome: 'already_sent' };

  // CLAIM the intro before sending it. A unique-constraint rejection here
  // means a concurrent request won the race and is already sending — this call
  // must then stay silent rather than produce a second hello.
  let claim: ReeseWelcome;
  try {
    claim = await ReeseWelcome.create({ enrollment_id: enrollmentId, kind, outcome: 'sent' });
  } catch {
    return { kind, outcome: 'already_sent' };
  }

  try {
    // Real-enforcement scoping, Phase 3 (R211, 2026-10-01) — gated the same
    // way Reese's other autonomous sends already are, evaluated BEFORE the
    // real `initiateDm()` call below. Welcome sends have no ticket at all
    // (unlike her other 3 gated paths), so this passes `resourceType`/
    // `resourceId` instead of `ticketId` — the widened, additive
    // `AuthorizeTicketDispatchInput` shape `agentActionAuthorizationBridge.ts`
    // added specifically for this case.
    const eventId = crypto.randomUUID();
    // Hoisted to a single const (2026-10-07): the governed action name is now
    // read by the authorization call AND the activity-log write below, and the
    // two MUST agree or the activity row stops joining to its
    // approval_requests row by action.
    const welcomeAction = kind === 'student' ? 'reese_welcome_student' : 'reese_welcome_account';
    const authResult = await authorizeTicketDispatch({
      eventId,
      ticketId: null,
      resourceType: 'reese_welcome',
      resourceId: enrollmentId,
      agentName: 'Reese',
      action: welcomeAction,
      riskTier: WELCOME_RISK_TIER,
      preparedAction: { studentEnrollmentId: enrollmentId, kind },
    });

    if (!authResult.allowed) {
      // Same finality as a real failure, per ReeseWelcome.ts's own 'held'
      // doc comment — this claim is never retried later, even once/if a
      // human approves the hold.
      await claim.update({ outcome: 'held', detail: authResult.reason.slice(0, 500) }).catch(() => {});
      console.log(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'info', service: 'reese_welcome',
        event: 'welcome_held_for_approval', outcome: 'partial', correlation_id: eventId,
        context: { enrollment_id: enrollmentId, kind, reason: authResult.reason },
      }));
      // The `reese_welcomes` row above already records the hold honestly
      // (outcome 'held'); this is the same fact in the table Reese's own
      // scorecard reads, which showed nothing at all. Production 2026-10-07:
      // 10 such rows exist with outcome 'held' and no message_id, and zero
      // corresponding activity rows. Bookkeeping only — the hold is unchanged.
      await recordHeldAction({
        action: welcomeAction,
        riskTier: WELCOME_RISK_TIER,
        verdict: authResult.verdict,
        reasonCode: authResult.reason,
        // One intro per person per kind, enforced by the ReeseWelcome claim
        // above (a second run returns 'already_sent' before reaching here), so
        // the enrollment+kind pair IS the unit.
        unitKey: `enrollment:${enrollmentId}:${kind}`,
        eventId,
        decisionId: authResult.decisionId,
        details: { enrollment_id: enrollmentId, kind },
      });
      return { kind, outcome: 'held_for_approval' };
    }

    // Stop guard (X2 stop B): immediately before the DM. The claim takes the existing
    // terminal outcome 'held' (never retried, same finality as an ABAC hold), detail 'kill_switch'.
    const stopB = await readAutomatedSendStop('reese_welcome');
    if (stopB.stopped) {
      // A failed write is logged, not swallowed: the claim row already exists, so the
      // welcome is still never re-sent; the log says its outcome may read as un-held.
      await claim.update({ outcome: 'held', detail: 'kill_switch' }).catch((err: unknown) => console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'backend',
        event: 'reese_welcome.held_mark_failed', outcome: 'failure', error_class: classifyError(err),
        context: { enrollment_id: enrollmentId, kind, intended_outcome: 'held', detail: 'kill_switch' },
      })));
      logAutomatedSendHeld('reese_welcome', 'B', stopB.cause, { enrollment_id: enrollmentId, kind });
      return { kind, outcome: 'held_kill_switch' };
    }

    const { initiateDm } = await import('./reeseInitiateDmService');
    const { roomId, messageId } = await initiateDm(enrollmentId, messageFor(kind, firstName, cohortName));
    await claim.update({ room_id: roomId, message_id: messageId }).catch(() => {});

    // Phase 2 (2026-09-18) — welcome sends never wrote to the real Work
    // Ledger. Fail-open (emitReeseLedgerEvent's own contract) and never
    // awaited-to-block: this must never be the thing that makes a login slow
    // or fail, matching this file's own design decision 5.
    // Approval-correlation fix (2026-10-02) — thread the same eventId/
    // decisionId the authorization check above already generated, instead
    // of a fresh, disconnected traceId.
    const reeseAdminUserId = await getReeseAdminUserId();
    emitReeseLedgerEvent({
      ticketId: null,
      eventId,
      authorizationDecisionId: authResult.decisionId,
      traceId: crypto.randomUUID(),
      actorType: 'ai_staff',
      actorId: reeseAdminUserId || 'Reese',
      intent: kind === 'student' ? 'reese.welcome_student' : 'reese.welcome_account',
      domain: 'student_support',
      actionClass: 'dm_message',
      targetType: 'enrollment',
      targetId: enrollmentId,
      idempotencyKey: `reese-welcome-send:${messageId}`,
      result: 'success',
      sourceRecordType: 'room_message',
      sourceRecordId: messageId,
    }).catch(() => {});

    // Added alongside the held write above, deliberately: this path had NO
    // activity-log write at all, so recording only the holds would make
    // `reese_welcome_student` read 100% held in the log — a new false signal,
    // not an improvement (production: 125 welcomes really sent vs 10 held).
    // Bookkeeping only; the send above already happened.
    //
    // NOT awaited, matching this file's own design decision 5 and the
    // emitReeseLedgerEvent call directly above: maybeSendWelcomes() runs on the
    // LOGIN path, so no bookkeeping write is allowed to add a round-trip to it.
    // The `.catch` is a guard against an unhandled rejection, not a swallow —
    // recordSentAction() resolves rather than throwing by contract and logs its
    // own failures internally (see reeseGovernedActionLog.ts).
    recordSentAction({
      action: welcomeAction,
      riskTier: WELCOME_RISK_TIER,
      reason: 'welcome_sent',
      eventId,
      details: { enrollment_id: enrollmentId, kind, room_id: roomId, message_id: messageId },
    }).catch(() => {});

    return { kind, outcome: 'sent', roomId, messageId };
  } catch (e: any) {
    // The claim stays. Someone who hit a transient failure is better off with
    // no intro than with one arriving days later on an unrelated login — and
    // the row records what happened, so a failure is visible rather than
    // indistinguishable from "never applicable".
    await claim.update({ outcome: 'failed', detail: String(e?.message || e).slice(0, 500) }).catch(() => {});
    console.warn(JSON.stringify({
      level: 'warn', service: 'reese_welcome', event: 'welcome_send_failed',
      enrollment_id: enrollmentId, kind, error_class: e?.name || 'Error', message: String(e?.message || e),
    }));
    return { kind, outcome: 'send_failed' };
  }
}

/**
 * Evaluate BOTH intros for one person and send whichever are due.
 *
 * Safe to call on every login and on every cohort change: each intro
 * short-circuits once sent. Callers should fire this without awaiting — the
 * login response must not wait on a DM round trip.
 *
 * Evaluating state rather than reacting only to events is deliberate: it means
 * someone who enrols through ANY path (self-serve cohort pick, an admin
 * setting them up, a payment webhook) still gets the student intro on their
 * next login, without every one of those paths having to remember to call us.
 */
export async function maybeSendWelcomes(enrollmentId: string): Promise<WelcomeResult[]> {
  try {
    // Product Phase 1, R2 — two independent kill switches, either one stops
    // welcomes: the env flag above (unchanged) and, newly, Reese's own
    // AiAgent.enabled row (previously read by nothing on this path — an
    // admin disabling Reese in Admin > Agents did not stop her intros).
    if (!enabled() || !(await isReeseEnabled())) return [{ kind: 'account', outcome: 'disabled' }];

    // Reese must never introduce Reese to Reese. Cheap identity check first,
    // before any write — the same guard reeseReplyService relies on to make a
    // self-loop structurally impossible rather than merely unlikely.
    const reeseEnrollmentId = await getReeseEnrollmentId();
    if (!reeseEnrollmentId) return [{ kind: 'account', outcome: 'reese_not_seeded' }];
    if (reeseEnrollmentId === enrollmentId) return [{ kind: 'account', outcome: 'is_reese' }];

    // Stop guard (X2 stop A): before any write (retireUnsent, the claim). Nothing is
    // recorded, so a login after the stop evaluates this person afresh (stateless, X5).
    const stopA = await readAutomatedSendStop('reese_welcome');
    if (stopA.stopped) {
      logAutomatedSendHeld('reese_welcome', 'A', stopA.cause, { enrollment_id: enrollmentId });
      return [{ kind: 'account', outcome: 'held_kill_switch' }];
    }

    const enrollment: any = await Enrollment.findByPk(enrollmentId, {
      attributes: ['full_name', 'tier', 'cohort_id', 'created_at'],
    });
    if (!enrollment) return [{ kind: 'account', outcome: 'enrollment_not_found' }];

    // Predates the feature: they are not new, the ledger is. Return before any
    // write — this path must stay silent AND leave no rows, so an operator can
    // still tell a backfilled account from one that was genuinely evaluated.
    if (!isGreetable(enrollment.created_at, epoch())) {
      return [{ kind: 'account', outcome: 'predates_feature' }];
    }

    const firstName = firstNameOf(enrollment.full_name);

    // Is this person a student yet? Either their tier says so, or they hold a
    // real class cohort. Both are checked because the two are set by different
    // paths and neither alone is reliable.
    const cohort: any = enrollment.cohort_id ? await Cohort.findByPk(enrollment.cohort_id) : null;
    const inRealClass = isRealClassCohort(cohort);
    const isStudent = enrollment.tier === 'member' || inRealClass;
    const cohortName = inRealClass ? (cohort?.name ?? null) : null;

    // W47 (Ali, 2026-11-29: "skip the training emails for enterprise clients"). An Enterprise
    // Client and their invited teammates came for their own AI project, not the training, so the
    // account intro (and its "sent you a message" email) is not sent, on ANY path: signup, first
    // sign-in, open-house access. A real student intro still goes if one of them later joins a class.
    // Returns before any write, so the ledger shows nothing was evaluated as a greeting.
    if (!isStudent && (await belongsToEnterpriseClient(enrollmentId))) {
      return [{ kind: 'account', outcome: 'enterprise_client' }];
    }

    // Has this person met Reese at all yet? Decides between "first contact"
    // and "they already have the account intro, this is the class one".
    const accountAlready = await ReeseWelcome.findOne({
      where: { enrollment_id: enrollmentId, kind: 'account' },
    });

    // FIRST CONTACT AND ALREADY A STUDENT: send the student intro only. The
    // account intro would say "have a look around, tell me what you want to
    // build" to someone who has already enrolled and paid — stale on arrival —
    // and firing both in the same second reads as a bot, not a welcome. It is
    // retired rather than skipped so it can never arrive on a later login.
    if (isStudent && !accountAlready) {
      return [
        await retireUnsent(enrollmentId, 'account'),
        await sendOnce(enrollmentId, 'student', firstName, cohortName),
      ];
    }

    const results: WelcomeResult[] = [];
    results.push(await sendOnce(enrollmentId, 'account', firstName, null));
    results.push(
      isStudent
        ? await sendOnce(enrollmentId, 'student', firstName, cohortName)
        : { kind: 'student', outcome: 'not_applicable' },
    );
    return results;
  } catch (e: any) {
    // Nothing above may take down a login.
    console.warn(JSON.stringify({
      level: 'warn', service: 'reese_welcome', event: 'welcome_failed',
      enrollment_id: enrollmentId, error_class: e?.name || 'Error', message: String(e?.message || e),
    }));
    return [{ kind: 'account', outcome: 'send_failed' }];
  }
}
