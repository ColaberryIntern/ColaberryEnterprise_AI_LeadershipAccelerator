import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { classifyError } from '../../utils/errorClassifier';
import { resolveMayaMode, type MayaModeAnswer } from './mayaPromotion';
import { AI_DISCLOSURE } from './mayaDisclosure';
import { isNonRoutableAddress } from '../email/reservedDomains';
import { computeIdempotencyKey } from '../email/idempotencyKey';
import { appendMayaEmailFooter, mayaUnsubscribeUrl } from './mayaEmailFooter';
import { isWithinSendWindow } from '../campaignSendWindow';

/**
 * MR2 - `sendEmail`: the first Maya capability whose action leaves the platform.
 * T8 (2026-11-15) - HELD FOR APPROVAL, which is now the shipped position.
 *
 *   off     kill switch, or an unreadable one -> nothing at all, not even a ledger row.
 *   shadow  ONE ledger row holding the exact subject and body she would have sent,
 *           `delivered_at` NULL, and NO send. An artifact nobody is asked to look at.
 *   review  THE DEFAULT since T8 -> the ledger row AND a row in `maya_outbound_approvals`,
 *           holding the exact bytes and a hash of them. Nothing is sent. It leaves only when Ali
 *           approves that one message on `/admin/outbound-approvals`.
 *   live    only after Ali promotes `sendEmail` AND `GROWTH_JOURNEY_EXECUTION_ENABLED` is on
 *           -> claim the ledger row, then ONE send through `sendOnce`, `delivered_at` set.
 *
 * The difference between `shadow` and `review` is who is expected to act. A shadow row
 * accumulates until somebody goes looking for it; a review row is a message with a decision
 * waiting on it. Ali's choice of 13 Nov 2026, from four options, was the second.
 *
 * ── WHY THIS FILE EXISTS WHEN `agentEmailTool` ALREADY DOES SOMETHING SIMILAR ──
 *
 * `agents/tools/agentEmailTool.ts` is the shared outbound tool: it reads an agent's grant and
 * autonomy, asks `evaluateSend`, and drafts whenever anything is uncertain. It is the right
 * thing and it is not a capability - it has no promotion gate, no shadow mode and no per-person
 * ledger, which are exactly the three things MR2 asks for and exactly what `sendInAppWelcome`
 * has. This file is the capability layer; the two are complementary, not duplicates.
 *
 * ── SIX THINGS MUST BE TRUE BEFORE ANYTHING REACHES AN INBOX ─────────────────
 *
 * Measured in production 2026-11-12, every one of them is off or absent:
 *   1. the promotion record (`system_settings` -> `maya_capability_promotions`): no Maya records
 *      exist at all, so `resolveMayaMode` answers `shadow/'not_promoted'`;
 *   2. `GROWTH_JOURNEY_EXECUTION_ENABLED`: unset, so the M29 gate answers `shadow` even after a
 *      promotion;
 *   3. Maya's `ai_agents` row: `enabled=false`;
 *   4. her `send_email` grant: deliberately absent (`agentRegistrySeed.ts:3326`);
 *   5. a brand scope: her only caller passes no campaign;
 *   6. `evaluateSend`: the consent chokepoint, below.
 *
 * This service owns 1, 2 and 6. It does not grant itself 3, 4 or 5, and it must not: those are
 * rungs on the release ladder with a human owner.
 *
 * ── ONCE, AND THE INDEX DECIDES IT ──────────────────────────────────────────
 *
 * `maya_email_ledger.idempotency_key` is UNIQUE and the row is INSERTed with
 * `ON CONFLICT DO NOTHING` BEFORE any send, so two concurrent calls cannot both proceed. The
 * claim is arbitrated by the index rather than by a read-then-write, because a read-then-write
 * is a race and this is the kind of race that mails somebody twice. A shadow row is never
 * upgraded to a send later: once recorded, that person is done for that purpose, so promotion
 * never mails people retroactively.
 *
 * ── WHAT IS IN THE TABLE, AND WHY THAT MATTERS ──────────────────────────────
 *
 * The row holds a recipient address, a subject and a full composed body. It is the most
 * sensitive thing this capability creates, so three rules hold:
 *   - nothing else in the codebase reads this table;
 *   - NO log line carries the body or the recipient. Logs carry the purpose, the lead id and the
 *     idempotency key, which is a hash. A log line is the easiest place for a contact detail to
 *     escape the trust boundary;
 *   - it is kept deliberately, not indefinitely. `DROP TABLE IF EXISTS maya_email_ledger` is
 *     both the rollback for this change and the retention action once a promotion decision has
 *     been made. The release-gate runbook records it.
 *
 * THE TABLE is additive and created on first use (CREATE TABLE IF NOT EXISTS, memoized per
 * process), the same way `maya_welcome_ledger` is, so `server.ts` is not touched.
 *
 * FAILURE MODES: every path returns an outcome and nothing throws, because a caller must not die
 * because mail could not be decided. A send that fails after the claim leaves the row with
 * `delivered_at` NULL and `detail` set, and there is NO retry - a retry after a claim is how one
 * message becomes two.
 */

