import { AgentDetail, AgentDetailTicket } from '../services/agentDetailApi';
import { ManagerInboxItem } from '../services/managerInboxApi';

// AI Workforce Management, Checkpoint A (2026-09-01) — Command Center's
// "Attention Required" panel. Every item here is derived from a field the
// detail/inbox payloads already carry, cited in `evidence`, never a
// generated narrative. Goal-at-risk and report-delivery-failure items are
// deliberately NOT included yet — Command Center doesn't fetch AgentGoal or
// AgentReportRun in this checkpoint, and inventing an item from data this
// component never loaded would violate the same "never fabricate" rule this
// whole page is built around. Add those once Checkpoint D wires Goals/Reports
// into this tab.

export type AttentionSeverity = 'high' | 'medium' | 'info' | 'none';

export interface AttentionItem {
  severity: AttentionSeverity;
  title: string;
  body: string;
  evidence: string;
}

const RECENT_OUTCOME_STATUS = 'done';

function deriveShadowModeItem(detail: AgentDetail): AttentionItem | null {
  const { total, enforced_count, block } = detail.authorization_summary;
  if (total === 0) return null;

  if (enforced_count === 0) {
    const blockNote = block > 0
      ? ` ${block} of those had a policy verdict of "would block" and were allowed through anyway.`
      : '';
    return {
      severity: block > 0 ? 'high' : 'info',
      title: 'Authorization is running in shadow mode',
      body: `All ${total} authorization checks in the last ${detail.authorization_summary.window_days} days were evaluated but none were actually enforced.${blockNote}`,
      evidence: `authorization_summary: total=${total}, enforced_count=0, block=${block}`,
    };
  }
  if (enforced_count < total) {
    return {
      severity: 'info',
      title: 'Authorization enforcement is partial',
      body: `${enforced_count} of ${total} authorization checks in the last ${detail.authorization_summary.window_days} days were under real enforcement; the rest were shadow-only.`,
      evidence: `authorization_summary: total=${total}, enforced_count=${enforced_count}`,
    };
  }
  return null;
}

function derivePendingApprovalsItem(items: ManagerInboxItem[]): AttentionItem | null {
  if (items.length === 0) return null;
  return {
    severity: 'medium',
    title: `${items.length} approval${items.length === 1 ? '' : 's'} waiting for review`,
    body: items.length === 1
      ? `"${items[0].reason}" needs a decision.`
      : `${items.length} proposed actions need a decision, oldest first.`,
    evidence: `ProposedAgentAction rows with status='pending' for this agent (via GET /api/admin/agents/:id/inbox)`,
  };
}

function deriveErrorStateItem(detail: AgentDetail): AttentionItem | null {
  if (detail.trust_contract.status !== 'error') return null;
  return {
    severity: 'high',
    title: 'Agent is in an error state',
    body: detail.trust_contract.last_error || 'The last run failed. No error message was recorded.',
    evidence: `trust_contract.status='error'${detail.trust_contract.last_error_at ? `, last_error_at=${detail.trust_contract.last_error_at}` : ''}`,
  };
}

/** Agent workspace R2 (2026-12-02) — a commitment whose due date has passed
 * was missing from this list entirely. With no pending approvals and no error
 * state, "Attention Required" rendered its `severity: 'none'` reassurance
 * while the Work tab's own Overdue pill counted real, weeks-late tickets, so
 * the same page said both things at once.
 *
 * This is NOT the fabrication risk the goal-at-risk and report-failure items
 * above were left out to avoid. Those need data this function never receives;
 * `detail.tickets` is already in the payload it is handed, and
 * `status_bucket === 'overdue'` is derived server-side by computeStatusBucket()
 * from a real `due_date` in the past. The evidence string cites that row set
 * rather than restating a number.
 *
 * `now` is injected (defaulted by the caller below) so the day count is
 * testable without faking the clock — the same shape computeStatusBucket()
 * already uses for exactly this reason. */
function deriveOverdueCommitmentsItem(detail: AgentDetail, now: Date): AttentionItem | null {
  const overdue = detail.tickets.filter((t) => t.status_bucket === 'overdue');
  if (overdue.length === 0) return null;

  // Oldest due date first, so the headline names the worst one rather than an
  // arbitrary one. A null or unparseable due_date cannot occur in this bucket
  // by construction (the bucket is derived FROM a real past date), but is
  // dropped from the ranking rather than trusted to sort sanely.
  const dated = overdue
    .filter((t) => t.due_date !== null && !Number.isNaN(new Date(t.due_date).getTime()))
    .sort((a, b) => new Date(a.due_date as string).getTime() - new Date(b.due_date as string).getTime());

  const worst = dated.length > 0 ? dated[0] : null;
  const others = overdue.length - 1;
  const alsoPhrase = others > 0
    ? ` ${others} other${others === 1 ? '' : 's'} ${others === 1 ? 'is' : 'are'} also overdue.`
    : '';

  let body: string;
  if (worst === null) {
    // Every row in the bucket lacked a usable date — report the count and say
    // so, never a day figure that cannot be computed.
    body = `${overdue.length} ticket${overdue.length === 1 ? '' : 's'} ${overdue.length === 1 ? 'is' : 'are'} past the due date, which could not be read for any of them.`;
  } else {
    const daysLate = Math.floor((now.getTime() - new Date(worst.due_date as string).getTime()) / 86400000);
    const latePhrase = daysLate >= 1 ? `${daysLate} day${daysLate === 1 ? '' : 's'} overdue` : 'past its due date';
    body = `"${worst.title}" is ${latePhrase}.${alsoPhrase}`;
  }

  return {
    severity: 'high',
    title: `${overdue.length} overdue commitment${overdue.length === 1 ? '' : 's'}`,
    body,
    evidence: `detail.tickets: ${overdue.length} row${overdue.length === 1 ? '' : 's'} with status_bucket='overdue' (derived server-side by computeStatusBucket from due_date < now)`,
  };
}

export function deriveAttentionItems(detail: AgentDetail, inboxItems: ManagerInboxItem[], now: Date = new Date()): AttentionItem[] {
  const items = [
    deriveErrorStateItem(detail),
    // Both genuinely 'high': an agent in an error state cannot work at all, a
    // missed commitment means it already has not. Those lead, above the
    // 'medium' approval queue.
    deriveOverdueCommitmentsItem(detail, now),
    derivePendingApprovalsItem(inboxItems),
    deriveShadowModeItem(detail),
  ].filter((item): item is AttentionItem => item !== null);

  if (items.length === 0) {
    items.push({
      severity: 'none',
      title: 'No manager action required right now',
      body: 'Nothing is overdue, no pending approvals, no error state, and authorization checks (if any) are fully enforced.',
      evidence: 'Derived from trust_contract.status, overdue tickets in detail.tickets, the manager inbox, and authorization_summary',
    });
  }
  return items;
}

/** The most recent VERIFIED outcome — a closed ("done") ticket, never just
 * the most recent ticket regardless of status. `null` when this agent has no
 * done ticket in its (capped, most-recent-first) ticket list — an honest
 * absence, not inferred from unrelated activity. */
export function deriveRecentOutcome(detail: AgentDetail): AgentDetailTicket | null {
  return detail.tickets.find((t) => t.status === RECENT_OUTCOME_STATUS) || null;
}
