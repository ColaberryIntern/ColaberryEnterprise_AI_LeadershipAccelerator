/**
 * The Compliance screen (AO7.3, kit demo/Compliance.html): agency requests with their deadlines (Central), invoiced
 * enrollments with their age and whether a payment was found, the documents each student's funding still needs (named
 * staff only), and a verification letter whose fields fill from records with the template from Knowledge. Read only,
 * apart from the staff-entered tracker rows (complianceStore). Nothing here is sent to an agency.
 */
import { centralDay } from '../alerts/alertEngine';
import { completionPct } from '../academics/academicsOverview';
import { currentDocuments } from '../knowledge/knowledgeRules';
import { allVersions } from '../knowledge/knowledgeStore';
import { daysUntil, dueLabel, invoiceView, renderLetter, type LetterResult } from './complianceRules';
import { readInvoices, readLetterFacts, readNames } from './complianceQueries';
import { listDocuments, listRequests } from './complianceStore';

const STUDENT = (id: string) => `/admin/admissions-ops/students/${id}`;
export const NOT_READ = [
  { what: 'Agency email', needs: 'A connected company mailbox (M0 Q4); requests are logged here by staff' },
  { what: 'Workforce invoice sheet', needs: 'Google Sheets; invoiced enrollments come from app.colaberry instead' },
];

export async function buildCompliance(now: Date = new Date()) {
  const today = centralDay(now);
  const [requests, invoices, openDocs] = await Promise.all([listRequests(), readInvoices(), listDocuments(true)]);
  const names = await readNames([...new Set(requests.map((r) => r.enrollment_id).filter((x): x is string => !!x))]);
  const reqs = requests.map((r) => {
    const d = daysUntil(r.due_on, today);
    return { id: r.id, agency: r.agency, subject: r.subject_label, student: r.enrollment_id ? { enrollment_id: r.enrollment_id, name: names.get(r.enrollment_id) ?? 'Unnamed', link: STUDENT(r.enrollment_id) } : null,
      asked: r.asked, received_on: r.received_on, due_on: r.due_on, days_left: d, due: dueLabel(d), status: r.status };
  });
  const inv = invoices.map((i) => ({ enrollment_id: i.enrollment_id, name: i.full_name?.trim() || 'Unnamed', billed_to: i.company?.trim() || null, invoiced_on: i.invoiced_on,
    link: STUDENT(i.enrollment_id), ...invoiceView(i, today) }));
  const unpaid = inv.filter((i) => !i.payment_found);
  return {
    generated_at: now.toISOString(), today,
    tiles: {
      requests_open: reqs.length, overdue: reqs.filter((r) => r.days_left < 0).length, due_within_4_days: reqs.filter((r) => r.days_left >= 0 && r.days_left <= 4).length,
      deadlines_next_14_days: reqs.filter((r) => r.days_left >= 0 && r.days_left <= 14).map((r) => r.due_on),
      documents_missing: openDocs.length, documents_students: new Set(openDocs.map((d) => d.enrollment_id)).size,
      invoices_unpaid: unpaid.length, oldest_unpaid_days: unpaid.reduce((m, i) => Math.max(m, i.age_days), 0),
    },
    requests: reqs,
    invoices: { source: 'app.colaberry enrollments paid by invoice', rows: inv },
    not_read: NOT_READ,
    documents_rule: 'Sensitive documents open only for named compliance staff.',
  };
}
export type CompliancePayload = Awaited<ReturnType<typeof buildCompliance>>;

/** Named staff only (the route gates it). */
export async function buildDocuments() {
  const docs = await listDocuments(false);
  const names = await readNames([...new Set(docs.map((d) => d.enrollment_id))]);
  return docs.map((d) => ({ id: d.id, enrollment_id: d.enrollment_id, name: names.get(d.enrollment_id) ?? 'Unnamed', link: STUDENT(d.enrollment_id), kind: d.kind, period: d.period ?? null,
    state: d.state, note: d.note ?? null, updated_by: d.updated_by, updated_at: new Date(d.updated_at).toISOString() }));
}

/** The current approved verification-letter template: a Knowledge template whose title names a verification letter. */
const isLetterTemplate = (d: { kind: string; title: string }) => d.kind === 'template' && /verification/i.test(d.title);

export type BuiltLetter = (LetterResult & { template: { doc_key: string; version: number } | null }) | null;
/** Named staff only (the route gates it). Null when no such enrollment. Refuses, never blanks, a missing field. */
export async function buildLetter(enrollmentId: string, now: Date = new Date()): Promise<BuiltLetter> {
  const today = centralDay(now);
  const [facts, docs] = await Promise.all([readLetterFacts(enrollmentId), allVersions()]);
  if (!facts) return null;
  const tpl = currentDocuments(docs, today).find(isLetterTemplate) ?? null;
  // A completion read that fails leaves the field empty, so a template that uses it is refused (logged, never guessed).
  const pct = await completionPct(enrollmentId).catch((err: unknown) => {
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_letter_completion_failed', outcome: 'failure',
      error_class: (err as { name?: string })?.name ?? 'UpstreamUnavailable', context: { enrollment_id: enrollmentId } }));
    return null;
  });
  const recorded = facts.sessions > 0;
  const r = renderLetter(tpl?.body ?? null, {
    student_name: facts.full_name?.trim() || null, program: facts.program?.trim() || null,
    attended: recorded ? String(facts.attended) : null, sessions: recorded ? String(facts.sessions) : null,
    start_date: facts.start_date, end_date: facts.end_date, completion_pct: pct === null ? null : `${pct}%`, today,
  });
  return { ...r, template: tpl ? { doc_key: tpl.doc_key, version: tpl.version } : null };
}
