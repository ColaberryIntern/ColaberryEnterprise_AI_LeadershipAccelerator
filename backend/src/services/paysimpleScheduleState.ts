/**
 * PAYSIMPLE SCHEDULE LIVE STATE - is this standing schedule still going to draw?
 *
 * WHY THIS IS ITS OWN MODULE
 * --------------------------
 * `RecurringSchedule` in paysimpleRecurring.ts is a PARTIAL view: it declares the nine
 * fields our code writes when it creates a schedule, not everything the gateway returns
 * when you read one back. Nothing in the repo records which field carries the live state,
 * so a suspension pass that assumed one would be guessing with other people's money.
 *
 * So this reads the raw object and insists on positive evidence. Anything it cannot read
 * is `unknown`, and the caller must treat `unknown` as "do not touch" - never as "probably
 * active". Getting that backwards would suspend a schedule we failed to understand.
 *
 * Suspending is reversible at PaySimple (it is a state change, not a delete - see
 * `suspendRecurringSchedule`), but a wrongly suspended schedule still means a paying
 * customer silently stops being billed, which nobody notices until the cash is missing.
 */

export type ScheduleState = 'active' | 'inactive' | 'unknown';

export interface ScheduleStateReading {
  state: ScheduleState;
  /** Field name and value that decided it, for the run log. */
  evidence: string;
}

/**
 * Field names, in priority order, that PaySimple may use to express whether a schedule is
 * still running. Each entry says how to read that field's value.
 *
 * Ordered most explicit first: a dedicated status string beats a boolean, which beats an
 * inference from dates.
 */
const STATUS_STRING_FIELDS = ['ScheduleStatus', 'Status', 'RecurringPaymentStatus'];
const ACTIVE_BOOLEAN_FIELDS = ['IsActive', 'Active'];
const INACTIVE_BOOLEAN_FIELDS = ['IsSuspended', 'Suspended', 'IsPaused', 'IsCanceled', 'IsCancelled'];

/** Status strings that mean the schedule will draw again. */
const ACTIVE_STATUS = new Set(['active', 'inprogress', 'in progress', 'running', 'pending']);
/** Status strings that mean it will not. */
const INACTIVE_STATUS = new Set([
  'suspended', 'paused', 'canceled', 'cancelled', 'expired', 'completed', 'ended', 'closed', 'inactive',
]);

function lower(v: unknown): string {
  return String(v ?? '').trim().toLowerCase();
}

/**
 * Grades a raw schedule object from `GET /v4/recurringpayment/{id}`.
 *
 * Deterministic and side-effect free. Never throws: a shape it cannot read is `unknown`,
 * because a throw here would abort a batch over one odd record.
 */
export function readScheduleState(raw: unknown): ScheduleStateReading {
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return { state: 'unknown', evidence: `no schedule object returned (${typeof raw})` };
  }
  const o = raw as Record<string, unknown>;

  for (const f of STATUS_STRING_FIELDS) {
    const v = o[f];
    if (v === undefined || v === null || lower(v) === '') continue;
    const s = lower(v);
    if (INACTIVE_STATUS.has(s)) return { state: 'inactive', evidence: `${f}="${String(v)}"` };
    if (ACTIVE_STATUS.has(s)) return { state: 'active', evidence: `${f}="${String(v)}"` };
    // A status we do not recognize is not an invitation to guess.
    return { state: 'unknown', evidence: `${f}="${String(v)}" is not a status this code knows` };
  }

  for (const f of INACTIVE_BOOLEAN_FIELDS) {
    if (o[f] === true) return { state: 'inactive', evidence: `${f}=true` };
  }
  for (const f of ACTIVE_BOOLEAN_FIELDS) {
    if (o[f] === true) return { state: 'active', evidence: `${f}=true` };
    if (o[f] === false) return { state: 'inactive', evidence: `${f}=false` };
  }

  // Last resort: an end date that has passed means it is finished. An end date in the
  // future does NOT prove it is active (it could be suspended with an end date still
  // set), so that case stays unknown.
  const endRaw = o.EndDate;
  if (typeof endRaw === 'string' && endRaw.trim() !== '') {
    const endMs = Date.parse(endRaw);
    if (Number.isFinite(endMs) && endMs < Date.now()) {
      return { state: 'inactive', evidence: `EndDate=${endRaw} has passed` };
    }
  }

  const seen = Object.keys(o).slice(0, 25).join(', ');
  return {
    state: 'unknown',
    evidence: `no state field recognized. Fields present: ${seen || '(none)'}`,
  };
}

/** Only a positively active schedule may be suspended. */
export function maySuspend(reading: ScheduleStateReading): boolean {
  return reading.state === 'active';
}
