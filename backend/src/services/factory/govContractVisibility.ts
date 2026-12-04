/**
 * govContractVisibility: hide a gov contract from the management side (the admin sidebar "Contracts" node, the
 * Campus HQ building and the pipeline board all read listGovPipeline), or show it again.
 *
 * Why a flag and not `status`: gov_qualifications is fork-on-edit with UNIQUE(canonical, version), and every
 * workflow reader filters `status = 'active'`. Flipping status would make a re-upload of the same opportunity try
 * to create version 1 again and collide on that index. So, like the management close-date override
 * (`requirements_json.manualDeadline`), the flag lives on the latest qualification's requirements_json and changes
 * nothing but what the management lists show. The record, documents and build are untouched; showing it again is
 * the same call with hidden=false.
 *
 * Failure modes: no qualification for the project returns null (route answers 404). A DB error propagates to the
 * route, which logs it and answers 500; nothing is retried, and a retry is safe because the write is idempotent.
 */

export const HIDDEN_KEY = 'hiddenFromManagement';

export interface HiddenStamp { at: string; by: string | null }

/** True when a qualification's requirements_json carries the hide flag. Pure; tolerates any shape. */
export function isHiddenFromManagement(requirementsJson: unknown): boolean {
  if (!requirementsJson || typeof requirementsJson !== 'object') return false;
  const v = (requirementsJson as Record<string, unknown>)[HIDDEN_KEY];
  return !!v && typeof v === 'object';
}

export interface VisibilityResult { hidden: boolean; changed: boolean }

async function latestQualification(projectId: string): Promise<any | null> {
  const { default: GovQualification } = await import('../../models/GovQualification');
  return GovQualification.findOne({ where: { delivery_project_id: projectId }, order: [['version', 'DESC']] });
}

/** Read whether a contract is hidden. null = the project has no qualification. */
export async function getGovContractVisibility(projectId: string): Promise<{ hidden: boolean } | null> {
  const q = await latestQualification(projectId);
  if (!q) return null;
  return { hidden: isHiddenFromManagement(q.requirements_json) };
}

/**
 * Hide (hidden=true) or show again (hidden=false). Idempotent: when the contract is already in the asked state
 * nothing is written and `changed` is false, so a double click or a retry leaves the same end state.
 */
export async function setGovContractHidden(
  projectId: string, hidden: boolean, actorIdentityId: string | null, now: Date = new Date(),
): Promise<VisibilityResult | null> {
  const q = await latestQualification(projectId);
  if (!q) return null;
  if (isHiddenFromManagement(q.requirements_json) === hidden) return { hidden, changed: false };
  const rj: Record<string, unknown> = (q.requirements_json && typeof q.requirements_json === 'object')
    ? { ...(q.requirements_json as Record<string, unknown>) } : {};
  if (hidden) rj[HIDDEN_KEY] = { at: now.toISOString(), by: actorIdentityId } satisfies HiddenStamp;
  else delete rj[HIDDEN_KEY];
  q.requirements_json = rj;
  q.changed('requirements_json', true);
  await q.save();
  return { hidden, changed: true };
}
