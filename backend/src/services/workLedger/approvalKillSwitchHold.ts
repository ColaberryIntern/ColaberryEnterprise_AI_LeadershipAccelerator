/**
 * How the approval queue speaks about the kill switch (stop-guard plan R1, X1, X5).
 *
 * This is NOT a second reader of the flag. Every caller reads the stop through
 * `readAutomatedSendStop()` (services/automatedSendStop.ts) and hands the verdict
 * here only to turn it into the approval queue's own outcome words.
 *
 * FLAG-HELD ROWS. When the kill switch is on, agentAuthorizationService.ts writes
 * `reason_code = 'kill_switch_active'` on the approval row it holds. Such a row is
 * never approved and never replayed, by a timer or by a person, even after the
 * switch is off (design rule 4: turning the flag off is not approval). The timeout
 * sweep moves it to the terminal `expired` status; Reese's normal checks decide
 * again on new work later.
 */
import type { AutomatedSendStopVerdict } from '../automatedSendStop';

/** The reason code agentAuthorizationService.ts writes for a row held by the flag. */
export const FLAG_HELD_REASON = 'kill_switch_active';

/** Who and how, written on a flag-held row when the sweep expires it. */
export const KILL_SWITCH_DECIDER = 'system:kill_switch';
export const KILL_SWITCH_EXPIRY_CHANNEL = 'kill_switch_expiry';
/** Written when the flag turned on between an approval and its claim (no send began). */
export const KILL_SWITCH_PARTWAY_CHANNEL = 'kill_switch_partway';

/** Why an approval did not happen because of the switch. A block, never an error. */
export type ApprovalStopOutcome = 'blocked_by_kill_switch' | 'kill_switch_unreadable';

/** null when automated contact may go ahead; otherwise the outcome to return. */
export function approvalStopOutcome(verdict: AutomatedSendStopVerdict): ApprovalStopOutcome | null {
  if (!verdict.stopped) return null;
  return verdict.cause === 'unreadable' ? 'kill_switch_unreadable' : 'blocked_by_kill_switch';
}

export function isApprovalStopOutcome(outcome: string): outcome is ApprovalStopOutcome {
  return outcome === 'blocked_by_kill_switch' || outcome === 'kill_switch_unreadable';
}
