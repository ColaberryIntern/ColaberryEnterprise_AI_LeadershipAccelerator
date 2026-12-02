import { lintField, type LintContext, type LintRule } from './contentLint';

/**
 * Post copy check (Basecamp WL9.1, process-map opportunity 10). The words that actually get posted
 * (a Short's title, description and tags) were never checked: on 2026-12-02 Sohail had to take "$0" out
 * of a YouTube description by hand. This runs the shared content lint on each field as public caption
 * text, plus each platform's length limits, and returns every problem at once so the panel can show
 * them together. Pure: no I/O, nothing stored.
 *
 * Limits are the platforms' published maximums. YouTube also rejects "<" and ">" in titles and
 * descriptions. Tags are YouTube's 500-character total across tags (joined with commas); on the other
 * platforms tags become hashtags inside the caption, so they count toward its length, and Instagram
 * allows at most 30 hashtags.
 */
export const PLATFORMS = ['youtube', 'tiktok', 'instagram', 'linkedin'] as const;
export type Platform = typeof PLATFORMS[number];

interface Limits { title: number | null; description: number; tags: number | null; hashtags: number | null }
export const LIMITS: Record<Platform, Limits> = {
  youtube: { title: 100, description: 5000, tags: 500, hashtags: null },
  tiktok: { title: null, description: 4000, tags: null, hashtags: null },
  instagram: { title: null, description: 2200, tags: null, hashtags: 30 },
  linkedin: { title: null, description: 3000, tags: null, hashtags: null },
};

export type CopyRule = LintRule | 'too_long' | 'not_allowed_here' | 'too_many_hashtags' | 'invalid_character';
export interface CopyProblem { field: 'title' | 'description' | 'tags'; rule: CopyRule; match: string; message: string }
export interface PostCopy { platform: Platform; title?: string; description?: string; tags?: string[] }
export interface CopyCheckResult { ok: boolean; platform: Platform; problems: CopyProblem[] }

const MESSAGES: Record<LintRule, string> = {
  zero_price: 'Never say a class costs nothing ("free", "$0", "no cost", "no charge"). Remove these words.',
  partnership: 'This sounds like a partnership with Anthropic. We have none; reword it.',
  anthropic_logo: 'No Anthropic or Claude logos, in words or images.',
  on_screen_stat: 'No statistics on screen.',
  attendee_data: 'An attendee\'s name or email is in public copy. Remove it.',
  earnings_claim: 'Salary or earnings claims need an approved Claim Registry wording.',
  dash: 'House style: no em or en dashes. Use a comma, colon or period.',
};

const hashtag = (t: string) => `#${t.replace(/^#/, '').replace(/\s+/g, '')}`;

export function checkPostCopy(copy: PostCopy, ctx: LintContext = {}): CopyCheckResult {
  const lim = LIMITS[copy.platform];
  const tags = (copy.tags || []).map((t) => t.trim()).filter(Boolean);
  const problems: CopyProblem[] = [];
  const add = (field: CopyProblem['field'], rule: CopyRule, match: string, message: string) => problems.push({ field, rule, match, message });

  const fields: [CopyProblem['field'], string][] = [['title', copy.title || ''], ['description', copy.description || ''], ['tags', tags.join(', ')]];
  for (const [field, text] of fields) {
    for (const v of lintField({ path: field, kind: 'caption', text }, ctx)) add(field, v.rule, v.match, MESSAGES[v.rule]);
  }

  const title = copy.title || '';
  if (title && lim.title === null) add('title', 'not_allowed_here', title.slice(0, 40), `${copy.platform} has no separate title; put it in the caption.`);
  if (lim.title !== null && title.length > lim.title) add('title', 'too_long', `${title.length} characters`, `The title is ${title.length} characters; ${copy.platform} allows ${lim.title}.`);

  // On YouTube tags are their own field; elsewhere they are hashtags at the end of the caption.
  const description = copy.description || '';
  const captionLength = lim.tags === null && tags.length ? `${description}\n\n${tags.map(hashtag).join(' ')}`.length : description.length;
  if (captionLength > lim.description) {
    add('description', 'too_long', `${captionLength} characters`, `The ${lim.tags === null && tags.length ? 'caption with its hashtags' : 'description'} is ${captionLength} characters; ${copy.platform} allows ${lim.description}.`);
  }
  if (lim.tags !== null) {
    const total = tags.join(',').length;
    if (total > lim.tags) add('tags', 'too_long', `${total} characters`, `The tags add up to ${total} characters; ${copy.platform} allows ${lim.tags} in total.`);
  }
  if (lim.hashtags !== null) {
    const count = new Set([...description.matchAll(/#[\p{L}\p{N}_]+/gu)].map((m) => m[0].toLowerCase()).concat(tags.map((t) => hashtag(t).toLowerCase()))).size;
    if (count > lim.hashtags) add('tags', 'too_many_hashtags', `${count} hashtags`, `${count} hashtags; ${copy.platform} allows ${lim.hashtags}.`);
  }
  if (copy.platform === 'youtube') {
    for (const [field, text] of [['title', title], ['description', description]] as const) {
      const m = text.match(/[<>]/);
      if (m) add(field, 'invalid_character', m[0], 'YouTube rejects "<" and ">" in titles and descriptions.');
    }
  }
  return { ok: problems.length === 0, platform: copy.platform, problems };
}
