/**
 * govBasecamp (GV3.3, "Basecamp follows the contract on its own"): PURE planning. A gov contract event in, the Basecamp
 * operations it needs out. No I/O here; govBasecampRunner.ts executes the plan with an injected client.
 *
 * Design: "Basecamp: the same story, step by step" (SYNAPSE_GOV_PROCESS_BEFORE_AFTER, approved by Ali 2026-12-08).
 *
 *   phase_end          Orient / Draft / Package done: ONE comment on the contract ticket, takeaway first, the phase Brief
 *                      attached as a PDF.
 *   needs_open         ONE to-do for the gov lead (Sharath), "Answer N needs for <contract>", in the contract's list. A later
 *   needs_answered     event updates N on the same to-do; remaining = 0 completes it; new needs after that reopen it.
 *   approval_recorded  ONE comment naming who approved what and when (Central time). Never amounts or pricing.
 *   submitted          ONE comment with the portal receipt, the final Brief and the package summary attached, then the
 *                      ticket closes (the house close rule: a closed ticket carries its 2 PDFs).
 *
 * Idempotency: every comment carries a marker line `gov-evt:<projectId>:<key>` (visible text, because Basecamp's rich-text
 * sanitizer drops HTML comments) and has its own event key; the to-do is state-driven (desired title + completed state vs
 * what Basecamp holds), so firing any event twice leaves the same end state and posts nothing new.
 */
import { z } from 'zod';

export const GOV_PHASES = ['orient', 'draft', 'package'] as const;
export type GovPhase = (typeof GOV_PHASES)[number];
export const APPROVAL_KINDS = ['client_email', 'facts_review', 'gold_gate', 'contract'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

const PHASE_LABEL: Readonly<Record<GovPhase, string>> = { orient: 'Orient', draft: 'Draft', package: 'Package' };
const APPROVAL_LABEL: Readonly<Record<ApprovalKind, string>> = {
  client_email: 'the client email', facts_review: 'the facts review', gold_gate: 'the gold gate', contract: 'the contract',
};

/** A PDF the caller hands over: its bytes, or a path on this server. */
const pdfSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  bytes: z.instanceof(Buffer).optional(),
  path: z.string().trim().min(1).max(1000).optional(),
}).refine((p) => Boolean(p.bytes) !== Boolean(p.path), { message: 'Give exactly one of bytes or path.' });
export type PdfInput = z.infer<typeof pdfSchema>;

const base = {
  projectId: z.string().trim().min(1).max(100),
  contractTitle: z.string().trim().min(1).max(300),
  correlationId: z.string().max(100).optional(),
};
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const govEventSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('phase_end'), phase: z.enum(GOV_PHASES), takeaway: z.string().trim().min(1).max(600),
    /** Absent: the runner renders the phase Brief with renderBriefPdf (GV3.1). */
    brief: pdfSchema.optional() }),
  z.object({ ...base, type: z.literal('needs_open'), count: z.number().int().min(0).max(500), dueOn: ymd.optional() }),
  z.object({ ...base, type: z.literal('needs_answered'), remaining: z.number().int().min(0).max(500), dueOn: ymd.optional() }),
  z.object({ ...base, type: z.literal('approval_recorded'), what: z.enum(APPROVAL_KINDS),
    /** The caller's approval record id: one comment per approval, a new approval of the same thing gets its own. */
    approvalId: z.string().trim().min(1).max(100),
    approverName: z.string().trim().min(1).max(120), approverEmail: z.string().trim().email().max(200),
    at: z.string().datetime({ offset: true }), note: z.string().trim().max(300).optional() }),
  z.object({ ...base, type: z.literal('submitted'), at: z.string().datetime({ offset: true }),
    receipt: pdfSchema, packageSummary: pdfSchema,
    /** Absent: the runner renders the contract's final Brief with renderBriefPdf. */
    finalBrief: pdfSchema.optional() }),
  /** GV3.4: lost or pass closes the contract ticket with the reason (won becomes a delivery build instead). */
  z.object({ ...base, type: z.literal('result_recorded'), result: z.enum(['lost', 'pass']), reason: z.string().trim().min(1).max(600),
    at: z.string().datetime({ offset: true }), finalBrief: pdfSchema.optional() }),
]);
export type GovEvent = z.infer<typeof govEventSchema>;
export type GovEventType = GovEvent['type'];

