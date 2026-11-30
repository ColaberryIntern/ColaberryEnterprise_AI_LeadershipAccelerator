/**
 * captureArtifactPaths — the PURE path/id helpers shared between the capture engine (`captureStoryArtifact`, which
 * also pulls in Playwright, the DB and the gov models) and lightweight consumers that must NOT drag that heavy chain
 * into their module-load order (e.g. the case-study gov-artifact bridge, which runs inside case-study create/sync and
 * must stay cheap to import). Nothing here touches a model, a connection or the filesystem — it is total string logic.
 */

/** The story id of the Command Center page in a gov build plan (STORY-000). */
export const COMMAND_CENTER_STORY_ID = 'STORY-000';

/** The admin-only route that serves a captured gov build artifact's PNG. Pure. */
export function artifactImagePath(deliveryProjectId: string, artifactId: string): string {
  return `/api/admin/gov-contracts/${encodeURIComponent(deliveryProjectId)}/artifacts/${encodeURIComponent(artifactId)}/image`;
}

/** The canonical requirement id(s) a gov build story proves. Gov stories are keyed `STORY-<canonicalReqId>`. Pure. */
export function requirementIdsFromStoryId(storyId: string): string[] {
  const id = String(storyId ?? '').replace(/^STORY-/, '').trim();
  return id ? [id] : [];
}
