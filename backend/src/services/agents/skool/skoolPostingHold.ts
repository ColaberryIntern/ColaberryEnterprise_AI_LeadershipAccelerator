import { Op } from 'sequelize';
import { KILL_SWITCH_HOLD_KEY, type SocialPostingBlockCause } from '../../socialPostingGuard';

/**
 * What a Skool post held by the kill switch turns into (stop-guard plan X5, D7).
 *
 * NO EXISTING STATUS CAN HOLD IT. SkoolResponse.post_status is `draft | approved | posted |
 * failed` (models/SkoolResponse.ts). `draft` is not a hold: the Skool quality gate re-reads
 * drafts and machine-approves any with score >= 70 (skoolQualityGateAgent.ts), so a held post
 * would be re-approved and posted with nobody deciding. `failed` would record a hold as a
 * failure (design rule 3). There is no admin route that approves Skool responses at all.
 *
 * So the X5 fallback applies: the row keeps `approved` and gets the metadata marker
 * `kill_switch_hold: true` (metadata is an existing JSONB column). The browser worker's query
 * excludes marked rows (`notHeldWhere`), so nothing held posts when the switch turns off.
 * Only a person clears the marker: POST /api/admin/skool/responses/:id/release-hold
 * (routes/admin/skoolHoldRoutes.ts), which removes exactly the three hold keys below.
 */

type SkoolRow = { id: string; post_status?: string; metadata?: Record<string, any> | null; update: (v: Record<string, unknown>) => Promise<unknown> };
type SkoolModel = { findAll: (q: Record<string, unknown>) => Promise<SkoolRow[]> };

const HOLD_SWEEP_LIMIT = 200;

/** `where` fragment: rows that are NOT held. A null metadata is not held. */
export function notHeldWhere(): Record<string | symbol, unknown> {
  return {
    [Op.or]: [
      { metadata: { [Op.is]: null } },
      { [Op.not]: { metadata: { [Op.contains]: { [KILL_SWITCH_HOLD_KEY]: true } } } },
    ],
  };
}

export function isSkoolHeld(row: { metadata?: Record<string, any> | null }): boolean {
  return row.metadata?.[KILL_SWITCH_HOLD_KEY] === true;
}

/** Metadata with exactly the three hold keys removed; every other key is kept. */
export function clearedSkoolHoldMetadata(metadata: Record<string, any> | null | undefined): Record<string, any> {
  const { [KILL_SWITCH_HOLD_KEY]: _h, kill_switch_hold_cause: _c, kill_switch_held_at: _a, ...rest } = metadata || {};
  return rest;
}

async function markHeld(row: SkoolRow, cause: SocialPostingBlockCause, at: string): Promise<void> {
  if (isSkoolHeld(row)) return;
  await row.update({ metadata: { ...(row.metadata || {}), [KILL_SWITCH_HOLD_KEY]: true, kill_switch_hold_cause: cause, kill_switch_held_at: at } });
}

/**
 * Hold the given in-memory rows first (so the caller's own copies show the marker), then every
 * other approved, unheld response. Returns how many rows were marked.
 */
export async function holdApprovedSkoolResponses(model: SkoolModel, cause: SocialPostingBlockCause, batch: SkoolRow[] = []): Promise<number> {
  const at = new Date().toISOString();
  let marked = 0;
  for (const row of batch) {
    if (row.post_status === 'approved' && !isSkoolHeld(row)) { await markHeld(row, cause, at); marked++; }
  }
  const rest = await model.findAll({ where: { post_status: 'approved', ...notHeldWhere() }, limit: HOLD_SWEEP_LIMIT });
  const seen = new Set(batch.map((r) => r.id));
  for (const row of rest) {
    if (seen.has(row.id) || isSkoolHeld(row)) continue;
    await markHeld(row, cause, at);
    marked++;
  }
  return marked;
}
