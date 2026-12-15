import { addDays, isoWeekday } from './zonedTime';
import { ENGINE_BRAND } from './brandContentSeedPlan';

/**
 * The UTM values of the brand's tracked links (BE7.1, BCE-27; the table in 06_TRACKING_AND_LANDING_PAGE.md). Pure.
 *
 *   utm_source    linkedin | youtube
 *   utm_medium    organic_personal | video_description | pinned_comment | profile
 *   utm_campaign  brand slug and ISO week        split-the-work-2027w03   (the profile link is not weekly: the slug alone)
 *   utm_content   slot, pillar and format        tue-pm_build_video       (video: series and date; profile: "profile")
 *   utm_term      the content item's short id    ci_8f3a2c                (video: vb_ and the brief's short id)
 *
 * WHY NOT marketingTaxonomyService.buildUtmParams: its medium list is the paid/organic split the campaign reports use,
 * and it rewrites "_" to "-", which the kit's values use to separate their parts. The link table stores whatever is
 * built here, and every reader uses the stored values.
 *
 * A video's utm_content carries its date, not an episode number: the engine has no episode count.
 */

export type BrandLinkKind = 'offer_post' | 'youtube_description' | 'youtube_pinned' | 'profile';

export interface BrandUtm {
  utm_source: 'linkedin' | 'youtube';
  utm_medium: 'organic_personal' | 'video_description' | 'pinned_comment' | 'profile';
  utm_campaign: string;
  utm_content: string;
  utm_term?: string;
}

const DAY = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Lower case letters, digits, "-" and "_" only. */
const part = (s: string): string => s.toLowerCase().replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '');
const shortId = (id: string): string => id.replace(/-/g, '').slice(0, 6).toLowerCase();

/** ISO week of a YYYY-MM-DD date: '2027w03'. The week belongs to the year its Thursday falls in. */
export function isoWeek(localDate: string): string {
  const thursday = addDays(localDate, 3 - isoWeekday(localDate));
  const year = Number(thursday.slice(0, 4));
  const dayOfYear = (Date.parse(`${thursday}T00:00:00Z`) - Date.UTC(year, 0, 1)) / 86_400_000;
  return `${year}w${String(Math.floor(dayOfYear / 7) + 1).padStart(2, '0')}`;
}

const campaign = (localDate: string): string => `${ENGINE_BRAND.slug}-${isoWeek(localDate)}`;

export function offerPostUtm(p: { itemId: string; localDate: string; slotKey: string; pillar: string; format: string }): BrandUtm {
  return {
    utm_source: 'linkedin', utm_medium: 'organic_personal', utm_campaign: campaign(p.localDate),
    utm_content: `${DAY[isoWeekday(p.localDate)]}-${part(p.slotKey)}_${part(p.pillar)}_${part(p.format)}`,
    utm_term: `ci_${shortId(p.itemId)}`,
  };
}

export function youtubeUtm(p: { briefId: string; localDate: string; seriesKey: string }, where: 'youtube_description' | 'youtube_pinned'): BrandUtm {
  return {
    utm_source: 'youtube', utm_medium: where === 'youtube_pinned' ? 'pinned_comment' : 'video_description', utm_campaign: campaign(p.localDate),
    utm_content: `${part(p.seriesKey)}_${p.localDate}`, utm_term: `vb_${shortId(p.briefId)}`,
  };
}

export const profileUtm = (): BrandUtm => ({
  utm_source: 'linkedin', utm_medium: 'profile', utm_campaign: ENGINE_BRAND.slug, utm_content: 'profile',
});
