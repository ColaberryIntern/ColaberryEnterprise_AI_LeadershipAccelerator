/**
 * What the sync job posts to a Basecamp ticket, as a pure, deterministic list of events (CC-20261201-4x3a, T008).
 *
 * Every event has a stable key (board_ticket_events UNIQUE(ticket_id, event_key)), so the same snapshot always yields the
 * same keys and a rerun posts nothing new. Order: by time, then key; the decline note and the completion come last.
 *
 * Visibility (interns follow these tickets):
 *   request: only what the requester already sees on their own request (decisions with their reasons, the thread);
 *   gov: stage changes, "5 days to the due date", and needs ANSWERED, by their question only, never the answer (answers can
 *        carry amounts). Approval and pricing needs are never posted (kind 'approval' or isPricingNeed), and a need whose
 *        kind is not on record is skipped rather than guessed.
 * What is already in the ticket body when it opened (the thread, the stage) is not posted again: request events from
 * before the ticket's creation are skipped, and the first gov sync records the current stage silently (`html: null`).
 */
import { isPriority } from './boardGovBrief';
import { dayLabel, needsOwner, ownerDueOn } from './requestOwner';

export interface SyncEvent {
  key: string;
  /** Null: record the key without posting (a baseline). */
  html: string | null;
  /** Record this key (with no post) only once the ticket's to-do is completed; until then it is checked every run. */
  whenCompleted?: boolean;
  /** Complete the ticket's to-do after the post (a declined request). */
  complete?: boolean;
  /**
   * Make this person the ticket's one owner, due on this day, BEFORE the post (an approved change request,
   * CC-20261212-knae). A completed to-do is left alone and the post is skipped.
   */
  assign?: { email: string; dueOn: string; followerEmail: string | null;
    /** Posted INSTEAD (key kept, no retry loop) when the owner is not a person in the Basecamp project. */
    unassignableHtml: string };
  at: string;
}

export interface DecisionLike { id: string; verb: string; by: string; at: string; reason: string | null; missingField: string | null; assignedTool: string | null }
export interface MessageLike { id: string; author: string; body: string; at: string }

export interface RequestSnapshot {
  id: string;
  kind: 'tool' | 'change';
  status: string;
  /** Change requests: who decided and the decline reason, from the request row. */
  decidedBy: string | null;
  decidedAt: string | null;
  declinedReason: string | null;
  decisions: DecisionLike[];
  messages: MessageLike[];
  /** Approved tools only: the scaffold + Claude Code prompt (toolBuildHandoff), whatever screen approved it. */
  scaffoldHtml: string | null;
  /** The requester, kept as a follower when the approver becomes the ticket's owner. Optional for older callers. */
  requestedBy?: string | null;
}

/** `ask`: the need's own ask when the gap carries one (stricter pricing check than the gap's question alone). */
export interface AnsweredNeed { key: string; question: string; ask?: string | null; kind: string | null; at: string }
export interface GovSnapshot { stage: string; stageLabel: string; daysLeft: number | null; closeDate: string | null; answered: AnsweredNeed[] }

const esc = (s: string): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const para = (s: string): string => esc(s).replace(/\r?\n/g, '<br>');
const FIELD = (f: string): string => f.replace(/_/g, ' ');

function decisionHtml(d: DecisionLike, who: string): string | null {
  const why = d.reason?.trim() ? `: ${para(d.reason.trim())}` : '.';
  switch (d.verb) {
    case 'approve_to_build': return `<p><strong>Approved to build</strong> by ${esc(who)}${why}</p>`;
    case 'assign_existing_tool': return `<p><strong>Answered with an existing tool</strong> (${esc(d.assignedTool ?? 'named on the request')}) by ${esc(who)}${why}</p>`;
    case 'send_back': return `<p><strong>Sent back</strong> by ${esc(who)}${d.missingField ? ` for more on ${esc(FIELD(d.missingField))}` : ''}${why} Update and resubmit the request on the Tab Board.</p>`;
    default: return null; // deny is the decline note below; 'nothing' is not an event anyone acts on
  }
}

/** Pure. The owner comment: who does it, by when, and who is following. */
function ownerHtml(owner: string, dueOn: string, requester: string): string {
  const who = esc(owner);
  return `<p><strong>Owner: ${who}</strong>, due ${esc(dayLabel(dueOn))}. ${who} does this change from the Tab Board and posts progress here.`
    + `${requester ? ` ${esc(requester)}, who asked for it, stays on this ticket and will see each update.` : ''}</p>`;
}

