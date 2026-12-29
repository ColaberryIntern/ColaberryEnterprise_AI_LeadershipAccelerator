import type { AutoApproveSettings } from './autoApproveSettings';
import { checkStaleDates } from './staleDateCheck';
import { centralYmd, staleHolidayGreeting } from '../../holidayGreeting';
import { isExclamationFixNote } from '../../explorerGrowth/drafts/exclamationFixNote';

/**
 * May the auto-approver take THIS message? Pure: the row, its draft's quality verdict, its score,
 * the dials and the clock come in; a yes or a named reason comes out.
 *
 * These are the rules ON TOP of the ones every send already passes (pacing, kill switch, consent,
 * the Explorer send guards, send-once), which run again inside `autoApproveExplorerOutbound` and the
 * delivery. A refusal here leaves the row in the queue for a person; it never changes the row.
 */

export interface AutoApproveCandidate {
  id: string;
  composed_by: string;
  status: string;
  channel: string;
  created_at: Date;
  expires_at: Date | null;
  subject: string | null;
  body: string;
  correlation_id: string;
  recipient_ref: string;
  /** `scheduled_emails.status` of the draft this row was queued from. */
  draft_status: string | null;
  /** `scheduled_emails.metadata.quality_gate`, as stored at render. */
  quality_gate: Record<string, unknown> | null;
  /** The confidence score recorded at enqueue, or null when none was recorded. */
  score: number | null;
}

export type IneligibleReason =
  | 'not_explorer_email' | 'not_pending' | 'too_old' | 'expired'
  | 'draft_not_current' | 'quality_not_clean' | 'score_missing' | 'score_below_minimum'
  | 'names_a_past_date' | 'names_today' | 'names_a_past_weekday' | 'relative_day_from_an_earlier_day'
  | 'holiday_greeting_off_day';

export interface Eligibility {
  eligible: boolean;
  reason?: IneligibleReason;
  /** The phrase that tripped the date rule, when that was the reason. */
  phrase?: string;
}

const empty = (v: unknown) => v === undefined || v === null || (Array.isArray(v) && v.length === 0);

/**
 * The draft passed its quality gate with NOTHING to say: valid, no issues of any kind, and nothing
 * auto-fixed except the exclamation-mark repair. An auto-fix means the first draft was wrong and
 * something repaired it; a person reviewing would see that, the auto-approver would not, so those
 * wait for a person.
 */
export function qualityIsClean(gate: Record<string, unknown> | null): boolean {
  if (!gate || gate.valid !== true) return false;
  return empty(gate.issues) && empty(gate.copy_issues) && empty(gate.subject_issues)
    && onlyAcceptedFixes(gate.auto_fixed);
}

/**
 * Nothing auto-fixed, or every fix is the exclamation-to-period repair (Ali, 2026-12-29, option A;
 * the reasoning is in exclamationFixNote.ts). Any other fix, or a value that is not a list, still
 * waits for a person.
 */
function onlyAcceptedFixes(fixed: unknown): boolean {
  if (empty(fixed) || fixed === false) return true;
  return Array.isArray(fixed) && fixed.every(isExclamationFixNote);
}

export function evaluateEligibility(c: AutoApproveCandidate, s: AutoApproveSettings, now: Date): Eligibility {
  if (!String(c.composed_by || '').startsWith('explorer_growth:') || c.channel !== 'email') {
    return { eligible: false, reason: 'not_explorer_email' };
  }
  if (c.status !== 'pending_approval') return { eligible: false, reason: 'not_pending' };
  const ageHours = (now.getTime() - new Date(c.created_at).getTime()) / 3_600_000;
  // A row stamped in the future (clock skew) is treated as too old rather than brand new.
  if (ageHours < 0 || ageHours > s.maxAgeHours) return { eligible: false, reason: 'too_old' };
  if (c.expires_at && new Date(c.expires_at).getTime() <= now.getTime()) return { eligible: false, reason: 'expired' };
  if (c.draft_status !== 'explorer_draft') return { eligible: false, reason: 'draft_not_current' };
  if (!qualityIsClean(c.quality_gate)) return { eligible: false, reason: 'quality_not_clean' };
  if (s.minScore > 0) {
    if (c.score === null || c.score === undefined) return { eligible: false, reason: 'score_missing' };
    if (c.score < s.minScore) return { eligible: false, reason: 'score_below_minimum' };
  }
  const dates = checkStaleDates({ subject: c.subject, body: c.body, composedAt: new Date(c.created_at) }, now);
  if (!dates.ok) return { eligible: false, reason: dates.refusal, phrase: dates.phrase };
  // A holiday greeting is right only on its holiday (holidayGreeting.ts): a Christmas draft still
  // queued on the 26th waits for a person.
  const greeting = staleHolidayGreeting(`${c.subject ?? ''} ${c.body}`, centralYmd(now));
  if (greeting) return { eligible: false, reason: 'holiday_greeting_off_day', phrase: greeting };
  return { eligible: true };
}
