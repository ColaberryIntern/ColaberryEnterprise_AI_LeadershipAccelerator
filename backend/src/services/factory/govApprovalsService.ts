/**
 * govApprovalsService (GV2.3): reads and records a gov contract's approval chain (rules: govApprovals.ts; rows:
 * govApprovalsStore.ts), gives the real gold gate when Ali approves step 3, and tells Basecamp about each NEW approval.
 *
 *   getChain      the four steps with who and when (Central), and an Approve only for the person whose turn it is
 *   approveStep   403 wrong approver -> 200 the same record when already approved -> 409 out of order -> record (201)
 *                 gold_gate: the package's gold gate is given first (recordProjectGold on every eligible document); unless
 *                 every document passes it, nothing is recorded and the answer is 409 GoldNotPassed with the reasons
 *   goldGateGuard the gold gate's refusal for the OTHER places it can be given (the admin gold routes, the approval:gold
 *                 need): 403 not Ali, 409 until Sharath's facts review is recorded
 *
 * Basecamp (govBasecampRunner.emitGovEvent, per its header contract): after a newly recorded approval, ONE
 * approval_recorded event; on submitted, the submitted event (it needs the portal receipt and the package summary as PDFs;
 * without them nothing is emitted and that is logged, and approving submitted again WITH them is the retry path; the runner
 * posts an event once however often it is fired). Fire and forget: an emit is never awaited by the request, its outcome is
 * logged, and an emit failure (a rejection or a 'failed' outcome) never undoes the approval.
 * Nothing is ever sent to a client or a portal.
 */
import { APPROVAL_STEPS, basecampKind, chainView, decide, goldGateRefusal, STEP_DEFS, centralTime,
  type ApprovalRecord, type ApprovalStep, type Approver, type ChainStepView } from './govApprovals';

export interface GoldResult { approved: string[]; skipped: Array<{ docKey: string; reason: string }> }
export interface PdfIn { name?: string; bytes: Buffer }
export interface SubmittedPdfs { receipt: PdfIn; packageSummary: PdfIn }

export interface ApprovalDeps {
  title(projectId: string): Promise<string | null>;
  list(projectId: string): Promise<ApprovalRecord[]>;
  record(projectId: string, step: ApprovalStep, by: string, name: string): Promise<{ record: ApprovalRecord; created: boolean }>;
  deciders(): Promise<string[]>;
  leads(): Promise<Set<string>>;
  /** The real package gold gate (govProposalReviewStore.recordProjectGold), as this person. */
  giveGold(projectId: string, email: string, isMasterAdmin: boolean): Promise<GoldResult>;
  /** govBasecampRunner.emitGovEvent. */
  emit(event: unknown): Promise<{ outcome: string; errorClass?: string; message?: string }>;
}

export interface Viewer { email: string; name?: string; isMasterAdmin?: boolean }
export interface Out { status: number; body: Record<string, unknown> }

const norm = (e: string) => String(e || '').trim().toLowerCase();

export async function approverFor(email: string, deps: Pick<ApprovalDeps, 'deciders' | 'leads'>): Promise<Approver> {
  const e = norm(email);
  const [deciders, leads] = await Promise.all([deps.deciders(), deps.leads()]);
  return { email: e, isDecider: deciders.map(norm).includes(e), isLead: leads.has(e) };
}

function log(level: 'info' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-approvals', event,
    outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context }));
}

const errClass = (err: unknown): string => {
  const e = err as { error_class?: string; errorClass?: string; name?: string };
  return e?.error_class ?? e?.errorClass ?? (e?.name && e.name !== 'Error' ? e.name : 'UnknownError');
};