export type MayaEmailOutcome =
  | 'off'
  | 'not_routable'
  | 'no_lead'
  | 'blocked'
  | 'already_recorded'
  | 'recorded_shadow'
  /**
   * T8. The shipped outcome: composed, consent-checked, recorded in the ledger AND put in front
   * of Ali in `maya_outbound_approvals`. Nothing is sent. It leaves only when he approves that
   * exact message, through `approveOutbound`, which re-hashes the body first.
   */
  | 'queued_for_approval'
  /**
   * Quiet hours. `live` mode only, and it writes NOTHING: no ledger row, no queue row, no log of
   * a message that exists. The next in-window run composes the same email from scratch and sends
   * it, which is why this returns before the ledger claim rather than after - a claimed row with
   * no send turns every retry into `already_recorded` and the email is lost for good.
   *
   * It does not apply to `review` mode: composing at 1 AM is fine when a human sends it at 9.
   */
  | 'outside_send_window'
  /**
   * Stop guard R4 stop B: automated contact stopped between the ledger claim and the send. The
   * row stays undelivered with detail `kill_switch`, which is this ledger's terminal not-sent
   * state (there is no retry after a claim), so nothing is released when the stop clears.
   */
  | 'held'
  | 'sent'
  | 'send_failed'
  | 'error';

export interface MayaEmailResult {
  outcome: MayaEmailOutcome;
  mode?: MayaModeAnswer['mode'];
  /** Set on `blocked` only: the named reason from the consent gate, for the log and the caller. */
  reason?: string;
  /** Set on `recorded_shadow` and `sent`: the key the ledger row carries. Never an address. */
  idempotencyKey?: string;
}

/**
 * What Maya may email about. A closed set of reviewed copy, NOT a free-text body and NOT a model
 * call.
 *
 * `mayaWelcomeService` makes the same choice for the same reason, stated there as "Fixed, not
 * generated: identical for everyone, AI disclosed, no price, no date, no banned word." An email
 * leaves the platform and cannot be withdrawn, so the copy is reviewed once here rather than
 * generated per send and reviewed never.
 *
 * Adding a purpose is a deliberate edit to this object. That is the point.
 */
export type MayaEmailPurpose = 'explorer_welcome';

interface EmailTemplate {
  subject: string;
  body: (firstName: string) => string;
}