/** Where a PDF comes from when the plan runs. */
export type PdfSource = { kind: 'given'; pdf: PdfInput } | { kind: 'render'; projectId: string; phase: GovPhase | 'final' }
  /** GV3.4: the result summary page, built from the event alone (renders even for a contract passed before submission). */
  | { kind: 'result_summary'; projectId: string; contractTitle: string; result: 'lost' | 'pass'; reason: string; at: string };
export interface PlannedAttachment { name: string; source: PdfSource }

/** One comment, posted once per key. `render` builds the HTML once the attachments' sgids are known. */
export interface CommentPlan {
  kind: 'comment';
  key: string;
  marker: string;
  attachments: PlannedAttachment[];
  render: (sgids: string[]) => string;
  /** submitted: close the contract ticket after the comment stands. */
  closeTicketAfter: boolean;
}

/** The gov lead's one needs to-do, driven to a desired state. */
export interface NeedsPlan {
  kind: 'needs';
  key: string;
  marker: string;
  count: number;
  title: string;
  description: string;
  dueOn: string | null;
}

export type GovPlan = CommentPlan | NeedsPlan;

const esc = (s: string): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slug = (s: string): string => s.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'contract';

/** Pure. The marker line that proves an event already landed on Basecamp. */
export function govEventMarker(projectId: string, key: string): string { return `gov-evt:${projectId}:${key}`; }

/** Pure. "Dec 8, 9:40 AM CT" (America/Chicago covers CST and CDT). */
export function centralTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'an unknown time';
  const s = d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `${s} CT`;
}

/** Pure. The to-do's title for N open needs. */
export function needsTitle(count: number, contractTitle: string): string {
  if (count === 0) return `Nothing waiting: every need is answered for ${contractTitle}`.slice(0, 250);
  return `Answer ${count} need${count === 1 ? '' : 's'} for ${contractTitle}`.slice(0, 250);
}

function markerHtml(marker: string): string { return `<p><em>ref ${esc(marker)}</em></p>`; }
function attachHtml(sgids: string[]): string { return sgids.map((s) => `<bc-attachment sgid="${esc(s)}"></bc-attachment>`).join(''); }
function pdfName(given: PdfInput | undefined, fallback: string): string {
  const n = given?.name?.trim() || fallback;
  return /\.pdf$/i.test(n) ? n : `${n}.pdf`;
}

