import { checkPostCopy, LIMITS, type CopyProblem } from '../weeklyLive/postCopy';
import { DEFAULT_DISCLOSURE_LINE, disclosureMessage, findYoutubeLink, hasDisclosure, youtubeLinkMessage } from './crossPostRule';

/**
 * The YouTube package and the native LinkedIn caption for one delivered video (BE6.3, BCE-42 to BCE-44;
 * 08_YOUTUBE_AND_AVATAR.md). Pure: no I/O, no clock. crossPost.ts stores the package on the brief.
 *
 * PACKAGE (BCE-42): title within YouTube's 100 characters, description, tags, playlist, thumbnail brief, the altered or
 * synthetic flag (true for an avatar video) and made for kids (always false). Long-form adds chapters. The
 * description and the pinned comment each carry their own tracked link (BE7.1, BCE-27) right after the next step. A link
 * that could not be made is left out and `tracked_link` is null: a stand-in would break the brand rule against
 * placeholder text in anything that gets posted.
 *
 * BUILT TO PASS: the title and description are built from the brief's own words, with the characters YouTube refuses
 * ("<" and ">") and the dashes the house style refuses replaced, and the title cut at a word boundary. validate*()
 * then runs the shared post copy check (weeklyLive/postCopy.ts) plus the disclosure and playlist rules, and names
 * every problem, so an edit that breaks one is caught where it is made.
 *
 * CHAPTERS (long-form only, logged assumption): the outline's on-screen lines, evenly spaced over the minimum length,
 * first at 0:00, and only with 3 or more lines and 10+ seconds each (YouTube's own rules). The producer moves the
 * times to the real cut. Today's capacity has no long-form (M0 Q3 = A), so this path is ready but unused.
 */

export interface PackageBrief {
  series_name: string;
  host: 'real' | 'avatar';
  format: 'short' | 'long_form';
  hook: string;
  on_screen_text: string[];
  next_step: string;
  length_s_min: number;
  disclosure_line: string | null;
}

export interface PackageContext {
  brand_name: string;
  playlists: string[];
  disclosure_line?: string;
}

export interface Chapter { at: string; title: string }

export interface YoutubePackage {
  title: string;
  description: string;
  tags: string[];
  playlist: string | null;
  thumbnail_brief: string;
  altered_or_synthetic: boolean;
  made_for_kids: false;
  chapters: Chapter[];
  /** The short link in the description, and the one in the pinned comment (BE7.1). Null when it could not be made. */
  tracked_link: string | null;
  pinned_link: string | null;
  /** The comment the producer pins: the next step and its link. Null without a link. */
  pinned_comment: string | null;
}

export type PackageRule = CopyProblem['rule'] | 'missing_disclosure' | 'synthetic_flag' | 'made_for_kids' | 'unknown_playlist' | 'youtube_link' | 'missing_link';
export interface PackageProblem { field: string; rule: PackageRule; message: string }
export interface PackageCheck { ok: boolean; problems: PackageProblem[] }

const BASE_TAGS = ['AI agents', 'workflow automation', 'AI at work'];
const MIN_CHAPTER_S = 10;

/** Replace what YouTube or the house style refuses, collapse spaces. */
export function cleanCopy(text: string): string {
  return text.replace(/\s*[–—]\s*/g, ', ').replace(/[<>]/g, '').replace(/[ \t]+/g, ' ').trim();
}

/** Cut to `max` characters at a word boundary, without a trailing comma or colon. */
export function fitTitle(text: string, max: number = LIMITS.youtube.title ?? 100): string {
  const t = cleanCopy(text.replace(/\s+/g, ' '));
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(' ');
  return (at > 0 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:]+$/, '');
}

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function chaptersFor(brief: Pick<PackageBrief, 'format' | 'on_screen_text' | 'length_s_min'>): Chapter[] {
  if (brief.format !== 'long_form') return [];
  const lines = brief.on_screen_text.map((l) => cleanCopy(l)).filter(Boolean);
  if (lines.length < 3) return [];
  const step = Math.floor(brief.length_s_min / lines.length);
  if (step < MIN_CHAPTER_S) return [];
  return lines.map((title, i) => ({ at: clock(i * step), title }));
}

function disclosureOf(brief: PackageBrief, ctx: PackageContext): string {
  return (brief.disclosure_line || ctx.disclosure_line || DEFAULT_DISCLOSURE_LINE).trim();
}