const TEMPLATES: Readonly<Record<MayaEmailPurpose, EmailTemplate>> = Object.freeze({
  // The email counterpart of the in-app welcome. Deliberately the same message: it is the one
  // piece of unprompted Maya copy that has already been reviewed and shipped, so it is the
  // honest first template rather than a new one invented to fill this slot.
  //
  // Three things it must not contain, each for a concrete reason:
  //   - a price, a cohort date, a deadline or a seat count: Maya is never authoritative for any
  //     of them (mayaTopicGuard classifies exactly these as non-authoritative topics);
  //   - the word "free": 40 TAC 807.172(d);
  //   - a claim that a person will contact them, which is a promise nobody has made.
  explorer_welcome: {
    subject: 'Welcome to Colaberry',
    body: (firstName) => {
      const name = firstName ? `, ${firstName}` : '';
      return `Welcome to Colaberry${name}. ${AI_DISCLOSURE} `
        + 'You can sign in to the portal any time to see the program, look around the campus, or '
        + 'ask me a question. If you would rather talk to a person on our admissions team, say so '
        + 'and I will put you in touch.';
    },
  },
});

export interface MayaEmailRequest {
  purpose: MayaEmailPurpose;
  /** The intended address. Validated here; never trusted to be routable. */
  recipient: string;
  /** Used only for the greeting, and only if it passes the first-name guard. */
  recipientName?: string | null;
  /**
   * A stable id for the person or record this email is about - an enrollment id or a lead id.
   * It is what makes the idempotency key unique per person per purpose, so two different people
   * cannot collide even when a test-mode redirect sends both to the same address.
   */
  subjectRef: string;
}

/** The transport's answer, narrowed to what this service needs from `sendOnce`. */
export interface MayaEmailSendResult {
  outcome: 'sent' | 'skipped' | 'failed';
  messageId?: string;
  errorClass?: string;
}

export interface MayaEmailDeps {
  mode: () => Promise<MayaModeAnswer>;
  /** Case-insensitive lead lookup. `leads` carries a UNIQUE index on LOWER(email). */
  findLeadId: (email: string) => Promise<number | null>;
  evaluate: (leadId: number, toEmail: string) => Promise<{
    allowed: boolean; blockedReason?: string; redirectEmail?: string;
  }>;
  ensureTable: () => Promise<void>;
  /** INSERT ... ON CONFLICT DO NOTHING; true when THIS call created the row. */
  claim: (row: {
    idempotencyKey: string; purpose: string; mode: 'shadow' | 'review' | 'live';
    recipient: string; subject: string; body: string; leadId: number;
  }) => Promise<boolean>;
  /**
   * T8. Puts the composed message in front of Ali. Keyed on the SAME idempotency key as the
   * ledger row, so the two can be joined and so a replay produces one queued message rather
   * than two.
   */
  enqueue: (row: {
    idempotencyKey: string; recipientRef: string; recipientAddress: string;
    recipientDisplay: string | null; subject: string; body: string; purpose: string;
  }) => Promise<{ id: string; deduped: boolean }>;
  send: (args: {
    recipient: string; subject: string; body: string; businessEventId: string;
    /** Signed, and over the LEAD's address rather than a test redirect. For List-Unsubscribe. */
    unsubscribeUrl?: string;
  }) => Promise<MayaEmailSendResult>;
  markDelivered: (idempotencyKey: string, providerMessageId: string) => Promise<void>;
  markFailed: (idempotencyKey: string, detail: string) => Promise<void>;
  /**
   * Quiet hours. INJECTED, and that is not ceremony: the real implementation reads the wall
   * clock, so a `live` test asserting `outcome: 'sent'` would pass during the working day and
   * fail at 2 AM or at a weekend. CI runs at every hour, so a clock-dependent assertion is a
   * flake waiting for a Saturday. Tests pin it; production passes the real window.
   */
  withinSendWindow: () => boolean;
}

let tableReady: Promise<void> | null = null;

export function ensureMayaEmailTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await sequelize.query(`CREATE TABLE IF NOT EXISTS maya_email_ledger (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        idempotency_key VARCHAR(32) NOT NULL UNIQUE,
        purpose VARCHAR(48) NOT NULL,
        mode VARCHAR(10) NOT NULL,
        recipient TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        lead_id INTEGER,
        provider_message_id TEXT,
        detail VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        delivered_at TIMESTAMPTZ
      )`);
    })().catch((err) => { tableReady = null; throw err; });
  }
  return tableReady;
}

