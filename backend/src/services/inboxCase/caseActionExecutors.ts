import InboxCaseItem from '../../models/InboxCaseItem';
import InboxCaseAction from '../../models/InboxCaseAction';
import { getColaberryGmailClient, getPersonalGmailClient } from '../inbox/inboxSyncService';
import { archiveMessage as archiveHotmailMessage, isConfigured as isHotmailConfigured } from '../inbox/graphMailService';
import { bcPost, bcPut } from '../ops/basecampClient';
import { closeTicket } from '../ops/basecampTickets';
import { lintAliEmail, normalizeAliEmailText, normalizeAliSubject, STYLE_KIT_URL } from '../email/aliEmailStyle';
import { assertAutomatedSendAllowed } from '../automatedSendStop';

// Per-action-type executors for the durable-outbox action executor
// (caseExecutionService.ts). Each function performs exactly ONE external
// side effect and returns a JSON-serializable receipt, or throws a
// ClassifiedExecutionError. Nothing here decides ordering, retries, or
// idempotency — that is caseExecutionService's job; these functions are
// intentionally "dumb," which is what makes them safe to unit test with a
// mocked provider client and safe to retry from the outer loop.

export class ClassifiedExecutionError extends Error {
  constructor(public error_class: string, message: string) {
    super(message);
    this.name = 'ClassifiedExecutionError';
  }
}

function snapshotOf(item: InboxCaseItem | null): Record<string, any> {
  return (item?.snapshot as Record<string, any>) || {};
}

// Classifies a raw provider-client exception (Gmail/googleapis, MS Graph,
// Basecamp/axios) into a stable error_class, per CLAUDE.md's Observability
// Framework ("Generic Error is not an acceptable classification in
// production code paths"). Wraps every external call site below so
// caseExecutionService.ts's catch-all (`err?.error_class || err?.name ||
// 'Error'`) always sees something specific instead of falling through to a
// bare "Error" that tells nobody — human or dashboard — what actually
// happened or whether retrying is likely to help.
async function withClassifiedProviderCall<T>(providerLabel: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err: any) {
    if (err instanceof ClassifiedExecutionError) throw err;
    const status = err?.code ?? err?.response?.status ?? err?.status;
    const message = String(err?.message || err);
    // Matches autoArchiveService.ts's existing rate-limit detection pattern —
    // Gmail's SDK error `.code` isn't reliably numeric across error shapes,
    // so the message-text fallback carries real weight here.
    if (status === 429 || String(status) === '429' || /rate[- ]?limit/i.test(message)) {
      throw new ClassifiedExecutionError('RateLimitError', `${providerLabel}: ${message}`);
    }
    if (status === 401 || status === 403) {
      throw new ClassifiedExecutionError('AuthError', `${providerLabel}: ${message}`);
    }
    if (typeof status === 'number' && status >= 500) {
      throw new ClassifiedExecutionError('UpstreamUnavailable', `${providerLabel}: ${message}`);
    }
    if (err?.code === 'ETIMEDOUT' || err?.code === 'ECONNABORTED' || /timeout/i.test(message)) {
      throw new ClassifiedExecutionError('TimeoutError', `${providerLabel}: ${message}`);
    }
    throw new ClassifiedExecutionError('UpstreamError', `${providerLabel}: ${message}`);
  }
}

