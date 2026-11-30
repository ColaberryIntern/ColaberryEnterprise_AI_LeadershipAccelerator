/**
 * The paid-without-access procedure (AO7.1, kit demo/Support.html) as a DETERMINISTIC check. PURE: records and source
 * health in, three named steps out. The steps run in the kit's order and stop at the first that does not pass, because
 * each one only means something once the one before it holds:
 *
 *   1. payment     PaySimple charged it (a non-comp subscription paid through PaySimple, or a live PaySimple payment on
 *                  the enrollment, as app.colaberry records it). Source: paysimple.
 *   2. enrollment  the registration exists in app.colaberry and is not withdrawn or suspended. Source: app_colaberry.
 *   3. activation  portal access was granted. Source: app_colaberry.
 *   4. reply       only then is a reply drafted, on the existing ticket (support.draftReply, to Approvals).
 *
 * A step whose source is down or not connected is "could not check", never guessed. Nothing here grants access or
 * sends anything: activating is a person's action in the enrollment admin.
 */
import type { AccessRow } from './supportQueries';

export type StepId = 'payment' | 'enrollment' | 'activation';
export type StepState = 'passed' | 'failed' | 'could_not_check' | 'not_reached';
export interface Step { step: StepId; label: string; source: 'paysimple' | 'app_colaberry'; state: StepState; detail: string }
export interface AccessCheck { enrollment_id: string; steps: Step[]; first_failed: StepId | null; result: 'all_passed' | 'failed' | 'could_not_check'; resolution: string }
export type Health = Partial<Record<'paysimple' | 'app_colaberry', string>>;

const LABEL: Record<StepId, string> = { payment: 'Payment', enrollment: 'Enrollment', activation: 'Activation' };
const SOURCE: Record<StepId, Step['source']> = { payment: 'paysimple', enrollment: 'app_colaberry', activation: 'app_colaberry' };
const UNREADABLE = new Set(['down', 'not_connected']);
// The enrollment status enum is active | completed | withdrawn | suspended; a withdrawn or suspended registration does not hold.
const CLOSED = new Set(['withdrawn', 'suspended']);

function judge(step: StepId, r: AccessRow): { ok: boolean; detail: string } {
  if (step === 'payment') {
    if (r.payment_status !== 'paid') return { ok: false, detail: `Not paid: the payment status is ${r.payment_status ?? 'not set'}.` };
    if (!r.paysimple_charge) return { ok: false, detail: r.comp ? 'Marked paid on a comp; there is no PaySimple charge. Confirm the comp was approved.' : 'Marked paid, but there is no PaySimple charge on file (TFC, a sponsor or by hand). Confirm how they paid.' };
    return { ok: true, detail: 'PaySimple charge on file.' };
  }
  if (step === 'enrollment') {
    if (!r.status) return { ok: false, detail: 'No enrollment status recorded.' };
    if (CLOSED.has(r.status.toLowerCase())) return { ok: false, detail: `The registration is ${r.status}.` };
    return { ok: true, detail: `Registration on file (${r.status}).` };
  }
  return r.portal_enabled ? { ok: true, detail: 'Portal access is on.' } : { ok: false, detail: 'Portal access was never granted.' };
}

const RESOLUTION: Record<StepId, string> = {
  payment: 'Confirm the payment before granting access; do not reply with login steps yet',
  enrollment: 'Fix the registration in app.colaberry, then activate',
  activation: 'Activate, then reply with login steps on the existing ticket',
};

export function checkAccess(r: AccessRow, health: Health): AccessCheck {
  const steps: Step[] = [];
  let stop: Step | null = null;
  for (const id of ['payment', 'enrollment', 'activation'] as StepId[]) {
    const source = SOURCE[id];
    if (stop) { steps.push({ step: id, label: LABEL[id], source, state: 'not_reached', detail: `Not checked: ${stop.label.toLowerCase()} has to hold first.` }); continue; }
    const h = health[source];
    if (h && UNREADABLE.has(h)) {
      stop = { step: id, label: LABEL[id], source, state: 'could_not_check', detail: `${source === 'paysimple' ? 'PaySimple' : 'app.colaberry'} is ${h === 'down' ? 'not answering' : 'not connected'}, so this was not checked.` };
      steps.push(stop); continue;
    }
    const j = judge(id, r);
    const s: Step = { step: id, label: LABEL[id], source, state: j.ok ? 'passed' : 'failed', detail: j.detail };
    steps.push(s);
    if (!j.ok) stop = s;
  }
  if (!stop) return { enrollment_id: r.enrollment_id, steps, first_failed: null, result: 'all_passed', resolution: 'The records are fine: reply on the existing ticket with login steps' };
  if (stop.state === 'could_not_check') return { enrollment_id: r.enrollment_id, steps, first_failed: null, result: 'could_not_check', resolution: `Check again when ${stop.source === 'paysimple' ? 'PaySimple' : 'app.colaberry'} answers` };
  return { enrollment_id: r.enrollment_id, steps, first_failed: stop.step, result: 'failed', resolution: RESOLUTION[stop.step] };
}