export interface PackageLinks { description: string; pinned: string }

export function buildYoutubePackage(brief: PackageBrief, ctx: PackageContext, links: PackageLinks | null = null): YoutubePackage {
  const avatar = brief.host === 'avatar';
  const chapters = chaptersFor(brief);
  const parts = [cleanCopy(brief.hook)];
  if (chapters.length) parts.push(chapters.map((c) => `${c.at} ${c.title}`).join('\n'));
  const step = cleanCopy(brief.next_step);
  parts.push([step, links?.description ?? ''].filter(Boolean).join('\n'));
  if (avatar) parts.push(disclosureOf(brief, ctx));
  const description = parts.filter(Boolean).join('\n\n');
  const tags = [...new Set([brief.series_name, ctx.brand_name, ...BASE_TAGS].map((t) => cleanCopy(t)).filter(Boolean))];
  const first = cleanCopy(brief.on_screen_text[0] ?? '') || fitTitle(brief.hook, 40);
  return {
    title: fitTitle(brief.hook),
    description,
    tags,
    playlist: ctx.playlists.includes(brief.series_name) ? brief.series_name : null,
    thumbnail_brief: `${brief.format === 'long_form' ? '16:9' : '9:16 cover frame'}; ${avatar ? 'the avatar' : 'Ali on camera'}; large text: "${first}"`,
    altered_or_synthetic: avatar,
    made_for_kids: false,
    chapters,
    tracked_link: links?.description ?? null,
    pinned_link: links?.pinned ?? null,
    pinned_comment: links ? [step, links.pinned].filter(Boolean).join('\n') : null,
  };
}

export function validateYoutubePackage(pkg: YoutubePackage, brief: Pick<PackageBrief, 'host' | 'disclosure_line'>, ctx: PackageContext): PackageCheck {
  const problems: PackageProblem[] = checkPostCopy({ platform: 'youtube', title: pkg.title, description: pkg.description, tags: pkg.tags })
    .problems.map((p) => ({ field: p.field, rule: p.rule, message: p.message }));
  if (brief.host === 'avatar') {
    const line = (brief.disclosure_line || ctx.disclosure_line || DEFAULT_DISCLOSURE_LINE).trim();
    if (!hasDisclosure(pkg.description, line)) problems.push({ field: 'description', rule: 'missing_disclosure', message: disclosureMessage(line) });
    if (!pkg.altered_or_synthetic) problems.push({ field: 'altered_or_synthetic', rule: 'synthetic_flag', message: 'An avatar video must be marked altered or synthetic on YouTube.' });
  }
  if (pkg.made_for_kids !== false) problems.push({ field: 'made_for_kids', rule: 'made_for_kids', message: 'Brand videos are never made for kids.' });
  if (pkg.playlist !== null && !ctx.playlists.includes(pkg.playlist)) {
    problems.push({ field: 'playlist', rule: 'unknown_playlist', message: `"${pkg.playlist}" is not one of the brand's playlists.` });
  }
  return { ok: problems.length === 0, problems };
}

/** The LinkedIn caption for the native post: the draft body, with the disclosure added for an avatar video. */
export function buildLinkedInCaption(body: string, host: 'real' | 'avatar', disclosureLine: string = DEFAULT_DISCLOSURE_LINE): string {
  const text = body.trim();
  if (host !== 'avatar' || hasDisclosure(text, disclosureLine)) return text;
  return `${text}\n\n${disclosureLine.trim()}`;
}

export function validateLinkedInVideoBody(body: string, host: 'real' | 'avatar', disclosureLine: string = DEFAULT_DISCLOSURE_LINE): PackageCheck {
  const problems: PackageProblem[] = checkPostCopy({ platform: 'linkedin', description: body })
    .problems.map((p) => ({ field: p.field, rule: p.rule, message: p.message }));
  const link = findYoutubeLink(body);
  if (link) problems.push({ field: 'description', rule: 'youtube_link', message: youtubeLinkMessage(link) });
  if (host === 'avatar' && !hasDisclosure(body, disclosureLine)) {
    problems.push({ field: 'description', rule: 'missing_disclosure', message: disclosureMessage(disclosureLine) });
  }
  return { ok: problems.length === 0, problems };
}