// Builds a base64url-encoded RFC 2822 message for gmail.users.messages.send,
// threaded via In-Reply-To/References when the original message-id is known.
function buildRawMimeReply(params: { to: string; subject: string; body: string; inReplyTo?: string | null }): string {
  const headers = [
    `To: ${params.to}`,
    `Subject: ${params.subject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'MIME-Version: 1.0',
  ];
  if (params.inReplyTo) {
    headers.push(`In-Reply-To: ${params.inReplyTo}`, `References: ${params.inReplyTo}`);
  }
  const message = `${headers.join('\r\n')}\r\n\r\n${params.body}`;
  return Buffer.from(message).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function executeEmailSend(action: InboxCaseAction, item: InboxCaseItem | null): Promise<Record<string, unknown>> {
  // Stop guard (R4 stop B): first line. AutomatedSendBlockedError; caseExecutionService turns it
  // back into APPROVED (no attempt used), never FAILED.
  await assertAutomatedSendAllowed('inbox_case_email');
  if (!item) throw new ClassifiedExecutionError('ValidationError', 'EMAIL_SEND action has no target item');
  const gmail = item.provider === 'gmail_personal' ? getPersonalGmailClient() : getColaberryGmailClient();
  if (!gmail) throw new ClassifiedExecutionError('ProviderNotConfiguredError', `Gmail client not configured for ${item.provider}`);

  const snap = snapshotOf(item);
  // For an inbound email, the customer is the sender we reply to. For a
  // sent_email item (the reply-target fallback in caseActionPlanner.ts for
  // cases with no included inbound item), Ali/Colaberry was the sender, so
  // the customer is the recipient instead.
  const to = item.source_type === 'sent_email' ? (Array.isArray(snap.to_addresses) ? snap.to_addresses[0] : undefined) : snap.from_address;
  if (!to) throw new ClassifiedExecutionError('ValidationError', 'Reply target has no resolvable recipient on record');

  // Second half of the style guard (STYLE_KIT_URL). The planner already
  // normalized this draft, but a body can also be edited between proposal and
  // approval — and this is the last point before it leaves as Ali. Normalize
  // again (idempotent), then REFUSE the send if a hard violation survives:
  // an email that breaks the three non-negotiables is incorrect however good
  // its content is, and a refusal here is a FAILED action Ali can see and
  // retry, never a silently wrong email in a customer's inbox.
  const subject = normalizeAliSubject(String(action.payload.subject || `Re: ${item.title}`));
  const body = normalizeAliEmailText(String(action.payload.body || ''));
  const style = lintAliEmail({ subject, text: body });
  if (!style.ok) {
    throw new ClassifiedExecutionError(
      'StyleViolationError',
      `Draft violates Ali's email style kit (${style.hardFails.map((f) => f.rule).join(', ')}). See ${STYLE_KIT_URL}`,
    );
  }

  const raw = buildRawMimeReply({
    to,
    subject,
    body,
    inReplyTo: snap.message_id,
  });

  const res = await withClassifiedProviderCall('gmail', () =>
    gmail.users.messages.send({ userId: 'me', requestBody: { raw, threadId: snap.thread_id || undefined } })
  );

  return { message_id: res.data.id, thread_id: res.data.threadId, sent_to: to, style_soft_fails: style.softFails.map((f) => f.rule) };
}

const RESOLVED_LABEL = 'Inbox Intel/Resolved';

async function ensureGmailLabel(gmail: any, labelName: string): Promise<string> {
  const list = await withClassifiedProviderCall<any>('gmail', () => gmail.users.labels.list({ userId: 'me' }));
  const existing = (list.data.labels || []).find((l: any) => l.name === labelName);
  if (existing?.id) return existing.id;
  const created = await withClassifiedProviderCall<any>('gmail', () =>
    gmail.users.labels.create({
      userId: 'me',
      requestBody: { name: labelName, labelListVisibility: 'labelShow', messageListVisibility: 'show' },
    })
  );
  return created.data.id;
}

export async function executeEmailLabel(action: InboxCaseAction, item: InboxCaseItem | null): Promise<Record<string, unknown>> {
  if (!item) throw new ClassifiedExecutionError('ValidationError', 'EMAIL_LABEL action has no target item');
  const gmail = item.provider === 'gmail_personal' ? getPersonalGmailClient() : getColaberryGmailClient();
  if (!gmail) throw new ClassifiedExecutionError('ProviderNotConfiguredError', `Gmail client not configured for ${item.provider}`);

  const labelName = String(action.payload.label || RESOLVED_LABEL);
  const labelId = await ensureGmailLabel(gmail, labelName);

  await withClassifiedProviderCall('gmail', () =>
    gmail.users.messages.modify({
      userId: 'me',
      id: item.source_id,
      requestBody: { removeLabelIds: ['INBOX'], addLabelIds: [labelId] },
    })
  );

  return { message_id: item.source_id, label_applied: labelName };
}

