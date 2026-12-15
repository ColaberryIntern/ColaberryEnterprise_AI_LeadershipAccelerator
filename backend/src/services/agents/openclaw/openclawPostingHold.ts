import { Op } from 'sequelize';
import { OpenclawTask, OpenclawResponse } from '../../../models';
import type { AgentAction } from '../types';
import type { SocialPostingBlockCause } from '../../socialPostingGuard';

/**
 * What an OpenClaw post held by the kill switch turns into (stop-guard plan X5, D7).
 *
 * THE HELD STATE IS `pending_review`, an existing status, reached by an existing transition:
 *  - POST /api/admin/openclaw/responses/:id/approve accepts exactly `draft | pending_review`
 *    and moves it to `approved`, creating a NEW post_response task (openclawRoutes.ts, the
 *    approve handler). That is the person's release action.
 *  - The quality gate already writes `pending_review` for QA-passed posts and never approves
 *    (openclawQualityGateAgent.ts, "HITL (TBI audit P0-4)" block), so no automated path moves
 *    a held post forward again.
 *  - The posting worker only reads `approved | ready_to_post` responses through
 *    `assigned | pending` post_response tasks, and the orphan sweep only reads `ready_to_post`.
 * The task is set to `cancelled` (an existing OpenclawTask status) with a `kill_switch_hold`
 * marker in output_data, so it is neither retried nor counted as failed. The signal is not
 * touched (it is not "responded"), retry_count is not touched, nothing is recorded as posted.
 *
 * Result: when the switch turns off, nothing held posts by itself. A person re-approves (D7).
 */

export const OPENCLAW_HELD_STATUS = 'pending_review' as const;
const HOLDABLE_RESPONSE_STATUSES = ['approved', 'ready_to_post'];
/** Upper bound per sweep so a blocked run stays short; the next blocked run holds the rest. */
const HOLD_SWEEP_LIMIT = 200;

type TaskRow = InstanceType<typeof OpenclawTask>;
type ResponseRow = InstanceType<typeof OpenclawResponse>;

export async function holdOpenclawPostTask(task: TaskRow, response: ResponseRow | null, cause: SocialPostingBlockCause): Promise<void> {
  const now = new Date();
  if (response && HOLDABLE_RESPONSE_STATUSES.includes(response.post_status)) {
    await response.update({ post_status: OPENCLAW_HELD_STATUS, updated_at: now });
  }
  await task.update({
    status: 'cancelled',
    error_message: `kill_switch_hold (${cause}): automated posting stopped; a person must re-approve the response`,
    output_data: { ...(task.output_data || {}), kill_switch_hold: true, cause, response_id: response?.id ?? task.input_data?.response_id ?? null },
    completed_at: now,
    updated_at: now,
  });
}

/** Hold every queued post task (and its response). Returns how many tasks were held. */
export async function holdQueuedOpenclawPosts(cause: SocialPostingBlockCause): Promise<number> {
  const tasks = await OpenclawTask.findAll({
    where: { task_type: 'post_response', status: { [Op.in]: ['assigned', 'pending'] } },
    limit: HOLD_SWEEP_LIMIT,
  });
  for (const task of tasks) {
    const responseId = task.input_data?.response_id;
    const response = responseId ? await OpenclawResponse.findByPk(responseId) : null;
    await holdOpenclawPostTask(task, response, cause);
  }
  return tasks.length;
}

export function postingHeldAction(entityId: string, cause: SocialPostingBlockCause, held: number): AgentAction {
  return {
    campaign_id: '',
    action: 'posting_held',
    reason: `Kill switch (${cause}): automated posting stopped; ${held} queued post(s) moved to ${OPENCLAW_HELD_STATUS} for a person to re-approve`,
    confidence: 1,
    before_state: null,
    after_state: { post_status: OPENCLAW_HELD_STATUS, held },
    result: 'skipped',
    entity_type: 'system',
    entity_id: entityId,
  };
}
