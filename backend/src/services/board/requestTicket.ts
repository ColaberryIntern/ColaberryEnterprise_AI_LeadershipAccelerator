/**
 * One ticket per approved intern request, in the internship project's "Intern Requests" list (CC-20261201-4x3a).
 *
 *   tool    the existing build handoff (prepareToolBuildHandoff: scaffold + Claude Code prompt), now opened in the Tools group
 *   change  a ticket built here from the request's own text and thread, in the Change Requests group
 *
 * Both are assigned to Ali with the requester following (see services/ops/internRequestTickets), and when a ticket is OPENED
 * its link is posted on the request's thread, so Enterprise, the approver's Brief and the intern's board all carry it (Ali:
 * "Always include links to the ticket if there is one"). An existing ticket is returned as it is and nothing is posted twice.
 *
 * The ticket tells whoever works it (the Claude tab connected to it) to post plain-language progress the intern can follow and
 * to close only under the two-visual-PDF rule. Done is measurable for a tool (/api/admin/tools usable: true); for a change it is
 * the change being live, which Ali confirms.
 */
export type TicketKind = 'tool' | 'change';

export interface ChangeRequestLike { id: string; kind: string; title: string; domain_key: string; status: string; description: string | null; requested_by_identity: string }
export interface MessageLike { author: string; body: string; at: string }

export type TicketOutcome =
  | { kind: 'opened' | 'exists'; url: string; follower: boolean | null }
  | { kind: 'not_found' | 'not_approved' | 'wrong_kind' | 'no_detail' | 'failed'; message: string };

const esc = (s: string): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const APP_URL = (): string => process.env.FRONTEND_URL || 'https://enterprise.colaberry.ai';

/** Pure. The instructions on every ticket, for the Claude tab that works it. */
export function workRules(kind: TicketKind): string[] {
  return [
    'This ticket is worked from the Tab Board: its Claude tab is responsible for finishing it and posting here.',
    'Post a comment at each milestone in plain words the intern can follow: what changed, what is next, and when it will be ready.',
    'Before completing it, attach two visual PDFs (what was built, and proof it works) and a closing comment.',
    kind === 'tool'
      ? 'Done is not "approved" and not "merged": it is /api/admin/tools reporting usable: true for the agent that asked.'
      : 'Done is the change being live and checked, not merged. Ask Ali before merging or deploying.',
  ];
}

/** Pure. A change request's Claude Code prompt. */
export function changePrompt(r: ChangeRequestLike, requesterName: string): string {
  return [
    `Make the approved change request "${r.title}" for agent domain ${r.domain_key}.`,
    '',
    `What ${requesterName || 'the intern'} asked for:`,
    `  ${(r.description || '').trim() || '(only the title was filed: read the thread below, and ask the intern on this ticket if it is still unclear)'}`,
    '',
    'Work it in this repository under CLAUDE.md. Read the thread on this ticket first; then plan, build, test, and post progress here.',
    ...workRules('change'),
    '',
    `Change request id: ${r.id}`,
  ].join('\n');
}

/** Pure. A change request ticket's body. Carries the request id in plain text, which is what findTicket searches. */
export function changeTicketHtml(r: ChangeRequestLike, requesterName: string, thread: MessageLike[]): string {
  const prompt = changePrompt(r, requesterName);
  const msgs = thread.length
    ? thread.map((m) => `<li><strong>${esc(m.author)}</strong> (${esc(m.at.slice(0, 10))}): ${esc(m.body)}</li>`).join('')
    : '<li>No messages yet.</li>';
  return [
    `<div><strong>Approved change request.</strong> ${esc(requesterName || r.requested_by_identity)} asked for this, and it was approved on the Tab Board (<a href="${APP_URL()}/admin/change-requests">Enterprise change requests</a>). They follow this ticket, so every comment here reaches them.</div>`,
    `<div><br><strong>Domain:</strong> ${esc(r.domain_key)}</div>`,
    `<div><br><strong>What they asked:</strong></div><pre>${esc((r.description || '').trim() || '(only the title was filed)')}</pre>`,
    `<div><br><strong>Thread so far:</strong></div><ul>${msgs}</ul>`,
    `<div><br><strong>Paste this into Claude Code:</strong></div><pre>${esc(prompt)}</pre>`,
    `<div><br>Change request id: ${esc(r.id)}</div>`,
  ].join('');
}

export function changeTicketTitle(r: ChangeRequestLike): string {
  return `Change request: ${r.title} (${r.domain_key})`.slice(0, 250);
}

/** Pure. The thread message that carries the ticket link to everyone who reads the request. */
export function ticketMessage(url: string, follower: boolean | null): string {
  return `🎫 Ticket opened in Basecamp: ${url}\n` + (follower
    ? 'Ali owns it, and you are following it, so every update arrives there.'
    : 'Ali owns it. Updates are posted there.');
}

