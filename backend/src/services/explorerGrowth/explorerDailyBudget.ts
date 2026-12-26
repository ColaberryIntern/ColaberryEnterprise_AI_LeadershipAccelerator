import { QueryTypes } from 'sequelize';
import type { DraftableDecision } from './drafts/draftContracts';
import { repliedSinceJoiningFor } from './send/explorerReplyPause';

/**
 * Generation matches sends (Ali, 2026-12-26: "let's create the new plan to turn on for all explorers
 * where generation and sends match").
 *
 * Measured that day: the nightly render wrote ~550 drafts a day on average (847 every third night,
 * ~170 between) while 15 a day were sent, so 97% went stale unsent and their model calls were wasted.
 *
 * So while auto-approval is ON, the nightly render writes at most what today's sends can carry: the
 * daily cap plus 15% headroom for drafts the quality gate or a send guard turns away. And it writes
 * them for the people who have waited longest first (never sent, then oldest last send), so a night
 * with more people due than the cap rolls the rest to tomorrow at the front of the line, and the
 * every-third-night wave levels into an even daily load. Explorers who wrote to us since joining are
 * skipped (explorerReplyPause.ts). Whatever is not sent by the end of the window is withdrawn that
 * evening (autoApproveEndOfDay.ts) and does not cost the person their turn (brainCadence.ts).
 *
 * While auto-approval is OFF nothing here applies: the render keeps its old order and 2,000 cap, and
 * a person reviews what it writes.
 */

/** Drafts written per send the cap allows. */
export const DRAFT_HEADROOM = 1.15;

/** Tonight's draft budget, or null when auto-approval is off (old behavior). */
export function draftBudgetFor(s: { enabled: boolean; dailyCap: number }): number | null {
  if (!s.enabled) return null;
  return Math.max(1, Math.ceil(Math.max(0, s.dailyCap) * DRAFT_HEADROOM));
}

/** Read from the live auto-approve setting. Unreadable = null: the render behaves as it always did. */
export async function readDraftBudget(): Promise<number | null> {
  try {
    const { readAutoApproveSettings } = await import('../maya/autoApprove/autoApproveSettings');
    return draftBudgetFor(await readAutoApproveSettings());
  } catch (err: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'explorer-growth', event: 'explorer_draft_budget_unreadable',
      outcome: 'failure', error_class: err instanceof Error ? err.name : 'UnknownError', context: { treated_as: 'no_budget' },
    }));
    return null;
  }
}

/**
 * The same rows as `loadDecisionsForDate`, longest-waiting person first, without anyone who wrote to
 * us. "Last sent" is the newest delivered Maya email to that lead.
 */
export async function loadDecisionsLongestWaitingFirst(decisionDate: string, limit?: number): Promise<DraftableDecision[]> {
  // Lazy, so the render module (which imports this) loads no database connection until it runs.
  const { sequelize } = await import('../../config/database');
  return sequelize.query<DraftableDecision>(
    `SELECT d.id::text AS id,
            d.enrollment_id::text AS enrollment_id,
            d.lead_id,
            d.decision_date::text AS decision_date,
            d.selected_action,
            d.selected_campaign_id::text AS selected_campaign_id,
            d.channel,
            d.scheduled_email_id::text AS scheduled_email_id,
            COALESCE(d.selected_content_assets, '[]'::jsonb) AS selected_content_assets,
            d.reason
       FROM explorer_journey_decisions d
       LEFT JOIN LATERAL (
         SELECT MAX(a.delivered_at) AS last FROM maya_outbound_approvals a
          WHERE a.status = 'sent' AND a.recipient_ref = 'lead:' || d.lead_id::text
       ) ls ON true
      WHERE d.decision_date = :decisionDate
        AND NOT ${repliedSinceJoiningFor('d.lead_id')}
      ORDER BY ls.last ASC NULLS FIRST, d.created_at ASC
      ${limit ? 'LIMIT :limit' : ''}`,
    { replacements: limit ? { decisionDate, limit } : { decisionDate }, type: QueryTypes.SELECT },
  );
}
