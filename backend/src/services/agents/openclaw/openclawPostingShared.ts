// Shared by openclawPlatformPostingService and openclawArticlePublishingService.
// The kill-switch check that used to live here (lenient: a read error let the post through)
// is replaced by services/socialPostingGuard.ts (strict, plan X1/R3).
export interface PostResult {
  post_url: string;
  platform_post_id: string;
}
