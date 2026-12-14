import { DEFAULT_AVATAR_RULES, type AvatarRules } from './series';
import { blockedTopicsIn } from './videoBriefBuild';

/**
 * Video mix guard (BE6.4, BCE-48; 08_YOUTUBE_AND_AVATAR.md): is a week's video plan inside the avatar rules?
 *
 *   - at least `min_real_host` real-Ali videos in the week (1 in the kit),
 *   - the avatar share at or under `max_share` of the week's videos (0.5 in the kit),
 *   - no avatar video on a blocked topic (health, legal, personal finance, testimonials, ...).
 *
 * WHY A GUARD AND NOT ONLY THE PICKER: series.ts already picks the week inside these caps, but the plan can still move
 * afterwards: a brief is cancelled, a script is edited onto a blocked topic, or the grid changes mid-week. This reads the
 * week's briefs as they are now and flags anything outside the caps. It FLAGS, it never edits or cancels a brief: what
 * to do about a flag is Ali's call.
 *
 * Pure: no I/O. Cancelled briefs do not count. An empty week (no video briefs) is not flagged: there is nothing to mix,
 * and the planner reports empty weeks itself.
 */

export interface MixBrief {
  id: string;
  local_date: string;
  series_name: string;
  host: 'real' | 'avatar';
  status: string;
  script: string;
  hook: string;
}

export type VideoMixRule = 'no_real_host' | 'avatar_share' | 'avatar_blocked_topic';
export interface VideoMixFlag { rule: VideoMixRule; brief_id: string | null; message: string }

export interface VideoMixReport {
  ok: boolean;
  videos: number;
  real: number;
  avatar: number;
  /** Avatar share of the week's videos, 0 to 1. */
  avatar_share: number;
  flags: VideoMixFlag[];
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;

export function videoMixGuard(briefs: readonly MixBrief[], blockedTopics: readonly string[], rules: AvatarRules = DEFAULT_AVATAR_RULES): VideoMixReport {
  const live = briefs.filter((b) => b.status !== 'cancelled');
  const avatar = live.filter((b) => b.host === 'avatar');
  const real = live.length - avatar.length;
  const share = live.length ? avatar.length / live.length : 0;
  const flags: VideoMixFlag[] = [];
  if (live.length === 0) return { ok: true, videos: 0, real: 0, avatar: 0, avatar_share: 0, flags };

  if (real < rules.min_real_host) {
    flags.push({ rule: 'no_real_host', brief_id: null, message: `This week has ${real} video${real === 1 ? '' : 's'} with you on camera; the rule is at least ${rules.min_real_host}.` });
  }
  if (share > rules.max_share) {
    flags.push({ rule: 'avatar_share', brief_id: null, message: `${avatar.length} of ${live.length} videos are avatar-led (${pct(share)}); the cap is ${pct(rules.max_share)}.` });
  }
  for (const b of avatar) {
    const hits = blockedTopicsIn(`${b.hook}\n${b.script}`, blockedTopics);
    if (hits.length) {
      flags.push({ rule: 'avatar_blocked_topic', brief_id: b.id, message: `The avatar video "${b.series_name}" on ${b.local_date} touches a blocked topic (${hits.join(', ')}). Make it a real-host video or change the script.` });
    }
  }
  return { ok: flags.length === 0, videos: live.length, real, avatar: avatar.length, avatar_share: share, flags };
}