export async function executeEmailArchive(action: InboxCaseAction, item: InboxCaseItem | null): Promise<Record<string, unknown>> {
  if (!item) throw new ClassifiedExecutionError('ValidationError', 'EMAIL_ARCHIVE action has no target item');
  if (item.provider !== 'hotmail') {
    // Gmail providers use label-based state (EMAIL_LABEL); this path is Hotmail-only.
    return executeEmailLabel(action, item);
  }
  if (!isHotmailConfigured()) throw new ClassifiedExecutionError('ProviderNotConfiguredError', 'Hotmail/Graph not configured');
  await withClassifiedProviderCall('hotmail', () => archiveHotmailMessage(item.source_id));
  return { message_id: item.source_id, archived: true };
}

export async function executeBasecampComment(action: InboxCaseAction, item: InboxCaseItem | null): Promise<Record<string, unknown>> {
  const projectId = (action.payload.project_id as string) || (item?.snapshot as any)?.project_id;
  const recordingId = action.target_id || item?.source_id;
  if (!projectId || !recordingId) {
    throw new ClassifiedExecutionError('ValidationError', 'BASECAMP_COMMENT action missing project_id or recording id');
  }
  const content = String(action.payload.comment || '');
  const res = await withClassifiedProviderCall('basecamp', () =>
    bcPost<{ id: number; created_at: string }>(`/buckets/${projectId}/recordings/${recordingId}/comments.json`, { content })
  );
  return { comment_id: res.id, created_at: res.created_at };
}

export async function executeBasecampUpdateTodo(action: InboxCaseAction, item: InboxCaseItem | null): Promise<Record<string, unknown>> {
  const projectId = (action.payload.project_id as string) || (item?.snapshot as any)?.project_id;
  const todoId = action.target_id || item?.source_id;
  if (!projectId || !todoId) throw new ClassifiedExecutionError('ValidationError', 'BASECAMP_UPDATE_TODO missing project_id or todo id');
  await withClassifiedProviderCall('basecamp', () => bcPut(`/buckets/${projectId}/todos/${todoId}.json`, action.payload.updates || {}));
  return { todo_id: todoId, updated: true };
}

export async function executeBasecampCompleteTodo(action: InboxCaseAction, item: InboxCaseItem | null): Promise<Record<string, unknown>> {
  const projectId = (action.payload.project_id as string) || (item?.snapshot as any)?.project_id;
  const todoId = action.target_id || item?.source_id;
  if (!projectId || !todoId) throw new ClassifiedExecutionError('ValidationError', 'BASECAMP_COMPLETE_TODO missing project_id or todo id');
  // Closes only through the two-PDF gate (Ali, 2026-12-04). A refusal leaves the to-do open and fails the action
  // with the gate's reason, so the operator sees what is missing instead of a silent close.
  const verdict = await withClassifiedProviderCall('basecamp', () => closeTicket(String(projectId), todoId));
  if (!verdict.ok) throw new ClassifiedExecutionError('ContractViolation', `Basecamp close gate refused (rule ${verdict.rule}): ${verdict.reason}`);
  return { todo_id: todoId, completed: true, already: verdict.already };
}

// Internal, non-external actions: always succeed deterministically, no
// network call, verification is trivial (re-read the row).
export async function executeInternalAction(action: InboxCaseAction): Promise<Record<string, unknown>> {
  return { action_type: action.action_type, applied_at: new Date().toISOString(), payload: action.payload };
}

export type ActionExecutor = (action: InboxCaseAction, item: InboxCaseItem | null) => Promise<Record<string, unknown>>;

export const ACTION_EXECUTORS: Partial<Record<string, ActionExecutor>> = {
  EMAIL_SEND: executeEmailSend,
  EMAIL_LABEL: executeEmailLabel,
  EMAIL_ARCHIVE: executeEmailArchive,
  BASECAMP_COMMENT: executeBasecampComment,
  BASECAMP_UPDATE_TODO: executeBasecampUpdateTodo,
  BASECAMP_COMPLETE_TODO: executeBasecampCompleteTodo,
  MARK_WAITING: executeInternalAction,
  MARK_DELEGATED: executeInternalAction,
  CREATE_FOLLOWUP: executeInternalAction,
  NO_ACTION: executeInternalAction,
  EMAIL_DRAFT: executeInternalAction, // a draft "executes" by existing in payload for review; nothing external happens
};
