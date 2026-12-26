import { QueryTypes } from 'sequelize';
import { formatCentral } from '../centralTime';

/**
 * The evening sweep: Explorer email still waiting when the send window closes is WITHDRAWN.
 *
 * Why (Ali, 2026-12-26, "generation and sends match"): each draft is written at 1:20 AM for that
 * day ("this week", "Monday", "tomorrow"). Left in the queue it goes stale, and on 2026-12-26 1,486
 * of them were waiting, the oldest four days old. So a draft lives one send day: whatever did not go
 * out by 19:00 Central is withdrawn at 19:05, and because a withdrawn draft no longer counts as a
 * turn (brainCadence.ts), that Explorer is drafted again on their next turn with fresh wording.
 *
 * Only while auto-approval is ON. With it off a person is working the queue by hand, and their queue
 * is not emptied from under them.
 *
 * WITHDRAW, NEVER APPROVE. One conditional UPDATE that writes the literal 'withdrawn', pins the
 * source state to 'pending_approval' (a row a person or the tick claimed a moment ago is untouched),
 * writes no decider (the row was never decided), and touches only Explorer Growth email. Running it
 * twice withdraws nothing the second time.
 */

export interface EndOfDayResult {
  withdrawn: number;
  skipped?: 'auto_approve_off';
}

export interface EndOfDayDeps {
  autoApproveOn: () => Promise<boolean>;
  withdrawPendingBefore: (before: Date, note: string) => Promise<number>;
}

export function endOfDayNote(now: Date): string {
  return `Withdrawn ${formatCentral(now)}: not sent by the end of its send day (auto-approve evening sweep). `
    + 'This person is drafted again on their next turn.';
}

export async function withdrawUnsentExplorerDrafts(now: Date = new Date(), deps: EndOfDayDeps = defaultDeps()): Promise<EndOfDayResult> {
  if (!(await deps.autoApproveOn())) return { withdrawn: 0, skipped: 'auto_approve_off' };
  const withdrawn = await deps.withdrawPendingBefore(now, endOfDayNote(now));
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'info', service: 'maya', event: 'maya_auto_approve_end_of_day',
    outcome: 'success', context: { withdrawn, note: 'undecided Explorer email withdrawn; none was delivered' },
  }));
  return { withdrawn };
}

function defaultDeps(): EndOfDayDeps {
  return {
    autoApproveOn: async () => (await (await import('./autoApproveSettings')).readAutoApproveSettings()).enabled,
    withdrawPendingBefore: async (before, note) => {
      const { sequelize } = await import('../../../config/database');
      const rows = await sequelize.query<{ id: string }>(
        `UPDATE maya_outbound_approvals
            SET status = 'withdrawn', decision_note = :note, updated_at = NOW()
          WHERE status = 'pending_approval' AND composed_by LIKE 'explorer_growth:%'
            AND channel = 'email' AND created_at < :before
          RETURNING id::text AS id`,
        { type: QueryTypes.SELECT, replacements: { before, note } },
      );
      return rows.length;
    },
  };
}
