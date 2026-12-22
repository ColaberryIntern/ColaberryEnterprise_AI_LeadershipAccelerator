/**
 * When may the alumni seed turn a campaign on?
 *
 * WHY. seedAlumniCampaigns runs at every backend start (seedAllCampaigns). It used to set both
 * alumni campaigns to 'active' and reset their ramp unless they were 'paused'. So a campaign
 * that had FINISHED came back to life on every restart: "Colaberry Alumni Re-Engagement" finished
 * on 2026-12-02 and was active again after the 2026-12-21 deploy, with its ramp reset to phase 1.
 * It sent nothing only because it happened to have no leads queued; the daily alumni lifecycle
 * job could have moved people into it.
 *
 * RULE. The seed turns on, and initializes the ramp for, only a campaign that nobody has decided
 * about: one it just created or one still in draft. Paused, completed or archived campaigns, or
 * any campaign with completed_at or archived_at set, are an operator's or the system's decision
 * and are left exactly as they are. An already-active campaign stays active; the seed does not
 * restart it either (no new started_at, no ramp reset).
 */
export interface SeedCampaignState {
  status?: string | null;
  completed_at?: Date | string | null;
  archived_at?: Date | string | null;
}

const DECIDED = new Set(['paused', 'completed', 'archived', 'cancelled']);

/** Pure: true when the seed may set this campaign active and initialize its ramp. */
export function seedMayActivate(c: SeedCampaignState | null | undefined): boolean {
  if (!c) return false;
  if (c.completed_at || c.archived_at) return false;
  const status = String(c.status || 'draft').toLowerCase();
  if (DECIDED.has(status)) return false;
  // 'active' is already on: re-activating would only reset started_at and the ramp.
  return status !== 'active';
}