/** Fire one Basecamp event and log how it went. Never throws, never awaited by the request. */
export function fireEvent(event: Record<string, unknown>, deps: Pick<ApprovalDeps, 'emit'>): Promise<void> {
  const ctx = { project_id: event.projectId, type: event.type, what: event.what ?? null };
  let p: Promise<{ outcome: string; errorClass?: string; message?: string }>;
  try { p = Promise.resolve(deps.emit(event)); } catch (err) { p = Promise.reject(err); }
  return p.then((r) => {
    if (r && r.outcome === 'failed') log('error', 'gov_approval_basecamp_failed', { ...ctx, outcome: r.outcome, message: r.message ?? null }, r.errorClass ?? 'UpstreamUnavailable');
    else log('info', 'gov_approval_basecamp_emitted', { ...ctx, outcome: r ? r.outcome : null });
  }).catch((err) => log('error', 'gov_approval_basecamp_failed', { ...ctx, message: String((err as Error)?.message ?? err).slice(0, 200) }, errClass(err)));
}

/** After a record: the Basecamp event, when one is due. Returns what was started (for the answer and the tests). */
export function notifyBasecamp(record: ApprovalRecord, title: string, created: boolean, pdfs: SubmittedPdfs | null,
  deps: Pick<ApprovalDeps, 'emit'>): 'emitted' | 'repeat' | 'waiting_for_pdfs' {
  const base = { projectId: record.projectId, contractTitle: title };
  const kind = basecampKind(record.step);
  if (kind) {
    if (!created) return 'repeat';
    void fireEvent({ ...base, type: 'approval_recorded', what: kind, approvalId: record.id, approverName: record.approverName,
      approverEmail: record.approvedBy, at: record.approvedAt }, deps);
    return 'emitted';
  }
  if (!pdfs) {
    log('info', 'gov_submitted_basecamp_waiting', { project_id: record.projectId, created, reason: 'no_receipt_pdfs' });
    return 'waiting_for_pdfs';
  }
  void fireEvent({ ...base, type: 'submitted', at: record.approvedAt, receipt: pdfs.receipt, packageSummary: pdfs.packageSummary }, deps);
  return 'emitted';
}

/** The chain for a contract. 404 when the contract is not on file. */
export async function getChain(projectId: string, viewer: Viewer, deps: ApprovalDeps): Promise<Out> {
  const title = await deps.title(projectId);
  if (!title) return { status: 404, body: { error: 'That contract is not on file.', error_class: 'NotFound' } };
  const [records, who] = await Promise.all([deps.list(projectId), approverFor(viewer.email, deps)]);
  return { status: 200, body: { projectId, title, steps: chainView(records, who) } };
}

const withCt = (r: ApprovalRecord) => ({ ...r, approvedAtCt: centralTime(r.approvedAt) });

/** Approve one step as this viewer. */
export async function approveStep(projectId: string, step: ApprovalStep, viewer: Viewer, pdfs: SubmittedPdfs | null, deps: ApprovalDeps): Promise<Out> {
  const title = await deps.title(projectId);
  if (!title) return { status: 404, body: { error: 'That contract is not on file.', error_class: 'NotFound' } };
  const [records, who] = await Promise.all([deps.list(projectId), approverFor(viewer.email, deps)]);
  const d = decide(step, records, who);
  if (d.kind === 'forbidden') return { status: 403, body: { error: d.message, error_class: 'NotYourApproval' } };
  if (d.kind === 'out_of_order') return { status: 409, body: { error: d.message, error_class: 'OutOfOrder', missing: d.missing } };
  if (d.kind === 'already') {
    const basecamp = step === 'submitted' && pdfs ? notifyBasecamp(d.record, title, false, pdfs, deps) : 'repeat';
    return { status: 200, body: { already: true, record: withCt(d.record), basecamp, steps: chainView(records, who) } };
  }
  if (step === 'gold_gate') {
    const gold = await deps.giveGold(projectId, who.email, !!viewer.isMasterAdmin);
    if (!gold.approved.length || gold.skipped.length) {
      log('info', 'gov_gold_gate_not_passed', { project_id: projectId, approved: gold.approved.length, skipped: gold.skipped.map((s) => s.reason) });
      const why = gold.skipped.map((s) => `${s.docKey}: ${s.reason.replace(/_/g, ' ')}`).join('; ');
      return { status: 409, body: { error: gold.approved.length || gold.skipped.length
        ? `The gold gate did not pass for every document (${why}). Nothing was recorded.`
        : 'There is no package document to give the gold gate to yet. Nothing was recorded.', error_class: 'GoldNotPassed', skipped: gold.skipped } };
    }
  }
  const { record, created } = await deps.record(projectId, step, who.email, viewer.name || who.email);
  log('info', 'gov_approval_recorded', { project_id: projectId, step, created });
  const basecamp = notifyBasecamp(record, title, created, step === 'submitted' ? pdfs : null, deps);
  const after = created ? [...records, record] : await deps.list(projectId);
  return { status: created ? 201 : 200, body: { already: !created, record: withCt(record), basecamp, steps: chainView(after, who) } };
}

