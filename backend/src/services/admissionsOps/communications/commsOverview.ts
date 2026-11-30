/**
 * The Communications screen (AO7.2, kit demo/Communications.html): one inbox over the channels this platform can read,
 * a thread with its messages in time order across channels, and the before-you-send panel. Channels it cannot read
 * are listed by name with what each needs; none is invented. A draft goes to Approvals (communications.draftMessage);
 * to more than one person it is level 5. Read only.
 */
import AdmissionsOpsApproval from '../../../models/AdmissionsOpsApproval';
import { centralDay } from '../alerts/alertEngine';
import { retrieve } from '../knowledge/knowledgeRules';
import { allVersions } from '../knowledge/knowledgeStore';
import { readOpenTickets } from '../support/supportQueries';
import { checkDraft, consentOf, findCommitments, plainText, type Channel, type OpenConversation, type ThreadMessage } from './beforeYouSend';
import { parseThreadRef, readInbox, readOptOuts, readPerson, readThread, type InboxRow, type MessageRow } from './commsQueries';

const DAY = 86_400_000;
export const WINDOW_DAYS = 90;
const CHANNEL_LABEL: Record<string, string> = { email: 'Email', sms: 'Text (GHL)', voice: 'Call', dm: 'Mentor or curriculum chat' };
export const NOT_READ = [
  { channel: 'GHL conversations', needs: 'A GHL v2 conversations read on the School of Data Analytics sub-account' },
  { channel: 'Gmail', needs: 'A connected company mailbox (M0 Q4); no personal mailbox is read' },
  { channel: 'Zendesk', needs: 'A Zendesk OAuth client with read scope, approved once' },
  { channel: 'WhatsApp', needs: 'Announcements and invitations only; group conversations are not read' },
];
export const BULK_RULE = 'Anything sent to more than one person is level 5 and waits for the owner. WhatsApp is announcements and invitations only.';

export type InboxFilter = 'all' | 'unanswered' | 'email' | 'sms' | 'voice' | 'dm';
export function assembleInbox(rows: InboxRow[], filter: InboxFilter, now: Date) {
  const threads = rows.map((r) => ({
    ref: r.ref, name: r.name?.trim() || 'Unnamed', last_at: new Date(r.last_at).toISOString(), messages: r.messages,
    channels: [...r.channels].sort().map((c) => CHANNEL_LABEL[c] ?? c), unanswered: r.last_direction === 'inbound',
    days_since: Math.max(0, Math.floor((now.getTime() - new Date(r.last_at).getTime()) / DAY)), channel_ids: [...r.channels].sort(),
  }));
  const counts = { all: threads.length, unanswered: threads.filter((t) => t.unanswered).length };
  const shown = threads.filter((t) => filter === 'all' || (filter === 'unanswered' ? t.unanswered : t.channel_ids.includes(filter)));
  return { generated_at: now.toISOString(), window_days: WINDOW_DAYS, filter, counts, threads: shown.map(({ channel_ids: _c, ...t }) => t), not_read: NOT_READ, rule: BULK_RULE };
}

export const toMessage = (m: MessageRow): ThreadMessage => ({ at: new Date(m.at).toISOString(), channel: m.channel, direction: m.direction === 'inbound' ? 'inbound' : 'outbound',
  source: m.provider, subject: m.subject, text: plainText(m.body), status: m.status });

export async function buildInbox(filter: InboxFilter, now: Date = new Date()) {
  return assembleInbox(await readInbox(new Date(now.getTime() - WINDOW_DAYS * DAY)), filter, now);
}

/** A thread and its before-you-send panel; null when the ref names no one. */
export async function buildThread(ref: string, now: Date = new Date()) {
  const parsed = parseThreadRef(ref);
  if (!parsed) return null;
  const person = await readPerson(parsed);
  if (!person) return null;
  const [rows, optOuts, tickets, approvals] = await Promise.all([
    readThread(parsed, new Date(now.getTime() - WINDOW_DAYS * DAY)), readOptOuts(person), readOpenTickets(),
    AdmissionsOpsApproval.findAll({ where: { status: 'open' }, order: [['created_at', 'ASC']], limit: 200 }),
  ]);
  // Time order across channels, oldest first, whatever order the reads arrive in (ties keep the read order).
  const messages = rows.map(toMessage).map((m, i) => ({ m, i })).sort((x, y) => x.m.at.localeCompare(y.m.at) || x.i - y.i).map((x) => x.m);
  const open: OpenConversation[] = [
    ...tickets.filter((t) => person.enrollment_id && t.enrollment_id === person.enrollment_id).map((t) => ({ kind: 'ticket' as const, label: `Ticket #${t.ticket_number}: ${t.title}`, since: new Date(t.created_at).toISOString(), link: '/admin/admissions-ops/support' })),
    ...approvals.filter((a) => { const p = (a.params ?? {}) as Record<string, unknown>; return p.threadRef === ref || (!!person.enrollment_id && p.ref === person.enrollment_id); }).map((a) => ({ kind: 'approval' as const, label: `Waiting in Approvals: ${a.summary}`, since: new Date(a.created_at).toISOString(), link: '/admin/admissions-ops/approvals' })),
  ];
  return {
    ref, name: person.name?.trim() || 'Unnamed', profile: person.enrollment_id ? `/admin/admissions-ops/students/${person.enrollment_id}` : person.lead_id ? `/admin/leads/${person.lead_id}` : null,
    messages, window_days: WINDOW_DAYS,
    before_you_send: {
      commitments: findCommitments(messages), commitments_note: 'Sentences that read as a promise, found by pattern. Read them before replying.',
      open, consent: consentOf(optOuts.map((o) => ({ channel: o.channel, source: o.source, at: new Date(o.at).toISOString() }))),
    },
  };
}

export async function checkThreadDraft(ref: string, input: { body: string; recipients: string; channel: Channel | null }, now: Date = new Date()) {
  const parsed = parseThreadRef(ref);
  const person = parsed ? await readPerson(parsed) : null;
  if (!person) return null;
  const [optOuts, docs] = await Promise.all([readOptOuts(person), allVersions()]);
  const today = centralDay(now);
  const search = (q: string) => { const r = retrieve(docs, q, today); return r.known ? r.matches : []; };
  return checkDraft(input, consentOf(optOuts.map((o) => ({ channel: o.channel, source: o.source, at: new Date(o.at).toISOString() }))), search);
}
