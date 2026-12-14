// Which approval_requests actions are OUTBOUND CONTACT: a message, email, DM or
// sequence enrolment that reaches a person outside the team.
//
// Why this exists (board change request 970c63e6, 2026-12-10, approved by Ali
// 2026-12-11): the approval step is the control that keeps outbound contact
// human-reviewed, so a review window running out must never count as a yes.
// approvalRequestTimeoutJob.ts asks this module which expired rows must be
// REJECTED ("expired, not reviewed") instead of approved.
//
// Two layers, so a new outreach action cannot slip through just because nobody
// remembered to list it here:
//   1. OUTBOUND_CONTACT_ACTIONS: every outbound action that calls
//      authorizeTicketDispatch() today, listed by name.
//   2. A name-pattern backstop for anything not yet listed whose name says it
//      sends something (outreach, welcome, follow-up, DM, reply, email,
//      message, SMS, sequence, enrolment, send).
// INTERNAL_ACTIONS wins over both: an escalation flags a HUMAN on our own team,
// and rejecting it on expiry would silently drop the safety net. Those keep the
// pre-existing expiry behaviour, as the request allows ("other request types
// can keep their current behaviour").

export const OUTBOUND_CONTACT_ACTIONS = [
  'reese_autonomous_outreach',
  'reese_outreach_followup',
  'reese_ticket_followup',
  'reese_welcome_student',
  'reese_welcome_account',
  'reese_dm_reply',
  'dara_dm_reply',
] as const;

/** Internal hand-offs to our own staff. Never classified as outbound. */
export const INTERNAL_ACTIONS = [
  'reese_outreach_escalated',
  'reese_ticket_followup_escalated',
  'dara_escalate_to_human',
  'ticket_dispatch',
] as const;

const OUTBOUND_NAME_PATTERN =
  /(outreach|welcome|follow_?up|(^|_)dm(_|$)|reply|email|message|sms|sequence|enrol|send)/i;
const INTERNAL_NAME_PATTERN = /escalat/i;

export function isOutboundContactAction(action: string | null | undefined): boolean {
  if (!action) return false;
  const name = action.trim();
  if ((INTERNAL_ACTIONS as readonly string[]).includes(name)) return false;
  if ((OUTBOUND_CONTACT_ACTIONS as readonly string[]).includes(name)) return true;
  if (INTERNAL_NAME_PATTERN.test(name)) return false;
  return OUTBOUND_NAME_PATTERN.test(name);
}
