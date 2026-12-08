/**
 * govApprovals (GV2.3, "The approval chain for one contract"): PURE ordering and who-may-approve rules. No I/O.
 *
 * Four approvals per gov contract, in this order (design: Checked -> ... -> Ali: client email -> Draft + needs -> Package ->
 * Sharath: facts review -> Ali: gold gate -> Submitted):
 *
 *   1 client_email   the client email draft (held for Ali today, P2)      Ali (a gov decider: GOV_DECIDERS, default ali@)
 *   2 facts_review   the facts review of EVERY package (M0 decision 3A)   Sharath (a holder of the gov_proposals role)
 *   3 gold_gate      the gold gate (goldGate.ts), never before step 2     Ali
 *   4 submitted      Ali marks P8 submitted                                Ali
 *
 * Kes is left out (M0 decision 6): only Ali decides. A gov decider who also held gov_proposals could do both; nobody does today.
 * Nothing here sends anything to a client or a portal: an approval is a record, and its only side effect (in the service) is
 * the Basecamp comment on the contract ticket.
 *
 * decide() answers, in this order: wrong approver (forbidden) -> already recorded (the same record, idempotent) -> an earlier
 * step missing (out of order) -> record it. Times shown to people are Central ("Dec 8, 9:40 AM CT").
 */
export const APPROVAL_STEPS = ['client_email', 'facts_review', 'gold_gate', 'submitted'] as const;
export type ApprovalStep = (typeof APPROVAL_STEPS)[number];
export type ApproverRole = 'decider' | 'lead';

export const isApprovalStep = (v: unknown): v is ApprovalStep => typeof v === 'string' && (APPROVAL_STEPS as readonly string[]).includes(v);

interface StepDef { label: string; role: ApproverRole; who: string }
export const STEP_DEFS: Readonly<Record<ApprovalStep, StepDef>> = {
  client_email: { label: 'Client email draft approved', role: 'decider', who: 'Ali' },
  facts_review: { label: 'Facts review of the package', role: 'lead', who: 'Sharath' },
  gold_gate: { label: 'Gold gate', role: 'decider', who: 'Ali' },
  submitted: { label: 'Submitted', role: 'decider', who: 'Ali' },
};

/** One recorded approval (gov_approvals row). */
export interface ApprovalRecord { id: string; projectId: string; step: ApprovalStep; approvedBy: string; approverName: string; approvedAt: string }

/** The person asking: their email and which approver roles they hold. */
export interface Approver { email: string; isDecider: boolean; isLead: boolean }

/** "Dec 8, 9:40 AM CT"; '' for an unreadable time. */
export function centralTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
}

/** PURE: may this person approve this step? */
export function mayApprove(step: ApprovalStep, who: Approver): boolean {
  return STEP_DEFS[step].role === 'decider' ? who.isDecider : who.isLead;
}

const byStep = (records: ApprovalRecord[]): Map<ApprovalStep, ApprovalRecord> => new Map((records || []).map((r) => [r.step, r]));

/** PURE: the first step not yet recorded (whose turn it is), or null when all four are recorded. */
export function nextStep(records: ApprovalRecord[]): ApprovalStep | null {
  const done = byStep(records);
  return APPROVAL_STEPS.find((s) => !done.has(s)) ?? null;
}

/** PURE: the earlier steps of `step` that are not recorded yet. */
export function missingBefore(step: ApprovalStep, records: ApprovalRecord[]): ApprovalStep[] {
  const done = byStep(records);
  return APPROVAL_STEPS.slice(0, APPROVAL_STEPS.indexOf(step)).filter((s) => !done.has(s));
}

export type Decision =
  | { kind: 'forbidden'; message: string }
  | { kind: 'already'; record: ApprovalRecord }
  | { kind: 'out_of_order'; missing: ApprovalStep[]; message: string }
  | { kind: 'record' };

/** PURE: what an approve request for `step` by `who` does, given what is recorded. */
export function decide(step: ApprovalStep, records: ApprovalRecord[], who: Approver): Decision {
  const def = STEP_DEFS[step];
  if (!mayApprove(step, who)) return { kind: 'forbidden', message: `Only ${def.who} approves "${def.label}".` };
  const prior = byStep(records).get(step);
  if (prior) return { kind: 'already', record: prior };
  const missing = missingBefore(step, records);
  if (missing.length) {
    const first = STEP_DEFS[missing[0]];
    return { kind: 'out_of_order', missing, message: `"${def.label}" waits for "${first.label}" (${first.who}) first.` };
  }
  return { kind: 'record' };
}

/** PURE: the gold gate's refusal, or null when it may pass. Facts review first, always (M0 decision 3A). */
export function goldGateRefusal(records: ApprovalRecord[], who: Approver): { status: 403 | 409; error: string; error_class: string } | null {
  if (!who.isDecider) return { status: 403, error: 'Only Ali gives the gold gate.', error_class: 'NotAGovDecider' };
  if (!byStep(records).has('facts_review')) {
    return { status: 409, error: 'The gold gate waits for Sharath\'s facts review of this package. Ask him to approve it first.', error_class: 'FactsReviewMissing' };
  }
  return null;
}

export interface ChainStepView {
  step: ApprovalStep; number: number; label: string; who: string;
  state: 'done' | 'turn' | 'waiting';
  approvedBy: string | null; approverName: string | null; approvedAt: string | null; approvedAtCt: string | null;
  /** True only for the step whose turn it is, and only when this viewer may approve it. */
  canApprove: boolean;
}

/** PURE: the chain as the card draws it, for this viewer. */
export function chainView(records: ApprovalRecord[], viewer: Approver): ChainStepView[] {
  const done = byStep(records);
  const turn = nextStep(records);
  return APPROVAL_STEPS.map((step, i) => {
    const r = done.get(step) ?? null;
    const def = STEP_DEFS[step];
    return {
      step, number: i + 1, label: def.label, who: def.who,
      state: r ? 'done' : step === turn ? 'turn' : 'waiting',
      approvedBy: r ? r.approvedBy : null, approverName: r ? r.approverName : null,
      approvedAt: r ? r.approvedAt : null, approvedAtCt: r ? centralTime(r.approvedAt) : null,
      canApprove: !r && step === turn && mayApprove(step, viewer),
    };
  });
}

/** The govBasecamp approval kind for a recorded step ('submitted' has its own event). */
export function basecampKind(step: ApprovalStep): 'client_email' | 'facts_review' | 'gold_gate' | null {
  return step === 'submitted' ? null : step;
}