export interface ChangeTicketDeps {
  findTicket: (id: string) => Promise<string | null>;
  openTicket: (input: { title: string; description: string; requesterEmail: string }) => Promise<{ url: string; follower: boolean }>;
}

/** The change-request flow with its I/O injected. Idempotent through findTicket. */
export async function prepareChangeTicket(r: ChangeRequestLike | null, requesterName: string, thread: MessageLike[], deps: ChangeTicketDeps): Promise<TicketOutcome> {
  if (!r) return { kind: 'not_found', message: 'No such request.' };
  if (r.kind !== 'change') return { kind: 'wrong_kind', message: 'This is a tool request: it gets the build ticket.' };
  if (r.status !== 'approved') return { kind: 'not_approved', message: `This request is ${r.status}. A ticket is opened once it is approved.` };
  const existing = await deps.findTicket(r.id);
  if (existing) return { kind: 'exists', url: existing, follower: null };
  const made = await deps.openTicket({ title: changeTicketTitle(r), description: changeTicketHtml(r, requesterName, thread), requesterEmail: r.requested_by_identity });
  return { kind: 'opened', url: made.url, follower: made.follower };
}

/**
 * Opens (or finds) the ticket for one request and, when it was opened now, posts the link on the request's thread as the
 * approver who pressed the button. I/O through dynamic imports so the route tests can mock each piece.
 */
export async function openRequestTicket(kind: TicketKind, id: string, actorEmail: string): Promise<TicketOutcome> {
  const ops = await import('../ops/internRequestTickets');
  const { default: ChangeRequest } = await import('../../models/AgentDomainChangeRequest');
  const row = await ChangeRequest.findByPk(id);
  const r = row ? (row.get({ plain: true }) as unknown as ChangeRequestLike) : null;
  let outcome: TicketOutcome;
  if (kind === 'tool') {
    if (!r) return { kind: 'not_found', message: 'No such request.' };
    const { default: Detail } = await import('../../models/AgentDomainToolRequestDetail');
    const detail = await Detail.findByPk(id);
    if (!detail) return { kind: 'no_detail', message: 'This request carries no details, so there is nothing to hand off.' };
    const { prepareToolBuildHandoff, requestDeps } = await import('../agentDomain/toolBuildHandoff');
    let follower: boolean | null = null;
    const out = await prepareToolBuildHandoff({ requestId: id, toolName: detail.tool_name }, {
      ...requestDeps(),
      findTicket: (rid: string) => ops.findTicket('tool', rid),
      openTicket: async (input: { title: string; description: string }) => {
        const made = await ops.openTicket('tool', { ...input, requesterEmail: r.requested_by_identity });
        follower = made.follower;
        return made.url;
      },
    });
    if (out.kind === 'opened' || out.kind === 'exists') {
      const url = out.handoff.ticket.url;
      outcome = url ? { kind: out.kind, url, follower } : { kind: 'failed', message: 'Basecamp did not open the ticket: ' + (out.handoff.ticket.error || 'no reason given') };
    } else {
      outcome = out.kind === 'not_approved' ? { kind: 'not_approved', message: `This request is ${out.status}. A build ticket is opened once it is approved to build.` }
        : out.kind === 'not_a_tool_request' ? { kind: 'wrong_kind', message: 'This is a change request: it gets a change ticket.' }
          : out.kind === 'not_found' ? { kind: 'not_found', message: 'No such request.' }
            : { kind: 'no_detail', message: 'This request carries no details, so there is nothing to hand off.' };
    }
  } else {
    const { listMessages } = await import('../agentDomain/toolRequestConversationService');
    const { requesterNames } = await import('./boardPeople');
    const thread = r ? (await listMessages(id)).map((m) => ({ author: m.author_identity, body: m.body, at: m.posted_at })) : [];
    const name = r ? ((await requesterNames([r.requested_by_identity]))(r.requested_by_identity) || '') : '';
    outcome = await prepareChangeTicket(r, name, thread, {
      findTicket: (rid) => ops.findTicket('change', rid),
      openTicket: (input) => ops.openTicket('change', input),
    });
  }
  if (outcome.kind === 'opened') {
    try {
      const { postMessage } = await import('../agentDomain/toolRequestConversationService');
      await postMessage({ changeRequestId: id, authorIdentity: actorEmail, body: ticketMessage(outcome.url, outcome.follower) });
    } catch (err) {
      // The ticket stands; only the thread note is missing. Logged, never swallowed.
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'request_ticket_thread_note_failed',
        error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { kind, id } }));
    }
  }
  return outcome;
}
