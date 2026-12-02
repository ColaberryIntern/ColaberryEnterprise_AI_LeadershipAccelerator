/**
 * The Basecamp ticket body for an intern TOOL request, at ANY status (CC-20261201-4x3a, T003, 2026-12-02).
 *
 * Why not the build handoff (services/agentDomain/toolBuildHandoff.prepareToolBuildHandoff)? That flow refuses anything
 * not yet approved to build (`not_approved`), while Ali's rule is that the FIRST click on any request opens its ticket so
 * the intern can follow from the start. So the ticket is built here from the request row and its detail row (the form the
 * intern filled in). The build scaffold and Claude Code prompt arrive later as a comment, posted once by the sync job
 * (services/board/ticketSync.ts, event key `scaffold`) when the request is approved, from whatever screen approved it.
 *
 * The body carries "Tool request id: <id>" in plain text: findTicket (and the build handoff's own dedup) searches for it,
 * so a ticket opened here is the one ticket every later path finds. Pure: no I/O.
 */
export interface ToolDetailLike {
  tool_name: string;
  purpose: string;
  task_unblocked: string;
  manual_today: string;
  acts_on_output: string;
  judged_threshold: string;
  tried_in_product: string;
  missing_from_product: string;
  needed_by: string;
}

export interface ToolRequestLike { id: string; title: string; domain_key: string; status: string; requested_by_identity: string }

const esc = (s: unknown): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The form, in the order an approver reads it. Labels match the board's Brief. */
export const TOOL_FORM_FIELDS: ReadonlyArray<[keyof ToolDetailLike, string]> = [
  ['tool_name', 'Tool'],
  ['purpose', 'What it does'],
  ['task_unblocked', 'Task it unblocks'],
  ['manual_today', 'How it is done by hand today'],
  ['acts_on_output', 'Who acts on its output'],
  ['judged_threshold', 'How we judge it works'],
  ['tried_in_product', 'Tried in the product already?'],
  ['missing_from_product', 'What is missing from the product'],
  ['needed_by', 'Needed by'],
];

/** Pure. The sentence that keeps a ticket to its one request (Ali: "make it really clear what the ticket is for"). */
export function scopeLine(what: string): string {
  return `This ticket is ONLY for ${what}. Anything else, even a related idea or another capability, gets its own request.`;
}

/** Pure. Where a request stands, in words, at the moment its ticket is opened. */
export function statusWords(status: string): string {
  switch (status) {
    case 'submitted': return 'waiting on a decision from Ali or Kes';
    case 'approved': return 'approved';
    case 'declined': return 'declined';
    default: return status;
  }
}

export function toolTicketTitle(r: ToolRequestLike, d: ToolDetailLike | null): string {
  return `Tool request: ${d?.tool_name || r.title} (${r.domain_key})`.slice(0, 250);
}

/** Pure. The ticket body for a tool request. `rules` are the shared work rules (requestTicket.workRules('tool')); `thread` is
 * the request's messages so far (oldest first), so a send-back already on the thread is on the ticket too. */
export function toolTicketHtml(r: ToolRequestLike, d: ToolDetailLike | null, requesterName: string, rules: string[],
  thread: Array<{ author: string; body: string; at: string }> = []): string {
  const who = esc(requesterName || r.requested_by_identity);
  const form = d
    ? `<ul>${TOOL_FORM_FIELDS.map(([k, label]) => `<li><strong>${label}:</strong> ${esc(d[k]) || '<em>(blank)</em>'}</li>`).join('')}</ul>`
    : '<div><em>The request carries no form details yet.</em></div>';
  return [
    `<div><strong>${esc(scopeLine(`the tool request "${d?.tool_name || r.title}"`))}</strong></div>`,
    `<div><br>${who} asked for this tool. It is ${esc(statusWords(r.status))}. ${who} follows this ticket, so every update posted here reaches them: decisions, questions, changes to the request, and build progress.</div>`,
    `<div><br><strong>Domain:</strong> ${esc(r.domain_key)}</div>`,
    `<div><br><strong>The request as filed:</strong></div>${form}`,
    `<div><br><strong>Thread so far:</strong></div><ul>${thread.length
      ? thread.map((m) => `<li><strong>${esc(m.author)}</strong> (${esc(String(m.at).slice(0, 10))}): ${esc(m.body)}</li>`).join('')
      : '<li>No messages yet.</li>'}</ul>`,
    '<div><br><strong>How this ticket is worked:</strong></div>',
    `<ul>${rules.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`,
    '<div><br>When it is approved, the build scaffold and the Claude Code prompt are posted here as a comment.</div>',
    `<div><br>Tool request id: ${esc(r.id)}</div>`,
  ].join('');
}
