import { isKillSwitchActive } from '../../launchSafety';

// Shared by openclawPlatformPostingService and openclawArticlePublishingService (moved, unchanged).
export interface PostResult {
  post_url: string;
  platform_post_id: string;
}

/**
 * SECURITY (TBI audit P0-2): social posting must be stoppable by the global kill switch.
 * Throws when the switch is active so the calling orchestrator/quality-gate aborts the post
 * (these functions have no skip-return shape; an Error is the clear abort signal here).
 */
export async function assertPostingAllowed(platform: string): Promise<void> {
  if (await isKillSwitchActive()) {
    throw new Error(`Social posting to ${platform} blocked: global kill switch is active`);
  }
}