/** Pure. The event's Basecamp plan. Validation is the caller's (govEventSchema); this trusts a parsed event. */
export function planGovEvent(ev: GovEvent): GovPlan[] {
  const title = esc(ev.contractTitle);
  const file = slug(ev.contractTitle);
  if (ev.type === 'phase_end') {
    const key = `phase:${ev.phase}`;
    const marker = govEventMarker(ev.projectId, key);
    const label = PHASE_LABEL[ev.phase];
    const source: PdfSource = ev.brief ? { kind: 'given', pdf: ev.brief } : { kind: 'render', projectId: ev.projectId, phase: ev.phase };
    return [{ kind: 'comment', key, marker, closeTicketAfter: false,
      attachments: [{ name: pdfName(ev.brief, `${file}-${ev.phase}-brief`), source }],
      render: (sgids) => [
        `<p><strong>Takeaway: ${esc(ev.takeaway)}</strong></p>`,
        `<p>${label} is done for "${title}". The ${label} Brief is attached.</p>`,
        attachHtml(sgids), markerHtml(marker),
      ].join('') }];
  }
  if (ev.type === 'needs_open' || ev.type === 'needs_answered') {
    const count = ev.type === 'needs_open' ? ev.count : ev.remaining;
    const marker = govEventMarker(ev.projectId, 'needs_todo');
    return [{ kind: 'needs', key: 'needs_todo', marker, count, title: needsTitle(count, ev.contractTitle), dueOn: ev.dueOn ?? null,
      description: [
        `<p>The open needs on "${title}" are waiting on you. Answer them in SYNAPSE (Gov Contracts); this to-do counts them and says "Nothing waiting" when the last one is answered.</p>`,
        markerHtml(marker),
      ].join('') }];
  }
  if (ev.type === 'approval_recorded') {
    const key = `approval:${ev.what}:${ev.approvalId}`;
    const marker = govEventMarker(ev.projectId, key);
    const what = APPROVAL_LABEL[ev.what];
    const when = centralTime(ev.at);
    return [{ kind: 'comment', key, marker, closeTicketAfter: false, attachments: [],
      render: () => [
        `<p><strong>Takeaway: ${esc(ev.approverName)} approved ${what}.</strong></p>`,
        `<p>Approved by ${esc(ev.approverName)} (${esc(ev.approverEmail)}) on ${esc(when)}${ev.note ? `: ${esc(ev.note)}` : '.'}</p>`,
        markerHtml(marker),
      ].join('') }];
  }
  if (ev.type === 'result_recorded') {
    const key = `result:${ev.result}`;
    const marker = govEventMarker(ev.projectId, key);
    const source: PdfSource = ev.finalBrief ? { kind: 'given', pdf: ev.finalBrief } : { kind: 'render', projectId: ev.projectId, phase: 'final' };
    const word = ev.result === 'lost' ? 'was not awarded to us' : 'was passed on';
    return [{ kind: 'comment', key, marker, closeTicketAfter: true,
      // Two distinct PDFs, so the house close gate (rule 1) closes the ticket: the final Brief and the result summary.
      attachments: [{ name: pdfName(ev.finalBrief, `${file}-final-brief`), source },
        { name: `${file}-result-summary.pdf`, source: { kind: 'result_summary', projectId: ev.projectId, contractTitle: ev.contractTitle,
          result: ev.result, reason: ev.reason, at: ev.at } }],
      render: (sgids) => [
        `<p><strong>Takeaway: "${title}" ${word} (${esc(centralTime(ev.at))}). This ticket is now closed.</strong></p>`,
        `<p>Reason: ${esc(ev.reason)}</p>`, '<p>Attached: the final Brief and the result summary.</p>',
        attachHtml(sgids), markerHtml(marker),
      ].join('') }];
  }
  const key = 'submitted';
  const marker = govEventMarker(ev.projectId, key);
  const finalSource: PdfSource = ev.finalBrief ? { kind: 'given', pdf: ev.finalBrief } : { kind: 'render', projectId: ev.projectId, phase: 'final' };
  return [{ kind: 'comment', key, marker, closeTicketAfter: true,
    attachments: [
      { name: pdfName(ev.receipt, `${file}-portal-receipt`), source: { kind: 'given', pdf: ev.receipt } },
      { name: pdfName(ev.finalBrief, `${file}-final-brief`), source: finalSource },
      { name: pdfName(ev.packageSummary, `${file}-package-summary`), source: { kind: 'given', pdf: ev.packageSummary } },
    ],
    render: (sgids) => [
      `<p><strong>Takeaway: "${title}" was submitted on ${esc(centralTime(ev.at))}. This ticket is now closed.</strong></p>`,
      '<p>Attached: the portal receipt, the final Brief and the package summary.</p>',
      attachHtml(sgids), markerHtml(marker),
    ].join('') }];
}

/** What Basecamp holds for the needs to-do (null: none exists yet). */
export interface TodoState { title: string; completed: boolean }
export type NeedsOp = 'create' | 'retitle';

/**
 * Pure. The writes that bring the needs to-do to its desired state: titled with N (count > 0) or "Nothing waiting"
 * (count = 0; never created just to say that). It is never completed: the house close gate needs two PDFs and this
 * counter has none. Same state in, no writes out.
 */
export function planNeedsOps(count: number, desiredTitle: string, current: TodoState | null): NeedsOp[] {
  if (!current) return count > 0 ? ['create'] : [];
  return current.title.trim() !== desiredTitle.trim() ? ['retitle'] : [];
}
