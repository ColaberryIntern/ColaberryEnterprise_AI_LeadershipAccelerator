import { randomUUID } from 'crypto';
import { statesRoiFigure } from '../enterpriseIntake/enterpriseIntakeRoi';
import { sendFirstContactAsAli, type SendFirstContactAsAliInput, type SendReplyAsAliOutcome } from '../email/sendReplyAsAli';
import { sendableBody } from './followUpDrafter';
import { cardLink, planApprove, SEND_STALE_MINUTES, type StoredCard, type StoredReview } from './reviewCard';
import type { ReviewStore } from './reviewStore';

/**
 * SC6.4: sends the approved follow-up, once.
 *
 * - Only the approved revision goes out: the claim is taken only when approved_revision equals revision, so an edit after
 *   approval (which bumps the revision) blocks the send until Ali approves again.
 * - One send per card: the claim is one conditional UPDATE, so of two taps (or two screens) exactly one sends. The email
 *   path's own ledger (sendOnce, keyed on recipient + subject + businessEventId) is the second lock: a crash after the
 *   email left but before the card was marked comes back as 'already_sent' and is marked sent, never sent again.
 * - Plain text from ali@colaberry.com with Ali bcc'd, through sendFirstContactAsAli (kill switch, no dev sends, style lint,
 *   signature, ledger). The body is sendableBody(draft): the private link would otherwise read as a signature and the
 *   email would go out unsigned (followUpDrafter.ts).
 * - A failed or skipped send lets go of the claim and records why (send_error); the contact stays ready and a retry is
 *   the same tap. The email ledger retries a 'failed' row, so a retry after a relay error is safe.
 *
 * Failure modes handled: relay failure, kill switch on, email not configured, style refusal, a stuck ledger claim
 * (InFlight: needs an operator to release it with releaseClaim), a crash after claiming (the review shows Interrupted
 * after SEND_STALE_MINUTES and Try sending again takes the claim over), a crash after sending (the takeover hears
 * already_sent from the ledger and marks it sent). Not handled: recalling a sent email (impossible).
 */

export { SEND_STALE_MINUTES };
export const followUpEventId = (contactId: string, revision: number): string => `synapse-connect-followup-${contactId}-r${revision}`;
export type SendFn = (input: SendFirstContactAsAliInput) => Promise<SendReplyAsAliOutcome>;

export type SendPlan =
  | { kind: 'ok' | 'already' | 'stale' | 'expired' | 'sent' | 'sending' | 'not_ready' | 'no_email' }
  | { kind: 'problems'; problems: string[] };

/** The approval checks, plus the two only a send needs: an address to send to, and no return figure in the text. */
export function planSend(r: StoredReview & { card: StoredCard }, seenRevision: number, baseUrl: string, now: Date): SendPlan {
  const p = planApprove(r, seenRevision, baseUrl, now);
  if (p.kind !== 'ok' && p.kind !== 'already') return p;
  if (!r.email || !r.email.includes('@')) return { kind: 'no_email' };
  const text = `${r.card.subject}\n${r.card.body}`.split(cardLink(baseUrl, r.card.token)).join(' ');
  if (statesRoiFigure(text)) return { kind: 'problems', problems: ['a return figure (the email states no results)'] };
  return p;
}

/** The send_error class for an outcome that did not send. Short and stable: the review screen maps it to words. */
export function sendErrorClass(o: Exclude<SendReplyAsAliOutcome, { outcome: 'sent' }>): string {
  if (o.outcome === 'failed') return o.errorClass || 'SendFailed';
  if (o.reason === 'kill_switch_active') return 'SendStopped';
  if (o.reason === 'dev_environment' || o.reason === 'mandrill_not_configured') return 'NotConfigured';
  if (o.reason === 'in_flight') return 'InFlight';
  return 'SendSkipped';
}

export type SendResult = { kind: 'sent' | 'busy' } | { kind: 'failed'; errorClass: string };

export interface SendDeps {
  store: Pick<ReviewStore, 'claimSend' | 'markSent' | 'releaseSend'>;
  send?: SendFn;
  baseUrl: string;
  correlationId?: string;
  newClaim?: () => string;
}

/** Claims, sends and settles the card for `revision` (the caller has run planSend). Never throws for a send failure. */
export async function sendApprovedFollowUp(r: StoredReview & { card: StoredCard }, revision: number, deps: SendDeps): Promise<SendResult> {
  const claim = (deps.newClaim ?? randomUUID)();
  if (!(await deps.store.claimSend(r.id, revision, claim, SEND_STALE_MINUTES, String(r.email)))) return { kind: 'busy' };
  let outcome: SendReplyAsAliOutcome;
  try {
    outcome = await (deps.send ?? sendFirstContactAsAli)({
      recipient: String(r.email), subject: r.card.subject, body: sendableBody({ subject: r.card.subject, body: r.card.body }),
      businessEventId: followUpEventId(r.id, revision), tag: 'synapse-connect-followup', correlationId: deps.correlationId,
    });
  } catch (err) {
    const errorClass = (err as Error)?.name && (err as Error).name !== 'Error' ? (err as Error).name : 'SendFailed';
    await deps.store.releaseSend(r.id, claim, errorClass);
    return { kind: 'failed', errorClass };
  }
  if (outcome.outcome === 'sent' || (outcome.outcome === 'skipped' && outcome.reason === 'already_sent')) {
    await deps.store.markSent(r.id, claim);
    return { kind: 'sent' };
  }
  const errorClass = sendErrorClass(outcome);
  await deps.store.releaseSend(r.id, claim, errorClass);
  return { kind: 'failed', errorClass };
}
