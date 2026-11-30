/**
 * The Approvals queue (AO5.3, kit demo/Approvals.html). One queue for everything prepared at level 3, 4 (prepared
 * like a 3 until authorized) or 5, read from admissions_ops_approvals (AO2.3). Each item says what kind of thing it is,
 * the channel, what and why, the records behind it, the screen it came from, and who or what prepared it.
 *
 * Approve does what M0 Q6 says (default): it RECORDS the decision (intentService.decideApproval: never the agent; a
 * level-5 item only the owner; the first decision stands). Nothing is sent or applied: an approved item offers its
 * text to copy and a link to the record. That is the only effect of approving in this build.
 */
import AdmissionsOpsApproval from '../../../models/AdmissionsOpsApproval';
import { ACTIONS } from '../agentManifest';

export type ApprovalStatusFilter = 'open' | 'approved' | 'held';
export interface ApprovalRecord { system: string; ref: string; href: string | null }
export interface ApprovalView {
  id: string; created_at: string; level: number; action: string; kind: string; screen: string; channel: string | null;
  what: string; why: string | null; draft: string | null; records: ApprovalRecord[];
  prepared_by_kind: string; prepared_by: string; on_behalf_of: string;
  status: string; decided_by: string | null; decided_at: string | null;
  /** Approved only: the text to copy and where to use it. Nothing was sent. */
  copy_text: string | null; deep_link: string | null;
}

const OPS = '/admin/admissions-ops';
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
type Row = { id: string; created_at: Date | string; level: number; action: string; screen: string; summary: string; params: Record<string, unknown> | null;
  prepared_by_kind: string; prepared_by: string; on_behalf_of: string; status: string; decided_by: string | null; decided_at: Date | string | null };

/** The records behind an item: a student ref becomes the student's 360; other refs are listed as given. */
export function recordsOf(params: Record<string, unknown>): ApprovalRecord[] {
  const out: ApprovalRecord[] = [];
  const ref = str(params.ref);
  if (ref) out.push({ system: 'app_colaberry', ref, href: `${OPS}/students/${encodeURIComponent(ref)}` });
  const subject = str(params.subjectRef);
  if (subject) out.push({ system: 'lead', ref: subject, href: /^\d+$/.test(subject) ? `/admin/leads/${subject}` : null });
  for (const k of ['threadRef', 'cohortRef', 'ticketRef', 'invoiceRef']) {
    const v = str(params[k]);
    if (v) out.push({ system: k.replace('Ref', ''), ref: v, href: null });
  }
  return out;
}

export function toView(r: Row): ApprovalView {
  const p = r.params ?? {};
  const records = recordsOf(p);
  const draft = str(p.body);
  const approved = r.status === 'approved';
  const kind = ACTIONS.get(r.action)?.label ?? r.action;
  return {
    id: r.id, created_at: new Date(r.created_at).toISOString(), level: r.level, action: r.action, kind,
    // "what" is the item's own title; without one, the kind and the record it is about (never the kind twice).
    screen: r.screen, channel: str(p.channel), what: r.summary !== kind ? r.summary : records[0] ? `${kind} about ${records[0].ref}` : kind, why: str(p.reason), draft, records,
    prepared_by_kind: r.prepared_by_kind, prepared_by: r.prepared_by, on_behalf_of: r.on_behalf_of,
    status: r.status, decided_by: r.decided_by, decided_at: r.decided_at ? new Date(r.decided_at).toISOString() : null,
    copy_text: approved ? draft : null, deep_link: approved ? records.find((x) => x.href)?.href ?? null : null,
  };
}

export async function listApprovals(status: ApprovalStatusFilter, limit = 100): Promise<ApprovalView[]> {
  const rows = await AdmissionsOpsApproval.findAll({ where: { status }, order: [['created_at', status === 'open' ? 'ASC' : 'DESC']], limit });
  return rows.map((r) => toView(r.get({ plain: true }) as Row));
}
