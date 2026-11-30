/**
 * The TFC audit (AO6.4, kit demo/TFCAudit.html). PURE: a validated snapshot in, the screen out. Contract status,
 * academic status and money stay in separate columns and are never merged into one "status".
 *
 * Exceptions, computed (an account may have several):
 *   still_in_ipbc          the contract is cancelled but the student is still active in IPBC (attendance needs a decision)
 *   no_withdrawal_request  the contract is withdrawn but no withdrawal request is on file
 *   prior_extension        the contract is cancelled after an extension was approved
 * Charge-off: CONFIRMED only when the export carries the date TFC confirmed it in writing. Otherwise a cancelled
 * contract's charge-off is "Not confirmed" (whatever the file's charge_off column says) and any other contract's is
 * "Not applicable" unless the file asserts one (then it is flagged as not confirmed). The notice below is always part of the payload, with or without a snapshot.
 */
import type { TfcAccount } from './tfcCsv';

export const TFC_NOTICE = 'Not confirmed by TFC: default, charge-off and any Colaberry exposure. No balance is described as forgiven or charged off until TFC says so in writing.';

export type ExceptionId = 'still_in_ipbc' | 'no_withdrawal_request' | 'prior_extension';
export const EXCEPTIONS: Record<ExceptionId, { label: string; detail: string }> = {
  still_in_ipbc: { label: 'Still in IPBC', detail: 'On a cancelled contract. Attendance needs a decision.' },
  no_withdrawal_request: { label: 'No request on file', detail: 'Withdrawn with no withdrawal request in the export.' },
  prior_extension: { label: 'Prior extension', detail: 'An extension was approved before the cancellation.' },
};
const ORDER: ExceptionId[] = ['still_in_ipbc', 'no_withdrawal_request', 'prior_extension'];

export function exceptionsOf(a: TfcAccount): ExceptionId[] {
  const out: ExceptionId[] = [];
  if (a.contract_status === 'cancelled' && a.academic_status === 'active_in_ipbc') out.push('still_in_ipbc');
  if (a.contract_status === 'withdrawn' && !a.withdrawal_request) out.push('no_withdrawal_request');
  if (a.contract_status === 'cancelled' && a.previously_extended) out.push('prior_extension');
  return out;
}

export type ChargeOff = { state: 'confirmed'; text: string; confirmed_on: string } | { state: 'not_confirmed'; text: 'Not confirmed'; file_says: string | null } | { state: 'not_applicable'; text: 'Not applicable' };
export function chargeOffOf(a: TfcAccount): ChargeOff {
  if (a.tfc_confirmed_on && a.charge_off) return { state: 'confirmed', text: `${a.charge_off} (TFC confirmed ${a.tfc_confirmed_on})`, confirmed_on: a.tfc_confirmed_on };
  // A charge-off the export asserts without TFC's date is flagged as not confirmed on ANY contract, never hidden.
  if (a.contract_status === 'cancelled' || a.charge_off) return { state: 'not_confirmed', text: 'Not confirmed', file_says: a.charge_off };
  return { state: 'not_applicable', text: 'Not applicable' };
}

const STATUS: Record<TfcAccount['contract_status'], string> = { active: 'Active', cancelled: 'Cancelled', withdrawn: 'Withdrawn', completed: 'Completed' };
const PARTY: Record<TfcAccount['initiated_by'], string> = { tfc: 'TFC', colaberry: 'Colaberry', student: 'the student', not_applicable: '' };
const ACADEMIC: Record<TfcAccount['academic_status'], string> = { active_in_ipbc: 'Active in IPBC', active: 'Active', suspended: 'Suspended', withdrawn: 'Withdrawn', completed: 'Completed' };
export const categoryOf = (a: TfcAccount) => `${STATUS[a.contract_status]}${PARTY[a.initiated_by] ? ` by ${PARTY[a.initiated_by]}` : ''}`;

export interface SnapshotMeta { id: string; file_name: string; as_of: string; row_count: number; uploaded_by: string; uploaded_at: string }

export function assembleAudit(latest: { meta: SnapshotMeta; accounts: TfcAccount[] } | null, history: SnapshotMeta[]) {
  const base = { notice: TFC_NOTICE, history, columns: { required: 'student, contract_status, initiated_by, reason, academic_status, payment_history, withdrawal_request, previously_extended', optional: 'account_id, email, charge_off, tfc_confirmed_on' } };
  if (!latest) return { ...base, snapshot: null, categories: [], exceptions: [], accounts: [] };
  const n = latest.accounts.length;
  const counts = new Map<string, number>();
  for (const a of latest.accounts) counts.set(categoryOf(a), (counts.get(categoryOf(a)) ?? 0) + 1);
  const rows = latest.accounts.map((a) => {
    const ex = exceptionsOf(a);
    return { row: a.row, account_id: a.account_id, student: a.student, contract_status: STATUS[a.contract_status], initiated_by: PARTY[a.initiated_by] ? PARTY[a.initiated_by].replace(/^the s/, 'S') : 'Not applicable',
      reason: a.reason, academic_status: ACADEMIC[a.academic_status], payment_history: a.payment_history, charge_off: chargeOffOf(a),
      exceptions: ex.map((id) => ({ id, label: EXCEPTIONS[id].label })) };
  }).sort((x, y) => y.exceptions.length - x.exceptions.length || (x.exceptions[0] ? ORDER.indexOf(x.exceptions[0].id) : 9) - (y.exceptions[0] ? ORDER.indexOf(y.exceptions[0].id) : 9) || x.student.localeCompare(y.student));
  return {
    ...base,
    snapshot: { ...latest.meta, source: 'TFC export (CSV upload)' },
    categories: [...counts.entries()].map(([label, c]) => ({ label, n: c, share: Math.round((c / n) * 1000) / 10 })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)),
    exceptions: ORDER.map((id) => ({ id, label: EXCEPTIONS[id].label, detail: EXCEPTIONS[id].detail, n: rows.filter((r) => r.exceptions.some((e) => e.id === id)).length })),
    accounts: rows,
  };
}
export type TfcAuditPayload = ReturnType<typeof assembleAudit>;