/** The gold gate's refusal for the admin routes and the approval:gold need, or null when it may pass. */
export async function goldGateGuard(projectId: string, email: string, deps: ApprovalDeps = liveApprovalDeps()): Promise<Out | null> {
  const [records, who] = await Promise.all([deps.list(projectId), approverFor(email, deps)]);
  const r = goldGateRefusal(records, who);
  if (!r) return null;
  log('info', 'gov_gold_gate_refused', { project_id: projectId, error_class: r.error_class });
  return { status: r.status, body: { error: r.error, error_class: r.error_class } };
}

/**
 * The admin package gold route gave the gold gate (every document approved): record step 3 too, once, and tell Basecamp.
 * Best effort for the caller: the gold gate stands even if this record fails, so a failure is logged, never thrown.
 */
export async function recordGoldGiven(projectId: string, email: string, name: string, deps: ApprovalDeps = liveApprovalDeps()): Promise<void> {
  try {
    const title = (await deps.title(projectId)) ?? 'Gov contract';
    const { record, created } = await deps.record(projectId, 'gold_gate', email, name || email);
    notifyBasecamp(record, title, created, null, deps);
  } catch (err) {
    log('error', 'gov_gold_gate_record_failed', { project_id: projectId, message: String((err as Error)?.message ?? err).slice(0, 200) }, errClass(err));
  }
}

export { APPROVAL_STEPS, STEP_DEFS };
export type { ChainStepView };

/** The production wiring. */
export function liveApprovalDeps(): ApprovalDeps {
  return {
    title: async (p) => (await import('./govApprovalsStore')).contractTitle(p),
    list: async (p) => (await import('./govApprovalsStore')).listApprovals(p),
    record: async (p, s, b, n) => (await import('./govApprovalsStore')).recordApproval(p, s, b, n),
    deciders: async () => (await import('../../routes/board/boardRouteKit')).govDeciders(),
    leads: async () => (await import('../board/govOnline')).govLeadEmails(),
    async giveGold(projectId, email, isMasterAdmin) {
      const id = await (await import('./govApprovalsStore')).identityIdFor(email);
      return (await import('./proposal/govProposalReviewStore')).recordProjectGold(projectId, id, { isMasterAdmin });
    },
    emit: async (event) => (await import('./govBasecampRunner')).emitGovEvent(event),
  };
}

/**
 * Whose turn the approval chain decides (read by the Brief, govBriefsLoad.optionalApprovalReader). The chain is the
 * authority only once Sharath's facts review stands; before that the intern's work tabs and the open needs decide, so
 * this returns null and the Brief derives the turn itself.
 */
export async function whoseTurnFor(projectId: string, deps: Pick<ApprovalDeps, 'list'> = liveApprovalDeps()): Promise<{ who: 'intern' | 'sharath' | 'ali'; what: string } | null> {
  const done = new Set((await deps.list(projectId)).map((r) => r.step));
  if (done.has('submitted')) return { who: 'sharath', what: 'Record the result when the agency announces it' };
  if (done.has('gold_gate')) return { who: 'ali', what: 'Mark it submitted (P8) with the portal receipt' };
  if (done.has('facts_review')) return { who: 'ali', what: 'Give the gold gate' };
  return null;
}