/** Test-only: forget the memoized table check. */
export function __resetMayaEmailTableForTests(): void { tableReady = null; }

/**
 * Test-only: the real dependency set.
 *
 * Same reason as `__mayaWelcomeDepsForTests`. The service takes its deps as an argument, which
 * would otherwise leave the REAL consent call, the REAL lead lookup and the REAL transport with
 * no coverage at all, since every service-level test passes stubs. That glue is what runs for the
 * first time on the day the capability is promoted.
 */
export function __mayaEmailDepsForTests(): MayaEmailDeps { return defaultDeps(); }

function defaultDeps(): MayaEmailDeps {
  return {
    mode: () => resolveMayaMode('sendEmail'),

    // Raw SQL rather than the Lead model, matching the sibling service: it keeps the model barrel
    // out of this import graph. `lower(email)` is not a scan - `leads` is uniquely indexed on
    // LOWER(email), which is also why at most one row can come back. Case matters here: 986 of
    // 25,430 lead rows store a mixed-case address and 21 of those leads have an unsubscribe
    // event, so an exact match would have missed people who opted out.
    findLeadId: async (email) => {
      const rows = await sequelize.query<{ id: number }>(
        'SELECT id FROM leads WHERE lower(email) = :email LIMIT 1',
        { type: QueryTypes.SELECT, replacements: { email: email.trim().toLowerCase() } },
      );
      return rows[0]?.id ?? null;
    },

    evaluate: async (leadId, toEmail) => {
      const { evaluateSend } = await import('../communicationSafetyService');
      const decision = await evaluateSend({
        leadId, channel: 'email', toEmail, source: 'agent',
      });
      return {
        allowed: decision.allowed,
        blockedReason: decision.blockedReason,
        redirectEmail: decision.redirect?.email,
      };
    },

    ensureTable: ensureMayaEmailTable,

    /**
     * The shared default, 08:00 to 17:00 America/Chicago, Monday to Friday - the same window the
     * campaign scheduler honours, rather than a second definition of business hours. It fails
     * OPEN on a timezone error, which is the existing helper's behaviour, left alone here.
     */
    withinSendWindow: () => isWithinSendWindow({}),

    claim: async ({ idempotencyKey, purpose, mode, recipient, subject, body, leadId }) => {
      const rows = await sequelize.query<{ id: string }>(
        `INSERT INTO maya_email_ledger
           (idempotency_key, purpose, mode, recipient, subject, body, lead_id)
         VALUES (:idempotencyKey, :purpose, :mode, :recipient, :subject, :body, :leadId)
         ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
        {
          type: QueryTypes.SELECT,
          replacements: { idempotencyKey, purpose, mode, recipient, subject, body, leadId },
        },
      );
      return rows.length === 1;
    },

    /**
     * T8. Lazily imported, the same way `evaluate` and `send` are here, so a list of email
     * templates does not drag the models barrel into the boot graph of everything that composes
     * one.
     *
     * `correlationId` reuses the idempotency key. That is deliberate rather than lazy: the ledger
     * row, the queued message and every log line about this one email then carry the same handle,
     * and tracing an approved send back to the compose that produced it is one grep.
     */
    enqueue: async ({ idempotencyKey, recipientRef, recipientAddress, recipientDisplay, subject, body, purpose }) => {
      const { enqueueOutbound } = await import('./mayaOutboundQueue');
      const res = await enqueueOutbound({
        recipientRef,
        recipientAddress,
        recipientDisplay,
        channel: 'email',
        subject,
        body,
        composedBy: `maya_email:${purpose}`,
        capability: 'sendEmail',
        correlationId: idempotencyKey,
        idempotencyKey,
      });
      return { id: res.id, deduped: res.deduped };
    },

    send: async ({ recipient, subject, body, businessEventId, unsubscribeUrl }) => {
      const { sendOnce } = await import('../email/idempotentSend');
      const { sendMayaEmail } = await import('../email/mayaEmailTransport');
      const result = await sendOnce(
        { recipient, subject, businessEventId },
        () => sendMayaEmail({ to: recipient, subject, body, unsubscribeUrl }),
      );
      if (result.outcome === 'sent') {
        return { outcome: 'sent', messageId: result.messageId };
      }
      if (result.outcome === 'skipped') {
        // The send ledger already holds a claim for this exact (recipient, subject, event), so
        // mail either went or is in flight. Reporting it as sent would be a guess; reporting it
        // as failed would invite a retry. 'skipped' is its own answer.
        return { outcome: 'skipped' };
      }
      return { outcome: 'failed', errorClass: result.errorClass };
    },

    markDelivered: async (idempotencyKey, providerMessageId) => {
      await sequelize.query(
        `UPDATE maya_email_ledger
            SET delivered_at = NOW(), provider_message_id = NULLIF(:providerMessageId, '')
          WHERE idempotency_key = :idempotencyKey AND delivered_at IS NULL`,
        { replacements: { idempotencyKey, providerMessageId } },
      );
    },

    markFailed: async (idempotencyKey, detail) => {
      await sequelize.query(
        'UPDATE maya_email_ledger SET detail = :detail WHERE idempotency_key = :idempotencyKey',
        { replacements: { idempotencyKey, detail: detail.slice(0, 64) } },
      );
    },
  };
}

/** The same guard the welcome uses: a name that is not a plain first name becomes no name. */
function firstName(full: string | null | undefined): string {
  const t = String(full ?? '').trim().split(/\s+/)[0] ?? '';
  return /^[A-Za-z][A-Za-z'-]{0,30}$/.test(t) ? t : '';
}

/**
 * One structured line per outcome.
 *
 * `context` deliberately carries the purpose, the lead id and the idempotency key - which is a
 * sha256 prefix, not an address. It never carries the recipient, the subject or the body.
 */
function log(
  event: string,
  outcome: 'success' | 'failure',
  context: Record<string, unknown>,
  err?: unknown,
): void {
  // Routed on the OUTCOME, not on whether an exception happens to be in hand. The sibling
  // welcome service routes on `err`, which means a refusal with no exception - a suppressed
  // recipient, an unverifiable one - lands on `console.log` at `info`. Those are precisely the
  // lines somebody needs to find later, so here a failure is a warning whether or not anything
  // threw.
  const failed = outcome === 'failure';
  const line = {
    timestamp: new Date().toISOString(),
    level: failed ? 'warn' : 'info',
    service: 'maya',
    event,
    outcome,
    error_class: err ? classifyError(err) : undefined,
    context,
  };
  (failed ? console.warn : console.log)(JSON.stringify(line));
}

/** The business event id for a purpose and a subject. Stable, so the key is stable. */
export function mayaEmailBusinessEventId(purpose: MayaEmailPurpose, subjectRef: string): string {
  return `maya-email-${purpose}-${subjectRef}`;
}

export async function sendMayaEmailForPurpose(
  req: MayaEmailRequest,
  deps: MayaEmailDeps = defaultDeps(),
): Promise<MayaEmailResult> {
  const base = { purpose: req.purpose, subject_ref: req.subjectRef };
  try {
    const mode = await deps.mode();
    if (mode.mode === 'off') return { outcome: 'off', mode: 'off' };

    // Checked FIRST, and before the ledger claim, so a fixture leaves no row at all rather than
    // a row that looks like a suppressed email. This is the rule MR4 established after Maya
    // composed a welcome for a smoke-test account every day for 13 days.
    if (isNonRoutableAddress(req.recipient)) {
      return { outcome: 'not_routable', mode: mode.mode };
    }

    // Consent lives on the lead. No lead means consent cannot be verified, and an unverifiable
    // consent is not a licence to send - it is the reason not to. This fails CLOSED on purpose:
    // the alternative is mailing somebody whose unsubscribe we were unable to look up.
    const leadId = await deps.findLeadId(req.recipient);
    if (leadId === null) {
      log('maya_email_no_consent_record', 'failure', base);
      return { outcome: 'no_lead', mode: mode.mode };
    }

    const decision = await deps.evaluate(leadId, req.recipient);
    if (!decision.allowed) {
      // A suppression writes NO ledger row. `agentEmailTool` states the rule this follows: if
      // someone unsubscribed, bounced or complained, there must not be a record of a message to
      // them sitting in a queue for a human to approve later. That is how an unsubscribe gets
      // overridden by a tired reviewer.
      const reason = decision.blockedReason ?? 'send_not_allowed';
      log('maya_email_blocked', 'failure', { ...base, lead_id: leadId, reason });
      return { outcome: 'blocked', mode: mode.mode, reason };
    }

    // A redirect is test mode pointing mail at a safe address. Honoured, not ignored: ignoring it
    // would send real mail while the platform believed it was in test.
    const sendTo = decision.redirectEmail || req.recipient;

    const template = TEMPLATES[req.purpose];
    const subject = template.subject;
    /**
     * The footer (postal address + signed unsubscribe link) is attached HERE, before the ledger
     * claim, the approval queue and the live send, so all three carry identical bytes and the
     * approver reads exactly what the recipient will get. See `mayaEmailFooter` for why this is
     * a plain-text footer and not `wrapEmailHtml`.
     *
     * Signed over `req.recipient`, NOT `sendTo`. `unsubscribeController` verifies the signature
     * against the LEAD'S OWN EMAIL as stored in the database, so a link signed with a test-mode
     * redirect address would fail verification every time and the opt-out would be broken for
     * exactly the sends we were testing.
     */
    const body = appendMayaEmailFooter(
      template.body(firstName(req.recipientName)),
      leadId,
      req.recipient,
    );
    /**
     * QUIET HOURS, and deliberately placed before the ledger claim.
     *
     * The nightly sequence that composes these runs at `20 7 * * *` with no timezone set, which
     * is 07:20 UTC, which is 1:20 AM Central. In `review` mode that is harmless and arguably
     * right: the queue is full before Ali's morning. In `live` mode it would put a cold email in
     * somebody's phone at 1:20 in the morning.
     *
     * Nothing is written when this fires, so the operation stays replayable: the next run inside
     * the window composes the identical body and sends it. Returning anywhere AFTER the claim
     * would leave a ledger row that makes every later attempt `already_recorded`, which would
     * drop the email permanently and silently.
     *
     * `isWithinSendWindow({})` takes the shared default, 08:00 to 17:00 America/Chicago, Monday
     * to Friday - the same window the campaign scheduler already honours, rather than a second
     * definition of business hours. Note it fails OPEN on a timezone error, which is the
     * existing helper's behaviour and is left alone here.
     */
    if (mode.mode === 'live' && !deps.withinSendWindow()) {
      log('maya_email_outside_send_window', 'success', { ...base, lead_id: leadId });
      return { outcome: 'outside_send_window', mode: 'live' };
    }

    const businessEventId = mayaEmailBusinessEventId(req.purpose, req.subjectRef);
    // Keyed on the address mail would actually go to, so this row and the `email_send_ledger`
    // row share one key and can be joined. `subjectRef` is inside the business event id, so two
    // people redirected to the same test address still get distinct keys.
    const idempotencyKey = computeIdempotencyKey(sendTo, subject, businessEventId);

    await deps.ensureTable();

    const live = mode.mode === 'live';
    const review = mode.mode === 'review';
    const claimed = await deps.claim({
      idempotencyKey,
      purpose: req.purpose,
      mode: live ? 'live' : review ? 'review' : 'shadow',
      recipient: sendTo,
      subject,
      body,
      leadId,
    });

    /**
     * T8. THE SHIPPED PATH. Composed, consent-checked, recorded, and now put in front of Ali.
     *
     * Two details here are load-bearing and were not arbitrary choices:
     *
     *   ORDER. The ledger row is claimed first and the queue row second. The reverse would allow
     *   a queued message with no ledger row behind it, so a message Ali approved would have no
     *   compose-time record to join against. This way round, a crash between the two leaves a
     *   ledger row and no queued message, which sends nothing - the safe direction.
     *
     *   RUN BEFORE THE `claimed` CHECK. A replay whose ledger row already exists still offers the
     *   message to the queue, because `enqueueOutbound` is keyed on this same idempotency key and
     *   dedupes on a UNIQUE index rather than inserting a second row. That is the only recovery
     *   path if a previous run wrote the ledger row and then failed to queue, and it cannot
     *   produce two messages to the same person.
     *
     * The recipient REF is `lead:<id>`, never the address: an id in this repo is not PII, and the
     * review screen reads the masked address off the row's own column.
     */
    if (review) {
      const queued = await deps.enqueue({
        idempotencyKey,
        recipientRef: `lead:${leadId}`,
        recipientAddress: sendTo,
        recipientDisplay: req.recipientName ?? null,
        subject,
        body,
        purpose: req.purpose,
      });
      log('maya_email_queued_for_approval', 'success', {
        ...base, lead_id: leadId, idempotency_key: idempotencyKey,
        detail: queued.deduped ? 'already_queued' : 'queued',
      });
      return { outcome: 'queued_for_approval', mode: 'review', idempotencyKey };
    }

    if (!claimed) {
      return { outcome: 'already_recorded', mode: mode.mode, idempotencyKey };
    }

    if (!live) {
      log('maya_email_recorded_shadow', 'success', {
        ...base, lead_id: leadId, idempotency_key: idempotencyKey,
      });
      return { outcome: 'recorded_shadow', mode: 'shadow', idempotencyKey };
    }

    // Stop guard R4 stop B. `deps.mode()` above is stop A (strict kill-switch read in
    // mayaPromotion.resolveMayaMode), but the ledger claim sits between it and the provider.
    const { readAutomatedSendStop } = await import('../automatedSendStop');
    const stop = await readAutomatedSendStop('maya_email');
    if (stop.stopped) {
      log('maya_email_held_kill_switch', 'failure', {
        ...base, lead_id: leadId, idempotency_key: idempotencyKey, cause: stop.cause,
      });
      await deps.markFailed(idempotencyKey, 'kill_switch').catch((e: unknown) => log(
        'maya_email_mark_failed_failed', 'failure', { ...base, idempotency_key: idempotencyKey }, e,
      ));
      return { outcome: 'held', mode: 'live', idempotencyKey };
    }

    const sent = await deps.send({
      recipient: sendTo,
      subject,
      body,
      businessEventId,
      // Over `req.recipient`, matching the link in the body: the controller verifies the
      // signature against the lead's stored email, so a redirect address would never verify.
      unsubscribeUrl: mayaUnsubscribeUrl(leadId, req.recipient),
    });
    if (sent.outcome === 'sent') {
      await deps.markDelivered(idempotencyKey, sent.messageId ?? '');
      log('maya_email_sent', 'success', {
        ...base, lead_id: leadId, idempotency_key: idempotencyKey,
      });
      return { outcome: 'sent', mode: 'live', idempotencyKey };
    }

    // Both `skipped` and `failed` leave the row undelivered. There is no retry: a retry after a
    // claim is how one message becomes two.
    const detail = sent.outcome === 'skipped' ? 'send_skipped' : (sent.errorClass ?? 'send_failed');
    log('maya_email_send_failed', 'failure', {
      ...base, lead_id: leadId, idempotency_key: idempotencyKey, detail,
    });
    await deps.markFailed(idempotencyKey, detail).catch((e: unknown) => log(
      'maya_email_mark_failed_failed', 'failure', { ...base, idempotency_key: idempotencyKey }, e,
    ));
    return { outcome: 'send_failed', mode: 'live', idempotencyKey };
  } catch (err: unknown) {
    log('maya_email_failed', 'failure', base, err);
    return { outcome: 'error' };
  }
}

export default sendMayaEmailForPurpose;