/**
 * Pure. The events for one intern request, for a ticket created at `ticketCreatedAt`. `now` dates a new owner's due day.
 *
 * `owner` (CC-20261212-knae) is emitted for every approved CHANGE request, INCLUDING one approved before its ticket opened
 * and one approved before this rule shipped: an approved request with nobody named is exactly the gap being closed, so the
 * backlog gets owners too. Its due date counts from `now`, never from an old approval (a due date in the past helps
 * nobody). The key is claimed once, so a later run never re-dates it.
 */
export function requestEvents(s: RequestSnapshot, ticketCreatedAt: string, nameOf: (id: string) => string, now: Date = new Date()): SyncEvent[] {
  const after = (at: string) => Date.parse(at) > Date.parse(ticketCreatedAt);
  const out: SyncEvent[] = [];
  for (const d of s.decisions) {
    const html = after(d.at) ? decisionHtml(d, nameOf(d.by)) : null;
    if (html) out.push({ key: `decision:${d.id}`, html, at: d.at });
  }
  for (const m of s.messages) {
    if (after(m.at)) out.push({ key: `message:${m.id}`, html: `<p><strong>${esc(nameOf(m.author))}</strong> wrote:</p><p>${para(m.body)}</p>`, at: m.at });
  }
  if (s.kind === 'change' && s.status === 'approved' && s.decidedAt && after(s.decidedAt)) {
    out.push({ key: 'approved', html: `<p><strong>Approved</strong> by ${esc(nameOf(s.decidedBy ?? ''))}. Work it on this ticket.</p>`, at: s.decidedAt });
  }
  if (s.kind === 'tool' && s.status === 'approved' && s.scaffoldHtml) out.push({ key: 'scaffold', html: s.scaffoldHtml, at: '9999-01-01T00:00:00Z' });
  if (needsOwner(s.kind, s.status, s.decidedBy)) {
    const dueOn = ownerDueOn(now);
    const requester = s.requestedBy ? nameOf(s.requestedBy) : '';
    // Same instant as the `approved` note and a later key ('owner' > 'approved'), so the ticket reads in that order.
    out.push({ key: 'owner', html: ownerHtml(nameOf(s.decidedBy ?? ''), dueOn, requester),
      assign: { email: s.decidedBy ?? '', dueOn, followerEmail: s.requestedBy ?? null,
        unassignableHtml: `<p><strong>No owner assigned:</strong> ${esc(nameOf(s.decidedBy ?? ''))} approved this but is not a person in this Basecamp project, so the ticket could not be assigned to them. Assign it by hand.</p>` }, at: s.decidedAt ?? '9999-01-01T00:00:00Z' });
    // Recorded silently once the to-do is finished, so the board stops showing an owner and a due date for done work.
    out.push({ key: 'owner:closed', html: null, whenCompleted: true, at: s.decidedAt ?? '9999-01-01T00:00:00Z' });
  }
  out.sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
  if (s.status === 'declined') {
    const deny = [...s.decisions].reverse().find((d) => d.verb === 'deny');
    const who = nameOf(deny?.by ?? s.decidedBy ?? '') || 'Ali or Kes';
    const reason = (deny?.reason ?? s.declinedReason ?? '').trim() || 'no reason was recorded';
    out.push({ key: 'declined', html: `<p><strong>Declined by ${esc(who)}:</strong> ${para(reason)}</p><p>This request is closed, so this ticket is complete.</p>`,
      complete: true, at: deny?.at ?? s.decidedAt ?? '9999-12-31T00:00:00Z' });
  }
  return out;
}

/** Pure. The events for one gov contract. `hasStage`: a stage key was ever recorded for this ticket. */
export function govEvents(g: GovSnapshot, ticketCreatedAt: string, hasStage: boolean, isPricing: (n: { key: string; ask: string }) => boolean): SyncEvent[] {
  const out: SyncEvent[] = [];
  const now = '9999-01-01T00:00:00Z';
  out.push({ key: `stage:${g.stage}`, html: hasStage ? `<p><strong>Stage:</strong> ${esc(g.stageLabel)}</p>` : null, at: now });
  for (const n of g.answered) {
    if (Date.parse(n.at) <= Date.parse(ticketCreatedAt)) continue;
    if (!n.kind || n.kind === 'approval' || isPricing({ key: n.key, ask: n.question }) || (n.ask && isPricing({ key: n.key, ask: n.ask }))) continue;
    out.push({ key: `answered:${n.key}`, html: `<p><strong>Answered:</strong> ${para(n.question)}</p>`, at: n.at });
  }
  if (isPriority(g.daysLeft)) {
    out.push({ key: 'due5', at: now, html: `<p><strong>Priority:</strong> ${g.daysLeft != null && g.daysLeft < 0 ? 'past' : 'within 5 days of'} the due date (${esc(g.closeDate?.slice(0, 10) ?? 'unknown')}). Finish the open needs and submit the proposal to Ali for final sign-off.</p>` });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
}
